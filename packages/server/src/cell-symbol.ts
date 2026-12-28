/**
 * A cell's symbol view on disk (batch 32 g3, D0507): `<cell>/views/symbol/symbol.json`, `{ symbol }`, the file a
 * library cell keeps its symbol in (Q0009), so the same symbol window opens both. Saved checked (core checkSymbol and
 * KiCad's reader reading back what Zhinü writes, as libraries.saveSymbol); written atomically (a temporary file, then
 * a rename); removed into the knowledge base's trash (D0327), so Restore brings it back.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, relative, sep } from "node:path";
import { type Actor, checkSymbol, expandSymbol, LibSymbol, originOf, pinMapByNumber, type Project, type SymbolEditCheck } from "@zhinu/core";
import { appendHistoryFile } from "@zhinu/kb-host";
import { parseSymbolLibrary, libSymbolKicad } from "@zhinu/kicad-io";
import { symbolFileOf } from "./cell-views.ts";

/** The cell's symbol, or undefined when it has none (or the file can't be read: `error` says why). */
export function readCellSymbol(designDir: string): { symbol?: LibSymbol; error?: string } {
  const f = symbolFileOf(designDir);
  if (!existsSync(f)) return {};
  try {
    const j = JSON.parse(readFileSync(f, "utf8")) as { symbol?: unknown };
    const r = LibSymbol.safeParse(j.symbol);
    return r.success ? { symbol: r.data } : { error: `${f}: ${r.error.message}` };
  } catch (e) {
    return { error: `${f}: ${(e as Error).message}` };
  }
}

/** The Workspace row's badge (design-items): the symbol's pin count, or null when the cell has none. */
export function cellSymbolPinCount(designDir: string): { pins: number } | null {
  const r = readCellSymbol(designDir);
  return r.symbol ? { pins: r.symbol.pins.length } : r.error ? { pins: 0 } : null;
}

/** KiCad's reader on what Zhinü writes for the symbol: its pins come back (the check libraries.saveSymbol makes too). */
export function kicadReadsSymbol(sym: LibSymbol): { ok: boolean; message: string } {
  const name = (sym.libId.split(":").pop() ?? "Symbol").replace(/[^A-Za-z0-9._-]+/g, "_") || "Symbol";
  try {
    const text = `(kicad_symbol_lib\n\t(version 20241209)\n\t(generator "zhinu")\n\t(generator_version "9.0")\n${libSymbolKicad({ ...sym, libId: name })}\n)\n`;
    const back = parseSymbolLibrary(text, "check").get(name);
    if (!back) return { ok: false, message: "KiCad's library format doesn't read it back" };
    const n = back.symbol.pins.length;
    // A connector pin is written as one KiCad pin per contact (D0508).
    const want = expandSymbol(sym).pins.length;
    return n === want ? { ok: true, message: `KiCad's library format reads it back (${n} pins)` } : { ok: false, message: `Read back with ${n} pins, not ${want}` };
  } catch (e) {
    return { ok: false, message: `KiCad's library format doesn't read it back: ${(e as Error).message}` };
  }
}

export type CellSymbolCheck = SymbolEditCheck | { id: "kicad"; level: "error" | "warning"; ok: boolean; message: string };

/**
 * Who made the symbol and who changed it last (D0016, batch 32 review fix 4), kept beside it in symbol.json (optional
 * fields: older files without them read as before). A saved symbol is changed substance, so it is unverified again.
 */
export interface CellSymbolProvenance {
  origin: string;
  createdBy: Actor;
  createdAt: string;
  changedBy?: Actor;
  changedAt?: string;
  why?: string;
  verification: { level: "unverified" };
}

function readFileProvenance(f: string): CellSymbolProvenance | undefined {
  try {
    const p = (JSON.parse(readFileSync(f, "utf8")) as { provenance?: CellSymbolProvenance }).provenance;
    return p && typeof p === "object" && p.createdBy ? p : undefined;
  } catch {
    return undefined;
  }
}

/** The symbol's provenance, if it was saved with one (symbols saved before review fix 4 have none). */
export const readCellSymbolProvenance = (designDir: string) => readFileProvenance(symbolFileOf(designDir));

/** Check, then (unless `check` or an error) write the cell's symbol, with who and why, and a line in the symbol view's history/. */
export function saveCellSymbol(designDir: string, symbolIn: LibSymbol, cellName: string, check = false, by?: { actor: Actor; why?: string; now?: string }): { saved: boolean; checks: CellSymbolCheck[]; symbol: LibSymbol } {
  const safe = cellName.replace(/[^A-Za-z0-9._-]+/g, "_") || "cell";
  const symbol = LibSymbol.parse({ ...symbolIn, libId: `${safe}:${safe}` });
  const checks: CellSymbolCheck[] = [...checkSymbol(symbol), { id: "kicad", level: "error", ...kicadReadsSymbol(symbol) }];
  if (check || checks.some((c) => !c.ok && c.level === "error")) return { saved: false, checks, symbol };
  const f = symbolFileOf(designDir);
  const existed = existsSync(f);
  mkdirSync(dirname(f), { recursive: true });
  const now = by?.now ?? new Date().toISOString();
  const old = readFileProvenance(f);
  const provenance: CellSymbolProvenance | undefined = by
    ? {
        origin: old?.origin ?? originOf(by.actor),
        createdBy: old?.createdBy ?? by.actor,
        createdAt: old?.createdAt ?? now,
        ...(old ? { changedBy: by.actor, changedAt: now } : {}),
        ...(by.why ? { why: by.why } : {}),
        verification: { level: "unverified" },
      }
    : old;
  const tmp = `${f}.${process.pid}.tmp`;
  writeFileSync(tmp, `${JSON.stringify({ symbol, ...(provenance ? { provenance } : {}) }, null, 2)}\n`);
  renameSync(tmp, f);
  if (by) appendHistoryFile(join(dirname(f), "history"), { by: by.actor, why: by.why ?? `${existed ? "changed" : "made"} ${cellName}'s symbol (${symbol.pins.length} pins)`, op: existed ? "symbol.change" : "symbol.make", at: now }, now);
  return { saved: true, checks, symbol };
}

/** The symbol file's path relative to the knowledge base (for the trash and "Show in Files"). */
export const cellSymbolPath = (ws: string, designDir: string) => relative(ws, symbolFileOf(designDir)).split(sep).join("/");

/** A part of the open cell that is this cell (its Design field names the cell's id or name), and whether it shows the cell's symbol as saved. */
export interface CellPartUse {
  uuid: string;
  reference: string;
  /** False when the part still draws an older symbol than the cell's symbol view (Update offers it, batch 33 c6). */
  current: boolean;
}

const sameSymbol = (a: LibSymbol | undefined, b: LibSymbol) => !!a && JSON.stringify({ ...a, libId: "" }) === JSON.stringify({ ...b, libId: "" });

/**
 * The open cell's parts that are cell `id` (or one of its names, Qixi Q0084; as the BOM's cell rows read the Design field), with whether each is current.
 * `label` matches too only when given: the caller passes it only when no other cell has that name (batch 33 review H
 * fix 4), so an update never takes a part of another cell with the same name.
 */
export function cellPartUses(open: Project, id: string | readonly string[], label: string | undefined, symbol: LibSymbol | undefined): CellPartUse[] {
  const ids = typeof id === "string" ? [id] : id;
  return Object.values(open.sheets).flatMap((d) => d.symbols.filter((s) => ids.includes(s.fields["Design"] ?? "") || (label !== undefined && s.fields["Design"] === label)).map((s) => ({
    uuid: s.uuid,
    reference: s.annotations[0]?.reference ?? s.fields["Reference"] ?? "?",
    current: !symbol || sameSymbol(d.libSymbols[s.libId], symbol),
  })));
}

/**
 * Update parts to their cell's own symbol (batch 33 c6; Altium's "update from library", as libraries.updateParts does
 * for a library cell, D0233): one libraries.updatePart per part, without a binding (the part is the cell by its Design
 * field, not a library cell). Pins are kept by number; wires on them follow; a pin the symbol no longer has leaves its
 * wires where they were. `parts` (uuids or designators) narrows it; parts already current are left out.
 */
export function cellPartUpdates(open: Project, id: string | readonly string[], label: string | undefined, symbol: LibSymbol, parts?: string[]): { updated: { uuid: string; reference: string; removed: string[]; added: string[] }[]; commands: { type: "libraries.updatePart"; args: Record<string, unknown> }[] } {
  const uses = cellPartUses(open, id, label, symbol);
  const unknown = (parts ?? []).filter((x) => !uses.some((u) => u.uuid === x || u.reference === x));
  if (unknown.length) throw new Error(`Not a part of cell ${label ?? (typeof id === "string" ? id : id[0])} here: ${unknown.join(", ")}`);
  const want = uses.filter((u) => !u.current && (!parts?.length || parts.includes(u.uuid) || parts.includes(u.reference)));
  const kicad = libSymbolKicad(symbol);
  const updated: { uuid: string; reference: string; removed: string[]; added: string[] }[] = [];
  const commands: { type: "libraries.updatePart"; args: Record<string, unknown> }[] = [];
  for (const w of want) {
    const sheet = Object.values(open.sheets).find((d) => d.symbols.some((s) => s.uuid === w.uuid))!;
    const sym = sheet.symbols.find((s) => s.uuid === w.uuid)!;
    const oldLib = sheet.libSymbols[sym.libId];
    if (!oldLib) throw new Error(`${w.reference}: its library symbol ${sym.libId} is missing`);
    const map = pinMapByNumber(oldLib.pins, symbol.pins);
    const removed = [...new Set(oldLib.pins.map((x) => x.number))].filter((n) => !(n in map));
    const added = [...new Set(symbol.pins.map((x) => x.number))].filter((n) => !Object.values(map).includes(n));
    updated.push({ uuid: w.uuid, reference: w.reference, removed, added });
    commands.push({ type: "libraries.updatePart", args: { uuid: w.uuid, libSymbol: symbol, kicad, fields: {}, drop: [], pinMap: map } });
  }
  return { updated, commands };
}
