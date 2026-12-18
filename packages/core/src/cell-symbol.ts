/**
 * A cell's symbol view (batch 32 g3, D0507): every cell of yours may have a symbol, kept where a library cell keeps
 * its own (`<cell>/views/symbol/symbol.json`, `{ symbol }`). This file says which pins the cell's schematic exposes
 * (what "Make a symbol…" starts from and what the symbol window's bottom strip compares against), makes the first
 * box from them (D0166's symbol with a schematic behind it: inputs left, outputs right, power top and bottom), and
 * compares a symbol's pins with the schematic's.
 *
 * Which pins a schematic exposes (FITTED, our rule): its top page's hierarchical labels (D0166: a symbol's pins join
 * the hierarchical labels of the same name inside); else, on a cell with connectors (a board or a cable, D0114), one
 * connector pin per connector, its contacts as members (batch 32 g6, D0508); else its global and local labels; then
 * the nets of its power symbols (GND, VCC; not PWR_FLAG). Kind from the label's shape or the power symbol, else
 * guessed from the name.
 *
 * Portable (D0019).
 */
import type { LibPin, LibSymbol, PinType, Project, SheetDoc } from "./model.ts";
import { boardInterface } from "./system.ts";
import { isPowerFlag } from "./power-nets.ts";
import { defaultFieldAt, guessPinType, type PinTableRow, symbolFromPinTable } from "./symbol-edit.ts";

/** One pin the cell's schematic exposes. */
export interface CellPin {
  name: string;
  type: PinType;
  /** Where it was found: a hierarchical, global or local label, a power symbol's net, or a connector (D0508). */
  from: "hierarchical" | "global" | "local" | "power" | "connector";
  /** A connector's contacts in order ("J1.3", named by the net on it): the pin is a connector pin (D0508). */
  members?: { number: string; name: string }[];
}

const SHAPE_TYPE: Record<string, PinType> = { input: "input", output: "output", bidirectional: "bidirectional", tri_state: "tri_state", passive: "passive" };

/** The cell's top page and its extra pages (D0461). */
function topPages(project: Project): SheetDoc[] {
  const top = project.sheets[project.rootFile];
  if (!top) return [];
  return [top, ...Object.values(project.sheets).filter((d) => d.pageOf === project.rootFile)];
}

/** The pins the cell's schematic exposes, in the order a box takes them (inputs, the rest, outputs, power). */
export function cellSymbolPins(project: Project): CellPin[] {
  const pages = topPages(project);
  const labels = pages.flatMap((d) => d.labels);
  const hier = labels.filter((l) => l.kind === "hierarchical");
  const out = new Map<string, CellPin>();
  // A board or a cable: one connector pin per connector (D0508), "kept in step" with it by the window's strip.
  if (!hier.length) {
    let conns: ReturnType<typeof boardInterface>["connectors"] = [];
    try {
      conns = boardInterface(project).connectors;
    } catch {
      conns = [];
    }
    if (conns.length) return conns.map((c) => ({ name: c.ref, type: "passive" as const, from: "connector" as const, members: c.pins.map((p) => ({ number: p.number, name: p.net.replace(/^\//, "") || p.pinName || p.pin })) }));
  }
  for (const l of hier.length ? hier : labels.filter((x) => x.kind !== "hierarchical")) {
    const name = l.text.trim();
    if (!name || out.has(name)) continue;
    const hint = l.shape ? SHAPE_TYPE[l.shape] : undefined;
    out.set(name, { name, type: guessPinType(name, hint && hint !== "passive" ? hint : undefined), from: l.kind });
  }
  for (const d of pages)
    for (const s of d.symbols) {
      const lib = d.libSymbols[s.libId];
      if (!lib || lib.power === "none" || isPowerFlag(lib)) continue;
      const name = (s.fields["Value"] ?? "").trim();
      if (name && !out.has(name)) out.set(name, { name, type: "power_in", from: "power" });
    }
  const rank = (p: CellPin) => (p.type === "input" ? 0 : p.type === "power_in" || p.type === "power_out" ? 3 : p.type === "output" ? 2 : 1);
  return [...out.values()].sort((a, b) => rank(a) - rank(b));
}

/** A first symbol for the cell from its schematic's pins (Make a symbol…): a box, numbered 1…n, with sticks. */
export function cellSymbolFromSchematic(project: Project, name: string): LibSymbol {
  return cellSymbolFromPins(cellSymbolPins(project), name);
}

/** The same box from pins already read (the symbol window gets them from the server's `cell.symbol`). */
export function cellSymbolFromPins(pins: readonly CellPin[], name: string): LibSymbol {
  if (!pins.length) throw new Error("The schematic exposes no pins (no hierarchical, global or local labels, no power symbols): draw the symbol instead");
  // Connectors (D0508): the widest on the left, the others on the right (a cable's trunk and its branches; one alone on the right).
  const conns = pins.filter((p) => p.members);
  const widest = conns.length > 1 ? conns.reduce((a, b) => (b.members!.length > a.members!.length ? b : a)) : undefined;
  const rows: PinTableRow[] = pins.map((p, i) => ({ number: p.members ? p.name : String(i + 1), name: p.name, type: p.type, ...(p.members ? { side: p === widest ? ("left" as const) : ("right" as const) } : {}) }));
  const boxed = symbolFromPinTable(rows, { name, reference: pins.some((p) => p.members) ? "A" : "U" });
  const membersOf = new Map(pins.filter((p) => p.members).map((p) => [p.name, p.members!]));
  const sym = { ...boxed, pins: boxed.pins.map((p): LibPin => (membersOf.has(p.name) ? { ...p, members: membersOf.get(p.name)! } : p)) };
  // Reference above the box's left edge, Name below it (as the mockup draws them), clear of the top and bottom pins.
  const body = sym.graphics.find((g) => g.kind === "rect");
  const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
  const ys = [...sym.pins.map((p) => p.at.y), ...(body && body.kind === "rect" ? [body.a.y, body.b.y] : [])];
  const fieldAt: LibSymbol["fieldAt"] = body && body.kind === "rect"
    ? {
        ...defaultFieldAt(sym),
        Reference: { at: { x: r4(Math.min(body.a.x, body.b.x)), y: r4(Math.max(...ys) + 1.27) }, angle: 0, h: "left" },
        Value: { at: { x: r4(Math.min(body.a.x, body.b.x)), y: r4(Math.min(...ys) - 1.27) }, angle: 0, h: "left" },
      }
    : undefined;
  return { ...sym, libId: `${name.replace(/[^A-Za-z0-9._-]+/g, "_")}:${name.replace(/[^A-Za-z0-9._-]+/g, "_")}`, ...(fieldAt ? { fieldAt } : {}) };
}

/** A symbol's pins against the schematic's (the symbol window's bottom strip). */
export interface CellPinMatch {
  /** On both. */
  matched: string[];
  /** On the symbol, not on the schematic. */
  onlySymbol: string[];
  /** On the schematic, not on the symbol. */
  onlySchematic: string[];
  /** Connector pins on both whose contacts differ (D0508: "kept in step with the cell's schematic connector"), in words. */
  contacts?: string[];
}

export function matchCellPins(sym: Pick<LibSymbol, "pins">, pins: readonly Pick<CellPin, "name" | "members">[]): CellPinMatch {
  const mine = [...new Set(sym.pins.map((p) => p.name).filter((n) => n && n !== "~"))];
  const theirs = new Set(pins.map((p) => p.name));
  const contacts = pins.flatMap((c) => {
    const p = sym.pins.find((q) => q.name === c.name);
    if (!p || !c.members) return [];
    const a = (p.members ?? []).map((m) => m.number).join(","), b = c.members.map((m) => m.number).join(",");
    return a === b ? [] : [`${c.name} has ${c.members.length} contact(s) on the schematic, ${p.members?.length ?? 1} here`];
  });
  return { matched: mine.filter((n) => theirs.has(n)), onlySymbol: mine.filter((n) => !theirs.has(n)), onlySchematic: [...theirs].filter((n) => !mine.includes(n)), ...(contacts.length ? { contacts } : {}) };
}

/** The file a cell keeps its symbol in, relative to the cell's folder (the same as a library cell's, Q0009). */
export const CELL_SYMBOL_FILE = "views/symbol/symbol.json";
