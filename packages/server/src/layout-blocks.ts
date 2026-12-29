/**
 * Placing the layout of a cell that is a part of the open cell's schematic (D0541, `@zhinu/board` blocks.ts): which parts
 * are cells, which net inside is on which of their pins, and whether a placed one still is what its original holds.
 *
 * A part is a cell in two ways here:
 * - a system block (`Zhinu_Item`, D0114): its pins are the cell's connector pins ("J1.3");
 * - a part whose Design field is the cell's id, or its name when only one cell has it (D0507): its pins are the cell's
 *   labels and supplies by name, or its connectors' contacts.
 * A KiCad hierarchical sheet is not one: its parts are the open cell's own.
 */
import { existsSync, statSync } from "node:fs";
import { join } from "node:path";
import { blockCopy, type BlockCopy, blockCells, blockFits, blocksIn, blocksOf, type Cell, cellNets, flatCell, type Instance, type Layout, type PlaceOp, type Technology, topCell } from "@zhinu/board";
import { boardInterface, type CellLayoutPart, cellSymbolPins, computeNetlist, ITEM_FIELD, type NetlistResult, type Project } from "@zhinu/core";
import { withSchematicFields } from "./fab-package.ts";
import { layoutDirOf } from "./cell-views.ts";
import { defaultCellSource, hasLayout, LAYOUT_FILLS_CACHE, readLayoutView } from "./layout-store.ts";
import { pourProblems } from "./pour-state.ts";
import { LAYOUT_JSONL } from "@zhinu/board";

/** Another cell, as the session finds it. */
export interface OtherCell {
  id: string;
  name: string;
  /** Its design folder (the schematic view). */
  dir: string;
  /** Its schematic as it is now. The same object while it hasn't changed. */
  project?: Project;
}
export interface OtherCells {
  /** By what the part says: `item` (Zhinu_Item) or `design` (its Design field). Undefined: no such cell; a text: why it can't be told. */
  find(ref: { item?: string; design?: string }): OtherCell | string | undefined;
  footprint(libId: string): string | undefined;
  /** The open cell's own id: nothing that holds its layout can be placed in it. */
  self?: string;
  /** Today's id for the name a placed layout keeps (Qixi Q0084). */
  idNow(id: string): string;
}

export interface CellPartRef {
  part: string;
  cell?: OtherCell;
  /** Why its cell can't be found. */
  why?: string;
  /** The part's pins → the names a net on it may have inside. */
  pins: Map<string, string[]>;
}

/** The parts of a schematic that are cells of the knowledge base. */
export function cellParts(project: Project, cells: OtherCells): CellPartRef[] {
  const out = new Map<string, CellPartRef>();
  for (const d of Object.values(project.sheets)) for (const s of d.symbols) {
    const item = s.fields[ITEM_FIELD]?.trim(), design = s.fields["Design"]?.trim();
    if (!item && !design) continue;
    const lib = d.libSymbols[s.libId];
    for (const a of s.annotations.length ? s.annotations : [{ reference: s.fields["Reference"] ?? "" }]) {
      const part = a.reference;
      if (!part || part.startsWith("#") || part.endsWith("?") || out.has(part)) continue;
      const found = cells.find(item ? { item } : { design: design! });
      // A Design field that names no cell here is a field like any other.
      if (found === undefined && !item) continue;
      if (found === undefined || typeof found === "string") {
        out.set(part, { part, why: found ?? `its cell (${item}) isn't in this knowledge base`, pins: new Map() });
        continue;
      }
      const pins = new Map<string, string[]>();
      if (found.project) {
        const contacts = new Map(boardInterface(found.project).connectors.flatMap((c) => c.pins.map((p) => [p.number, p.net] as const)));
        const names = item ? undefined : new Set(cellSymbolPins(found.project).filter((p) => !p.members).map((p) => p.name));
        for (const p of lib?.pins ?? []) {
          for (const m of p.members?.length ? p.members : [{ number: p.number }]) if (contacts.get(m.number)) pins.set(m.number, [contacts.get(m.number)!]);
          if (names?.has(p.name)) pins.set(p.number, [`/${p.name}`, p.name]);
        }
      }
      out.set(part, { part, cell: found, pins });
    }
  }
  return [...out.values()].sort((a, b) => a.part.localeCompare(b.part, undefined, { numeric: true }));
}

/** `pins` and `nets` of a part's block: from its pins, its cell's nets and the open cell's netlist. Throws when two parent nets meet on one net inside. */
export function blockNets(ref: CellPartRef, inside: ReadonlySet<string>, netlist: NetlistResult): { pins: Record<string, string>; nets: Record<string, string>; notes: string[] } {
  const above = new Map<string, string>();
  for (const n of netlist.nets) for (const x of n.nodes) if (x.ref === ref.part && !n.name.startsWith("unconnected-")) above.set(x.pin, n.name);
  // The net's name in the cell's schematic, as its layout has it (KiCad's "/X" for a label of a sheet).
  const own = ref.cell?.project ? new Set(computeNetlist(ref.cell.project).nets.map((n) => n.name)) : new Set<string>();
  const pins: Record<string, string> = {}, nets: Record<string, string> = {}, notes: string[] = [];
  const bare: string[] = [];
  for (const [pin, names] of ref.pins) {
    const net = names.find((n) => inside.has(n)) ?? names.find((n) => own.has(n)) ?? names[0]!;
    pins[pin] = net;
    if (!inside.has(net)) bare.push(`${pin} (${net})`);
    const to = above.get(pin);
    if (!to) continue;
    const was = nets[net];
    if (was !== undefined && was !== to) throw new Error(`${ref.part}'s pins on ${net} are on two nets here, ${was} and ${to}: inside ${ref.cell!.name} they are one, so placing it would short them. Join them in the schematic, or change ${ref.cell!.name}`);
    nets[net] = to;
  }
  const none = [...above.keys()].filter((p) => !ref.pins.has(p));
  if (none.length) notes.push(`${ref.part}'s pin${none.length === 1 ? "" : "s"} ${none.join(", ")} ${none.length === 1 ? "is" : "are"} connected here, and ${ref.cell!.name} has nothing of that name to connect: the design check shows ${none.length === 1 ? "it" : "them"} as missing. Give the net the same name in ${ref.cell!.name}, or change the part's pins.`);
  if (bare.length) notes.push(`${ref.cell!.name}'s layout has no copper on the net of ${ref.part}'s pin${bare.length === 1 ? "" : "s"} ${bare.join(", ")}: bring its own layout up to date with its schematic.`);
  const loose = [...inside].filter((n) => /^\/?(GND|VSS|0)$/i.test(n) && !nets[n]);
  if (loose.length) notes.push(`${loose.join(", ")} inside ${ref.part} is on none of its connected pins, so it isn't this board's ground: it is ${loose.map((n) => `${ref.part}/${n.replace(/^\//, "")}`).join(", ")}.`);
  return { pins, nets, notes };
}

interface Read {
  copy?: BlockCopy;
  technology?: Technology;
  why?: string;
  notes: string[];
}
const reads = new Map<string, { stamp: string; project: Project | undefined; read: Read }>();
const stampOf = (dir: string) => [LAYOUT_JSONL, "layout.json", "technology.json", LAYOUT_FILLS_CACHE].map((f) => {
  const p = join(dir, f);
  if (!existsSync(p)) return "-";
  const s = statSync(p);
  return `${s.mtimeMs}:${s.size}`;
}).join("|");

/** A cell's layout as it is on disk, copied for placing; kept while its files and its schematic stay the same. */
export function cellLayout(c: OtherCell, cells: OtherCells): Read {
  const dir = layoutDirOf(c.dir), known = reads.get(dir);
  if (known && known.stamp === stampOf(dir) && known.project === c.project) return known.read;
  const read = readCell(c, dir, cells);
  // Stamped after reading, which may have filled a pour and kept it.
  reads.set(dir, { stamp: stampOf(dir), project: c.project, read });
  return read;
}
function readCell(c: OtherCell, dir: string, cells: OtherCells): Read {
  try {
    if (!hasLayout(dir)) return { why: `${c.name} has no layout of its own yet: open it and lay it out first`, notes: [] };
    const r = readLayoutView(dir, { source: defaultCellSource(dir, (id) => cells.footprint(id)) });
    if (!r.db) return { why: `${c.name} has no layout of its own yet: open it and lay it out first`, notes: [] };
    if (r.missing.length) return { why: `${c.name}'s layout names footprints that aren't here (${r.missing.join(", ")}): it would be placed without them`, notes: [] };
    const { bad, unsure, placed } = pourProblems(r.db, r.pours);
    if (bad.length) return { why: `${c.name}'s pours aren't as they should be, and are copied as they are: open it and refill them (Shift+B). ${bad.join(" ")}`, notes: [] };
    if (placed.length) return { why: `${c.name} holds a cell whose pours are old, and is copied as it is. In ${c.name}: ${placed.join(" ")}`, notes: [] };
    // Its parts' MPN, LCSC and the like are in its schematic: they go with them, for this board's parts list.
    return { copy: blockCopy(withSchematicFields(r.db, c.project), c.name), technology: r.db.technology, notes: [r.flips, ...unsure].some(Boolean) ? [`In ${c.name}: ${[r.flips, ...unsure].filter(Boolean).join(" ")}`] : [] };
  } catch (e) {
    return { why: (e as Error).message, notes: [] };
  }
}

export const NO_PART = "the schematic has no such part any more";
/** Why a block's part isn't among the cells: it is gone, or it is there and names a cell that isn't (renamed, deleted). */
export function goneWhy(project: Project, part: string, name: string): string {
  for (const d of Object.values(project.sheets)) for (const s of d.symbols) {
    if (![s.fields["Reference"], ...s.annotations.map((a) => a.reference)].includes(part)) continue;
    const design = s.fields["Design"]?.trim();
    return design ? `its Design field names ${design}, and no cell here is called that (renamed or deleted)` : `the part doesn't say any more that it is ${name}: its Design field is empty`;
  }
  return NO_PART;
}

/** Why a cell's layout can't go into the open cell's, although it could go elsewhere: the open cell's own layout is in it. */
function holdsSelf(copy: BlockCopy, cells: OtherCells, name: string): string | undefined {
  const own = cells.self ? blocksIn(copy.cells, copy.cell).find((b) => cells.idNow(b.block.from) === cells.self) : undefined;
  return own ? `${name}'s layout holds this cell's own (as ${own.at} in it): a cell can't be inside itself` : undefined;
}

/**
 * The cells' layouts inside a copy that have changed since the cell that holds them took them, in words: they are brought
 * up to date there first, level by level, never past the cell in between (its own check was for what it holds).
 */
function oldInside(copy: BlockCopy, name: string, cells: OtherCells): string | undefined {
  const old = new Map<string, string>();
  for (const b of blocksIn(copy.cells, copy.cell)) {
    const c = cells.find({ design: b.block.from });
    if (!c || typeof c === "string") continue;
    const r = cellLayout(c, cells);
    if (r.copy && r.copy.hash !== b.block.hash) old.set(b.at, `${b.at} (${b.block.name})`);
  }
  // Only the innermost: what holds it changes with it.
  const at = [...old.keys()].filter((k) => ![...old.keys()].some((x) => x.startsWith(`${k}/`)));
  if (!at.length) return undefined;
  return `inside ${name}, ${at.map((k) => old.get(k)).join(", ")} ${at.length === 1 ? "has" : "have"} changed since: open the cell it is placed in and update it there, then ${at.some((k) => k.includes("/")) ? "each cell above it, then " : ""}here`;
}

/** Every part that is a cell, and how it stands on the board. */
export function cellLayoutParts(db: Layout | null, project: Project | undefined, netlist: () => NetlistResult, cells: OtherCells): CellLayoutPart[] {
  if (!project) return [];
  const top = db ? topCell(db) : undefined;
  const refs = cellParts(project, cells);
  const out: CellLayoutPart[] = [];
  for (const ref of refs) {
    const i = top?.instances.find((x) => x.name === ref.part);
    // Placed as a footprint: a module bought as one part.
    if (i && !i.block) continue;
    const name = ref.cell?.name ?? i?.block?.name ?? ref.part;
    if (!ref.cell) {
      out.push({ part: ref.part, cell: name, state: i ? "unknown" : "cannot", why: ref.why! });
      continue;
    }
    const r = cellLayout(ref.cell, cells);
    if (!i) {
      const no = r.why ?? holdsSelf(r.copy!, cells, name) ?? (db ? blockFits(db.technology, r.technology!, name) : undefined);
      out.push({ part: ref.part, cell: name, state: no ? "cannot" : "not placed", ...(no ? { why: no } : {}) });
    } else if (cells.idNow(i.block!.from) !== ref.cell.id) out.push({ part: ref.part, cell: name, state: "old", why: `it is ${i.block!.name}'s layout, and the part is ${name} now` });
    else if (r.why) out.push({ part: ref.part, cell: name, state: "unknown", why: r.why });
    else if (r.copy!.hash !== i.block!.hash) out.push({ part: ref.part, cell: name, state: "old", why: `${name}'s layout has changed since it was placed` });
    else {
      let why: string | undefined;
      try {
        const n = blockNets(ref, new Set(cellNets(flatCell(db!, i.cell))), netlist());
        if (!sameNets(n, i.block!)) why = "the schematic connects its pins differently now";
      } catch (e) {
        why = (e as Error).message;
      }
      const inside = why ? undefined : oldInside(r.copy!, name, cells);
      out.push({ part: ref.part, cell: name, state: why || inside ? "old" : "current", ...(why || inside ? { why: (why ?? inside)! } : {}), ...(inside ? { inside: true } : {}) });
    }
  }
  for (const b of db ? blocksOf(db) : []) if (!refs.some((r) => r.part === b.name)) out.push({ part: b.name, cell: b.block!.name, state: "old", why: goneWhy(project, b.name, b.block!.name) });
  return out;
}
const flat = (o: Record<string, string>) => JSON.stringify(Object.entries(o).sort(([a], [b]) => (a < b ? -1 : 1)));
export const sameNets = (a: { pins: Record<string, string>; nets: Record<string, string> }, b: { pins: Record<string, string>; nets: Record<string, string> }) => flat(a.pins) === flat(b.pins) && flat(a.nets) === flat(b.nets);

/** What to say when a placed one isn't what its original holds any more; undefined when all are. */
export function cellLayoutsText(parts: readonly CellLayoutPart[]): string | undefined {
  const off = parts.filter((p) => p.state === "old" || p.state === "unknown");
  if (!off.length) return undefined;
  return `Out of date: ${off.map((p) => `${p.part} (${p.cell}: ${p.state === "unknown" ? "can't be compared with its original, " : ""}${p.why})`).join("; ")}. Update the layouts of cells (in the layout window's commands; place_cell_layout with update in the chat).`;
}

/**
 * The symbols of each designator, one per unit, as KiCad's paths name them: the page's path, then the symbol's id (a page
 * copied as a file has the same ids). One that two designators have even so names neither, and isn't here.
 */
export function symbolIds(project: Pick<Project, "sheets">): Map<string, string[]> {
  const ids = new Map<string, string[]>();
  for (const [id, refs] of idRefs(project)) if (refs.size === 1) for (const r of refs) ids.set(r, [...(ids.get(r) ?? []), id]);
  return ids;
}
/** Those that more than one designator has. */
export const sharedIds = (project: Pick<Project, "sheets">): Set<string> => new Set([...idRefs(project)].flatMap(([id, refs]) => (refs.size > 1 ? [id] : [])));
function idRefs(project: Pick<Project, "sheets">): Map<string, Set<string>> {
  const of = new Map<string, Set<string>>();
  for (const [file, d] of Object.entries(project.sheets)) for (const s of d.symbols) {
    for (const { path, reference } of s.annotations.length ? s.annotations : [{ path: file, reference: s.fields["Reference"] ?? "" }]) {
      if (!reference) continue;
      const id = `${path}/${s.uuid}`;
      of.set(id, (of.get(id) ?? new Set()).add(reference));
    }
  }
  return of;
}
const partIds = (project: Project, names: readonly string[]): Record<string, string[]> => {
  const ids = symbolIds(project);
  return Object.fromEntries(names.flatMap((n) => (ids.has(n) ? [[n, ids.get(n)!]] : [])));
};

/** The ops that put `ref`'s layout on the board, or bring the one there up to date (`now`), and what to say about it. */
export function blockOps(db: Layout, ref: CellPartRef, netlist: NetlistResult, cells: OtherCells, now?: Instance, added: Cell[] = []): { ops: PlaceOp[]; instance: Instance; notes: string[]; cells: Cell[]; parts: number } {
  if (!ref.cell) throw new Error(`${ref.part}: ${ref.why}`);
  const r = cellLayout(ref.cell, cells);
  if (r.why) throw new Error(r.why);
  const no = holdsSelf(r.copy!, cells, ref.cell.name) ?? blockFits(db.technology, r.technology!, ref.cell.name);
  if (no) throw new Error(no);
  const copy = r.copy!;
  const net = blockNets(ref, new Set(copy.nets), netlist);
  const { add, cell } = blockCells({ ...db, cells: [...db.cells, ...added] }, copy);
  const instance: Instance = {
    ...(now ?? { name: ref.part, at: { x: 0, y: 0 }, rotation: 0, mirror: false, mag: 1 }),
    cell,
    block: { from: ref.cell.id, name: ref.cell.name, hash: copy.hash, pins: net.pins, nets: net.nets, ...(ref.cell.project ? { parts: partIds(ref.cell.project, copy.cell.instances.map((i) => i.name)) } : {}) },
  };
  const top = topCell(db).name;
  const ops: PlaceOp[] = [
    ...add.map((c): PlaceOp => ({ op: "command", command: { op: "add_cell", cell: c } })),
    { op: "command", command: now ? { op: "set_instance", cell: top, name: now.name, instance } : { op: "place_instance", cell: top, instance } },
  ];
  return { ops, instance, notes: [...copy.notes, ...r.notes, ...net.notes], cells: add, parts: copy.parts };
}
