/**
 * Which parts of a board are fitted, and who says so (batch 49 item 10): the open cell's schematic (as a config builds it),
 * and for a cell's layout placed on it (D0541) that cell's own schematic as it is now, to any depth, whether or not the
 * placed layout was updated since. A mark kept in the board itself counts only where no schematic has the part.
 */
import { type Cell, expandBlocks, type Instance, type JlcFitting, type Layout, topCell } from "@zhinu/board";
import type { Project } from "@zhinu/core";
import { unfittedIn } from "./fab-package.ts";
import { cellParts, type OtherCell, type OtherCells, sharedIds, symbolIds } from "./layout-blocks.ts";

type Symbols = Pick<Project, "sheets">;
const refsOf = (s: Project["sheets"][string]["symbols"][number]): string[] => [...new Set([s.fields["Reference"] ?? "", ...s.annotations.map((a) => a.reference)])].filter(Boolean);
const symbolsOf = (p: Symbols) => Object.values(p.sheets).flatMap((d) => d.symbols);

export interface Fittings {
  /** By designator on the board ("R1", "A1/R1"); a part no schematic has isn't in it. */
  of: Map<string, JlcFitting>;
  /** Placed cells whose schematic isn't there or can't be read: their parts are as marked when they were placed. */
  unread: string[];
  /** Parts in placed cells that may be another part in the schematic now: as marked when they were placed. */
  unsure: { part: string; marked: boolean }[];
}

/** The open schematic's own parts. `config`: what a config leaves out: not fitted, or taken off the schematic. */
export function schematicFittings(project: Symbols | undefined, config: { notFitted?: readonly string[] | undefined; dropped?: ReadonlySet<string> | undefined } = {}): Map<string, JlcFitting> {
  const of = new Map<string, JlcFitting>(), out = new Set(config.notFitted ?? []);
  if (project) {
    const marked = unfittedIn(project);
    for (const s of symbolsOf(project)) {
      // A config that names one of a part's designators leaves the whole part out (core applyRow).
      const refs = refsOf(s), byConfig = refs.some((r) => out.has(r));
      for (const r of refs) if (of.get(r) !== "config") of.set(r, byConfig ? "config" : marked.has(r) ? "marked" : "fitted");
    }
  }
  for (const r of config.dropped ?? []) of.set(r, "config");
  return of;
}

const LOOKS = ["Footprint", "MPN", "LCSC"] as const;
/** The same value, and no footprint, MPN or LCSC number that differs where both have one. */
const alike = (placed: Instance, now: Record<string, string>): boolean =>
  (placed.pcb?.value ?? "") === (now["Value"] ?? "") && LOOKS.every((k) => !placed.pcb?.fields?.[k]?.trim() || !now[k]?.trim() || placed.pcb.fields[k] === now[k]);

/**
 * What a placed cell's schematic says now of the parts in the copy, by their designators there. A part is known by its
 * symbol (`block.parts`), whatever its designator is now. Without that (placed before it was kept, or two parts have the
 * same) it is the part of its designator when that looks the same and no part that isn't in the copy does too. Undefined: it
 * can't be told. With nothing changed since it was placed, always as it was then.
 */
function placedFittings(block: NonNullable<Instance["block"]>, parts: readonly Instance[], inner: OtherCell & { project: Project }, cells: OtherCells): Map<string, JlcFitting | undefined> {
  const now = schematicFittings(inner.project), refOf = new Map([...symbolIds(inner.project)].flatMap(([r, ids]) => ids.map((id) => [id, r] as const)));
  const fields = new Map(symbolsOf(inner.project).flatMap((s) => refsOf(s).map((r) => [r, s.fields] as const)));
  const shared = sharedIds(inner.project);
  const names = new Set(parts.map((i) => i.name)), added = [...fields.keys()].filter((r) => !names.has(r) && !r.startsWith("#"));
  let cellOf: Map<string, string | undefined> | undefined;
  const same = (i: Instance, ref: string): boolean => {
    if (!i.block) return alike(i, fields.get(ref)!);
    cellOf ??= new Map(cellParts(inner.project, cells).map((p) => [p.part, p.cell?.id]));
    return cellOf.get(ref) === cells.idNow(i.block.from);
  };
  const out = new Map<string, JlcFitting | undefined>();
  for (const i of parts) {
    // Any unit's symbol will do, while they are all still one part.
    const ids = block.parts?.[i.name] ?? [], refs = new Set(ids.flatMap((id) => refOf.get(id) ?? []));
    if (refs.size === 1) {
      out.set(i.name, now.get([...refs][0]!)!);
      continue;
    }
    // None kept, or one that several parts have now.
    const nameless = !ids.length || refs.size > 1 || ids.some((id) => shared.has(id));
    const own = fields.has(i.name), others = added.filter((r) => same(i, r));
    if (nameless && own && !others.length && same(i, i.name)) {
      out.set(i.name, now.get(i.name)!);
      continue;
    }
    // Any of these could be it: only when one says otherwise than the copy does it matter which.
    const was: JlcFitting = (i.block ? i.block.dnp : i.pcb?.dnp) ? "marked" : "fitted";
    out.set(i.name, [...(own ? [i.name] : []), ...others].some((r) => now.get(r) !== was) ? undefined : was);
  }
  return out;
}

/** Every part of a layout, those in the cells placed on it too. */
export function fittingsOf(db: Layout, project: Project | undefined, cells: OtherCells | undefined, config: Parameters<typeof schematicFittings>[1] = {}): Fittings {
  const of = schematicFittings(project, config), unread: string[] = [], unsure: Fittings["unsure"] = [];
  const byName = new Map(db.cells.map((c) => [c.name, c]));
  const walk = (cell: Cell | undefined, path: string, within: ReadonlySet<string>) => {
    for (const b of cells ? (cell?.instances ?? []) : []) {
      if (!b.block || within.has(b.cell)) continue;
      // Only the cell it was placed from: another that its part names now has other parts.
      const at = `${path}${b.name}`, found = cells!.find({ design: b.block.from }), copy = byName.get(b.cell);
      const inner = found && typeof found === "object" && found.project ? { ...found, project: found.project } : undefined;
      if (!inner) unread.push(at);
      const says = inner && placedFittings(b.block, copy?.instances ?? [], inner, cells!);
      for (const i of copy?.instances ?? []) {
        const name = `${at}/${i.name}`, was: JlcFitting = (i.block ? i.block.dnp : i.pcb?.dnp) ? "marked" : "fitted", now = says?.get(i.name);
        of.set(name, now ?? was);
        if (says && !now) unsure.push({ part: name, marked: was === "marked" });
      }
      walk(copy, `${at}/`, new Set([...within, b.cell]));
    }
  };
  walk(topCell(db), "", new Set());
  // Marked in the board, and its schematic says it is fitted: the schematic decides, and it is said.
  for (const i of topCell(expandBlocks(db)).instances) if (i.pcb?.dnp && of.get(i.name) === "fitted") of.set(i.name, "board");
  return { of, unread, unsure };
}

/** What couldn't be told, in words; undefined when all is known. */
export function fittingsText({ unread, unsure }: Pick<Fittings, "unread" | "unsure">): string | undefined {
  const list = (marked: boolean) => unsure.filter((u) => u.marked === marked).map((u) => u.part).join(", ");
  const kept = [...(list(true) ? [`${list(true)} marked "do not populate"`] : []), ...(list(false) ? [`${list(false)} fitted`] : [])];
  return [
    ...(unread.length ? [`The schematic behind ${unread.join(", ")} isn't there or can't be read, so which of ${unread.length === 1 ? "its" : "their"} parts are marked "do not populate" is as it was when ${unread.length === 1 ? "it was" : "they were"} placed.`] : []),
    ...(kept.length ? [`Parts in placed cells changed in their schematics, and which is which can't be told. Taken as they were when placed: ${kept.join("; ")}. Update the layouts of cells${unsure.some((u) => u.part.split("/").length > 2) ? ", a cell inside another in that one first" : ""}, then write the files again.`] : []),
  ].join(" ") || undefined;
}
