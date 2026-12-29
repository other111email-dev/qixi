/**
 * Niulang's workspace rows (batch 25 L9, Niulang 0218): the person's cells, in the shared tree Zhinü's workspace uses
 * (@qixi/workbench `ItemsTree`). Pure, so it is unit-tested without a browser.
 *
 * Which cells (batch 30 e3, Niulang 0228, amending 0218's "the open cell's project, else every cell"): the person's
 * (`prefs.workspace.cells`, the same list as in Zhinü since Qixi Q0084), recent first, and the open cell; one Niulang
 * can't show (a schematic alone) is listed too and opens in Zhinü; never every cell. Library cells are cells like any (Niulang 0229, batch 33 n4).
 *
 * Under a cell, since batch 34 w1 (Qixi Q0029, mockup workspace-tree-batch-34.html revision 2): only its views, the same
 * rows and order as Zhinü's (@qixi/workbench `cellViewRows`: Schematic, Symbol, Layout, BOM & configs, Datasheet,
 * Models, 3D, Assembly, Drawing), Zhinü's marked "in Zhinü", no children, then Add a view…. Ben, 2026-12-12: "for
 * niulang workspace, should we show sketches under 3d? or just have that 3d, and when they click and open 3d window they
 * can see feature tree with the sketches etc / workspace becomes just quick way to open up windows for each view". So no
 * Sketches, Drawings, Measurements groups (the 3D window's feature pane has them), no parts nested under an assembly (its
 * assembly window shows them), and no Whiteboards anywhere, nor the Knowledge base section (Ben: "might as well remove
 * whiteboards from workspace tree too"; their ink moves in t8, Files reads them till then). Rows show the name only;
 * the kind, where it comes from and the path are the row's hint (D0452 §3).
 */
import { type CellView, type CellViewKey, cellViewRows, KNOWLEDGE_ROW, listedViews, type TreeRow, viewOfRowKey, withBom } from "@qixi/workbench";
import type { Methods } from "@niulang/core";
import { cellIcon } from "./icons.tsx";

type ItemRow = Methods["items.list"]["result"][number];
/** A row's last key says what it is: a cell (its id), a view (`view:<key>`), Add a view…, or Add a cell…. */
/** Add a cell… under the cells (batch 26 d14, M1 §3). */
export const ADD_CELL = "+cell";
/** A row of a name that is no cell here: it opens in Zhinü. */
export const ELSEWHERE = "zhinu:";

const KIND: Record<ItemRow["cellKind"], string> = { assembly: "Assembly", mechanical: "Part", board: "Board", system: "System", cable: "Cable", software: "Software" };
/** What the row is, on hover: "Assembly · Scissors project / Scissors", "Part · library: Fasteners / M3 screw" (D0452 §3). */
export function cellHint(i: ItemRow, path: string[] = []): string {
  const from = i.project ? i.project.title : i.dir.startsWith("libraries/") ? `library: ${i.dir.split("/")[1]}` : undefined;
  return `${KIND[i.cellKind]} · ${[from, ...path, i.title].filter(Boolean).join(" / ")}`;
}

export interface WorkspaceInput {
  items: ItemRow[];
  /** The person's Workspace cells (`prefs.workspace.cells`), in the order to list them (recent first). */
  mine?: readonly string[] | undefined;
  /** × on a listed cell: take it off the Workspace (it stays in the knowledge base). */
  onRemove?: ((id: string) => void) | undefined;
  /** The open cell. */
  open?: string | undefined;
  /** Cells that just appeared (an agent, the CLI, Niulang D0052): marked "new". */
  fresh?: string[];
  /** The filter box: rows whose name matches, with the way down to them. */
  filter?: string;
  /** Add a view… (Q0029): the views Niulang can start on a cell that hasn't got them (none: no such row). */
  addable?: (i: ItemRow) => CellViewKey[];
  /** Add a view…'s choice was picked: start that view on that cell. */
  onAddView?: (cell: string, view: CellViewKey) => void;
  /** Cells known to be sheet metal (their features were read: items.list doesn't say), drawn 🥫 (d10). */
  sheetMetal?: ReadonlySet<string>;
}

/** Niulang can open it: not a board with no body to show (a Zhinü schematic, items.list's `noBody`), unless it is on a breadboard or was given a 3D of its own (Qixi Q0089). */
export const opensHere = (i: ItemRow): boolean => !i.noBody || onBreadboard(i) || !!i.views?.includes("3d");
/** Its assembly has a breadboard (Niulang 0257): its schematic, built. */
export const onBreadboard = (i: Pick<ItemRow, "views"> | undefined): boolean => !!i?.views?.includes("breadboard");
/** …and nothing placed by hand: opening its Assembly shows the breadboard. */
export const onlyBreadboard = (i: Pick<ItemRow, "views"> | undefined): boolean => onBreadboard(i) && !i!.views!.includes("assembly");

/**
 * The cells the workspace lists (Niulang 0228): the person's, in the order given, then the open cell when it isn't one
 * of them. One that only Zhinü opens is a row as well (Qixi Q0084: one list, the same in both apps). Never every cell:
 * with nothing kept and nothing open, none.
 */
export function workspaceCells(items: ItemRow[], open: string | undefined, mine: readonly string[] = []): ItemRow[] {
  const byId = new Map(items.map((i) => [i.id, i]));
  return [...new Set([...mine, ...(open ? [open] : [])])].map((id) => byId.get(id)).filter((i): i is ItemRow => !!i);
}

/** A Niulang cell's views (its `views/` folders, session API 42), with the words its rows show. */
export function niulangViews(i: ItemRow): CellView[] {
  const views = i.views ?? [];
  return listedViews(i.dir.startsWith("libraries/") ? views : withBom(views)).map((key) => ({ key }));
}

export function workspaceRows(w: WorkspaceInput): TreeRow[] {
  const cells = workspaceCells(w.items, w.open, w.mine);
  // Kept, and no cell of the knowledge base: a KiCad file looked at in Zhinü and not saved yet (`demo/ecc83`), or one deleted.
  const known = new Set(w.items.map((i) => i.id)), files = w.items.length ? (w.mine ?? []).filter((id) => !known.has(id) && id.includes("/")) : [];
  const kept = new Set(w.mine ?? []);
  const fresh = new Set(w.fresh ?? []);
  const q = (w.filter ?? "").trim().toLowerCase();
  // Every listed cell is a row of its own, in the Workspace's order (recent first, as given), with its views under it.
  const rows: TreeRow[] = cells.map((i) => {
    const adds = (w.onAddView ? w.addable?.(i) ?? [] : []).map((key) => ({ key, run: () => w.onAddView!(i.id, key) }));
    const children = cellViewRows("niulang", i.title, niulangViews(i), adds);
    return {
      key: i.id,
      label: i.title,
      icon: cellIcon(i.cellKind, { dir: i.dir, sheetMetal: !!w.sheetMetal?.has(i.id) }),
      hint: cellHint(i),
      top: true,
      ...(fresh.has(i.id) ? { badge: "new", tone: "good" as const } : {}),
      ...(kept.has(i.id) && w.onRemove ? { remove: { label: `Remove ${i.title} from the Workspace (it stays in the knowledge base)`, run: () => w.onRemove!(i.id) } } : {}),
      ...(children.length ? { children } : {}),
    };
  });
  for (const id of files) rows.push({
    key: `${ELSEWHERE}${id}`, label: id.split("/").pop()!, top: true, hint: `${id} · click to open it in the main window`,
    ...(w.onRemove ? { remove: { label: `Remove ${id} from the Workspace`, run: () => w.onRemove!(id) } } : {}),
  });
  rows.push({ key: ADD_CELL, label: "Add a cell…", link: true });
  return q ? filterRows(rows, q) : rows;
}

/** Rows whose name has `q`, with the rows above them (unfolded), and headers dropped. */
export function filterRows(rows: TreeRow[], q: string): TreeRow[] {
  const out: TreeRow[] = [];
  for (const r of rows) {
    if (r.header || r.link) continue;
    const kids = filterRows(r.children ?? [], q);
    if (r.label.toLowerCase().includes(q) || kids.length) out.push({ ...r, folded: false, ...(r.children ? { children: kids.length ? kids : r.label.toLowerCase().includes(q) ? r.children : [] } : {}) });
  }
  return out;
}

/** The path (of keys) to the open cell's first row, for the tree's mark. */
export function pathTo(rows: TreeRow[], id: string | undefined, above: string[] = []): string[] | undefined {
  if (!id) return undefined;
  for (const r of rows) {
    if (r.header) continue;
    const p = [...above, r.key];
    if (r.key === id) return p;
    const deeper = pathTo(r.children ?? [], id, p);
    if (deeper) return deeper;
  }
  return undefined;
}

/** What a path points at: a cell, one of its views, or Add a cell…. */
export type WorkspaceTarget =
  | { kind: "cell"; id: string }
  | { kind: "view"; cell: string; view: CellViewKey }
  /** The cell's 📖 Knowledge row (Qixi Q0043): its wiki. */
  | { kind: "knowledge"; cell: string }
  | { kind: "add-cell" };

export function targetOf(path: string[]): WorkspaceTarget | undefined {
  const id = path.at(-1);
  if (id === ADD_CELL) return { kind: "add-cell" };
  if (id === KNOWLEDGE_ROW && path.length >= 2) return { kind: "knowledge", cell: path.at(-2)! };
  const view = viewOfRowKey(id);
  const cell = path.at(-2);
  if (view && cell && path.length >= 2) return { kind: "view", cell, view };
  return id && !id.startsWith("view:") && id !== "add-view" && id !== KNOWLEDGE_ROW ? { kind: "cell", id } : undefined;
}
