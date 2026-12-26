/**
 * The board viewer as a dock panel (D0066): 2D / 3D, flip to the bottom,
 * layer toggles, hover info, open a board (.kicad_pcb, a fab package, board
 * JSON) or a whole-board STEP; linked to the open schematic (D0067). Clicks go to `boardViewer.onPick` listeners and, by
 * default, highlight what was clicked.
 */
import { ViewBarChips } from "../view-bar.tsx";
import { EdgeMarker, registerCommands, typingIn, usePlaybackFrame } from "@qixi/workbench";
import { openFind } from "../FindDialog.tsx";
import "./board.css";
import { Board, layoutFromBoard, padKey } from "@zhinu/board";
import { actionIn, comboOf, describeInk, keymapOf, type PersonHere, showCombo, type Sketch, unfittedRefs } from "@zhinu/core";
import { useCellRows } from "../cell-rows.ts";
import { sketchBoard } from "@zhinu/kicad-io";
import { drawInk, type InkMapping, inkIn } from "@qixi/workbench";
import { areaTarget, drawMode, useDrawing, useDrawTarget } from "@qixi/workbench";
import { designTarget } from "@qixi/workbench";
import { drawStroke } from "@qixi/workbench";
import { blankBoard, designBoardSketch, scaleStroke, useBoardSketchInk } from "../sketch/BoardSketchInk.tsx";
import { colors, drawSketch } from "../sketch/board-draw.ts";
import type { OverlayView } from "./api.ts";
import { type ReactNode, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { lazyChunk } from "@qixi/workbench";
import { useZhinu } from "../context.tsx";
import { ReworkMenu, useAsBuilt } from "../AsBuiltLayer.tsx";
import { asBuiltBoard } from "./asbuilt-board.ts";
import { drawSoftEdge } from "../proposal-view.ts";
import { connectBoard, refreshBoardMarkers } from "../board-link.ts";
import { viewerApi } from "./link-viewer.ts";
import { can } from "../role.ts";
import { openInNiulang } from "../other-app.ts";
import { useHasBreadboard } from "./has-breadboard.ts";
import { toast } from "../table/TableView.tsx";
import { readBoardFiles } from "./open-files.ts";
import { attachToDesign, ensureDesignBoard, loadDesignStep } from "./design-board.ts";
import { AskMenu, type ChatRef, type MenuItem } from "../ask-about.tsx";
import { layoutMarkTarget, markMenu } from "../find-pills.ts";
import { focusNetlistNet } from "../table/netlist-focus.ts";
import { openTab } from "../workbench/tabs.ts";
import { type BoardShows, BoardViewerContext, MAIN_BOARD, PEOPLE_MARKS, type BoardViewer, useBoardState, viewerFor, type BoardPick } from "./api.ts";
import { Board2D, type ViewHandle } from "./Board2D.tsx";
import { usePointerOut } from "../people.tsx";
import { useLayoutPeople } from "./layout-people.ts";
import { CheckSection, GF180_SAMPLE_TITLE } from "./CheckPane.tsx";
import { FabReadBack, FabSection } from "./FabPane.tsx";
import { exampleBoard } from "./fixture.ts";
import { defaultVisible, type Hit } from "./geometry.ts";
import type { StepMatch } from "./step.ts";
import { modelsNote, type ModelsState } from "./models3d.ts";
import { ExportForm } from "../Interop.tsx";
import { removeLayout } from "../remove-views.ts";
import { cellLoaded } from "../live.ts";

const BG_2D = "#16181c";
const NOBODY: PersonHere[] = [];

/** Where the shown board came from (D0071): probes and selections only line up with the design's own board. */
const FROM: Record<string, string> = {
  attached: "this cell's board",
  kicad: "this cell's KiCad board",
  layout: "this cell's own layout, edited in Zhinü (layout/layout.json)",
  file: "opened on its own, not linked to the cell",
  example: "example board, not linked to the cell",
  fab: "the fab files read back (Gerbers + drill), as a fab will see them",
  sketch: "drawn here (board sketch), not a real board yet: Export to KiCad writes it as a starter .kicad_pcb",
};

/** A light mm grid over a board being drawn (D0077): dots every mm when there's room, lines every 10 mm. */
function drawGrid(ctx: CanvasRenderingContext2D, v: OverlayView) {
  const o = v.project({ x: 0, y: 0 }), e = v.project({ x: 1, y: 1 });
  if (!o || !e) return;
  const sx = e.x - o.x, sy = e.y - o.y;
  const w = ctx.canvas.clientWidth || ctx.canvas.width, h = ctx.canvas.clientHeight || ctx.canvas.height;
  // A hidden view (another window maximised) has no size and a near-zero scale: billions of grid
  // lines would freeze the page. Draw nothing unless a 10 mm line is at least a few pixels apart.
  if (!w || !h || !Number.isFinite(sx) || !Number.isFinite(sy) || Math.abs(sx) * 10 < 3 || Math.abs(sy) * 10 < 3) return;
  const xs = [-o.x / sx, (w - o.x) / sx].sort((a, b) => a - b), ys = [-o.y / sy, (h - o.y) / sy].sort((a, b) => a - b);
  ctx.save();
  ctx.fillStyle = "rgba(255,255,255,0.18)";
  const step = Math.abs(sx) >= 6 ? 1 : Math.abs(sx) >= 1.2 ? 5 : 10;
  if (Math.abs(sx) * step >= 6)
    for (let x = Math.ceil(xs[0]! / step) * step; x <= xs[1]!; x += step)
      for (let y = Math.ceil(ys[0]! / step) * step; y <= ys[1]!; y += step) ctx.fillRect(o.x + x * sx - 0.75, o.y + y * sy - 0.75, 1.5, 1.5);
  ctx.strokeStyle = "rgba(255,255,255,0.07)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = Math.ceil(xs[0]! / 10) * 10; x <= xs[1]!; x += 10) (ctx.moveTo(o.x + x * sx, 0), ctx.lineTo(o.x + x * sx, h));
  for (let y = Math.ceil(ys[0]! / 10) * 10; y <= ys[1]!; y += 10) (ctx.moveTo(0, o.y + y * sy), ctx.lineTo(w, o.y + y * sy));
  ctx.stroke();
  ctx.restore();
}
// three.js loads with the first 3D view, not with the app.
const Board3D = lazyChunk(() => import("./Board3D.tsx"), "Board3D");
const Breadboard3D = lazyChunk(() => import("./Breadboard3D.tsx"), "Breadboard3D");
// Zhinü's own layout editor (D0260, layout add-on): loads when the design has its own board.
// The layout review in Checks (e7) and the editor's store are the layout add-on's: loaded with it, not at start.
const LayoutReviewChecks = lazyChunk(() => import("./layout/rules-review.tsx"), "LayoutReviewChecks");
const LayoutEditor = lazyChunk(() => import("./layout/LayoutEditor.tsx"), "LayoutEditor");

/**
 * A board panel. The main one ("board") shows the open design's board and is
 * linked to the schematic and the chat (D0071); others show any board, side
 * by side (D0072).
 */
/** A layout window's own parts of the white row (d7, d11; D0470): the cell pill first, the find field after the view controls. */
export interface BoardRow {
  lead: ReactNode;
  find: ReactNode;
  /** The row's data (data-kind, data-cell, …) and a click that brings the window forward. */
  attrs?: Record<string, string>;
  onActivate?(): void;
  /** The window's cell: what Mark ▸ marks belong to (D0518). */
  cell?: string;
  /** Whether it is known if the cell has a board: not while a window of its own still reads it. */
  checked?: boolean;
}

/**
 * A window's own choices, kept with the window's layout (its dock parameters) across reloads (batch 28 e3, e5;
 * D0488, D0489): view only, and whether the side panel (Layers) shows.
 */
export interface BoardWindowPrefs {
  viewOnly: boolean;
  setViewOnly(on: boolean): void;
  layers: boolean;
  setLayers(on: boolean): void;
  /** The side a window opened for a step card shows (batch 28 e9, D0493). */
  side?: "top" | "bottom";
}

export function BoardPanel({ viewerId = MAIN_BOARD, onTitle, row, prefs }: { viewerId?: string; onTitle?: (t: string) => void; row?: BoardRow; prefs?: BoardWindowPrefs }) {
  const viewer = viewerFor(viewerId);
  return (
    <BoardViewerContext.Provider value={viewer}>
      <BoardPanelBody viewer={viewer} main={viewerId === MAIN_BOARD} {...(onTitle ? { onTitle } : {})} {...(row ? { row } : {})} {...(prefs ? { prefs } : {})} />
    </BoardViewerContext.Provider>
  );
}

/** A board shown with no cell layout behind it (a board file, fab files, a KiCad board read in): always view only (D0488). */
export const fixedBoard = (from: string | undefined): boolean => from !== "layout" && from !== "sketch";

function BoardPanelBody({ viewer, main, onTitle, row, prefs }: { viewer: BoardViewer; main: boolean; onTitle?: (t: string) => void; row?: BoardRow; prefs?: BoardWindowPrefs }) {
  const z = useZhinu();
  const playFrame = usePlaybackFrame(); // agents' sketches drawn stroke by stroke (D0128)
  // A closed window's layout editor store goes with it (every board window, the "＋ Board" one too), so `current`
  // never points at a dead store (the main window's strip and find-a-command come back at once).
  // Only once its editor has been shown here (the store's chunk is the layout add-on's, D0152).
  const hadEditor = useRef(false);
  useEffect(() => () => void (!main && hadEditor.current && import("./layout/store.ts").then((m) => m.dropEditor(viewer))), [main, viewer]);
  const s = useBoardState();
  const board = s.board;
  // A configurable cell (Qixi Q0007): the row its pill shows leaves some parts unfitted; their footprints stay,
  // marked DNP (a cross in 2D, left out of the 3D view), like KiCad's DNP footprints.
  const cellTable = useCellRows(z.src.client, cellLoaded(z.src) ? z.src.designId : "");
  const unfitted = useMemo(() => (cellTable.table ? unfittedRefs(cellTable.table, cellTable.row) : new Set<string>()), [cellTable.table, cellTable.row]);
  const shown = useMemo(() => (board && unfitted.size ? { ...board, footprints: board.footprints.map((f) => (unfitted.has(f.refdes) && !f.dnp ? { ...f, dnp: true } : f)) } : board), [board, unfitted]);
  const [mode, setMode] = useState<"2d" | "3d">("2d");
  const [side, setSide] = useState<"top" | "bottom">(prefs?.side ?? "top");
  // A step card's window asks for a side (D0493); the person may still flip it.
  useEffect(() => {
    if (prefs?.side) setSide(prefs.side);
  }, [prefs?.side]);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  // Without a window of its own to keep them (a board file's window): kept here while it's open.
  const [ownViewOnly, setOwnViewOnly] = useState(false);
  const [ownLayers, setOwnLayers] = useState(true);
  const [layersOpen, setLayersOpen] = useState(false);
  const viewOnlyAsked = prefs ? prefs.viewOnly : ownViewOnly;
  const layersShown = prefs ? prefs.layers : ownLayers;
  const setLayersShown = prefs ? prefs.setLayers : setOwnLayers;
  const [hover, setHover] = useState<Hit | { net: string }>();
  /** The layout's right-click menu (batch 35 n3, D0518): Ask about it and Mark ▸ for the part, pad or track there. */
  const [menu, setMenu] = useState<{ x: number; y: number; ask: ChatRef; title: string; items: MenuItem[] }>();
  const [reworkAsk, setReworkAsk] = useState<{ target: string; x: number; y: number }>();
  const markCell = row?.cell ?? (s.designId === z.src.designId ? z.src.designId : undefined);
  // Trimmed as the schematic's (batch 35 n4, D0518; Ben: "please apply trim to layout as well"): Ask · Mark ▸ · only what
  // applies there: a part's Units with rework… (when a unit has any), a track's Show in Netlist and Delete. Moving,
  // rotating and flipping stay on the keys and the drag; a part is deleted on the schematic (it comes from there).
  const onMenu = useCallback((h: Hit | { net: string }, client: { x: number; y: number }, extra?: { remove?: () => void }) => {
    const target = layoutMarkTarget(h);
    if (!target) return;
    const words = describe(board, h) ?? target.text;
    const items: MenuItem[] = [];
    if (markCell) items.push(markMenu(markCell, target));
    const part = "refdes" in h && !h.pad ? h.refdes : undefined;
    const net = !("refdes" in h) ? h.net : undefined;
    if (net && markCell) items.push({ label: "Show in Netlist", run: () => (focusNetlistNet(net), openTab({ tab: "table", table: "nets" })) });
    if (extra?.remove) items.push({ label: "Delete", run: extra.remove });
    setMenu({ ...client, title: words, items, ask: { id: `layout:${target.kind}:${target.target}`, kind: target.kind, label: target.kind === "net" ? `net ${target.text}` : target.text, text: `On the layout: ${words}.` } });
    if (part && markCell && z.has("units") && z.src.client) {
      const entry: MenuItem = { label: "Units with rework…", run: () => setReworkAsk({ target: part, ...client }) };
      void z.src.client.call("units.withRework", { target: part }).then((r) => {
        if (!(r as { units?: unknown[] }).units?.length) return;
        // Only into this right-click's own menu (fix C: was by position, so a menu opened since at the same spot took it).
        setMenu((m) => (m && m.items === items ? { ...m, items: [...m.items, entry] } : m));
      }, () => undefined);
    }
  }, [board, markCell, z]);
  const [useStep, setUseStep] = useState(true);
  const [stepInfo, setStepInfo] = useState<{ match?: StepMatch; error?: string; loading?: boolean }>();
  const [error, setError] = useState<string>();
  const [modelsInfo, setModelsInfo] = useState<ModelsState>();
  const file = useRef<HTMLInputElement>(null);
  const view = useRef<ViewHandle>(null);
  const root = useRef<HTMLDivElement>(null);
  /** Draw mode (D0107: one Draw for the whole app). The design's own board in 2D is a place of its own (board mm); 3D is drawn over as a window. */
  const ink = useDrawing();
  const setInk = (on: boolean) => {
    if (on) setMode("2d");
    drawMode.set(on);
  };
  const inkSpace = useMemo(() => ({ type: "board", side } as const), [side]);
  const [inkMapping, setInkMapping] = useState<InkMapping>();
  // The design's board sketch (D0077): drawn on this view when the design has no board yet.
  const designId = z.src.designId;
  const sketchShown = main && s.from === "sketch" && s.designId === designId;
  const [shapesOn, setShapesOn] = useState(true);
  const boardShapes = useBoardSketchInk({ client: z.src.client, project: z.project, on: shapesOn, setOn: setShapesOn });
  const bs = designBoardSketch(z.project);
  const shaping = sketchShown && ink && shapesOn;
  const inkRef = useRef({ ink, overlays: z.project?.overlays, dark: z.dark, side, sketch: sketchShown ? bs : undefined, grid: sketchShown, shaping });
  inkRef.current = { ink, overlays: z.project?.overlays, dark: z.dark, side, sketch: sketchShown ? bs : undefined, grid: sketchShown, shaping };
  // Saved ink is drawn through the viewer's overlay hook, on the side it was drawn on; the 2D view's mapping feeds the ink layer.
  useEffect(() => {
    if (!main) return;
    let lastKey = "";
    return viewer.addOverlay((ctx, v: OverlayView) => {
      const r = inkRef.current;
      if (v.mode !== "2d") return;
      const o = v.project({ x: 0, y: 0 })!, ex = v.project({ x: 1, y: 0 })!, ey = v.project({ x: 0, y: 1 })!;
      // A board being drawn (D0077): the mm grid, its sketch's shapes and (faded) ink, on the top side where it's drawn.
      if (r.grid) drawGrid(ctx, v);
      if (r.sketch && v.side === "top") {
        const k = r.sketch.mmPerUnit ?? 1, px = ex.x - o.x;
        drawSketch(ctx, r.sketch, { k: px * k, ox: -o.x / (px * k), oy: -o.y / ((ey.y - o.y) * k) }, colors(true), undefined, { w: ctx.canvas.clientWidth, h: ctx.canvas.clientHeight });
        if (!r.shaping) {
          ctx.save();
          ctx.globalAlpha = 0.4;
          for (const st of r.sketch.strokes) drawStroke(ctx, scaleStroke(st, k), (p) => v.project(p)!, v.scale, true);
          ctx.restore();
        }
      }
      if (!r.ink) drawInk(ctx, inkIn(r.overlays, { type: "board", side: v.side }), (p) => v.project(p)!, v.scale, r.dark);
      const key = [o.x, o.y, ex.x, ex.y, ey.x, ey.y].join(",");
      if (key === lastKey) return;
      lastKey = key;
      // board mm → canvas px is affine in 2D (scale, maybe mirrored): invert it from three points.
      const a = ex.x - o.x, b = ey.x - o.x, c = ex.y - o.y, d = ey.y - o.y, det = a * d - b * c;
      const canvas = () => root.current?.querySelector<HTMLCanvasElement>("canvas.board-2d");
      const mapping: InkMapping = {
        toSpace: (cx, cy) => {
          const rect = canvas()?.getBoundingClientRect();
          const x = cx - (rect?.left ?? 0) - o.x, y = cy - (rect?.top ?? 0) - o.y;
          return { x: (d * x - b * y) / det, y: (-c * x + a * y) / det };
        },
        toScreen: (p) => ({ x: o.x + a * p.x + b * p.y, y: o.y + c * p.x + d * p.y }),
        pxPerUnit: v.scale,
        key,
      };
      queueMicrotask(() => setInkMapping(mapping));
    });
    // Registered again when the ink changes, so the board view redraws with it.
  }, [main, viewer, ink, z.project?.overlays, z.dark, bs, sketchShown, shaping, playFrame]);
  // Callouts and highlights anchored on the board (a pad or a board point), e.g. layout review findings (D0095): rings with their label.
  useEffect(() => {
    if (!main) return;
    const colors: Record<string, string> = { attention: "#e53e3e", warn: "#dd6b20", info: "#3182ce", good: "#38a169", muted: "#718096", auto: "#d69e2e" };
    const markers = Object.values(z.project?.overlays ?? {}).flatMap((o) => {
      if (o.kind !== "callout" && o.kind !== "highlight") return [];
      const at = o.anchor.type === "pad" ? { pad: o.anchor.key } : o.anchor.type === "boardPoint" ? { point: o.anchor.at, side: o.anchor.side } : undefined;
      return at ? [{ id: o.uuid, at, color: colors[o.color] ?? colors.auto!, style: "ring" as const, size: 28, ...(o.label ? { label: o.label } : {}) }] : [];
    });
    viewer.setMarkers("overlays", markers);
    return () => viewer.setMarkers("overlays", []);
  }, [main, viewer, z.project?.overlays]);
  // Pending placements (D0094) look like a schematic proposal's new parts (D0162): a soft green edge round each.
  const placing = useMemo(() => {
    const pl = sketchShown && bs ? z.project?.layout?.placements[bs.id] : undefined;
    return new Set(pl?.parts.filter((x) => x.status === "pending").map((x) => x.ref) ?? []);
  }, [sketchShown, bs, z.project?.layout]);
  useEffect(() => {
    if (!main || !board || !placing.size) return;
    const fps = board.footprints.filter((f) => placing.has(f.refdes));
    const color = z.dark ? "#68d391" : "#2f855a";
    return viewer.addOverlay((ctx, v: OverlayView) => {
      for (const f of fps) {
        if (f.side !== v.side && v.mode === "2d") continue;
        const pts = [...f.pads.flatMap((q) => [{ x: q.at.x - q.size.w / 2, y: q.at.y - q.size.h / 2 }, { x: q.at.x + q.size.w / 2, y: q.at.y + q.size.h / 2 }]), ...f.graphics.flatMap((g) => (g.shape.type === "segment" ? [g.shape.a, g.shape.b] : g.shape.type === "polygon" ? g.shape.points : []))];
        if (!pts.length) pts.push(f.at);
        const sc = pts.map((q) => v.project(q, f.side)).filter((q): q is { x: number; y: number } => !!q);
        if (!sc.length) continue;
        const min = { x: Math.min(...sc.map((q) => q.x)), y: Math.min(...sc.map((q) => q.y)) }, max = { x: Math.max(...sc.map((q) => q.x)), y: Math.max(...sc.map((q) => q.y)) };
        // Screen px already: a view of scale 1 at the origin.
        drawSoftEdge(ctx, { min, max }, { scale: 1, ox: 0, oy: 0 }, color);
      }
    });
  }, [main, board, placing, viewer, z.dark]);
  // The selected unit's rework in effect (D0119): rings on the pads it touches and dashed bodge wires between them.
  const ab = useAsBuilt();
  useEffect(() => {
    if (!main || !ab.show || !ab.marks.length) return;
    return asBuiltBoard(viewer, ab.marks, z.netlist?.nets ?? [], ab.focus);
  }, [main, viewer, ab.show, ab.marks, ab.focus, z.netlist]);
  // The design's board is loaded when its panel is there, not when the design opens (D0197).
  // While it loads (a big design's first look can take seconds, D0205) the panel says so instead of "No board yet",
  // and the empty board's hint ("Draw it here", "show the example board") waits until it's known there is none:
  // shown at once, it went away under the person's (or a test's) click when the design's board arrived.
  const [loadingBoard, setLoadingBoard] = useState(false);
  const [checkedFor, setCheckedFor] = useState<string | undefined>(undefined);
  const boardChecked = !main || checkedFor === designId;
  useEffect(() => {
    if (!main) return;
    let live = true;
    const slow = setTimeout(() => live && setLoadingBoard(true), 200); // no "Loading…" flash when it's there already
    void ensureDesignBoard(z.src.client, designId).finally(() => {
      clearTimeout(slow);
      if (!live) return;
      setLoadingBoard(false);
      setCheckedFor(designId);
    });
    return () => {
      live = false;
      clearTimeout(slow);
      setLoadingBoard(false);
    };
  }, [main, z.src.client, designId]);
  // No board yet: show the one the sketch makes (or a blank one to draw on), live as it's drawn (D0077). A board opened here on its own stays.
  const own = !!board && s.designId === designId && (s.from === "attached" || s.from === "kicad");
  const shownFrom = useRef<{ sketch?: Sketch | undefined; sheets?: unknown; designId?: string; layout?: unknown }>({});
  useEffect(() => {
    if (!main || !z.project || own || (board && !sketchShown)) return;
    // The design's board may have opened since this render (its load resolving between render and effect):
    // read the viewer as it is now, so the sketch's board doesn't replace it (batch 17 item 7: "No board yet"
    // over a started layout, now and then in the e2e run).
    const now = viewer.get();
    if (now.board && now.designId === designId && now.from !== "sketch") return;
    const last = shownFrom.current;
    // The placement proposal (D0094) shows on the live board too.
    if (sketchShown && last.sketch === bs && last.sheets === z.project.sheets && last.designId === designId && last.layout === z.project.layout) return;
    shownFrom.current = { sketch: bs, sheets: z.project.sheets, designId, layout: z.project.layout };
    let live: ReturnType<typeof sketchBoard>;
    try {
      live = bs && sketchBoard(z.project, bs);
    } catch (e) {
      setError(`The board sketch didn't make a board: ${(e as Error).message.slice(0, 200)}`);
    }
    viewer.openBoard(live?.board ?? blankBoard(), { reveal: false, designId, from: "sketch", title: "Board sketch" });
  }, [main, z.project, own, sketchShown, !!board, designId, bs, z.project?.layout]);
  // The cell's breadboard (batch 47 item 2): chosen, or shown by itself where there is no PCB to show.
  const showsCell = main ? designId : row?.cell;
  const { has: hasBreadboard, made: madeToo } = useHasBreadboard(z.src.client, z.src.designId === showsCell ? showsCell : undefined);
  const [asked, setAsked] = useState<{ cell: string | undefined; show: BoardShows }>();
  const chosen = asked && asked.cell === showsCell ? asked.show : undefined;
  const pcbKnown = main ? boardChecked : row?.checked !== false;
  const noPcb = pcbKnown && (sketchShown ? !bs?.strokes.length && !bs?.shapes.length : !board);
  const onBreadboard = !!showsCell && !!z.src.client && (chosen === "breadboard" || (!chosen && hasBreadboard && noPcb));
  useEffect(() => {
    viewer.shows = onBreadboard ? "breadboard" : "pcb";
    return () => void (viewer.shows = "pcb");
  }, [viewer, onBreadboard]);
  const choice = (hasBreadboard || onBreadboard) && (
    <div className="seg" role="group" aria-label="PCB or assembly">
      <button className={onBreadboard ? "" : "on"} aria-pressed={!onBreadboard} onClick={() => setAsked({ cell: showsCell, show: "pcb" })} title="The cell's circuit board">PCB</button>
      <button className={onBreadboard ? "on" : ""} aria-pressed={onBreadboard} onClick={() => setAsked({ cell: showsCell, show: "breadboard" })} title="The cell's assembly: the schematic built on a breadboard, to look at and probe">Assembly</button>
    </div>
  );
  // Where ink lands (D0107): the design's board in 2D in board mm; the 3D view as a window (screen px), since its camera turns.
  const canvas2d = () => root.current?.querySelector<HTMLCanvasElement>("canvas.board-2d");
  const boardTarget = onBreadboard
    ? areaTarget(`breadboard:${viewer.id}`, () => root.current?.querySelector(".board-main"), { type: "panel", panel: `breadboard:${viewer.id}`, view: "3d", title: "breadboard" })
    : main && z.project && board && mode === "2d"
    ? designTarget({
        id: `board:${viewer.id}`,
        el: () => root.current?.querySelector(".board-main"),
        canvas: canvas2d,
        space: inkSpace,
        mapping: inkMapping,
        name: `the board (${side} side)`,
        describe: (overlays) => describeInk(z.project!, overlays, z.netlist ?? { itemNets: new Map() }, board),
        shapes: sketchShown && can(z.src.client, "edit_design") ? boardShapes : undefined,
      })
    : board && mode === "3d"
      ? areaTarget(`board3d:${viewer.id}`, () => root.current?.querySelector(".board-main"), { type: "panel", panel: `board-3d:${viewer.id}`, view: "3d", title: "board in 3D" })
      : undefined;
  useDrawTarget(boardTarget);

  // Hidden by default: the layers that aren't on for a technician's first look.
  const seenKey = useRef("");
  const [seen, setSeen] = useState<Board | undefined>();
  if (board && board !== seen) {
    setSeen(board);
    // Zhinü's own board changes with every edit (D0260): the person's layer choices stay while it's the same board.
    if (!(s.from === "layout" && seen && seenKey.current === `${s.designId}|layout`)) setHidden(new Set(board.layers.filter((l) => !defaultVisible(l)).map((l) => l.id)));
    seenKey.current = `${s.designId}|${s.from}`;
    setHover(undefined);
  }
  // Selection sync and probe markers with the open schematic (D0067).
  const sideRef = useRef(side);
  sideRef.current = side;
  const client = z.src.client;
  const projectRef = useRef(z.project);
  projectRef.current = z.project;
  useEffect(() => {
    if (!main || !board || !client) return;
    return connectBoard({ viewer: viewerApi(board, () => sideRef.current), board, client, project: () => projectRef.current });
  }, [main, board, client]);
  // The other people on this cell (D0524): what they have selected, their pointers, and this window's pointer for them.
  const people = s.designId === designId ? z.src.people : NOBODY;
  useLayoutPeople(viewer, client, people, board, () => projectRef.current, z.dark);
  const pointerOut = usePointerOut(client, people.length > 0);
  useEffect(() => (people.length ? viewer.onPointer((p) => pointerOut(p && { view: "layout", x: p.x, y: p.y })) : undefined), [viewer, pointerOut, people.length > 0]);
  // Probes (and the link) follow the design as this page has it, e.g. right after an agent's probe.show arrives.
  useEffect(() => {
    if (main) refreshBoardMarkers();
  }, [main, z.project]);
  // Other panels are named after their board.
  useEffect(() => {
    if (!main && !row) onTitle?.(`Layout: ${s.title ?? "untitled"}`);
  }, [main, s.title, onTitle, !!row]);

  // Someone asked for 2D or 3D, or to frame the probes (D0071): done once, by the panel that's here.
  useEffect(() => {
    const r = s.request;
    // Whether there is a PCB to show has to be known, unless it says which.
    if (!r || (!r.show && !pcbKnown)) return;
    viewer.answered(r.serial);
    if (r.mode) setMode(r.mode);
    // Asked for by name; 2D and 3D are of the PCB, where there is one. Framing what's marked changes neither.
    if (r.show || (r.mode && !noPcb)) setAsked({ cell: showsCell, show: r.show ?? "pcb" });
    // Only the person's own Find (D0082) and Go to ask for these now (Q0044: showing never moves the view): after the view
    // for that mode is up and the markers are in.
    if (r.frameMarkers) setTimeout(() => view.current?.frame(viewer.markerPoints()), r.mode === "3d" ? 600 : 100);
    if (r.frameHighlight) setTimeout(() => view.current?.frame(viewer.highlightPoints()), r.mode === "3d" ? 600 : 100);
  }, [s.request, pcbKnown]);
  // What's shown (highlighted, probes and other markers) stays where it is (Q0044): off screen, a marker at the window's
  // edge with Go to. Hidden with its × until something else is shown.
  const boardMain = useRef<HTMLDivElement>(null);
  const shownKey = `${s.highlight.join(" ")}|${Object.entries(s.markers).filter(([k]) => !k.startsWith("pills:") && !k.startsWith(PEOPLE_MARKS)).map(([k, m]) => `${k}:${m.length}`).join(" ")}`;
  const [hiddenMarker, setHiddenMarker] = useState<string>();
  const shownPoints = () => (s.highlight.length ? viewer.highlightPoints() : viewer.markerPoints());
  // The design's STEP, fetched the first time 3D is shown.
  useEffect(() => {
    if (main && mode === "3d" && client) void loadDesignStep(client);
  }, [main, mode, board, client]);

  const visible = useCallback((id: string) => !hidden.has(id), [hidden]);

  const pick = useCallback((p: BoardPick | undefined) => {
    if (p) {
      viewer.highlight([p.pad ? padKey(p.refdes, p.pad) : p.refdes]);
      viewer.emitPick(p);
    } else viewer.highlight([]);
  }, [viewer]);

  const open = async (files: File[]) => {
    setError(undefined);
    try {
      // With a design open, the board is attached to it (saved with it, D0071); otherwise just viewed.
      const boardFiles = files.some((f) => !/\.(step|stp)$/i.test(f.name));
      if (main && boardFiles && z.project && can(z.src.client, "edit_design") && (await attachToDesign(z.src.client, z.src.designId, files))) {
        if (files.some((f) => /\.(step|stp)$/i.test(f.name))) setMode("3d");
        return;
      }
      const opened = await readBoardFiles(files);
      if (opened.board) viewer.openBoard(opened.board, { from: "file", title: files.find((f) => !/\.(step|stp)$/i.test(f.name))?.name ?? "Board" });
      if (opened.step) {
        viewer.openStep(opened.step.name, opened.step.data);
        setMode("3d");
      }
    } catch (e) {
      setError(`Couldn't open it: ${(e as Error).message.slice(0, 300)}`);
    }
  };

  const layerList = useMemo(() => [...(board?.layers ?? [])].sort((a, b) => a.order - b.order || a.id.localeCompare(b.id)), [board]);
  // Zhinü's own board (D0260): edited here, with its own layer list, keys and strip, in every layout window on the
  // cell (batch 28 e3, D0488: one look). A board with no cell layout behind it shows in the same editor, view only.
  const fixed = !!board && fixedBoard(s.from);
  const fixedLayout = useMemo(() => {
    if (!shown || !fixed || !z.has("layout")) return undefined;
    try {
      return layoutFromBoard(shown);
    } catch {
      return undefined; // not drawable as a layout: the plain viewer shows it
    }
  }, [shown, fixed, z.has("layout")]);
  const viewOnly = fixed || viewOnlyAsked;
  const editing = !onBreadboard && z.has("layout") && mode === "2d" && (s.from === "layout" || !!fixedLayout);
  if (editing) hadEditor.current = true;
  const canStart = main && !viewOnlyAsked && z.has("layout") && !!client && can(client, "edit_design") && !!z.project && s.from !== "layout";
  const start = useCallback((from: "board" | "schematic" | "blank", technology?: string) => {
    if (!client) return;
    client.call("layout.start", { from, ...(technology ? { technology } : {}) }).then((r) => toast(r.text.split("\n").slice(0, 2).join(" ")), (e: Error) => toast(e.message));
  }, [client]);
  useEffect(() => {
    if (!canStart) return;
    return registerCommands([
      ...(own ? [{ id: "board.start.board", title: "Edit this board in Zhinü (start its own layout from the board file)", words: ["layout", "edit board", "native layout", "own board"], where: "Layout", run: () => start("board") }] : []),
      { id: "board.start.schematic", title: "Place by schematic (start the cell's own layout from the schematic)", words: ["layout", "new board", "place parts", "pcb"], where: "Layout", run: () => start("schematic") },
      { id: "board.start.gf180", title: "Start a chip cell (GF180MCU) as the cell's layout", words: ["ic", "chip", "layout", "gf180", "cell"], where: "Layout", run: () => start("blank", "gf180mcu") },
    ]);
  }, [canStart, own, start]);
  // Viewing a layout (2D from a file, or 3D): the layout's Fit key works here too (F or Home, rebindable: batch 27 e21,
  // D0486); the layout editor has its own keys. Only after a click in this window, as the editor's keys.
  const fitKeys = useMemo(() => keymapOf(z.prefs, "layout").fit ?? [], [z.prefs]);
  useEffect(() => {
    const el = root.current;
    const win = el?.ownerDocument.defaultView;
    if (!el || !win || editing || !(board || onBreadboard)) return;
    let engaged = false;
    const down = (e: PointerEvent) => void (engaged = el.contains(e.target as Node));
    const key = (e: KeyboardEvent) => {
      if (!engaged || !el.isConnected || e.defaultPrevented || typingIn(e.target) || el.ownerDocument.querySelector(".help")) return;
      if (!actionIn({ fit: fitKeys }, comboOf(e))) return;
      // Before the app's own keys (capture, as the layout editor's): F here is the layout's Fit, not the schematic's.
      e.preventDefault();
      e.stopPropagation();
      view.current?.fit();
    };
    win.addEventListener("pointerdown", down, true);
    win.addEventListener("keydown", key, true);
    return () => (win.removeEventListener("pointerdown", down, true), win.removeEventListener("keydown", key, true));
  }, [editing, !!board, onBreadboard, fitKeys]);
  // Remove the design's board (D0327): its own layout and attached files go to the trash, the schematic stays; Undo brings it back.
  const canRemove = !viewOnly && !!client && can(client, "edit_design") && !!z.project && s.designId === designId && (s.from === "layout" || s.from === "attached");
  // Off the row since batch 28 e5 (D0489): the command list and the Workspace tree's Layout row keep it.
  const removeBoard = useCallback(() => removeLayout(client), [client]);
  useEffect(() => {
    if (!canRemove) return;
    return registerCommands([{ id: "board.remove", title: "Remove layout (to the trash; the schematic stays)", words: ["delete board", "remove layout", "remove board", "clear board"], where: "Layout", run: removeBoard }]);
  }, [canRemove, removeBoard]);
  // The side panel (Layers): a command too (e5; no key: none free that fits).
  useEffect(() => {
    if (!editing) return;
    return registerCommands([{ id: "board.layers", title: "Show / hide the layers panel", words: ["layers", "side panel", "layer list", "hide layers"], where: "Layout", run: () => setLayersShown(!layersShown) }]);
  }, [editing, layersShown, setLayersShown]);
  // Checks (DRC, LVS, the review against the knowledge): a card on the board when asked for, not the side panel (e7, D0492).
  const [checksShown, setChecksShown] = useState(false);
  useEffect(() => {
    if (!editing && !onBreadboard) return; // asked for together with the PCB
    const on = (e: Event) => {
      const want = (e as CustomEvent<{ designId?: string } | undefined>).detail?.designId;
      if (!want || want === s.designId) setChecksShown(true);
    };
    window.addEventListener("zhinu-layout-checks", on);
    return () => window.removeEventListener("zhinu-layout-checks", on);
  }, [editing, onBreadboard, s.designId]);
  useEffect(() => {
    if (!editing) return;
    return registerCommands([{ id: "board.checks", title: "Show / hide checks (DRC, LVS, review against the knowledge)", words: ["drc", "lvs", "checks", "findings", "design rule check", "review"], where: "Layout", run: () => setChecksShown((v) => !v) }]);
  }, [editing]);
  // The layout editor's counts (ratsnest, a route in progress) go in the status line below (e6, D0492).
  const [statusSlot, setStatusSlot] = useState<HTMLSpanElement | null>(null);
  // The window's bar says so (e3): "Layout (view only)".
  // On the title's words, not the row object (new each render: setting the title each render looped, items.spec).
  const rowTitle = row ? (viewOnly && board ? "Layout (view only)" : "Layout") : undefined;
  useEffect(() => {
    if (rowTitle) onTitle?.(rowTitle);
  }, [rowTitle, onTitle]);
  const toggleViewOnly = () => (prefs ? prefs.setViewOnly(!prefs.viewOnly) : setOwnViewOnly(!ownViewOnly));
  const [exporting, setExporting] = useState(false);
  const info = describe(board, hover);

  // DRC + LVS findings (D0266) and the layout review: a card on the layout editor's board when asked for (e7, D0492), else over the viewer.
  const checkPane = board && mode === "2d" && z.has("layout") && z.src.client && ((designId && s.designId === designId && s.from !== "sketch") || s.title === GF180_SAMPLE_TITLE) ? (
    <CheckSection client={z.src.client} {...(designId ? { designId } : {})} viewer={viewer} view={view} canEdit={can(z.src.client, "edit_design")} sample={s.title === GF180_SAMPLE_TITLE} {...(editing ? { onClose: () => setChecksShown(false) } : {})}>
      {editing && s.title !== GF180_SAMPLE_TITLE && <Suspense fallback={null}><LayoutReviewChecks /></Suspense>}
      <FabSection client={z.src.client} {...(designId ? { designId } : {})} sample={s.title === GF180_SAMPLE_TITLE} />
    </CheckSection>
  ) : null;
  if (onBreadboard) return (
    <div className="board-panel" ref={root} data-mode="breadboard">
      <div className={`toolbar${row ? " win-bar win-row layout-row" : ""}`} {...(row?.attrs ?? {})} {...(row?.onActivate ? { onPointerDownCapture: row.onActivate } : {})}>
        {row?.lead}
        {choice}
        {row?.find}
        <button type="button" className="chip" onClick={() => void openInNiulang(z.src.client, { folders: z.src.designs.find((d) => d.id === showsCell)?.folders ?? [] }, z.project?.name ?? showsCell, toast, madeToo ? undefined : "breadboard")} title={`Move parts and wires, or update it from the schematic${madeToo ? "; the assembly's other parts show there too" : ""}`}>Open in Niulang</button>
        {madeToo && <span className="muted" data-testid="assembly-rest">Its mechanical parts show in Niulang only, so far</span>}
      </div>
      <div className="board-main" ref={boardMain}>
        <Suspense fallback={<div className="panel-empty">Loading 3D…</div>}>
          <Breadboard3D ref={view} key={showsCell} client={z.src.client!} cell={showsCell} background={z.dark ? BG_2D : "#dfe2e6"} />
        </Suspense>
      </div>
    </div>
  );
  return (
    <div className="board-panel" ref={root} data-mode={mode} data-highlight={s.highlight.join(" ")} data-view-only={viewOnly ? "" : undefined}
      onDragOver={(e) => e.dataTransfer.types.includes("Files") && e.preventDefault()}
      onDrop={(e) => {
        // Board files dropped on a layout window open in it (e5: the row's Open… went).
        if (!e.dataTransfer.files.length) return;
        e.preventDefault();
        e.stopPropagation();
        void open([...e.dataTransfer.files]);
      }}>
      {/* The white row (d11, M1 §1): the cell pill, 2D / 3D, Top side / Bottom side, Find, then the rest. */}
      <div className={`toolbar${row ? " win-bar win-row layout-row" : ""}`} {...(row?.attrs ?? {})} {...(row?.onActivate ? { onPointerDownCapture: row.onActivate } : {})}>
        {row?.lead}
        {choice}
        <div className="seg" role="group" aria-label="View">
          <button className={mode === "2d" ? "on" : ""} aria-pressed={mode === "2d"} onClick={() => setMode("2d")} disabled={!board}>2D</button>
          <button className={mode === "3d" ? "on" : ""} aria-pressed={mode === "3d"} onClick={() => setMode("3d")} disabled={!board}>3D</button>
        </div>
        <button onClick={() => setSide(side === "top" ? "bottom" : "top")} disabled={!board} aria-label="Flip board" title="Look at the other side">
          {side === "top" ? "Top side" : "Bottom side"}
        </button>
        {row?.find}
        {/* Checks of this cell's layout (batch 34 w1, Q0029); its Outputs ▾ went, the fab files are listed in Export… (batch 35 n1, D0516). */}
        {board && (main || own) && s.designId && <ViewBarChips kind="layout" cell={s.designId} />}
        {/* Without the layout add-on (core only) there is no layout editor: the board viewer's own layer list stays. */}
        {!z.has("layout") && mode === "2d" && (
          <span className="layers-wrap">
            <button onClick={() => setLayersOpen(!layersOpen)} disabled={!board} aria-expanded={layersOpen}>Layers</button>
            {layersOpen && board && (
              <div className="layers-pop" role="dialog" aria-label="Layers">
                {layerList.map((l) => (
                  <label key={l.id}>
                    <input type="checkbox" checked={!hidden.has(l.id)} onChange={(e) => {
                      const next = new Set(hidden);
                      if (e.target.checked) next.delete(l.id);
                      else next.add(l.id);
                      setHidden(next);
                    }} />
                    {l.name}
                  </label>
                ))}
              </div>
            )}
          </span>
        )}
        {editing && <button type="button" className={`chip${layersShown ? " on" : ""}`} aria-pressed={layersShown} onClick={() => setLayersShown(!layersShown)} title="Show or hide the side panel (layers): off gives the board the whole width">Layers</button>}
        {board && (
          <button type="button" className={`chip${viewOnly ? " on" : ""}`} aria-pressed={viewOnly} disabled={fixed} onClick={toggleViewOnly}
            title={fixed ? "A board file with no cell layout behind it: there is nothing here to edit (start the cell's own layout from it to edit)" : viewOnly ? "View only: the editing tools are off in this window. Click to edit again" : "Take the editing tools off in this window (a guard against slips; other windows and the agent can still edit)"}>View only</button>
        )}
        {mode === "3d" && s.step && (
          <label className="step-toggle" title={stepInfo?.match ? `${stepInfo.match.matched.size} of ${board?.footprints.length} parts matched (${[...stepInfo.match.matched.values()].filter((p) => p.match === "name").length} by name)` : s.step.name}>
            <input type="checkbox" checked={useStep} onChange={(e) => setUseStep(e.target.checked)} /> STEP
            {stepInfo?.loading ? " (reading…)" : stepInfo?.match ? ` (${stepInfo.match.matched.size}/${board?.footprints.length} matched)` : ""}
          </label>
        )}
        {/* d11: Find is the white row's field, Fit is in the bottom toolbar (d16), a new layout window is the top bar's Layout button (L7). A board view with no row (a fab view) keeps its Find. */}
        {!row && <button onClick={openFind} disabled={!board || !z.project} title="Find a part, pin or net and show it on the schematic and this layout (Ctrl+F)">Find</button>}
        {board && s.designId === designId && z.project && <button type="button" className="chip" onClick={() => setExporting(true)} title="Export the cell: fab files to make it, or files for another tool (or ask the chat)">Export…</button>}
        <input ref={file} type="file" accept=".kicad_pcb,.json,.step,.stp,.gbr,.ger,.gtl,.gbl,.gto,.gbo,.gts,.gbs,.gtp,.gbp,.gm1,.gko,.g1,.g2,.g3,.g4,.drl,.xln,.exc,.ipc,.356,.d356,.csv,.pos,.txt" multiple hidden onChange={(e) => e.target.files && void open([...e.target.files])} aria-label="Board file" />
      </div>
      <div className="board-main" ref={boardMain}>
        {!board ? (
          <div className="panel-empty">
            <p>No layout open.</p>
            <p>
              <button className="link" onClick={() => file.current?.click()}>Open a board file…</button> or{" "}
              <button className="link" onClick={() => viewer.openBoard(exampleBoard(), { from: "example", title: "Example board" })}>show the example board</button>
            </p>
          </div>
        ) : editing ? (
          <Suspense fallback={<div className="panel-empty">Loading the layout editor…</div>}>
            <LayoutEditor board={fixedLayout ? shown! : board} side={side} hidden={hidden} setHidden={setHidden} highlight={s.highlight} background={BG_2D} viewRef={view} onHover={(h) => setHover(h as Hit | { net: string } | undefined)} {...(checksShown && checkPane ? { checks: checkPane } : {})} statusSlot={statusSlot} viewOnly={viewOnly} {...(fixedLayout ? { fixed: fixedLayout, onPick: pick } : {})} sidePanel={layersShown} onMenu={onMenu} />
          </Suspense>
        ) : mode === "2d" ? (
          <>
            <Board2D ref={view} board={shown!} side={side} visible={visible} highlight={s.highlight} background={BG_2D} grid={!sketchShown && !!z.prefs.gridBackground?.layout} highlightColor="#ffffff" onHover={setHover} onPick={pick} keepView={sketchShown} {...(sketchShown ? {} : { onMenu: (h: Hit | { net: string }, c: { x: number; y: number }) => onMenu(h, c) })} />
            {sketchShown && !ink && !bs?.strokes.length && boardChecked && (
              <div className="board-blank-hint">
                <p>No board yet. <button className="link" onClick={() => setInk(true)}>Draw it here</button>: the outline, connector marks on its edges, holes, keep-outs.</p>
                <p>
                  Or <button className="link" onClick={() => file.current?.click()}>open a board file…</button> or{" "}
                  <button className="link" onClick={() => viewer.openBoard(exampleBoard(), { from: "example", title: "Example board" })}>show the example board</button>
                </p>
              </div>
            )}
          </>
        ) : (
          <Suspense fallback={<div className="panel-empty">Loading 3D…</div>}>
            <Board3D
              ref={view}
              board={shown!}
              side={side}
              highlight={s.highlight}
              background={z.dark ? BG_2D : "#dfe2e6"}
              highlightColor="#ffd84a"
              useStep={useStep}
              onHover={setHover}
              onPick={pick}
              onStep={setStepInfo}
              {...(client ? { client } : {})}
              onModels={setModelsInfo}
            />
          </Suspense>
        )}
        {/* Before the check pane and cards, so they stay on top of it (fixABV). */}
        {board && shownKey !== "|" && hiddenMarker !== shownKey && (
          <EdgeMarker
            host={boardMain.current}
            // Clear of the check pane, the layout's cards and the layer pop-up (fixABV).
            avoid=".check-pane, .layout-cards > *, .layers-pop, [role=dialog]"
            area={() => {
              // The board's own canvas, not the side panels (Layers) beside it.
              const h = boardMain.current?.getBoundingClientRect();
              const c = boardMain.current?.querySelector("canvas")?.getBoundingClientRect();
              if (!h || !c) return undefined;
              // Nor the check pane over the canvas's right side (fixABV): the marker points from the part you can see.
              const pane = boardMain.current?.querySelector(".check-pane")?.getBoundingClientRect();
              const right = pane && pane.width > 0 && pane.left > c.left && pane.left < c.right ? pane.left - 8 : c.right;
              return { x: c.left - h.left, y: c.top - h.top, w: right - c.left, h: c.height };
            }}
            where={() => {
              const h = boardMain.current?.getBoundingClientRect();
              if (!h) return undefined;
              return shownPoints().flatMap((p) => {
                const c = viewer.screenOf({ point: p, side });
                return c ? [{ x: c.x - h.left, y: c.y - h.top }] : [];
              });
            }}
            label={s.highlight.length ? s.highlight.slice(0, 3).join(", ") + (s.highlight.length > 3 ? " …" : "") : "What's marked"}
            onGo={() => view.current?.frame(shownPoints())}
            onClose={() => setHiddenMarker(shownKey)}
          />
        )}
        {/* In the board's own area, so it never reaches under the start line or the status line below (batch-12 merge: the start line covered the Fab section's Write). */}
        {!editing && checkPane}
        {(!editing || !!fixedLayout) && !checkPane && s.fab && <FabReadBack fab={s.fab} {...(client ? { client } : {})} onShowFile={(path) => z.openFile(`disk:design:${path}`)} />}
      </div>
      {canStart && (own || sketchShown || !board) && (
        <div className="board-start" role="note">
          {own ? <>Edit this board here: <button className="link" onClick={() => start("board")}>start Zhinü's own layout from it</button> · or </> : <>No layout of its own yet: </>}
          <button className="link" onClick={() => start("schematic")}>place by schematic</button>
          <span className="muted"> (or / for more)</span>
        </div>
      )}
      {/* Viewing (not editing): the bottom toolbar's Fit (d16, D0470); the layout editor's key strip has its own. */}
      {!editing && board && (
        <div className="key-strip" role="toolbar" aria-label="Keys for Layout">
          <span className="key-strip-ctx">Layout:</span>
          <button type="button" className="chip key-strip-k" onClick={() => view.current?.fit()} title={`Zoom to fit (${fitKeys.map(showCombo).join(" or ")}, or double-click the board)`}>Fit</button>
        </div>
      )}
      {exporting && <ExportForm section="make" view="layout" onClose={() => setExporting(false)} />}
      {menu && <AskMenu x={menu.x} y={menu.y} title={menu.title} ask={menu.ask} items={menu.items} onClose={() => setMenu(undefined)} />}
      {reworkAsk && <ReworkMenu {...reworkAsk} client={z.src.client} onClose={() => setReworkAsk(undefined)} />}
      <div className="board-status" role="status">
        {error ?? stepInfo?.error ?? info ?? (!boardChecked && !own ? (loadingBoard ? "Loading this cell's layout…" : "") : sketchShown ? (bs ? `Board sketch · ${board?.outline.length ? "" : "no outline yet · "}${FROM.sketch}` : "No board yet: draw it with Draw, or open a board file") : board ? `${board.footprints.length} parts · ${board.source.files.join(", ")}${board.warnings.length ? ` · ${board.warnings.length} warnings` : ""} · ${FROM[s.from ?? "file"] ?? ""}${s.fillsLoading ? " · loading copper pours…" : ""}${mode === "3d" && !(useStep && stepInfo?.match) && modelsNote(modelsInfo) ? ` · ${modelsNote(modelsInfo)}` : ""}` : "")}
        {/* A board file too (batch 29 f1, D0496): its "N nets unrouted" from the background connectivity. */}
        {editing && <span ref={setStatusSlot} className="layout-status" />}
      </div>
    </div>
  );
}

function describe(board: Board | undefined, h: Hit | { net: string } | undefined): string | undefined {
  if (!board || !h) return undefined;
  if (!("refdes" in h)) return `Net ${h.net}`;
  const f = board.footprints.find((x) => x.refdes === h.refdes);
  const pad = h.pad ? f?.pads.find((p) => p.number === h.pad) : undefined;
  return [
    `${h.refdes}${f?.value ? ` (${f.value})` : ""}`,
    h.pad ? `pad ${h.pad}${pad?.pinFunction ? ` ${pad.pinFunction}` : ""}` : f?.side === "bottom" ? "bottom side" : undefined,
    h.net ? `net ${h.net}` : h.pad ? "no net" : undefined,
    f?.testPoint ? "test point" : undefined,
  ]
    .filter(Boolean)
    .join(" · ");
}
