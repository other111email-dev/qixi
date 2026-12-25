/**
 * A layout window on a cell (batch 25 L7, D0456): the cell pill (its search) and the find with its pills (D0458) in the
 * window's white row, with the layout's own view controls between them (batch 26 d7, d11; D0470).
 *
 * - The main layout window ("board", D0071) shows the page's cell, the one of the window last focused, and is linked to
 *   the schematic; its title search moves the page to another cell.
 * - A window from the top bar's Layout button holds its own cell: its board is read on the window's own connection
 *   (cell-scope.tsx) into a viewer of its own, so two layout windows can show two cells.
 *
 * Pills shown on layout highlight their pads (a part's pads, a pin's pad, a net's pads), and a part's or pin's pill
 * draws its marker there too (batch 27 e1, Q0002): Probe as the board's probe glyph, Circle as a ring, Arrow as an
 * arrow, in the pill's colour with its label, in 2D and on the board's surface in 3D (drawn over the model).
 */
import { type Anchor, computeNetlist, probeMarkers, type Project } from "@zhinu/core";
import { linkBoard } from "@zhinu/board";
import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { mainLayoutWindow, openWindows, useWindowCell } from "../cell-scope.tsx";
import type { SearchItem } from "../cell-search.ts";
import { useZhinu } from "../context.tsx";
import { findPills, usePills } from "../find-pills.ts";
import { overlayColors } from "../overlays.ts";
import { CellPill, FindField } from "../WindowBar.tsx";
import { toast } from "../table/TableView.tsx";
import { MAIN_BOARD, viewerFor } from "./api.ts";
import { BoardPanel, type BoardWindowPrefs } from "./BoardPanel.tsx";
import { padKeysFor, pillMarkers, pillPadKeys } from "./pill-markers.ts";
import { probeBoardMarkers } from "./link-viewer.ts";

export { padKeysFor };

export function LayoutWindow({ panelId, viewerId, onTitle, prefs }: { panelId: string; viewerId?: string; onTitle?: (t: string) => void; prefs?: BoardWindowPrefs }) {
  const z = useZhinu();
  const win = useWindowCell();
  const cell = win?.cell ?? z.src.designId;
  const main = !viewerId || viewerId === MAIN_BOARD;
  const viewer = viewerFor(main ? MAIN_BOARD : viewerId);
  const client = z.src.client;
  // A window of its own: read its cell's board on its own connection, and again whenever the board changes from any
  // connection on the cell (a new layout, a removal, a board attached; the agent's included): every window follows its
  // cell (batch 28 e3, D0488). Edits to the cell's own layout come to its editor as "layout" events.
  const [boardRev, setBoardRev] = useState(0);
  /** The cell whose board was asked for and answered. */
  const [checked, setChecked] = useState<string>();
  useEffect(() => {
    if (main || !cell || !client) return;
    return client.on("board", (e) => e.designId === cell && setBoardRev((n) => n + 1));
  }, [main, cell, client]);
  useEffect(() => {
    if (main || !cell || !client || z.src.designId !== cell) return;
    let gone = false;
    void (async () => {
      const b = await client.call("layout.file", { fills: true }).catch(() => null);
      if (gone) return;
      setChecked(cell);
      if (!b || b.designId !== cell) return void viewer.closeBoard();
      viewer.openBoard(b.board, { reveal: false, designId: cell, from: b.from, title: z.project?.name ?? cell });
    })();
    return () => {
      gone = true;
    };
  }, [main, cell, client, z.src.designId, z.project?.layout, boardRev]);
  // What is open (the chat, the title search, View only in the tree; D0456, D0488). The main layout window follows the
  // page, so it never leads it: it is kept apart (`mainLayoutWindow`), read by the chat and the tree.
  useEffect(() => {
    if (!cell) return;
    if (main) return void (mainLayoutWindow.value = { cell, ...(z.project ? { place: z.project.name } : {}), viewOnly: !!prefs?.viewOnly });
    openWindows.set({ id: panelId, kind: "layout", cell, ...(z.project ? { place: z.src.designs.find((d) => d.id === cell)?.label ?? z.project.name } : {}), ...(prefs?.viewOnly ? { viewOnly: true } : {}) });
  }, [panelId, cell, main, z.project?.name, prefs?.viewOnly]);
  useEffect(() => () => (main ? void (mainLayoutWindow.value = undefined) : openWindows.remove(panelId)), [panelId, main]);
  // This window holds its cell's marks (D0518): they go when no window shows the cell any more.
  useEffect(() => (cell ? findPills.hold(cell) : undefined), [cell]);
  // Pills of this cell shown on layout: their pads lit.
  const pills = usePills(cell || undefined);
  const keys = useMemo(() => {
    const b = viewer.get().board;
    return b ? pillPadKeys(b, pills) : [];
  }, [pills, viewer.get().board]);
  // Lit while there are any; when they go (× or Marks › Clear all) the pads go plain again. Only the keys this window
  // added are taken away, so opening it never wipes a highlight something else (the schematic link) put up.
  const litByPills = useRef<string[]>([]);
  useEffect(() => {
    const prev = litByPills.current;
    if (!keys.length && !prev.length) return;
    const others = viewer.get().highlight.filter((k) => !prev.includes(k));
    litByPills.current = keys;
    viewer.highlight([...new Set([...others, ...keys])]);
  }, [keys.join("|")]);
  // …and stay lit when something else sets the highlight: the schematic link's selection sync (board-link.ts) sends
  // the sheet's selection, often none, right after a mark is made, and a board opened again starts plain. The marks'
  // keys are added to whatever is highlighted (batch 35 fix K: in the core-only pass the pads went plain ~100 ms
  // after each mark).
  useEffect(() => viewer.subscribe(() => {
    const want = litByPills.current;
    if (!want.length || !viewer.get().board) return;
    const now = viewer.get().highlight;
    if (want.every((k) => now.includes(k))) return;
    viewer.highlight([...new Set([...now, ...want])]);
  }), [viewer]);
  // Their markers (e1): Probe, Circle, Arrow at the pad or round the part; Layout off in the pill takes them away.
  const board = useSyncExternalStore(viewer.subscribe, () => viewer.get().board);
  // One slot per window ("pills:<panel>"), so closing one window doesn't take another's markers off a shared viewer.
  const slot = `pills:${panelId}`;
  useEffect(() => {
    viewer.setMarkers(slot, board ? pillMarkers(board, pills, overlayColors(z.dark) as unknown as Record<string, string>) : []);
  }, [viewer, slot, pills, board, z.dark]);
  useEffect(() => () => viewer.setMarkers(slot, []), [viewer, slot]);
  // A layout window of its own draws its cell's probes too (step cards on another cell or side, batch 28 e9, D0493);
  // the main window's come through the schematic link (board-link.ts).
  const project = z.project;
  const probeSlot = `probes:${panelId}`;
  useEffect(() => {
    if (main || !board || !project || !Object.values(project.overlays).some((o) => o.kind === "probe")) return void viewer.setMarkers(probeSlot, []);
    viewer.setMarkers(probeSlot, probeBoardMarkers(probeMarkers(project, board, linkBoard(board, computeNetlist(project).nets), { side: "top" })));
  }, [main, viewer, probeSlot, board, project?.overlays, project?.sheets]);
  useEffect(() => () => viewer.setMarkers(probeSlot, []), [viewer, probeSlot]);
  const onPick = (it: SearchItem) => {
    if (it.group === "all") {
      const now = z.prefs.workspace?.zhinu ?? [];
      if (!now.includes(it.cell)) z.setPrefs({ workspace: { zhinu: [...now, it.cell] } });
    }
    // The main layout window follows the page: moving it moves the page (and the schematic link with it).
    if (main) return z.src.open(it.cell);
    win?.setCell(it.cell);
  };
  const onShow = (a: Anchor) => {
    // On the breadboard it is picked, as a click there: marked on it and on the schematic.
    if (viewer.shows === "breadboard" && client) return void client.call("selection.set", { origin: "board", anchors: [a], board: [] }).catch((e: Error) => toast(e.message));
    const b = viewer.get().board;
    const target = anchorTarget(z.project, a);
    if (b && target) viewer.highlight(padKeysFor(b, target));
    viewer.reveal(undefined, { frameHighlight: true });
  };
  // The purple bar says Layout (M1 §1: the window is a layout, so no "Layout ▾" pill); the cell is the row's pill.
  // With a cell, the board panel names it ("Layout", "Layout (view only)", e3).
  useEffect(() => void (cell === "" && onTitle?.("Layout")), [onTitle, cell === ""]);
  const bar = { panelId, kind: "layout" as const, cell, onPick, onShow, actions: win?.actions ?? [], searchFirst: win?.cell === "" };
  // Not the dock's setActive: a press inside the window already makes it active, and calling it again lost the click (D0470).
  const activate = () => void (!main && openWindows.focus(panelId));
  const row = { lead: <CellPill {...bar} />, find: cell ? <FindField {...bar} /> : null, attrs: { "data-kind": "layout", "data-cell": cell, "data-panel": panelId }, onActivate: activate, cell, checked: main || !client || checked === cell };
  return cell === "" ? (
    <div className="board-panel">
      <div className="toolbar win-bar win-row layout-row" {...row.attrs} onPointerDownCapture={activate}>{row.lead}</div>
      <div className="panel-empty win-empty">Type in the cell search to open a cell's layout here.</div>
    </div>
  ) : (
    <BoardPanel {...(main ? {} : { viewerId: viewerId! })} row={row} {...(onTitle ? { onTitle } : {})} {...(prefs ? { prefs } : {})} />
  );
}

/** The find target ("U1", "U1.3", "net:GND") of an anchor, for the board. */
function anchorTarget(project: Project | undefined, a: Anchor): string | undefined {
  if (a.type === "net") return `net:${a.name}`;
  if (!project || (a.type !== "symbol" && a.type !== "pin")) return undefined;
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === a.id);
    const ref = s?.annotations[0]?.reference;
    if (ref) return a.type === "pin" ? `${ref}.${a.pin}` : ref;
  }
  return undefined;
}
