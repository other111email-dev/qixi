/**
 * Items (D0298, D0299): the simple list beside Files, the same for a PCB, an IC and a chiplet
 * package. For the open design: Schematic · Board / Layout / Package layout · BOM · Interconnect ·
 * Datasheets · Simulations · Checks · Faults · Notes · Outputs, always in that order, then Other
 * designs. An entry with nothing behind it is left out. Dies are parts that are designs themselves
 * ("design ▸"). Since batch 23 item 4 (D0440) the windows that are one design's data open from here,
 * not from the top bar: Parts is called BOM (it opens the BOM table), Interconnect shows when the
 * design places boards or cables (the system add-on on), Faults after Checks with the faults add-on
 * on. Faults only shows what is kept (rows, how many are stale); nothing here generates them.
 *
 * Portable (D0019): the host says what it knows from disk (the layout's technology, the design
 * folder's files, the other designs); everything else comes from the project. The page draws the
 * result and an agent gets it in words (`itemsText`), so both see the same structure.
 */
import { bomRows } from "./bom.ts";
import { type SheetInstance, sheetInstances } from "./connectivity.ts";
import { PAGE_WALK_LIMIT, PageTree, pageRowLabel, pagesWord, pageTotal } from "./page-list.ts";
import { blockFields, systemBlocks } from "./system.ts";
import { runErc } from "./erc.ts";
import type { Project, SheetDoc, SymbolInstance } from "./model.ts";
import type { Anchor } from "./overlays.ts";
import { datasheetTarget } from "./workbench.ts";
import { whiteboards } from "./sketch.ts";
import { NETLIST_FILE } from "./netlist-file.ts";
import { parseSimPath } from "./sim-setup.ts";
import { CELL_SYMBOL_FILE, cellSymbolPins } from "./cell-symbol.ts";

/**
 * 2 (batch 14, D0337 / D0338): outputs open their own views (bom, netlist, fab, kicad), "Start a board…", DRC / LVS rows ("not run" until run).
 * 3 (batch 23 item 4, D0440): entries `interconnect` and `faults`, opens of the same names; the `parts` entry is labelled "BOM".
 * 4 (batch 25 c15, D0453): the Schematic entry's children follow the hierarchy (instances nested under the sheet that
 *   places them, placed boards and cables with their designators), rows may carry `hint` (the hover text) and `folded`;
 *   the Board entry is called Layout for a PCB too (c14, D0454).
 * 5 (batch 26 N4 / d4, D0469): page rows carry their number ("p 7 · fpga-power"), the top page is a row ("p 1 · top"),
 *   a multi-page cell's extra pages are rows under it, the Schematic entry's badge says how many pages ("33 pages"), and
 *   a deep design lists a bounded number of rows, then "N more pages: find them in the cell search".
 * 6 (batch 28 e11, D0495): the Layout entry's children: a Measurements group of the kept layout measurements, each
 *   row opening it in the layout view (`{ kind: "measurement", id }`), an agent's marked AI.
 * 7 (batch 32 g3, D0507): a `symbol` entry under Schematic: "Symbol" with its pin count, opening the symbol window
 *   (`{ kind: "symbol" }`), or "Make a symbol…" ("from N pins", `{ kind: "makeSymbol" }`) when the cell has none.
 * 8 (batch 34 w1, Qixi Q0029): `views`, the cell's view folders (`views/<name>/`), which the person's Workspace tree
 *   lists instead of the entries (views only: Schematic, Symbol, Layout, BOM & configs, Datasheet, Models, 3D, Assembly,
 *   Drawing); the entries stay for agents (cell_items) and for the windows' own badges.
 * The list is derived on each call, never stored, so there is nothing to migrate: a reader of 2 ignores the new keys.
 */
export const DESIGN_ITEMS_VERSION = 8;

/**
 * The layout view's technology (D0248): a PCB stackup, an IC process or a package substrate. Not a kind of cell (Qixi
 * Q0006, e9: one generalised cell, whose kind comes from its views); the answers' field keeps its name `kind`.
 */
export type LayoutTechnology = "pcb" | "ic" | "package";
/** @deprecated Q0006: the old name of `LayoutTechnology` (a cell has no kind of its own). */
export type CellKind = LayoutTechnology;
/** @deprecated D0472: the old name of `LayoutTechnology`. */
export type DesignKind = LayoutTechnology;
export const DESIGN_KIND_WORD: Record<LayoutTechnology, string> = { pcb: "PCB", ic: "IC", package: "package" };
/** The second entry's word follows the technology (batch 12 item 14); a PCB's is Layout too since c14 (D0454: "board" is the physical thing). */
export const LAYOUT_WORD: Record<LayoutTechnology, string> = { pcb: "Layout", ic: "Layout", package: "Package layout" };

/** `parts` is the BOM entry (its key kept from before it was renamed, D0440). */
export type ItemKey = "schematic" | "symbol" | "layout" | "parts" | "interconnect" | "datasheets" | "models" | "simulations" | "checks" | "faults" | "notes" | "whiteboards" | "outputs";
export const ITEM_ORDER: ItemKey[] = ["schematic", "symbol", "layout", "parts", "interconnect", "datasheets", "models", "simulations", "checks", "faults", "notes", "whiteboards", "outputs"];
export const ITEM_ICON: Record<ItemKey, string> = { schematic: "📄", symbol: "🔣", layout: "🖼️", parts: "🧩", interconnect: "🔌", datasheets: "📑", models: "🧪", simulations: "〰", checks: "✓", faults: "⚠", notes: "📝", whiteboards: "🖍", outputs: "📦" };
export const DESIGN_ICON: Record<LayoutTechnology, string> = { pcb: "⚡", ic: "◈", package: "⬚" };

/** What clicking a row opens. `path`s of files are in the design's folder ("exports/bom.csv"). */
export type ItemOpen =
  | { kind: "sheet"; path: string }
  | { kind: "board" }
  | { kind: "bom" }
  | { kind: "parts"; refs: string[] }
  | { kind: "design"; id: string }
  | { kind: "datasheet"; ref: string; value: string }
  | { kind: "file"; path: string }
  | { kind: "erc" }
  /** The board's checks (DRC and LVS beside it): the board in 2D with its check pane, run when never run. */
  | { kind: "drc" }
  /** No board yet: start one from the schematic (the layout editor's layout.start). */
  | { kind: "startBoard" }
  /** The netlist as a readable table (nets → pins). */
  | { kind: "netlist" }
  /** Fab files: the board's fab view (Gerber layers drawn, drill table, BOM and placement files); `path`: their folder. */
  | { kind: "fab"; path: string }
  /** A written KiCad project: open it in KiCad where it's installed, else its folder. */
  | { kind: "kicad"; path: string }
  | { kind: "anchor"; anchor: Anchor }
  /** The interconnect table (the system add-on, D0126): each board's connectors, the cables and what they connect to. */
  | { kind: "interconnect" }
  /** The Faults window (the faults add-on, D0117): the kept library; generating is its Update button or an agent's call, never this. */
  | { kind: "faults" }
  /** The Whiteboards window (D0142), switched to whiteboard `id` (none: the window as it was; it makes a first one, D0348). c1, D0453. */
  | { kind: "whiteboard"; id?: string }
  /** Make a new whiteboard in this cell and open it (c1, D0453). */
  | { kind: "newWhiteboard" }
  /** Add a view… › Assembly (Niulang 0257): laid out from the schematic and kept, then shown in the 3D window. */
  | { kind: "newBreadboard" }
  /** The cell's assembly with its breadboard, in the 3D window, its schematic open beside it to probe (Qixi Q0099). */
  | { kind: "breadboard" }
  | { kind: "folder"; path: string }
  /** A kept layout measurement (D0495): the layout view opens and selects it. Version 6. */
  | { kind: "measurement"; id: string }
  /** The cell's symbol view in the symbol window (D0507). Version 7. */
  | { kind: "symbol" }
  /** No symbol yet: Make a symbol… from the schematic's pins (D0507). Version 7. */
  | { kind: "makeSymbol" }
  /** The cell's programs: the Code window (D0529). */
  | { kind: "code" };

export interface ItemRow {
  label: string;
  /** A small badge after the label ("24", "out of date", "design ▸"). */
  badge?: string;
  tone?: "warn" | "bad" | "good" | "design";
  /** Muted words after it ("GF180MCU", "×16"). */
  note?: string;
  open?: ItemOpen;
  /** Its file or folder in the design's folder, for "Show in Files" and "Show the file" (the raw text or the folder). */
  files?: string;
  children?: ItemRow[];
  /**
   * What it is, shown on hover anywhere on the row and as its accessible description (D0452 §3): the kind, where it comes
   * from and the full path ("Sheet · deep hierarchy demo / Board_A / Module_A"). Version 4.
   */
  hint?: string;
  /** Folded when first shown (a deep tree opens short, c15). Absent: the panel decides. Version 4. */
  folded?: boolean;
}

export interface ItemEntry extends ItemRow {
  key: ItemKey;
  icon: string;
}

export interface OtherDesign {
  id: string;
  label: string;
  kind: LayoutTechnology;
  technology?: string;
}

/** @deprecated D0472: the old name of `CellItems`. */
export type DesignItems = CellItems;
export interface CellItems {
  version: number;
  design: { id: string; label: string; kind: LayoutTechnology; technology?: string };
  entries: ItemEntry[];
  others: OtherDesign[];
  /**
   * The cell's views (version 8, Q0029): the folder names in its `views/` that hold something ("schematic", "symbol",
   * "layout", "config", "datasheet", "models", "3d", "assembly", "drawing", …), from disk; offline, what the page knows.
   */
  views?: string[];
}

/** What the host knows from disk. */
export interface DesignItemsHost {
  id: string;
  label: string;
  /** BOM & configs (Qixi Q0022): how many configs the cell has (its config view's rows). */
  configs?: number;
  /** The design's board or layout, if it has one: its kind and technology name ("JLC 2-layer", "GF180MCU"). */
  layout?: { kind: LayoutTechnology; technology: string; file?: string };
  /** Files in the design's folder, paths relative to it ("exports/bom.csv", "sims/main/runs/…"). */
  files?: string[];
  /** Whether the outputs are older than the design's last save. */
  outputsOutOfDate?: boolean;
  /** Layout checks (DRC / LVS findings, D0236 step 3): a count when run, null when the board has never been checked; absent: not shown. */
  checks?: { drc?: number | null; lvs?: number | null };
  /** The system add-on is on (D0127): an Interconnect entry when the design places boards or cables. */
  interconnect?: boolean;
  /**
   * The faults add-on is on (D0127): the kept library's rows and how many are stale, or null when none is
   * generated yet. Read from what is kept; the host never generates to answer this (D0440).
   */
  faults?: { rows: number; stale: number } | null;
  /**
   * The cell's symbol view (D0507, `<cell>/views/symbol/symbol.json`): its pin count, or null when it has none (the
   * row is then "Make a symbol…"); absent: not known (no folder), no row.
   */
  symbol?: { pins: number } | null;
  /** The cell's model view (Qixi Q0020, batch 32 g8): its written entries (the schematic is added as the structural one). */
  models?: { entry: string; level?: string; source?: string; default?: boolean; link?: string }[];
  /** Kept layout measurements (D0495), oldest first: listed under the Layout entry. */
  measurements?: { id: string; name: string; ai?: boolean }[];
  /** Every design in the workspace (this one may be among them); `names` are what a part may call it (folder, label). */
  designs?: (OtherDesign & { names?: string[] })[];
  /** The cell's view folders (Q0029), names under `views/` that hold something; absent: not known (no folder). */
  views?: string[];
}

/**
 * The views a cell has (Q0029): the host's folders, else (offline, or a KiCad cell with no folder) what the project
 * shows: a schematic, a layout, a symbol, model entries.
 */
export function cellViewsOf(project: Project, host: DesignItemsHost): string[] {
  const have = new Set(host.views ?? []);
  if (project.sheets[project.rootFile]) have.add("schematic");
  if (host.layout) have.add("layout");
  if (host.symbol) have.add("symbol");
  if (host.models?.length) have.add("models");
  if (host.configs) have.add("config");
  // A whiteboard is a view of the cell (Qixi Q0031): the row shows once it has a board (made on purpose, never by opening).
  if (whiteboards(project.sketches).length) have.add("whiteboard");
  return [...have];
}

/** Fab files by what they are (Gerbers, drill, BOM, placement), from their names (KiCad's, JLC's and our writers'). */
export function fabKinds(names: string[]): { label: string; files: string[] }[] {
  const of = (n: string) => {
    const f = n.toLowerCase();
    if (/\.(drl|xln|exc)$/.test(f) || /drill|-(n?pth)\./.test(f)) return "Drill";
    if (/\.(gbr|gtl|gbl|gto|gbo|gts|gbs|gtp|gbp|gko|gm1|g[0-9]+)$/.test(f) || /gerber/.test(f)) return "Gerbers";
    if (/(pos|cpl|placement|centroid)[^/]*\.(csv|pos|txt)$/.test(f)) return "Placement";
    if (/bom[^/]*\.(csv|xlsx?)$/.test(f)) return "BOM";
    if (/\.zip$/.test(f)) return "Archive";
    return undefined;
  };
  const order = ["Gerbers", "Drill", "BOM", "Placement", "Archive"];
  const by = new Map<string, string[]>();
  for (const n of names) {
    const k = of(n);
    if (k) by.set(k, [...(by.get(k) ?? []), n]);
  }
  return order.filter((k) => by.has(k)).map((k) => ({ label: k, files: by.get(k)! }));
}

/** What an output opens (batch 14 item 26, D0338): its own view, never the raw file (that's "Show the file"). */
function outputOpen(p: string, files: string[]): Pick<ItemRow, "open" | "note" | "children"> {
  if (p === "exports/bom.csv") return { open: { kind: "bom" } };
  // The plain netlist (D0506): derived/netlist.json, written on every save; opens the Nets table.
  if (p === NETLIST_FILE) return { open: { kind: "netlist" } };
  if (p === "exports/kicad") return { open: { kind: "kicad", path: p } };
  if (p === "exports/jlc" || p === "exports/fab") {
    const kinds = fabKinds(files.filter((f) => f.startsWith(`${p}/`)));
    const open: ItemOpen = { kind: "fab", path: p };
    return {
      open,
      ...(kinds.length ? { note: kinds.map((k) => (k.files.length > 1 ? `${k.label} ${k.files.length}` : k.label)).join(" · ") } : {}),
      ...(kinds.length ? { children: kinds.map((k) => ({ label: k.label, ...(k.files.length > 1 ? { note: `×${k.files.length}` } : {}), open, files: k.files.length === 1 ? k.files[0]! : p })) } : {}),
    };
  }
  return { open: /\.[a-z0-9]+$/i.test(p) ? { kind: "file", path: p } : { kind: "folder", path: p } };
}

const clip = (s: string, n = 48) => {
  const one = s.replace(/\s+/g, " ").trim();
  return one.length > n ? `${one.slice(0, n - 1)}…` : one;
};
const libName = (libId: string) => libId.split(":").pop() ?? libId;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** Parts by kind (symbol or cell + value), each with its designators; the ones that are designs (dies) marked. */
/**
 * Each placed symbol once per designator: by sheet instance, or (a design with too many pages to walk, D0469) by sheet
 * file from the designators its symbols carry.
 */
function eachPlaced(project: Project, instances: SheetInstance[] | undefined, fn: (doc: SheetDoc, s: SymbolInstance, ref: string | undefined) => void) {
  if (instances) {
    for (const inst of instances) {
      const doc = project.sheets[inst.file]!;
      for (const s of doc.symbols) fn(doc, s, s.annotations.find((a) => a.path === inst.path)?.reference ?? s.annotations[0]?.reference);
    }
    return;
  }
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) {
    const refs = [...new Set(s.annotations.map((a) => a.reference))];
    if (!refs.length) fn(doc, s, undefined);
    for (const r of refs) fn(doc, s, r);
  }
}

function partRows(project: Project, host: DesignItemsHost, instances: SheetInstance[] | undefined): { rows: ItemRow[]; parts: number; dies: OtherDesign[] } {
  const byRef = new Map<string, { lib: string; value: string; design?: string }>();
  {
    eachPlaced(project, instances, (doc, s, ref) => {
      if (!ref || ref.startsWith("#") || byRef.has(ref)) return;
      if (doc.libSymbols[s.libId]?.power && doc.libSymbols[s.libId]?.power !== "none") return;
      byRef.set(ref, { lib: libName(s.libId), value: s.fields["Value"] ?? "", ...(s.fields["Design"] ? { design: s.fields["Design"] } : {}) });
    });
  }
  // A part is a design when its Design field names one, or its value or symbol is a design's name (a die named after its design).
  const designs = (host.designs ?? []).filter((d) => d.id !== host.id);
  const designOf = (p: { lib: string; value: string; design?: string }) =>
    designs.find((d) => (p.design && (d.id === p.design || d.names?.includes(p.design))) || [p.value, p.lib].some((n) => n && (d.names ?? [d.label]).includes(n)));
  const groups = new Map<string, { label: string; refs: string[]; design?: OtherDesign }>();
  for (const [ref, p] of byRef) {
    const d = designOf(p);
    const label = !p.value || p.value === p.lib ? p.lib : /^[\d.]/.test(p.value) ? `${p.lib} ${p.value}` : p.value;
    const key = d ? `design:${d.id}` : label;
    const g = groups.get(key) ?? { label: d ? d.label : label, refs: [], ...(d ? { design: d } : {}) };
    g.refs.push(ref);
    groups.set(key, g);
  }
  const list = [...groups.values()].sort((a, b) => Number(!!b.design) - Number(!!a.design) || b.refs.length - a.refs.length || a.label.localeCompare(b.label, "en", { numeric: true }));
  const rows = list.map((g): ItemRow => g.design
    ? { label: g.label, badge: "cell ▸", tone: "design", ...(g.design.technology ? { note: g.design.technology } : {}), open: { kind: "design", id: g.design.id } }
    : { label: g.label, note: `×${g.refs.length}`, open: { kind: "parts", refs: g.refs } });
  return { rows, parts: byRef.size, dies: list.flatMap((g) => (g.design ? [g.design] : [])) };
}

/** Rows deeper than this are folded at first, so a deep hierarchy opens short (c15). */
const UNFOLDED_LEVELS = 1;
/** The deep-hierarchy guard (batch 26 d4, D0469): at most this many page rows in all, and per parent, then "N more". */
const TREE_ROWS = 400;
const ROWS_PER_PARENT = 64;

/**
 * The parts of a design that are instances of other cells, as a tree (c15, D0453; D0452's words), with page numbers
 * (batch 26 N4, D0469: "p 7 · fpga-power", the number its place in hierarchy order, as KiCad export numbers pages). The
 * top page is the first row ("p 1 · top"); each sub-sheet box (and each symbol with a schematic behind it, D0166) is a
 * row under the sheet that places it, labelled with its name (a symbol: its designator and value), its tooltip the kind,
 * the full path and its designator (A1…); a multi-page cell's extra pages (D0461) are rows under it. A system's placed
 * boards and cables (`Zhinu_Item`, D0114) are rows too, with their designators (A1, W1…) and names, opening their own
 * cell when the knowledge base has it. Below UNFOLDED_LEVELS levels a row with children starts folded. A deep design
 * lists at most TREE_ROWS page rows (ROWS_PER_PARENT under one parent), then "N more pages: find them in the cell
 * search", without walking the rest (page-list.ts counts them).
 */
export function instanceTree(project: Project, host: Pick<DesignItemsHost, "label" | "designs">): ItemRow[] {
  const rows: ItemRow[] = [];
  if (project.sheets[project.rootFile]) {
    const t = new PageTree(project);
    const root = t.root();
    let budget = TREE_ROWS;
    const walk = (n: ReturnType<PageTree["root"]>, trail: string[], depth: number): ItemRow[] => {
      const kids = t.children(n);
      const out: ItemRow[] = [];
      for (let i = 0; i < kids.length; i++) {
        const c = kids[i]!;
        if (budget <= 0 || i >= ROWS_PER_PARENT) {
          const left = kids.slice(i).reduce((sum, k) => sum + (k.size ?? 1), 0);
          out.push({ label: `${pagesWord(left)} more: find them in the cell search`, hint: `Pages under ${trail.join(" / ")} not listed here (a deep design lists ${TREE_ROWS} rows); the window's cell search finds any page by its name, number or path` });
          break;
        }
        budget--;
        const here = [...trail, c.name];
        const children = walk(c, here, depth + 1);
        const kind = c.cellPage ? `Page ${c.cellPage} of its cell` : c.viaSymbol ? "Part with a schematic" : "Sheet";
        out.push({
          label: pageRowLabel(c.number, c.name),
          hint: `${kind} · ${here.join(" / ")}${c.ref ? ` · ${c.ref}` : ""} · page ${c.number}`,
          open: { kind: "sheet", path: c.path } as ItemOpen,
          files: `sheets/${c.file}`,
          ...(children.length ? { children, folded: depth >= UNFOLDED_LEVELS } : {}),
        });
      }
      return out;
    };
    const below = walk(root, [host.label], 0);
    // The top page as a row of its own when there are others (M1 §2: "p 1 · top" beside "p 2 · clocks").
    if (below.length) rows.push({ label: pageRowLabel(1, "top"), hint: `Top page · ${host.label} · page 1`, open: { kind: "sheet", path: root.path }, files: `sheets/${root.file}` });
    rows.push(...below);
  }
  // Boards and cables placed on a system (D0114): the part's designator and name; its cell when it is in the knowledge base.
  const fields = blockFields(project);
  const designs = host.designs ?? [];
  // A block names its design folder: `…/<cell>/views/schematic` (v6, Qixi Q0008), `…/<cell>/hardware` before.
  const cellFolderOf = (item: string) => item.replace(/\/+$/, "").replace(/\/(hardware|views\/schematic)$/, "");
  const cellOf = (item: string) => designs.find((d) => (d.names ?? [d.label]).some((n) => item === n || cellFolderOf(item) === n || cellFolderOf(item).endsWith(`/${n}`)));
  for (const b of systemBlocks(project)) {
    const f = fields.get(b.uuid) ?? {};
    const cable = isCableBlock(f, b.ref);
    const name = f["Value"] && f["Value"] !== b.ref ? f["Value"] : cellFolderOf(b.item).split("/").filter(Boolean).pop() ?? b.item;
    const cell = cellOf(b.item);
    rows.push({
      label: `${b.ref} ${name}`,
      hint: `${cable ? "Cable" : "Board"} · part ${b.ref} of ${host.label} · cell ${cell?.id ?? b.item}`,
      ...(cell ? { open: { kind: "design", id: cell.id } as ItemOpen } : { open: { kind: "anchor", anchor: { type: "symbol", id: b.uuid } } as ItemOpen }),
    });
  }
  return rows;
}

/** A placed cable (W1…): its designator's letter, or the cable fields of D0120. */
const isCableBlock = (f: Record<string, string>, ref: string) => /^W\d/.test(ref) || Object.keys(f).some((k) => k.startsWith("Cable_"));

/** The Items list of a design (D0298). */
export function designItems(project: Project, host: DesignItemsHost): DesignItems {
  const files = host.files ?? [];
  // Pages counted, not listed; past PAGE_WALK_LIMIT nothing below walks every instance (D0469's guard).
  const pages = pageTotal(project);
  const instances = project.sheets[project.rootFile] && pages <= PAGE_WALK_LIMIT ? sheetInstances(project) : undefined;
  const parts = partRows(project, host, instances);
  // A board that carries dies is a package (its substrate); otherwise the layout's technology says.
  const kind: LayoutTechnology = host.layout?.kind === "ic" ? "ic" : host.layout?.kind === "package" || parts.dies.some((d) => d.kind === "ic") ? "package" : host.layout?.kind ?? "pcb";
  // A package's board is its substrate ("4-layer" → "4-layer substrate").
  const technology = kind === "package" && host.layout?.technology && /-layer$/.test(host.layout.technology) ? `${host.layout.technology} substrate` : host.layout?.technology;
  const entries: ItemEntry[] = [];
  const add = (key: ItemKey, row: ItemRow) => entries.push({ key, icon: ITEM_ICON[key], ...row });

  // Schematic: the entry opens the top page; below it, the parts that are instances of other cells, nested as the
  // hierarchy goes (c15, D0453): sub-sheets (and symbols with a schematic behind them, D0166) under the sheet that
  // places them, and the boards and cables a system places (A1, W1…), which open their own cell.
  // The top page only (not every instance: a deep design has too many to list, D0469).
  const top = project.sheets[project.rootFile];
  const sheets = top ? [{ path: `/${top.uuid}` }] : [];
  if (top) {
    const tree = instanceTree(project, host);
    add("schematic", { label: "Schematic", hint: `Schematic · ${host.label} · ${pagesWord(pages)}`, ...(pages > 1 ? { badge: pagesWord(pages) } : {}), open: { kind: "sheet", path: sheets[0]!.path }, ...(tree.length ? { children: tree } : {}) });
  }

  // The symbol view (D0507): under Schematic, like Layout; "Make a symbol…" when the cell has none.
  if (host.symbol !== undefined) {
    if (host.symbol) add("symbol", { label: "Symbol", badge: plural(host.symbol.pins, "pin"), hint: `Symbol · ${host.label} · ${CELL_SYMBOL_FILE}`, open: { kind: "symbol" } });
    else {
      const n = top ? cellSymbolPins(project).length : 0;
      add("symbol", { label: "Make a symbol…", ...(n ? { badge: `from ${plural(n, "pin")}` } : {}), hint: `A symbol for ${host.label}${n ? `, from the ${plural(n, "pin")} its schematic exposes` : ""}`, open: { kind: "makeSymbol" } });
    }
  }

  // Kept measurements (D0495) under the layout, as Niulang's Items › Measurements.
  const measures: ItemRow[] = (host.measurements ?? []).map((m) => ({ label: m.name, ...(m.ai ? { note: "AI" } : {}), hint: `Measurement · ${m.name}${m.ai ? " · by an agent" : ""}`, open: { kind: "measurement", id: m.id } }));
  const layoutKids: ItemRow[] = measures.length ? [{ label: "Measurements", badge: String(measures.length), hint: "Kept layout measurements", children: measures }] : [];
  if (host.layout) add("layout", { label: LAYOUT_WORD[kind], ...(technology ? { note: technology } : {}), open: { kind: "board" }, ...(host.layout.file ? { files: host.layout.file } : {}), ...(layoutKids.length ? { children: layoutKids } : {}) });
  // No board yet (batch 14 item 15): the way to start one, where the board will be.
  else if (sheets.length && kind === "pcb") add("layout", { label: "Start a layout…", note: "from the schematic", open: { kind: "startBoard" } });

  if (parts.parts) {
    const kinds = parts.rows.length;
    // BOM & configs (Qixi Q0022, batch 32 g10): one row for the BOM and the config view; the hint carries the words
    // people search it by ("BOM", "config", "configuration"). With configs its badge says how many, and the BOM's lines.
    const lines = host.configs ? bomRows(project).length : 0;
    add("parts", { label: "BOM & configs", badge: host.configs ? `${plural(host.configs, "config")} · ${plural(lines, "line")}` : kind === "ic" ? plural(kinds, "kind") : String(parts.parts), hint: `BOM & configs · ${host.label}: the bill of materials, configurations and variants (config, configuration, BOM)`, open: { kind: "bom" }, children: parts.rows });
  }

  // Interconnect (system add-on): when this design places boards or cables, whose connections the table lists.
  if (host.interconnect) {
    const blocks = systemBlocks(project).length;
    if (blocks) add("interconnect", { label: "Interconnect", badge: plural(blocks, "part"), open: { kind: "interconnect" } });
  }

  // Datasheets: each part kind's Datasheet field that opens (a PDF file or a web address).
  const seen = new Map<string, ItemRow>();
  eachPlaced(project, instances, (_doc, s, ref) => {
    const ds = s.fields["Datasheet"] ?? "";
    if (!ref || ref.startsWith("#") || !datasheetTarget(ds) || seen.has(ds)) return;
    const value = s.fields["Value"] || libName(s.libId);
    seen.set(ds, { label: value, note: ref, open: { kind: "datasheet", ref, value: ds } });
  });
  if (seen.size) add("datasheets", { label: "Datasheets", badge: String(seen.size), children: [...seen.values()].sort((a, b) => a.label.localeCompare(b.label, "en", { numeric: true })) });

  // Models (Q0020): the cell's model entries, and its schematic as the structural entry (listed, never copied).
  const modelRows: ItemRow[] = [
    ...(host.models ?? []).map((m) => ({ label: m.entry, note: [m.level, m.link ? `link to ${m.link}` : m.source, m.default ? "default" : ""].filter(Boolean).join(" · "), hint: `Model entry ${m.entry} · views/models/${m.entry}/` })),
    ...(top ? [{ label: "schematic", note: "structural", hint: "The cell's own schematic, as a model entry (structural)" }] : []),
  ];
  if (host.models?.length) add("models", { label: "Models", badge: String(modelRows.length), hint: `Model entries · ${host.label}`, children: modelRows });

  // Simulations: the design's sim files (D0124), with how many times each was run.
  const sims = Object.keys(project.sims ?? {}).sort();
  if (sims.length) {
    // Qixi Q0016: runs are sims/runs/<time>/points/<n>/<test>/… (read through parseSimPath, the one place the shape is).
    const runs = (name: string) => new Set(files.flatMap((f) => {
      if (!f.startsWith("sims/")) return [];
      const p = parseSimPath(f.slice("sims/".length));
      return p?.kind === "point" && p.test === name && p.run ? [p.run] : [];
    })).size;
    add("simulations", {
      label: "Simulations",
      badge: String(sims.length),
      files: "sims",
      children: sims.map((name) => {
        const n = runs(name);
        return { label: name, ...(n ? { note: plural(n, "run") } : {}), open: { kind: "file", path: `sims/${name}.cir` }, files: `sims/${name}.cir` };
      }),
    });
  }

  // Checks: ERC always (it runs on the schematic); DRC / LVS when the host has them.
  // A design with too many pages to walk isn't checked here (D0469's guard): it says so instead of hanging.
  const erc = instances ? runErc(project).length : undefined;
  // A layout check: its findings, ✓, or "not run" (null) until someone runs it (batch 14 item 15).
  const layoutCheck = (label: string, n: number | null | undefined): ItemRow[] =>
    n === undefined ? [] : [n === null ? { label, badge: "not run", note: "open the board to run it", open: { kind: "drc" } } : { label, badge: n ? String(n) : "✓", tone: n ? "warn" : "good", open: { kind: "drc" } }];
  const checks: ItemRow[] = [
    erc === undefined
      ? { label: "ERC", badge: "not run", note: `${pagesWord(pages)}: too many to check here`, open: { kind: "erc" } }
      : { label: "ERC", badge: erc ? String(erc) : "✓", tone: erc ? "warn" : "good", open: { kind: "erc" } },
    ...layoutCheck("DRC", host.checks?.drc),
    ...layoutCheck("LVS", host.checks?.lvs),
  ];
  add("checks", { label: "Checks", badge: checks.map((c) => `${c.label} ${c.badge}`).join(" · "), ...(checks.some((c) => c.tone === "warn") ? { tone: "warn" } : { tone: "good" }), open: { kind: "erc" }, children: checks });

  // Faults (faults add-on), after Checks and not inside it: its own table, Update and Regenerate. Only what is kept.
  if (host.faults !== undefined) {
    const f = host.faults;
    add("faults", {
      label: "Faults",
      ...(f === null ? { badge: "not generated", note: "Update in the window" } : f.stale ? { badge: `${f.stale} stale`, tone: "warn" as const, note: plural(f.rows, "row") } : { badge: String(f.rows) }),
      open: { kind: "faults" },
    });
  }

  // Notes: requirements, decisions and other knowledge, and open comment threads.
  const notes: ItemRow[] = [
    ...Object.values(project.knowledge).map((f): ItemRow => ({ label: clip(f.text), note: f.kind, ...(f.target.type !== "group" ? { open: { kind: "anchor", anchor: f.target as Anchor } } : {}) })),
    ...Object.values(project.comments).filter((c) => !c.replyTo && !c.resolved).map((c): ItemRow => ({ label: clip(c.text), note: "comment", ...(c.anchor ? { open: { kind: "anchor", anchor: c.anchor } } : {}) })),
  ];
  if (notes.length) add("notes", { label: "Notes", badge: String(notes.length), files: "knowledge", children: notes });

  // Whiteboards (c1, D0453): the cell's own (Project.sketches, D0142), its whiteboard view (Qixi Q0031: views/whiteboard/).
  // For agents (cell_items): the person's Workspace shows one Whiteboard row, and a new board is made from Add a view….
  const boards = whiteboards(project.sketches);
  add("whiteboards", {
    label: "Whiteboards",
    ...(boards.length ? { badge: String(boards.length) } : {}),
    hint: `Whiteboards · kept with ${host.label}`,
    open: { kind: "whiteboard" },
    files: "whiteboards",
    children: [
      ...boards.map((b): ItemRow => ({ label: b.name, ...(b.board ? { note: "the layout's" } : b.sheet ? { note: "on a sheet" } : {}), hint: `Whiteboard · ${host.label} / ${b.name}`, open: { kind: "whiteboard", id: b.id } })),
    ],
  });

  // Outputs: what was written to exports/ (KiCad, fab files, BOM, GDS), "out of date" when the design changed since,
  // and the plain netlist (derived/netlist.json, D0506: derived, not an export, but the person's Netlist row is here).
  const outs = [...new Set(files.filter((f) => f.startsWith("exports/")).map((f) => f.split("/").slice(0, 2).join("/")))].sort();
  if (files.includes(NETLIST_FILE)) outs.push(NETLIST_FILE);
  if (outs.length) {
    const word = (p: string) => ({ "exports/kicad": "KiCad project", "exports/jlc": "Fab files (JLC)", "exports/fab": "Fab files", "exports/bom.csv": "BOM", [NETLIST_FILE]: "Netlist" } as Record<string, string>)[p] ?? p.slice("exports/".length);
    add("outputs", {
      label: "Outputs",
      ...(host.outputsOutOfDate ? { badge: "out of date", tone: "warn" as const } : { badge: String(outs.length) }),
      open: { kind: "folder", path: "exports" },
      files: "exports",
      children: outs.map((p) => ({ label: word(p), ...outputOpen(p, files), files: p })),
    });
  }

  const others = (host.designs ?? []).filter((d) => d.id !== host.id).map(({ names: _, ...d }) => d);
  return { version: DESIGN_ITEMS_VERSION, design: { id: host.id, label: host.label, kind, ...(technology ? { technology } : {}) }, entries: entries.sort((a, b) => ITEM_ORDER.indexOf(a.key) - ITEM_ORDER.indexOf(b.key)), others, views: cellViewsOf(project, host) };
}

/** The Items list in words, for agents (the same rows the person sees, in the same order). */
export function itemsText(items: DesignItems, opts: { all?: boolean } = {}): string {
  const d = items.design;
  const L = [`${d.label} (${d.id}): ${DESIGN_KIND_WORD[d.kind]}${d.technology ? ` · ${d.technology}` : ""}.`];
  // The person's Workspace lists only the cell's views (Q0029); the rest below is what its windows show.
  // A breadboard is part of the Assembly and no row of its own (Q0072).
  const views = [...new Set((items.views ?? []).map((v) => (v === "breadboard" ? "assembly" : v)))];
  if (views.length) L.push(`Views (the person's Workspace rows under this cell; each opens its window): ${views.join(", ")}.${items.views!.includes("breadboard") ? " Its breadboard is in the assembly." : ""}`);
  L.push("What the cell holds, by its windows (nested rows are the hierarchy: sheets under the sheet that places them, folded ones marked):");
  const max = opts.all ? Infinity : 12;
  const row = (r: ItemRow) => `${r.label}${r.badge ? ` [${r.badge}]` : ""}${r.note ? ` (${r.note})` : ""}${r.open?.kind === "design" ? ` = cell ${r.open.id}` : ""}${r.folded ? " (folded)" : ""}`;
  // Sheets add their path (the hover text) so two of the same name are told apart.
  // The row's path and what follows it (designator, page number) from its hint, without the kind word.
  const path = (r: ItemRow) => (r.hint && r.hint.includes(" / ") ? ` · ${r.hint.split(" · ").slice(1).filter((x) => !/^page \d+$/.test(x) || !/^p \d+ · /.test(r.label)).join(" · ")}` : "");
  const kids = (rows: ItemRow[], depth: number) => {
    const pad = "    ".repeat(depth);
    for (const c of rows.slice(0, max)) {
      L.push(`${pad}- ${row(c)}${path(c)}`);
      if (c.children?.length) kids(c.children, depth + 1);
    }
    if (rows.length > max) L.push(`${pad}… ${rows.length - max} more (all: true)`);
  };
  for (const e of items.entries) {
    L.push(`- ${row(e)}`);
    kids(e.children ?? [], 1);
  }
  if (items.others.length) L.push("Other cells:", ...items.others.map((o) => `- ${o.label} (${o.id}): ${DESIGN_KIND_WORD[o.kind]}${o.technology ? ` · ${o.technology}` : ""}`));
  const dies = items.entries.find((e) => e.key === "parts")?.children?.filter((c) => c.open?.kind === "design") ?? [];
  if (dies.length) L.push(`Parts marked "cell" are cells themselves (dies): open one with open_cell and call cell_items again to see its rows.`);
  return L.join("\n");
}
