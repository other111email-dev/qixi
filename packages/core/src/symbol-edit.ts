/**
 * The symbol editor's model (batch 10 item 8, D0233, extending D0166 §5): a library symbol (LibSymbol,
 * library mm, y up) changed by typed edits, so the editor's undo is a stack of states the same edits
 * made, and an agent or a test can make the same edits headlessly (D0004). Plus the pin-table generator
 * ("pin table in, box out": a pasted datasheet pin list → a box per unit, pins grouped by side and type,
 * drawn as the n-port block is, D0212) and the checks a symbol must pass before it's saved
 * (D0166's: every pin placed, no two pins of a unit on one point; and more, see checkSymbol).
 *
 * Portable (D0019).
 */
import type { LibGraphic, LibPin, LibSymbol, PinType, Point } from "./model.ts";
import { nportCell, PIN_TYPES, type PortSide, type PortSpec } from "./nport.ts";

/** One thing on the drawing: a pin or a graphic, by index. */
export type SymbolItem = { kind: "pin"; index: number } | { kind: "graphic"; index: number };

export type SymbolEdit =
  | { op: "addGraphic"; graphic: LibGraphic }
  | { op: "addPin"; pin: LibPin }
  | { op: "move"; items: SymbolItem[]; dx: number; dy: number }
  | { op: "delete"; items: SymbolItem[] }
  | { op: "setPin"; index: number; patch: Partial<LibPin> }
  | { op: "setGraphic"; index: number; graphic: LibGraphic }
  | { op: "setField"; name: string; value: string }
  | { op: "setUnits"; count: number }
  /** A field's place on the symbol (D0507): Reference and Name (Value) are text placed and dragged like Text. */
  | { op: "placeField"; name: string; at: Point; h?: "left" | "center" | "right" }
  /**
   * A pin's stick (D0507): dragged out of its square to `to` (snapped to the four directions); the end at the body
   * stays where it is, the square (where wires connect) moves to `to`. `to` at the body end removes the stick (length 0).
   */
  | { op: "stick"; index: number; to: Point }
  /** Copies of these items, moved by (dx, dy); pasted pins get the next free numbers. */
  | { op: "duplicate"; items: SymbolItem[]; dx: number; dy: number }
  | { op: "replace"; symbol: LibSymbol };

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const shift = (p: Point, dx: number, dy: number): Point => ({ x: r4(p.x + dx), y: r4(p.y + dy) });

function moveGraphic(g: LibGraphic, dx: number, dy: number): LibGraphic {
  switch (g.kind) {
    case "polyline":
    case "bezier":
      return { ...g, pts: g.pts.map((p) => shift(p, dx, dy)) };
    case "rect":
      return { ...g, a: shift(g.a, dx, dy), b: shift(g.b, dx, dy) };
    case "circle":
      return { ...g, center: shift(g.center, dx, dy) };
    case "arc":
      return { ...g, start: shift(g.start, dx, dy), mid: shift(g.mid, dx, dy), end: shift(g.end, dx, dy) };
    case "text":
      return { ...g, at: shift(g.at, dx, dy) };
  }
}

/** The next pin number not used (numbers that are plain integers count). */
export function nextPinNumber(pins: readonly Pick<LibPin, "number">[]): string {
  const used = new Set(pins.map((p) => p.number));
  let n = pins.reduce((m, p) => Math.max(m, /^\d+$/.test(p.number) ? Number(p.number) : 0), 0) + 1;
  while (used.has(String(n))) n++;
  return String(n);
}

const has = (items: readonly SymbolItem[], kind: SymbolItem["kind"], i: number) => items.some((x) => x.kind === kind && x.index === i);

/** One edit applied: a new symbol (the old one is untouched, so the editor keeps it for undo). */
export function applySymbolEdit(sym: LibSymbol, e: SymbolEdit): LibSymbol {
  switch (e.op) {
    case "addGraphic":
      return { ...sym, graphics: [...sym.graphics, e.graphic] };
    case "addPin":
      return { ...sym, pins: [...sym.pins, e.pin] };
    case "move":
      return {
        ...sym,
        pins: sym.pins.map((p, i) => (has(e.items, "pin", i) ? { ...p, at: shift(p.at, e.dx, e.dy) } : p)),
        graphics: sym.graphics.map((g, i) => (has(e.items, "graphic", i) ? moveGraphic(g, e.dx, e.dy) : g)),
      };
    case "delete":
      return { ...sym, pins: sym.pins.filter((_, i) => !has(e.items, "pin", i)), graphics: sym.graphics.filter((_, i) => !has(e.items, "graphic", i)) };
    case "setPin":
      if (!sym.pins[e.index]) throw new Error(`No pin ${e.index + 1}`);
      return { ...sym, pins: sym.pins.map((p, i) => (i === e.index ? { ...p, ...e.patch } : p)) };
    case "setGraphic":
      if (!sym.graphics[e.index]) throw new Error(`No drawing ${e.index + 1}`);
      return { ...sym, graphics: sym.graphics.map((g, i) => (i === e.index ? e.graphic : g)) };
    case "setField":
      return { ...sym, fields: { ...sym.fields, [e.name]: e.value } };
    case "placeField": {
      const was = sym.fieldAt?.[e.name] ?? defaultFieldAt(sym)[e.name];
      return { ...sym, fieldAt: { ...defaultFieldAt(sym), ...sym.fieldAt, [e.name]: { angle: 0, ...was, at: { x: r4(e.at.x), y: r4(e.at.y) }, h: e.h ?? was?.h ?? "left" } } };
    }
    case "stick": {
      const p = sym.pins[e.index];
      if (!p) throw new Error(`No pin ${e.index + 1}`);
      return { ...sym, pins: sym.pins.map((q, i) => (i === e.index ? { ...q, ...pinStickTo(q, e.to) } : q)) };
    }
    case "setUnits": {
      const count = Math.max(1, Math.min(26, Math.round(e.count)));
      // Pins and drawings of units that no longer exist go to the last one.
      const clamp = <T extends { unit: number }>(x: T): T => (x.unit > count ? { ...x, unit: count } : x);
      return { ...sym, unitCount: count, pins: sym.pins.map(clamp), graphics: sym.graphics.map(clamp) };
    }
    case "duplicate": {
      const pins = [...sym.pins];
      for (const [i, p] of sym.pins.entries()) if (has(e.items, "pin", i)) pins.push({ ...p, at: shift(p.at, e.dx, e.dy), number: nextPinNumber(pins) });
      const graphics = [...sym.graphics, ...sym.graphics.filter((_, i) => has(e.items, "graphic", i)).map((g) => moveGraphic(g, e.dx, e.dy))];
      return { ...sym, pins, graphics };
    }
    case "replace":
      return e.symbol;
  }
}

/** Where a pin's stick meets the body: its connection point plus its length along its angle (KiCad's pin, D0507). */
export function pinRoot(p: Pick<LibPin, "at" | "angle" | "length">): Point {
  const a = (p.angle * Math.PI) / 180;
  return { x: r4(p.at.x + Math.cos(a) * p.length), y: r4(p.at.y + Math.sin(a) * p.length) };
}

/**
 * The pin with its stick dragged to `to` (D0507): the body end stays; the square moves to `to` snapped onto the
 * horizontal or vertical line through the body end, whichever is nearer; the angle points from the square to the
 * body, as a KiCad pin's does (sch_pin.cpp: the pin's position is its connection point, its orientation towards the
 * body). Back at the body end: length 0, the square at the body end, the angle kept (it places the name).
 */
export function pinStickTo(p: Pick<LibPin, "at" | "angle" | "length">, to: Point): Pick<LibPin, "at" | "angle" | "length"> {
  const root = pinRoot(p);
  const dx = r4(to.x - root.x), dy = r4(to.y - root.y);
  if (Math.abs(dx) < 1e-6 && Math.abs(dy) < 1e-6) return { at: root, angle: p.angle, length: 0 };
  if (Math.abs(dx) >= Math.abs(dy)) return { at: { x: r4(root.x + dx), y: root.y }, angle: dx < 0 ? 0 : 180, length: Math.abs(dx) };
  return { at: { x: root.x, y: r4(root.y + dy) }, angle: dy < 0 ? 90 : 270, length: Math.abs(dy) };
}

/**
 * The angle a new stick-less pin gets where it is dropped (D0507), so its name reads into the body: on (or near) a
 * box's left edge or inside it 0 (name to the right), right edge 180, top edge 270, bottom edge 90. FITTED: a choice of
 * ours; the angle of a length-0 pin only places its name and number (pin_layout_cache.cpp GetPinNameInfo: the name at
 * length + name offset along the pin, so at the offset from the point).
 */
export function pinAngleAt(sym: Pick<LibSymbol, "graphics">, p: Point, tol = 0.01): 0 | 90 | 180 | 270 {
  for (const g of sym.graphics) {
    if (g.kind !== "rect") continue;
    const x0 = Math.min(g.a.x, g.b.x), x1 = Math.max(g.a.x, g.b.x), y0 = Math.min(g.a.y, g.b.y), y1 = Math.max(g.a.y, g.b.y);
    if (p.x < x0 - tol || p.x > x1 + tol || p.y < y0 - tol || p.y > y1 + tol) continue;
    if (Math.abs(p.x - x1) <= tol) return 180;
    if (Math.abs(p.y - y1) <= tol) return 270;
    if (Math.abs(p.y - y0) <= tol) return 90;
    return 0;
  }
  return 0;
}

/**
 * Where the writer has always put a symbol's fields (D0507: library format v5 and before kept no positions, so the
 * v6 migration writes these): Reference and Value shown beside the body, left-justified at (3.81, 1.27) and
 * (3.81, -1.27); the rest hidden at the origin; a power symbol shows only its Value. KiCad's own default when it
 * makes a new symbol (symbol_editor: LIB_SYMBOL constructor) puts Reference and Value at the origin; these are
 * Zhinü's, kept so nothing moves.
 */
export function defaultFieldAt(sym: Pick<LibSymbol, "fields" | "power">): NonNullable<LibSymbol["fieldAt"]> {
  const out: NonNullable<LibSymbol["fieldAt"]> = {};
  const power = sym.power !== "none";
  let y = 1.27;
  for (const k of Object.keys(sym.fields)) {
    const shown = (k === "Reference" || k === "Value") && !power;
    out[k] = shown ? { at: { x: 3.81, y }, angle: 0, h: "left" } : { at: { x: 0, y: 0 }, angle: 0, h: "center", ...(k === "Value" && power ? {} : { hidden: true }) };
    if (shown) y = r4(y - 2.54);
  }
  return out;
}

/**
 * A pin's kind guessed from its name and, when the cell's schematic says, from there (D0507: "Kind is never asked up
 * front"): a hint from the schematic wins (a hierarchical label's shape, a power symbol's net); else supply and ground
 * names are power inputs, names that read as inputs or outputs are those, the rest passive. FITTED: common names.
 */
export function guessPinType(name: string, hint?: PinType): PinType {
  if (hint) return hint;
  const n = name.trim();
  if (isGround(n) || isSupply(n)) return "power_in";
  if (/^(NC|DNC)$/i.test(n)) return "no_connect";
  if (/(^|_)(IN|INP|INN|IN[+-]|EN|CLK|SCL|RST|RESET|CS|SS|MOSI|RX|RXD|SET|ADJ|SHDN|SD)(_?N|#|\d*)?$|^~?\{?(EN|RST|RESET|CS)/i.test(n)) return "input";
  if (/(^|_)(OUT|OUTA|OUTB|VOUT|Q|QB|TX|TXD|MISO|PG|PGOOD|FLT|FAULT|INT)(_?N|#|\d*)?$/i.test(n)) return "output";
  if (/(^|_)(SDA|IO|GPIO|D[+-]|USB_D[PN]|DQ)\d*$/i.test(n)) return "bidirectional";
  return "passive";
}

/** A symbol editor history: undo and redo over states (each made by one edit). */
export interface SymbolHistory {
  past: LibSymbol[];
  now: LibSymbol;
  future: LibSymbol[];
}
export const historyOf = (s: LibSymbol): SymbolHistory => ({ past: [], now: s, future: [] });
export const symbolEdit = (h: SymbolHistory, e: SymbolEdit): SymbolHistory => ({ past: [...h.past, h.now].slice(-200), now: applySymbolEdit(h.now, e), future: [] });
export const symbolUndo = (h: SymbolHistory): SymbolHistory => (h.past.length ? { past: h.past.slice(0, -1), now: h.past.at(-1)!, future: [h.now, ...h.future] } : h);
export const symbolRedo = (h: SymbolHistory): SymbolHistory => (h.future.length ? { past: [...h.past, h.now], now: h.future[0]!, future: h.future.slice(1) } : h);

// ---------- Pin table in, box out ----------

/** One row of a pin table: number, name, type, side, unit (A, B… or 1, 2…; "power"/"P"/0: the power unit). */
export interface PinTableRow {
  number: string;
  name: string;
  type?: PinType;
  side?: PortSide;
  unit?: string;
}

const TYPE_WORDS: Record<string, PinType> = {
  in: "input", input: "input", i: "input", out: "output", output: "output", o: "output", io: "bidirectional", "i/o": "bidirectional", bidir: "bidirectional", bidirectional: "bidirectional",
  pwr: "power_in", power: "power_in", power_in: "power_in", supply: "power_in", gnd: "power_in", ground: "power_in", power_out: "power_out", passive: "passive", p: "passive", analog: "passive",
  oc: "open_collector", od: "open_collector", open_collector: "open_collector", "open-drain": "open_collector", nc: "no_connect", no_connect: "no_connect", tri_state: "tri_state", tristate: "tri_state",
};
const SIDES = new Set(["left", "right", "top", "bottom"]);

/**
 * A pasted pin list read as rows: one pin a line, cells split by tabs, commas, semicolons or runs of
 * spaces (a datasheet table copied as text). The first cell is the number; the name is the next one;
 * other cells may be a type word, a side, or a unit ("A", "B", "unit 2", "power"). A header line
 * ("Pin  Name  Type …") is skipped. FITTED: what datasheet copy-paste usually looks like, not a standard.
 */
export function parsePinTable(text: string): PinTableRow[] {
  const rows: PinTableRow[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#")) continue;
    const cells = line.split(/\t|\s*[,;|]\s*|\s{2,}|\s+/).map((c) => c.trim()).filter(Boolean);
    if (cells.length < 2) continue;
    if (/^(pin|no\.?|number|#)$/i.test(cells[0]!) && /^(name|function|signal)/i.test(cells[1]!)) continue;
    const [number, name, ...rest] = cells as [string, string, ...string[]];
    const row: PinTableRow = { number, name };
    for (let i = 0; i < rest.length; i++) {
      const w = rest[i]!.toLowerCase();
      if (TYPE_WORDS[w] && !row.type) row.type = TYPE_WORDS[w];
      else if (PIN_TYPES.includes(w as PinType) && !row.type) row.type = w as PinType;
      else if (SIDES.has(w) && !row.side) row.side = w as PortSide;
      else if (w === "unit" && rest[i + 1]) row.unit = rest[++i]!;
      else if (/^(power|pwr|p|0)$/i.test(w) && row.type) row.unit = "power";
      else if (/^[a-h]$|^[1-9]$/i.test(w) && !row.unit) row.unit = rest[i]!;
    }
    rows.push(row);
  }
  return rows;
}

const isGround = (n: string) => /^(A|D|P)?GND\w*$|^V(SS|EE)\w*$|^V-$/i.test(n);
const isSupply = (n: string) => /^(A|D)?V(CC|DD|IN|BAT|BUS|S\+?)\w*$|^\+\d|^V\+$/i.test(n);

/** A side for a row with none: power on top, ground at the bottom, outputs right, the rest left (as the n-port's place_nport). */
function sideOf(r: PinTableRow): PortSide {
  if (r.side) return r.side;
  if (isGround(r.name)) return "bottom";
  if (isSupply(r.name) || r.type === "power_in") return "top";
  return r.type === "output" || r.type === "power_out" || r.type === "open_collector" ? "right" : "left";
}

/**
 * A box symbol per unit from a pin table (pin table in, box out). Rows with no unit go in unit 1; units
 * named A, B… or 1, 2… become units 1, 2… in the order they first appear; a "power" unit (rows marked
 * power, or every power pin of a table with several units and no power unit given) is the last unit,
 * as KiCad's own multi-unit op amps keep their supply pins (e.g. Amplifier_Operational:LM358 unit C).
 * Each unit is drawn as the n-port block draws a box (nport.ts), pins numbered as the table says.
 */
export function symbolFromPinTable(rowsIn: readonly PinTableRow[], opts: { name: string; reference?: string; libId?: string }): LibSymbol {
  if (!rowsIn.length) throw new Error("The pin table has no pins");
  const nums = rowsIn.map((r) => r.number);
  const dup = nums.filter((n, i) => nums.indexOf(n) !== i);
  if (dup.length) throw new Error(`Pin number used twice: ${[...new Set(dup)].join(", ")}`);
  const named = [...new Set(rowsIn.map((r) => r.unit).filter((u): u is string => !!u && u !== "power"))];
  const several = named.length > 1;
  const rows = rowsIn.map((r) => ({ ...r, unit: r.unit ?? (several && (isGround(r.name) || isSupply(r.name)) ? "power" : named[0]) }));
  const order = [...new Set(rows.map((r) => r.unit ?? "1").filter((u) => u !== "power"))];
  if (rows.some((r) => r.unit === "power")) order.push("power");
  const pins: LibPin[] = [];
  const graphics: LibGraphic[] = [];
  order.forEach((u, k) => {
    const these = rows.filter((r) => (r.unit ?? "1") === u);
    const ports: PortSpec[] = these.map((r) => ({ name: r.name, side: sideOf(r), ...(r.type ? { type: r.type } : {}) }));
    const box = nportCell(ports).symbol;
    // nportCell numbers pins 1…n in the order given: put the table's numbers back.
    box.pins.forEach((p, i) => pins.push({ ...p, number: these[i]!.number, unit: k + 1 }));
    for (const g of box.graphics) graphics.push({ ...g, unit: k + 1 });
  });
  const name = opts.name.trim() || "Symbol";
  return {
    libId: opts.libId ?? `Zhinu_Drawn:${name.replace(/[^A-Za-z0-9._-]+/g, "_")}`,
    fields: { Reference: opts.reference ?? "U", Value: name, Footprint: "", Datasheet: "", Description: "" },
    power: "none",
    unitCount: order.length,
    pins,
    graphics,
    pinNames: { offset: 0.508, hidden: false },
    pinNumbersHidden: false,
  };
}

/** Unit letter as KiCad shows it (1 → A). */
export const unitName = (u: number) => (u <= 0 ? "all" : String.fromCharCode(64 + Math.min(u, 26)));

// ---------- Checks before saving ----------

export interface SymbolEditCheck {
  id: "pins" | "numbers" | "stacked" | "units" | "names" | "body";
  level: "error" | "warning";
  ok: boolean;
  message: string;
}

/** What a symbol must pass to be saved (errors) and what to look at (warnings). */
export function checkSymbol(sym: LibSymbol): SymbolEditCheck[] {
  const out: SymbolEditCheck[] = [];
  out.push({ id: "pins", level: "error", ok: sym.pins.length > 0, message: sym.pins.length ? `${sym.pins.length} pins` : "No pins" });
  const blank = sym.pins.filter((p) => !p.number.trim());
  const seen = new Map<string, Set<number>>();
  const dups: string[] = [];
  for (const p of sym.pins) {
    const u = seen.get(p.number) ?? new Set<number>();
    // The same number in two units is how KiCad shares a pin across units only when it is unit 0; else a mistake.
    if (u.has(p.unit) || (u.size && (p.unit === 0 || u.has(0)))) dups.push(p.number);
    u.add(p.unit);
    seen.set(p.number, u);
  }
  out.push({ id: "numbers", level: "error", ok: !blank.length && !dups.length, message: blank.length ? `${blank.length} pin(s) without a number` : dups.length ? `Pin number used twice: ${[...new Set(dups)].join(", ")}` : "Every pin has its own number" });
  const at = new Map<string, string>();
  const stacked: string[] = [];
  for (const p of sym.pins) {
    const k = `${p.unit}|${r4(p.at.x)},${r4(p.at.y)}`;
    if (at.has(k) && !p.hidden) stacked.push(`${at.get(k)} and ${p.number}`);
    else at.set(k, p.number);
  }
  out.push({ id: "stacked", level: "warning", ok: !stacked.length, message: stacked.length ? `Pins on the same spot (they'd be joined): ${stacked.join("; ")}` : "No two pins on one spot" });
  // Items of unit 0 are every unit's (KiCad's "common to all units"), so a unit with only those isn't empty (batch 32 g3).
  const shared = sym.pins.some((p) => p.unit === 0) || sym.graphics.some((g) => g.unit === 0);
  const empty = shared ? [] : Array.from({ length: sym.unitCount }, (_, i) => i + 1).filter((u) => !sym.pins.some((p) => p.unit === u) && !sym.graphics.some((g) => g.unit === u));
  out.push({ id: "units", level: "error", ok: !empty.length, message: empty.length ? `Unit${empty.length > 1 ? "s" : ""} ${empty.map(unitName).join(", ")} ${empty.length > 1 ? "have" : "has"} nothing` : `${sym.unitCount} unit${sym.unitCount > 1 ? "s" : ""}` });
  const noName = sym.pins.filter((p) => !p.name.trim() || p.name === "~");
  out.push({ id: "names", level: "warning", ok: !noName.length, message: noName.length ? `Pins without a name: ${noName.map((p) => p.number).join(", ")}` : "Every pin has a name" });
  out.push({ id: "body", level: "warning", ok: sym.graphics.length > 0, message: sym.graphics.length ? "Has a body" : "No body drawn: only pins" });
  return out;
}

/** The pin map for updating parts to an edited cell: pins kept by number. */
export function pinMapByNumber(oldPins: readonly Pick<LibPin, "number">[], next: readonly Pick<LibPin, "number">[]): Record<string, string> {
  const nn = new Set(next.map((p) => p.number));
  return Object.fromEntries([...new Set(oldPins.map((p) => p.number))].filter((n) => nn.has(n)).map((n) => [n, n]));
}
