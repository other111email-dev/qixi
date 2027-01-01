/**
 * Binding a placed part to a real library part (D0206 rule 7, D0214): a
 * generic R (or an n-port block) becomes, say, a real 0603 resistor with an
 * MPN, a footprint and an LCSC number, keeping its place and its wires.
 *
 * The host builds the new part with library.ts `placeCell` (symbol, fields,
 * binding) and checks its pins with `bindPinCheck`; the `libraries.bindPart`
 * command then swaps the part's library symbol, sets the cell's fields, drops
 * the old cell's fields the new one doesn't have, moves the wire ends that sat
 * on the old pins to where the same pins are now, and records the binding
 * (the old cell kept as `from`), all in one step (one undo step; an agent's
 * bind is a proposal the person keeps or drops, D0041).
 *
 * Pins are matched by number: the same numbers, or a pin map (old pin number
 * → new pin number) for a real part numbered differently. Names are compared
 * only to warn (a generic resistor's pins have none).
 *
 * Portable (D0019). engine.ts imports this file, so CommandError is only used
 * inside functions here (ES module cycle, as sim-commands.ts).
 */
import type { Draft } from "immer";
import { z } from "zod";
import { CommandError, type CommandDef } from "./engine.ts";
import { applyTransform, pointKey, symbolTransform } from "./geometry.ts";
import { defaultLibraries, keepPartFootprint, numbersVouched, PartBinding } from "./library-stack.ts";
import { PartFootprint } from "./part-footprint.ts";
import { LibSymbol, type Point, type Project, type SheetDoc, type SymbolInstance } from "./model.ts";
import { actorLabel } from "./provenance.ts";

export interface PinCheck {
  ok: boolean;
  /** Old pin number → new pin number, for every pin of the old part. */
  map: Record<string, string>;
  /** Why it can't be bound (missing pins, a pin count that differs). */
  problems: string[];
  /** Things to look at that don't stop it (pin names that differ). */
  warnings: string[];
}

const pinsOf = (s: LibSymbol) => {
  const m = new Map<string, string>();
  for (const p of s.pins) if (!m.has(p.number)) m.set(p.number, p.name);
  return m;
};

/** Whether `next` can replace `old` pin for pin: same numbers, or `pinMap` (old → new). */
export function bindPinCheck(old: LibSymbol, next: LibSymbol, pinMap: Record<string, string> = {}): PinCheck {
  const a = pinsOf(old), b = pinsOf(next);
  const problems: string[] = [], warnings: string[] = [];
  const map: Record<string, string> = {};
  for (const k of Object.keys(pinMap)) if (!a.has(k)) problems.push(`The pin map names pin ${k}, which ${old.libId} doesn't have`);
  const used = new Map<string, string>();
  for (const [n, name] of a) {
    const to = pinMap[n] ?? n;
    if (!b.has(to)) {
      problems.push(`Pin ${n}${name && name !== "~" ? ` (${name})` : ""} has no pin ${to} on ${next.libId}${pinMap[n] ? "" : ": give a pin map"}`);
      continue;
    }
    if (used.has(to)) problems.push(`Pins ${used.get(to)} and ${n} both map to pin ${to}`);
    used.set(to, n);
    map[n] = to;
    const nn = b.get(to)!;
    const named = (s: string) => s && s !== "~";
    if (named(name) && named(nn) && name.toUpperCase() !== nn.toUpperCase()) warnings.push(`Pin ${n} is ${name} here but pin ${to} is ${nn} on ${next.libId}`);
  }
  if (b.size !== a.size) problems.push(`${old.libId} has ${a.size} pins, ${next.libId} has ${b.size}`);
  return { ok: problems.length === 0, map, problems, warnings };
}

/** Where a placed symbol's pins are on its sheet, by pin number (its unit's pins). */
export function boundPinPoints(s: Pick<SymbolInstance, "at" | "rotation" | "mirror" | "unit" | "bodyStyle">, lib: LibSymbol): Map<string, Point> {
  const t = symbolTransform(s.rotation, s.mirror);
  const out = new Map<string, Point>();
  for (const p of lib.pins) {
    if (p.unit !== 0 && p.unit !== s.unit) continue;
    if (p.bodyStyle !== 0 && p.bodyStyle !== s.bodyStyle) continue;
    if (!out.has(p.number)) out.set(p.number, applyTransform(s.at, t, p.at));
  }
  return out;
}

export const BindPartArgs = z.object({
  uuid: z.string().min(1),
  libSymbol: LibSymbol,
  /** KiCad library text of the new symbol (exports carry it). */
  kicad: z.string().optional(),
  /** Fields of the new cell (Value, Footprint, MPN, LCSC, Sim.* …). */
  fields: z.record(z.string(), z.string()),
  /** Fields the old cell set that the new one doesn't (left over Sim.* fields of a generic model, …): removed. */
  drop: z.array(z.string()).default([]),
  /** Old pin number → new pin number (bindPinCheck's map). */
  pinMap: z.record(z.string(), z.string()).default({}),
  /**
   * The library cell the part is bound to. Left out (libraries.updatePart only, batch 33 c6): a part that is a cell of
   * the knowledge base by its Design field takes that cell's own symbol view; it has no library binding, and any it
   * had is kept as it was.
   */
  binding: PartBinding.omit({ by: true, at: true }).optional(),
  /** The maker's footprint, kept with the design (D0556). */
  footprint: PartFootprint.optional(),
});
export type BindPartArgs = z.output<typeof BindPartArgs>;

/** Fields a person names; a bind never removes them. */
const KEEP = new Set(["Reference", "Value", "Footprint", "Datasheet"]);

const sameContent = (a: LibSymbol, b: LibSymbol) => JSON.stringify({ ...a, libId: "" }) === JSON.stringify({ ...b, libId: "" });

/**
 * Where a part's new library symbol goes in the sheet: its own libId when that key is free, holds the same symbol, or
 * no other part draws it; otherwise a key with the same symbol already, or the first free / unused `<libId>_n`.
 */
function symbolKey(sheet: Draft<SheetDoc>, next: LibSymbol, uuid: string): string {
  const base = next.libId;
  const usedByOthers = (k: string) => sheet.symbols.some((s) => s.uuid !== uuid && s.libId === k);
  const at = (k: string) => sheet.libSymbols[k] as LibSymbol | undefined;
  const cands = [base, ...Object.keys(sheet.libSymbols).filter((k) => k.startsWith(`${base}_`) && /^\d+$/.test(k.slice(base.length + 1)))];
  const same = cands.find((k) => at(k) && sameContent(at(k)!, next));
  if (same) return same;
  if (!at(base) || !usedByOthers(base)) return base;
  for (let n = 1; ; n++) {
    const k = `${base}_${n}`;
    if (!at(k) || !usedByOthers(k)) return k;
  }
}

/**
 * Swap a placed part's library symbol and fields, moving the wire ends on its pins to where the same
 * pins are now, and record its binding (one step). `loose` (libraries.updatePart): pins may be added or
 * removed; wire ends on a pin with no new pin stay where they were (left dangling, the host lists them).
 */
function swapPart(d: Draft<Project>, a: BindPartArgs, ctx: Parameters<CommandDef<BindPartArgs>["apply"]>[2], loose: boolean): void {
  let sheet: Draft<SheetDoc> | undefined, sym: Draft<SymbolInstance> | undefined;
  for (const s of Object.values(d.sheets)) {
    const hit = s.symbols.find((x) => x.uuid === a.uuid);
    if (hit) [sheet, sym] = [s, hit];
  }
  if (!sym || !sheet) throw new CommandError(`No part ${a.uuid}`);
  const oldLib = sheet.libSymbols[sym.libId] as LibSymbol | undefined;
  if (!oldLib) throw new CommandError(`${sym.fields["Reference"] ?? a.uuid}: its library symbol ${sym.libId} is missing`);
  const check = loose ? loosePinCheck(oldLib, a.libSymbol, a.pinMap) : bindPinCheck(oldLib, a.libSymbol, a.pinMap);
  if (!check.ok) throw new CommandError(`Can't ${loose ? "update" : "bind"} ${sym.fields["Reference"] ?? a.uuid} to ${a.libSymbol.libId}: ${check.problems.join("; ")}`);

  // Where the old pins were, and where the same pins are on the new symbol.
  const before = boundPinPoints(sym, oldLib), after = boundPinPoints(sym, a.libSymbol);
  const moves = new Map<string, Point>();
  for (const [n, at] of before) {
    const to = check.map[n] !== undefined ? after.get(check.map[n]!) : undefined;
    if (to && pointKey(to) !== pointKey(at)) moves.set(pointKey(at), to);
  }
  if (moves.size) {
    const u = (v: number) => Math.round(v * 1e4); // whole 100 nm: 93.98 may come as 93.97999999999999
    const straight = (p: Point, q: Point) => u(p.x) === u(q.x) || u(p.y) === u(q.y);
    const key = pointKey;
    // Everything that would join a piece of wire laid over it: the new symbol's pins, the others' pins, wire ends, labels.
    let points: Point[] | undefined;
    const others = () => (points ??= [
      ...after.values(),
      ...sheet.symbols.flatMap((s) => (s === sym || !sheet.libSymbols[s.libId] ? [] : [...boundPinPoints(s as SymbolInstance, sheet.libSymbols[s.libId] as LibSymbol).values()])),
      ...sheet.wires.flatMap((w) => [w.a, w.b]), ...sheet.labels.map((l) => l.at), ...sheet.junctions, ...sheet.noConnects,
      ...sheet.sheets.flatMap((b) => b.pins.map((x) => x.at)),
      ...sheet.busEntries.flatMap((b) => [b.at, { x: b.at.x + b.size.x, y: b.at.y + b.size.y }]),
    ].map((p) => ({ x: p.x, y: p.y })));
    const pinsNow = new Set([...after.values()].map(key));
    const within = (v: number, a: number, b: number) => u(v) >= Math.min(u(a), u(b)) && u(v) <= Math.max(u(a), u(b));
    const on = (p: Point, a: Point, b: Point) => within(p.x, a.x, b.x) && within(p.y, a.y, b.y); // a straight piece: its box is the line
    // May the wire end where the pin was, and a piece go on from there? Only where that piece joins nothing else.
    const piece = (from: Point, to: Point) => straight(from, to) && !pinsNow.has(key(from)) && !others().some((p) => key(p) !== key(from) && key(p) !== key(to) && on(p, from, to));
    // A straight wire stays straight (D0585): one that would slant to the new pin ends where it did, and a short piece goes on to the pin.
    const pieces = new Map<string, { from: Point; to: Point }>();
    for (const w of sheet.wires) {
      const ma = moves.get(key(w.a)), mb = moves.get(key(w.b));
      if (!ma && !mb) continue;
      const ends = ([[w.a, ma], [w.b, mb]] as const).flatMap(([from, to]) => (to ? [{ from: { x: from.x, y: from.y }, to }] : []));
      if (straight(w.a, w.b) && !straight(ma ?? w.a, mb ?? w.b) && ends.every((e) => piece(e.from, e.to))) {
        for (const e of ends) pieces.set(key(e.from), e);
        continue;
      }
      if (ma) w.a = { ...ma };
      if (mb) w.b = { ...mb };
      if (w.uuid) ctx.touched(w.uuid);
    }
    for (const { from, to } of pieces.values()) {
      const uuid = ctx.newId();
      sheet.wires.push({ uuid, a: from, b: { ...to } });
      ctx.touched(uuid);
    }
  }

  // The new symbol's key (batch 33 review H fix 1): a cell's symbol keeps one libId as it changes, so the old and the
  // new symbol share it. Overwriting a key other parts still draw would redraw them without moving their wires (the
  // next part updated in the same dispatch would see no pin move at all), so the new symbol goes under a key holding
  // the same symbol already, or a free one (`<libId>_1`, …) whose KiCad text is written from it on export.
  const key = symbolKey(sheet, a.libSymbol, a.uuid);
  sheet.libSymbols[key] = key === a.libSymbol.libId ? a.libSymbol : { ...a.libSymbol, libId: key };
  if (key === a.libSymbol.libId && a.kicad) {
    sheet.kicad ??= { head: [], libSymbols: {}, items: {}, passthrough: [] };
    sheet.kicad.libSymbols[key] = a.kicad;
  } else if (key !== a.libSymbol.libId && sheet.kicad) delete sheet.kicad.libSymbols[key];
  sym.libId = key;
  for (const k of a.drop) if (!KEEP.has(k) && !(k in a.fields)) {
    delete sym.fields[k];
    delete sym.fieldStyles?.[k];
  }
  for (const [k, v] of Object.entries(a.fields)) {
    if (k === "Reference") continue;
    if (!(k in sym.fields) && sym.fieldStyles && !sym.fieldStyles[k]) {
      sym.fieldStyles[k] = { at: { ...sym.at }, style: { size: 1.27, angle: 0, h: "left", v: "center", hidden: true, bold: false, italic: false } };
    }
    sym.fields[k] = v;
  }
  // The old library symbol stays in the sheet: dropping an agent's bind (a proposal) puts the part back on it.
  if (!a.binding) {
    if (!loose) throw new CommandError(`Binding ${sym.fields["Reference"] ?? a.uuid} needs the library cell it is bound to`);
    ctx.touched(a.uuid);
    return;
  }
  d.libraries ??= defaultLibraries();
  if (a.footprint) keepPartFootprint(d.libraries, a.footprint);
  const old = d.libraries.bindings[a.uuid];
  const from = a.binding.from ?? (old && (old.library !== a.binding.library || old.cell !== a.binding.cell) ? { library: old.library, cell: old.cell, ...(old.package ? { package: old.package } : {}) } : old?.from);
  d.libraries.bindings[a.uuid] = {
    ...a.binding,
    ...(from ? { from } : {}),
    ...(ctx.why && !a.binding.why ? { why: ctx.why } : {}),
    by: actorLabel(ctx.actor),
    at: ctx.now,
  };
  numbersVouched(d.libraries, a.uuid, a.binding.gave);
  ctx.touched(a.uuid);
}

/**
 * Like bindPinCheck, but for changing a part's own symbol (an n-port block's pins, a library cell's symbol
 * edited, D0232, D0233): pins may be added and removed. Only the pins in `pinMap` (old → new) are kept;
 * each must exist on the new symbol, and no two may land on one.
 */
export function loosePinCheck(old: LibSymbol, next: LibSymbol, pinMap: Record<string, string>): PinCheck {
  const a = pinsOf(old), b = pinsOf(next);
  const problems: string[] = [], warnings: string[] = [];
  const map: Record<string, string> = {};
  const used = new Map<string, string>();
  for (const [n, to] of Object.entries(pinMap)) {
    if (!a.has(n)) problems.push(`The pin map names pin ${n}, which ${old.libId} doesn't have`);
    else if (!b.has(to)) problems.push(`Pin ${n} maps to pin ${to}, which ${next.libId} doesn't have`);
    else if (used.has(to)) problems.push(`Pins ${used.get(to)} and ${n} both map to pin ${to}`);
    else (used.set(to, n), (map[n] = to));
  }
  for (const [n, name] of a) if (!(n in map)) warnings.push(`Pin ${n}${name && name !== "~" ? ` (${name})` : ""} is gone`);
  return { ok: problems.length === 0, map, problems, warnings };
}

/** Engine commands of this file (spread into engine.ts `commands`). */
export const bindCommands = {
  "libraries.bindPart": {
    args: BindPartArgs,
    apply(d: Draft<Project>, a, ctx) {
      swapPart(d, a, ctx, false);
    },
  } satisfies CommandDef<BindPartArgs>,

  /**
   * Change a placed part's symbol to a new version of its own cell (batch 10, D0232, D0233): an n-port
   * block with other pins, or a library cell whose symbol was edited. As libraries.bindPart, but pins
   * may be added or removed (only `pinMap`'s pins are kept: their wires follow; a removed pin's wires
   * stay where they were). Reference, place and the other fields stay. One undo step.
   */
  "libraries.updatePart": {
    args: BindPartArgs,
    apply(d: Draft<Project>, a, ctx) {
      swapPart(d, a, ctx, true);
    },
  } satisfies CommandDef<BindPartArgs>,
};

// ---------- Session method (protocol.ts Methods) ----------

export interface BindResult {
  uuid: string;
  reference: string;
  library: string;
  cell: string;
  package?: string;
  /** The fields the part gets. */
  fields: Record<string, string>;
  /** Fields it loses (the old cell's, which the new one doesn't have). */
  drop: string[];
  /** Old pin → new pin. */
  pinMap: Record<string, string>;
  warnings: string[];
  /** False for a dry run (`check: true`). */
  applied: boolean;
  /** An agent's bind is a proposal the person keeps or drops (D0041). */
  proposal: boolean;
  seq?: number;
}

export interface BindMethods {
  /**
   * Bind a placed part (uuid or designator) to a library cell (D0206 rule 7, D0214): its symbol, footprint,
   * MPN and LCSC number come from the cell; place and wires stay. `pinMap` (old pin → new pin) when the
   * real part numbers its pins differently. `check: true` only says what would change.
   */
  "part.bind": {
    params: { part: string; library: string; cell: string; package?: string; parameters?: Record<string, string>; pinMap?: Record<string, string>; why?: string; check?: boolean; /** Whose pads (D0556): the maker's where the cell has them complete (default), or KiCad's. */ footprint?: "maker" | "kicad" };
    result: BindResult;
  };
}
