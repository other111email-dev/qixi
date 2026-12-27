/**
 * The Workspace panel's rows (D0298, D0351; "Items" until D0452): the cells' trees. The top row shows the cell's name
 * only; its kind and technology are its hover text (D0452 §3). Other designs aren't listed here (batch 15 item 4):
 * switching designs is the top picker and Files. `items.others` stays in the data for agents.
 *
 * Under a cell, since batch 34 w1 (Qixi Q0029, mockup workspace-tree-batch-34.html revision 2): only its views, the
 * same rows in both apps (@qixi/workbench `cellViewRows`), no children, then Add a view…. Ben, 2026-12-12: "workspace
 * becomes just quick way to open up windows for each view". Checks, Interconnect and outputs are in the schematic and
 * layout windows' bars (view-bar.tsx); simulation runs in the Plot window; knowledge and faults through the chat and
 * Files. Whiteboards are a view of the cell (Qixi Q0031): its Whiteboard row, once it has one; Add a view… › Whiteboard. The cell's `entries` (cell_items in words) keep everything, for agents and for the badges here.
 */
import { type DesignItems, DESIGN_ICON, DESIGN_KIND_WORD, type ItemEntry, type ItemOpen, type ItemRow, type Project, whiteboards } from "@zhinu/core";
import { type CellView, type CellViewKey, cellViewRows, IN_ZHINU_TOO, listedViews, type TreeRow } from "@qixi/workbench";

/** The ERC (or DRC) row of the cell's Checks entry: the one badge a view carries (Q0029: the check result). */
const checkOf = (items: DesignItems, label: string): ItemRow | undefined => items.entries.find((e) => e.key === "checks")?.children?.find((c) => c.label === label);
const entry = (items: DesignItems, key: ItemEntry["key"]): ItemEntry | undefined => items.entries.find((e) => e.key === key);

/** Its assembly has a breadboard: Zhinü opens it, in the layout window, to look at and probe (Q0072). */
const probed = (items: DesignItems): boolean => !!items.views?.includes("breadboard");

/** The views the tree lists for a cell (its folders; BOM & configs whenever it places parts: the BOM is read from its schematic). */
export function zhinuViews(items: DesignItems): CellView[] {
  const folders = new Set(items.views ?? []);
  const layout = entry(items, "layout");
  const symbol = entry(items, "symbol");
  const parts = entry(items, "parts");
  if (layout?.open?.kind === "board") folders.add("layout");
  if (symbol?.open?.kind === "symbol") folders.add("symbol");
  if (parts) folders.add("config");
  const erc = checkOf(items, "ERC");
  const drc = checkOf(items, "DRC");
  const out: CellView[] = [];
  for (const k of listedViews([...folders])) {
    if (k === "schematic") {
      const sch = entry(items, "schematic");
      // One badge, the check; a multi-page cell's page count is a muted note ("3 pages").
      out.push({ key: k, ...(erc?.badge ? { badge: `ERC ${erc.badge}`, ...(erc.tone ? { tone: erc.tone } : {}) } : {}), ...(sch?.badge ? { note: sch.badge } : {}), ...(sch?.hint ? { hint: sch.hint } : {}) });
    }
    else if (k === "layout") out.push({ key: k, ...(layout && layout.open?.kind === "board" ? { label: layout.label } : {}), ...(drc?.badge && drc.badge !== "not run" ? { badge: `DRC ${drc.badge}`, ...(drc.tone ? { tone: drc.tone } : {}) } : {}), ...(layout?.note ? { note: layout.note } : {}) });
    else if (k === "symbol") out.push({ key: k, ...(symbol?.badge && symbol.open?.kind === "symbol" ? { note: symbol.badge } : {}) });
    else if (k === "config") out.push({ key: k, ...(parts?.badge ? { badge: parts.badge } : {}), ...(parts?.hint ? { hint: parts.hint } : {}) });
    else if (k === "models") {
      const n = entry(items, "models")?.badge;
      out.push({ key: k, ...(n ? { note: `${n} ${n === "1" ? "entry" : "entries"}` } : {}) });
    }
    else out.push({ key: k, ...(IN_ZHINU_TOO.has(k) ? { here: true } : {}) });
  }
  return out;
}

/**
 * The open cell's items with its Whiteboard view as the page's project has it (batch 36 fixT). The session's answer
 * (`cell.items`) is read again only 400 ms after each change, so for a moment after a board is removed (by an agent, the
 * chat, another window) it still lists the whiteboard view: a Whiteboard row that opens a window with no board, and that
 * vanishes under the pointer when the answer comes (the e2e flake in draw-text-edit.spec.ts, two full runs on batch
 * 36). The page's project gets the change with the patch, so it decides whether the cell has a board: the row shows
 * exactly when the whiteboard window has one to show. Everything else stays the session's.
 */
export function withPageBoards(items: DesignItems, project: Pick<Project, "sketches"> | undefined): DesignItems {
  if (!project) return items;
  const has = whiteboards(project.sketches).length > 0;
  const views = items.views ?? [];
  if (has === views.includes("whiteboard")) return items;
  return { ...items, views: has ? [...views, "whiteboard"] : views.filter((v) => v !== "whiteboard") };
}

/** What a view row of a Zhinü cell opens: a window on the cell, the 3D window (`threeD`), or Niulang's page (`other`: a drawing). */
export function viewOpen(items: DesignItems, k: CellViewKey): ItemOpen | { threeD: true } | { other: "niulang" } | { folder: string } | undefined {
  switch (k) {
    case "schematic":
      return entry(items, "schematic")?.open;
    case "symbol":
      return { kind: "symbol" };
    case "code":
      return { kind: "code" };
    case "layout":
      return { kind: "board" };
    case "config":
      return { kind: "bom" };
    case "datasheet":
    case "models":
      return { folder: `views/${k}` };
    // For cross-probing, in the layout window; one of mechanical parts only has nothing of the schematic to probe: in 3D.
    case "assembly":
      return probed(items) ? { kind: "breadboard" } : { threeD: true };
    case "3d":
      return { threeD: true };
    // The cell's whiteboard view (Qixi Q0031): the whiteboard window, on its first board.
    case "whiteboard":
      return { kind: "whiteboard" };
    default:
      return { other: "niulang" };
  }
}

/** Add a view… (Q0029, replacing Make a symbol… and Start a layout…): the views this cell can start in Zhinü. */
export function addableViews(items: DesignItems): { key: CellViewKey; open: ItemOpen; label?: string }[] {
  const out: { key: CellViewKey; open: ItemOpen; label?: string }[] = [];
  const symbol = entry(items, "symbol");
  // "Symbol (from 3 pins)": what Make a symbol… said (D0507).
  if (symbol?.open?.kind === "makeSymbol") out.push({ key: "symbol", open: symbol.open, ...(symbol.badge ? { label: `Symbol (${symbol.badge})` } : {}) });
  const layout = entry(items, "layout");
  if (layout?.open?.kind === "startBoard") out.push({ key: "layout", open: layout.open });
  // Another way to build the schematic (Niulang 0257); a cell with an Uno program has it already.
  if ((items.views ?? []).includes("schematic") && !items.views!.includes("breadboard") && !items.views!.includes("assembly")) out.push({ key: "assembly", open: { kind: "newBreadboard" } });
  if (!(items.views ?? []).includes("code")) out.push({ key: "code", open: { kind: "code" } });
  // Q0031: a whiteboard is made only on purpose, from here (or by the agent's sketch tools on this cell).
  if (!(items.views ?? []).includes("whiteboard")) out.push({ key: "whiteboard", open: { kind: "newWhiteboard" } });
  return out;
}

export function itemsRows(items: DesignItems, add?: (open: ItemOpen) => void): TreeRow[] {
  const d = items.design;
  return [
    {
      key: "design",
      label: d.label,
      icon: DESIGN_ICON[d.kind],
      top: true,
      hint: `${DESIGN_KIND_WORD[d.kind]}${d.technology ? ` · ${d.technology}` : ""} · ${d.id}`,
      children: viewRows(items, add),
    },
  ];
}

/** The rows under a cell: its views, then Add a view… when something can be started (and `add` is given). */
export function viewRows(items: DesignItems, add?: (open: ItemOpen) => void): TreeRow[] {
  const adds = add ? addableViews(items).map((a) => ({ key: a.key, ...(a.label ? { label: a.label } : {}), run: () => add(a.open) })) : [];
  return cellViewRows("zhinu", items.design.label, zhinuViews(items), adds);
}
