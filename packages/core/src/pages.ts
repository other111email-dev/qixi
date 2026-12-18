/**
 * Multi-page cells (D0461, D0452 §1 "Page"). A cell's schematic view has one or more pages. The
 * first page is the sheet file that sheet boxes and symbols with a schematic behind them (D0166)
 * point at; every extra page is a sheet file of its own with `pageOf` naming the first page's file
 * and `page` its number (2, 3, …). Nothing points at an extra page directly: it comes with its cell.
 *
 * Connectivity (connectivity.ts): each page of each instance of the cell is a sheet instance of its
 * own (so points on two pages never touch), at `<cell instance path>/<pageSegment(page)>`; local and
 * hierarchical labels (and local power symbols) are keyed by the *cell* instance's path, so the same
 * name on two pages of one instance is one net, and two instances of the cell stay separate (like
 * Altium's flat sheets inside one sheet symbol, Virtuoso's multi-sheet views). A hierarchical label
 * (a pin) on any page is a pin of the cell. Net names don't show pages: "/Power/VREG" on every page.
 *
 * KiCad has no pages inside one sheet, so a KiCad export adapts (`adaptPages`, D0166: Zhinü's model
 * leads): each extra page becomes a KiCad sub-sheet placed on the cell's first page, joined to it by
 * hierarchical labels and sheet pins, which KiCad scopes per instance.
 */
import type { Label, Point, Project, SheetDoc, SheetRef } from "./model.ts";
import { derivedUuid, placedLibPins } from "./symbol-views.ts";

/** The pages of the cell whose first page is `file`, in order (just that file when it has no extra pages, or is itself an extra page). */
export function cellPages(project: Pick<Project, "sheets">, file: string): SheetDoc[] {
  const first = project.sheets[file];
  if (!first) return [];
  if (first.pageOf) return [first];
  const extra = Object.values(project.sheets)
    .filter((d) => d.pageOf === file && d.file !== file)
    .sort((a, b) => (a.page ?? 2) - (b.page ?? 2) || a.file.localeCompare(b.file));
  return [first, ...extra];
}

/** The first page's file of the cell a sheet file belongs to (itself for a first page). */
export const firstPageOf = (project: Pick<Project, "sheets">, file: string): string => {
  const p = project.sheets[file]?.pageOf;
  return p && project.sheets[p] && !project.sheets[p]!.pageOf ? p : file;
};

/** The path segment of an extra page under its cell's instance (stable, uuid-shaped; also the KiCad sheet box uuid on export). */
export const pageSegment = (page: Pick<SheetDoc, "uuid">): string => derivedUuid(`${page.uuid}/page`);

/** A page's number in its cell: 1 for a first page. */
export const pageNumber = (doc: Pick<SheetDoc, "pageOf" | "page">): number => (doc.pageOf ? (doc.page ?? 2) : 1);

/** Whether a page has nothing on it (only empty pages can be removed). */
export const pageIsEmpty = (d: SheetDoc): boolean =>
  !d.symbols.length && !d.wires.length && !d.labels.length && !d.sheets.length && !d.junctions.length && !d.noConnects.length && !(d.buses ?? []).length && !(d.busEntries ?? []).length && !(d.notes ?? []).length;

const G = 2.54;
const r4 = (v: number) => Math.round(v * 1e4) / 1e4;
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The names on a page that can join pages: local and hierarchical labels, local power symbols (their Value). */
function joiningNames(doc: SheetDoc): Set<string> {
  const out = new Set<string>();
  for (const l of doc.labels) if (l.kind !== "global") out.add(l.text);
  for (const s of doc.symbols) if (doc.libSymbols[s.libId]?.power === "local") out.add(s.fields["Value"] ?? "");
  out.delete("");
  return out;
}

/** What `adaptPages` did to one multi-page cell. */
export interface PageChange {
  /** The cell's first page file. */
  file: string;
  pages: number;
  /** The names that join pages (become hierarchical labels and sheet pins in KiCad). */
  joined: string[];
  message: string;
}

/**
 * The project as KiCad can take it: no multi-page cells. Each extra page becomes a KiCad sub-sheet
 * placed on its cell's first page (to the right of the paper, page 2 at the top), with a sheet pin
 * per name that joins it to the other pages and per pin of the cell on it. On the extra page, local
 * labels whose name is on another page of the cell become hierarchical labels (a local power symbol
 * whose name is gets a hierarchical label on its pin); on the first page, a label at each sheet pin
 * (hierarchical when the name is a pin of the cell, else local) joins it there.
 *
 * Why hierarchical labels, not global ones: KiCad 9.0.8 joins global labels by name across the
 * whole schematic (eeschema/connection_graph.cpp, CONNECTION_GRAPH::buildConnectionGraph collects
 * every global label's driver name into m_net_name_to_subgraphs_map regardless of sheet, and
 * CONNECTION_GRAPH::propagateToNeighbors merges subgraphs with the same global name), while a
 * hierarchical label only reaches the sheet pin of the same name on its parent's copy
 * (CONNECTION_GRAPH::propagateToNeighbors, the SCH_HIER_LABEL / SCH_SHEET_PIN visiting through
 * SCH_SHEET_PATH). A cell file shared by two instances can't carry a different global name per
 * instance, so global labels would join the two instances' nets; sheet pins keep them apart.
 * The sub-sheet's path is the page's own instance path, so designators stay as they are.
 * The design itself doesn't change (a copy is returned).
 */
export function adaptPages(project: Project): { project: Project; changes: PageChange[] } {
  const firsts = Object.values(project.sheets).filter((d) => !d.pageOf && cellPages(project, d.file).length > 1);
  if (!firsts.length) {
    // Stray extra pages (their first page is gone) are left as plain sheets.
    if (!Object.values(project.sheets).some((d) => d.pageOf)) return { project, changes: [] };
  }
  const p = clone(project);
  const changes: PageChange[] = [];
  for (const f of firsts) {
    const pages = cellPages(p, f.file);
    const first = pages[0]!;
    const named = pages.map(joiningNames);
    const count = new Map<string, number>();
    for (const s of named) for (const n of s) count.set(n, (count.get(n) ?? 0) + 1);
    const pinNames = new Set(pages.flatMap((d) => d.labels.filter((l) => l.kind === "hierarchical").map((l) => l.text)));
    const cross = new Set([...count].filter(([, c]) => c > 1).map(([n]) => n));
    const x = r4(Math.ceil((first.paper.x + 4 * G) / G) * G);
    let y = r4(4 * G);
    const taken = new Set(first.sheets.map((s) => s.name));
    pages.slice(1).forEach((page, i) => {
      const k = i + 2;
      const onPage = [...new Set([...[...named[i + 1]!].filter((n) => cross.has(n)), ...page.labels.filter((l) => l.kind === "hierarchical").map((l) => l.text)])].sort();
      // On the page: names shared with another page become hierarchical labels.
      for (const l of page.labels) if (l.kind === "local" && cross.has(l.text)) Object.assign(l, { kind: "hierarchical", shape: "passive" } satisfies Partial<Label>);
      for (const s of page.symbols) {
        const lib = page.libSymbols[s.libId];
        const v = s.fields["Value"] ?? "";
        if (lib?.power !== "local" || !cross.has(v)) continue;
        for (const q of placedLibPins(lib, s)) page.labels.push({ uuid: derivedUuid(`${s.uuid}/page-join/${q.pin.number}`), kind: "hierarchical", text: v, at: { ...q.at }, angle: 0, size: 1.27, shape: "passive" });
      }
      // On the first page: a sub-sheet box for the page, a label at each of its pins.
      let name = page.pageName ? `Page ${k} ${page.pageName}` : `Page ${k}`;
      for (let n = 2; taken.has(name); n++) name = `Page ${k} (${n})`;
      taken.add(name);
      const h = r4(Math.max(4, onPage.length + 1) * G);
      const at: Point = { x, y };
      const pins: SheetRef["pins"] = onPage.map((n, j) => ({ name: n, at: { x, y: r4(y + (j + 1) * G) }, angle: 180, shape: "passive" }));
      first.sheets.push({ uuid: pageSegment(page), name, file: page.file, pins, at, size: { x: r4(12 * G), y: h } });
      for (const q of pins) first.labels.push({ uuid: derivedUuid(`${page.uuid}/page-pin/${q.name}`), kind: pinNames.has(q.name) ? "hierarchical" : "local", text: q.name, at: { ...q.at }, angle: 180, size: 1.27, ...(pinNames.has(q.name) ? { shape: "passive" } : {}) });
      y = r4(y + h + 3 * G);
      delete page.pageOf;
      delete page.page;
    });
    const joined = [...cross].sort();
    changes.push({
      file: f.file,
      pages: pages.length,
      joined,
      message: `${f.file} has ${pages.length} pages; KiCad has no pages inside one sheet, so pages 2–${pages.length} (${pages.slice(1).map((d) => d.file).join(", ")}) became KiCad sub-sheets placed on ${f.file}, right of the paper. They join page 1 through hierarchical labels and sheet pins${joined.length ? ` (${joined.join(", ")})` : ""}, which KiCad keeps separate per instance, unlike global labels that would join every instance's nets. Zhinü's labels that join pages are hierarchical labels on pages 2–${pages.length} in KiCad, and nets only on a later page get the page in their KiCad name (/…/Page 2/…).`,
    });
  }
  for (const d of Object.values(p.sheets)) if (d.pageOf) (delete d.pageOf, delete d.page);
  return { project: p, changes };
}

/**
 * Designators for sub-sheet boxes (D0452 "A1, A2 for boards and other assemblies", D0469): the next free A<n> on a
 * sheet, skipping the A designators its parts and other boxes already use (a system's placed boards are A1… too).
 */
export function nextSheetRef(doc: Pick<SheetDoc, "sheets" | "symbols">): string {
  const used = new Set<string>([...doc.sheets.map((s) => s.ref ?? ""), ...doc.symbols.flatMap((s) => s.annotations.map((a) => a.reference))]);
  for (let n = 1; ; n++) if (!used.has(`A${n}`)) return `A${n}`;
}

/** Proposes a designator for each sheet box of `doc` that has none, in reading order (top to bottom, left to right). Returns "A1 Power"… for the report. */
export function proposeSheetRefs(doc: Pick<SheetDoc, "sheets" | "symbols">): string[] {
  const out: string[] = [];
  const order = doc.sheets.filter((s) => !s.ref).sort((a, b) => a.at.y - b.at.y || a.at.x - b.at.x);
  for (const s of order) {
    s.ref = nextSheetRef(doc);
    out.push(`${s.ref} ${s.name}`);
  }
  return out;
}
