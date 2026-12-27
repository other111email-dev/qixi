/**
 * The board viewer's API (D0066): what importers, probe overlays (D0067) and
 * schematic↔board selection sync call. Each board panel has its own viewer
 * (`viewerFor(id)`); `boardViewer` is the main one, showing the design's board.
 *
 *   openBoard(board)                    show a board (importers call this)
 *   onPick(fn)                          a pad or part was clicked: {refdes, pad?, net?}
 *   highlight(keys)                     "U3.7" (padKey) or "U3" (whole part)
 *   setMarkers(source, markers)         probe markers etc., anchored to a pad or board point
 *   addOverlay(draw)                    custom drawing in screen space on both views
 *   repaintOverlays()                   overlays again over the 2D view's cached board (a drag, e15)
 *   screenOf(anchor)                    where an anchor is on screen now (client px), for HTML tooltips
 *
 * Markers and overlays are drawn at a fixed on-screen size, in a 2D canvas
 * over the 2D or 3D view, with the same `project` function, so a probe
 * marker looks the same in both.
 */
import { Board, padIndex, type Footprint, type Pad, type Point, type Side } from "@zhinu/board";
import type { FabView } from "@zhinu/core";
import { drawProbe, PROBE, PROBE_SCALE, probeAngle, type Polarity, type ProbePlacement } from "@zhinu/render";
import { placeBoardProbes } from "./probe-obstacles.ts";
import { createContext, useContext, useSyncExternalStore } from "react";

export interface BoardPick {
  refdes: string;
  /** Pad number, when a pad (not the part body) was clicked. */
  pad?: string;
  /** Board net of the pad. */
  net?: string;
}

/** Marker sources that aren't something being shown to this person: other people's selections (D0524; the edge marker and Go to leave them out). */
export const PEOPLE_MARKS = "people:";

/** Where a marker sits: on a pad (by `padKey`, e.g. "U3.7") or at a board point (mm) on one side. */
export type BoardAnchor = { pad: string } | { point: Point; side?: Side };

export interface BoardMarker {
  id: string;
  at: BoardAnchor;
  /** CSS colour; probes use red and black. */
  color: string;
  /** "probe": a probe tip pointing at the anchor; "ring": a circle round it; "arrow": an arrow pointing at it; "dot". */
  style?: "probe" | "ring" | "arrow" | "dot" | "pad";
  /** "pad": the pad's own size (mm) and rotation (degrees CCW as drawn): a thick outline round it (a mark's highlight, D0518). */
  padBox?: { w: number; h: number; rotation: number };
  /** A ring round a part: its radius on the board (mm), drawn at least `size` px across (batch 27 e1). */
  radiusMm?: number;
  /** The probe glyph's colour instead of its polarity's (a find pill's colour, D0458). */
  glyphColor?: string;
  /** Short text next to it ("+", "GND", "TP3"). */
  label?: string;
  /** Size on screen in px (default 40). */
  size?: number;
  /**
   * A lean someone set for the probe body (kept as it is). Without one, probes with a `polarity` are placed by the one
   * placement the schematic uses (D0490: clear of text, parts, pads and tracks, pairs leaning apart, never crossing
   * when anything else fits); the older drawn probe without a polarity leans right.
   */
  lean?: "left" | "right";
  /** A probe marker drawn as the shared red/black probe glyph (packages/render probe.ts, item 10), the same as on the schematic. */
  polarity?: Polarity;
}

/** What a custom overlay gets to draw with: board mm → screen px of the current view. */
export interface OverlayView {
  mode: "2d" | "3d";
  /** Which side the camera looks at. */
  side: Side;
  /** Screen px (relative to the overlay canvas) of a board point, or undefined when off screen / behind. */
  project(p: Point, side?: Side): { x: number; y: number } | undefined;
  /** Screen px of an anchor (pad centre or point). */
  anchor(a: BoardAnchor): { x: number; y: number } | undefined;
  /** Approximate px per mm at the board's centre. */
  scale: number;
}
export type BoardOverlay = (ctx: CanvasRenderingContext2D, view: OverlayView) => void;

/** What a layout window shows of its cell: the PCB, or the schematic built on a breadboard (batch 47 item 2). */
export type BoardShows = "pcb" | "breadboard";
export interface BoardRequest { mode?: "2d" | "3d"; show?: BoardShows; frameMarkers?: boolean; frameHighlight?: boolean }
/** `zhinu-board-open`'s detail: whose window, and what is asked of it. Taken (`preventDefault`) by the App when it gave `request` to another window on the cell. */
export interface BoardOpen { id: string; request?: BoardRequest }

interface State {
  board?: Board;
  /** Bumped on every openBoard, so views refit. */
  serial: number;
  highlight: string[];
  markers: Record<string, BoardMarker[]>;
  overlays: BoardOverlay[];
  /** A whole-board STEP file loaded for the 3D view. */
  step?: { name: string; data: Uint8Array };
  /** The design this board belongs to (D0071); none for a board opened on its own (e.g. the example). */
  designId?: string;
  /** "attached" | "kicad" | "file" | "example": shown in the panel. */
  from?: string;
  /** The board was sent without its zone fills, which are on their way (batch-6 B). */
  fillsLoading?: boolean;
  /** Shown as the panel title for boards that aren't the design's (e.g. a file from an opened folder). */
  title?: string;
  /** A fab folder read back (Items → Outputs → Fab files, D0338): its files, drill sizes and README beside the drawn Gerbers. */
  fab?: Omit<FabView, "board">;
  /** What someone asked the panel to do (a mode, framing the markers); kept until a panel is there to do it (D0071). */
  request?: BoardRequest & { serial: number };
}

/**
 * One viewer per board panel. The main panel ("board") shows the open
 * design's own board and is linked to the schematic and the chat (D0071);
 * more panels show other boards side by side (D0072).
 */
export function createBoardViewer(id: string) {
  let state: State = { serial: 0, highlight: [], markers: {}, overlays: [] };
  const subs = new Set<() => void>();
  const picks = new Set<(p: BoardPick) => void>();
  const pointerFns = new Set<(p: Point | undefined) => void>();
  const set = (patch: Partial<State>) => {
    state = { ...state, ...patch };
    for (const f of subs) f();
  };
  /** Screen positions from the views currently showing the board (registered by Board2D/Board3D). */
  const projectors = new Set<{ active(): boolean; screenOf(a: BoardAnchor): { x: number; y: number } | undefined }>();
  /** The 2D views' "overlays again over the cached board" (e15, D0487). */
  const repainters = new Set<() => void>();

  let asked = 0;
  const viewer = {
    id,
    get: () => state,
    subscribe(f: () => void) {
      subs.add(f);
      return () => void subs.delete(f);
    },
    /** Show a board. Throws (zod) if it isn't a valid board model. Opens its board panel (App listens). */
    /** The cell of the board shown has a new id (Qixi Q0084): the board and its view stay. */
    renamed(from: string, to: string) {
      if (state.designId === from) set({ designId: to });
    },
    openBoard(board: Board, opts: { reveal?: boolean; designId?: string; from?: string; title?: string; fillsLater?: boolean; fab?: Omit<FabView, "board"> } = {}) {
      const parsed = Board.parse(board);
      set({ board: parsed, serial: state.serial + 1, highlight: [], designId: opts.designId, from: opts.from, title: opts.title, fillsLoading: !!opts.fillsLater, fab: opts.fab, ...(state.step && parsed.step !== state.step.name ? { step: undefined } : {}) });
      if (opts.reveal !== false) viewer.reveal();
    },
    /**
     * The zone fills of the board shown, sent after it (batch-6 B); ignored if another board is shown by now.
     * Not run through zod like openBoard: they come from the session, and copying vme-wren's 29 MB of
     * points once more is what this is avoiding; only their shape is checked.
     */
    addFills(board: Board, zones: Board["zones"]) {
      if (state.board !== board) return;
      if (!Array.isArray(zones) || zones.some((z) => typeof z?.layer !== "string" || !Array.isArray(z.polygons))) throw new Error("Not zone fills");
      set({ board: { ...board, zones }, fillsLoading: false });
    },
    /** Bring this board's panel forward (App opens one if needed), optionally in 2D or 3D. */
    reveal(mode?: "2d" | "3d", opts: { frameMarkers?: boolean; frameHighlight?: boolean; show?: BoardShows } = {}) {
      const request: BoardRequest = { ...(mode ? { mode } : {}), ...opts };
      const asks = Object.keys(request).length > 0;
      // The page's own reveal may bring another window on the cell forward (App, D0488): then that one does it.
      const taken = typeof window !== "undefined" && !window.dispatchEvent(new CustomEvent<BoardOpen>("zhinu-board-open", { cancelable: true, detail: { id, ...(asks ? { request } : {}) } }));
      if (asks && !taken) viewer.ask(request);
    },
    /** What the panel is to do, without bringing it forward; kept until a panel is there. */
    ask(request: BoardRequest) {
      set({ request: { ...request, serial: ++asked } });
    },
    /** Done: a window opened later, perhaps on another cell, mustn't do it again. */
    answered(serial: number) {
      if (state.request?.serial === serial) set({ request: undefined });
    },
    /** What its panel shows now; Find picks on the breadboard while that is it. */
    shows: "pcb" as BoardShows,
    /** Board points of what's highlighted: a pad ("U3.7") or every pad of a part ("U3"), for framing it (D0082). */
    highlightPoints(): Point[] {
      const b = state.board;
      if (!b || !state.highlight.length) return [];
      const keys = new Set(state.highlight);
      return b.footprints.flatMap((f) => (keys.has(f.refdes) ? f.pads.map((p) => p.at) : f.pads.filter((p) => keys.has(`${f.refdes}.${p.number}`)).map((p) => p.at)));
    },
    /** Board points of the markers shown (for framing them): probes and the like, not find pills' markers (their
     * sources start with "pills:"), so framing an agent's probes doesn't also frame every pill's part. */
    markerPoints(): Point[] {
      const b = state.board;
      if (!b) return [];
      return Object.entries(state.markers).filter(([k]) => !k.startsWith("pills:") && !k.startsWith(PEOPLE_MARKS)).flatMap(([, ms]) => ms).flatMap((m) => anchorPoint(b, m.at)?.point ?? []);
    },
    /** A whole-board STEP file for the 3D view's real look. */
    openStep(name: string, data: Uint8Array) {
      set({ step: { name, data } });
    },
    closeBoard() {
      set({ board: undefined, highlight: [], step: undefined, designId: undefined, from: undefined, title: undefined, fillsLoading: false });
    },
    onPick(fn: (p: BoardPick) => void): () => void {
      picks.add(fn);
      return () => void picks.delete(fn);
    },
    /** The pointer over the 2D board (board mm), or undefined when it leaves; for the other people here (D0524). */
    onPointer(fn: (p: Point | undefined) => void): () => void {
      pointerFns.add(fn);
      return () => void pointerFns.delete(fn);
    },
    emitPointer(p: Point | undefined) {
      for (const f of pointerFns) f(p);
    },
    /** Called by the views when something is clicked. */
    emitPick(p: BoardPick) {
      for (const f of picks) f(p);
    },
    /** Highlight pads ("U3.7") or whole parts ("U3"); [] clears. */
    highlight(keys: string[]) {
      set({ highlight: [...keys] });
    },
    /** Replace the markers of one source (e.g. "probes"); [] removes them. */
    setMarkers(source: string, markers: BoardMarker[]) {
      const { [source]: _, ...rest } = state.markers;
      set({ markers: markers.length ? { ...rest, [source]: markers } : rest });
    },
    addOverlay(draw: BoardOverlay): () => void {
      set({ overlays: [...state.overlays, draw] });
      return () => set({ overlays: state.overlays.filter((d) => d !== draw) });
    },
    /** Client (page) px of an anchor in the board view in front, if one is showing it. */
    screenOf(a: BoardAnchor): { x: number; y: number } | undefined {
      for (const p of projectors) if (p.active()) return p.screenOf(a);
      for (const p of projectors) return p.screenOf(a);
      return undefined;
    },
    /**
     * Draw the overlays again over the board image the 2D view kept (a drag's pointer move, e15, D0487):
     * no React render, no board redraw. Overlays read what they draw when called.
     */
    repaintOverlays() {
      for (const r of repainters) r();
    },
    /** For the 2D view. */
    registerRepaint(fn: () => void): () => void {
      repainters.add(fn);
      return () => void repainters.delete(fn);
    },
    /** For the views. */
    registerProjector(p: { active(): boolean; screenOf(a: BoardAnchor): { x: number; y: number } | undefined }) {
      projectors.add(p);
      return () => void projectors.delete(p);
    },
  };
  return viewer;
}
export type BoardViewer = ReturnType<typeof createBoardViewer>;

/** The main board panel's viewer: the open design's board (D0071). */
export const MAIN_BOARD = "board";
export const boardViewer = createBoardViewer(MAIN_BOARD);
const viewers = new Map<string, BoardViewer>([[MAIN_BOARD, boardViewer]]);

/** The viewer of a board panel, made on first use. */
export function viewerFor(id: string = MAIN_BOARD): BoardViewer {
  let v = viewers.get(id);
  if (!v) viewers.set(id, (v = createBoardViewer(id)));
  return v;
}
export const dropViewer = (id: string) => id !== MAIN_BOARD && viewers.delete(id);

/** Which viewer the board components below a panel use. */
export const BoardViewerContext = createContext<BoardViewer>(boardViewer);
export const useViewer = () => useContext(BoardViewerContext);

/** Open the board viewer from the browser console or a test: `zhinuBoard.openBoard(json)`. */
if (typeof window !== "undefined") (window as unknown as { zhinuBoard: typeof boardViewer }).zhinuBoard = boardViewer;

export function useBoardState(): State {
  const v = useViewer();
  return useSyncExternalStore(v.subscribe, v.get);
}

/** Highlight keys resolved: pads (by footprint + pad object) and whole footprints. */
export function resolveHighlight(board: Board, keys: string[]): { pads: Set<Pad>; footprints: Set<Footprint> } {
  const index = padIndex(board);
  const pads = new Set<Pad>(), footprints = new Set<Footprint>();
  for (const k of keys) {
    const hit = index.get(k);
    if (hit) for (const h of hit) pads.add(h.pad);
    else for (const f of board.footprints) if (f.refdes === k) footprints.add(f);
  }
  return { pads, footprints };
}

/** Board point of an anchor (pad centre, first copy) and the side it's on. */
export function anchorPoint(board: Board, a: BoardAnchor): { point: Point; side: Side } | undefined {
  if ("point" in a) return { point: a.point, side: a.side ?? "top" };
  const hit = padIndex(board).get(a.pad)?.[0];
  return hit ? { point: hit.pad.at, side: hit.footprint.side } : undefined;
}

const PROBE_FONT = "system-ui, sans-serif";

/**
 * Where each probe glyph leans (D0490): one placement with the schematic's (packages/render probe-place.ts), against
 * what the board draws near the tips, in screen px. A marker's own `lean` is kept.
 */
function probeLeans(ctx: CanvasRenderingContext2D, view: OverlayView, board: Board | undefined, markers: BoardMarker[]): Map<BoardMarker, ProbePlacement> {
  const out = new Map<BoardMarker, ProbePlacement>();
  if (!board) return out;
  const list: { m: BoardMarker; at: Point; screen: { x: number; y: number } }[] = [];
  for (const m of markers) {
    if ((m.style ?? "probe") !== "probe" || !m.polarity) continue;
    const a = anchorPoint(board, m.at), screen = view.anchor(m.at);
    if (a && screen) list.push({ m, at: a.point, screen });
  }
  if (!list.length) return out;
  ctx.save();
  ctx.font = `bold ${Math.round(PROBE.font * PROBE_SCALE)}px ${PROBE_FONT}`;
  const probes = list.map(({ m, at, screen }) => ({
    at, screen, polarity: m.polarity!, labelWidth: m.label ? ctx.measureText(m.label).width : 0,
    ...("pad" in m.at ? { part: m.at.pad.slice(0, m.at.pad.lastIndexOf(".")) } : {}),
    ...(m.lean ? { angle: m.lean === "left" ? probeAngle("black") : probeAngle("red") } : {}),
  }));
  ctx.restore();
  const placed = placeBoardProbes(board, (p) => view.project(p, view.side), view.scale, probes);
  list.forEach((x, i) => placed[i] && out.set(x.m, placed[i]!));
  // For tests (e2e probe placement): the last placement in each view, by marker id.
  const g = globalThis as { zhinuBoardProbeLeans?: Record<string, unknown> };
  g.zhinuBoardProbeLeans = { ...g.zhinuBoardProbeLeans, [view.mode]: list.map((x, i) => ({ id: x.m.id, ...placed[i] })) };
  return out;
}

/** Draws markers (shared by 2D and 3D). Probes: the shared glyph, placed as on the schematic (D0490); others a ring, arrow or dot. */
export function drawMarkers(ctx: CanvasRenderingContext2D, view: OverlayView, markers: BoardMarker[], board?: Board) {
  // For tests (e2e pill-markers.spec): what each view drew last, in overlay px.
  const drawn: { id: string; style: string; x: number; y: number; r?: number; length?: number; angle?: number }[] = [];
  const g = globalThis as { zhinuBoardMarks?: Record<string, unknown> };
  g.zhinuBoardMarks = { ...g.zhinuBoardMarks, [view.mode]: drawn };
  const leans = probeLeans(ctx, view, board, markers);
  for (const m of markers) {
    const p = view.anchor(m.at);
    if (!p) continue;
    const s = m.size ?? 40;
    const d = m.lean === "left" ? -1 : 1;
    ctx.save();
    ctx.lineJoin = "round";
    if ((m.style ?? "probe") === "probe" && m.polarity) {
      // The shared glyph (item 10): same size and shape as on the schematic. The board is a dark backdrop in
      // both views (green/black PCB), so the outline is light and the black probe never disappears; the 3D
      // view draws it on its overlay canvas, a screen-space sprite with the tip on the pad.
      const placed = leans.get(m);
      const angle = placed ? placed.angle : m.lean === "left" ? probeAngle("black") : m.lean === "right" ? probeAngle("red") : undefined;
      drawProbe(ctx, p, m.polarity, { label: m.label, darkBackdrop: true, angle, fontFamily: PROBE_FONT, ...(placed ? { labelAlign: placed.labelAlign } : {}), ...(m.glyphColor ? { color: m.glyphColor } : {}) });
      drawn.push({ id: m.id, style: "probe", x: p.x, y: p.y, ...(angle !== undefined ? { angle } : {}) });
      ctx.restore();
      continue;
    }
    if (m.style === "pad") {
      // A highlight mark on the layout (D0518): a thick outline in the mark's colour round the pad itself, white
      // under it so it shows on the dark board, at least 8 px across at any zoom.
      const b = m.padBox ?? { w: 1, h: 1, rotation: 0 };
      const w = Math.max(b.w * view.scale + 6, 8), h = Math.max(b.h * view.scale + 6, 8);
      ctx.translate(p.x, p.y);
      ctx.rotate(((view.side === "bottom" ? 1 : -1) * b.rotation * Math.PI) / 180);
      ctx.beginPath();
      ctx.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 4);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 6;
      ctx.stroke();
      ctx.strokeStyle = m.color;
      ctx.lineWidth = 4;
      ctx.stroke();
      drawn.push({ id: m.id, style: "pad", x: p.x, y: p.y });
      ctx.restore();
      continue;
    }
    if (m.style === "arrow") {
      // From up and to the left, head on the spot, `s` px long whatever the zoom (as the schematic's pill arrow).
      const ux = -0.8, uy = -0.6;
      const tail = { x: p.x + ux * s, y: p.y + uy * s };
      const ang = Math.atan2(p.y - tail.y, p.x - tail.x);
      const head = (w: number, color: string) => {
        ctx.strokeStyle = ctx.fillStyle = color;
        ctx.lineWidth = w;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(tail.x, tail.y);
        ctx.lineTo(p.x - Math.cos(ang) * 10, p.y - Math.sin(ang) * 10);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(p.x, p.y);
        ctx.lineTo(p.x - Math.cos(ang - 0.45) * 16, p.y - Math.sin(ang - 0.45) * 16);
        ctx.lineTo(p.x - Math.cos(ang + 0.45) * 16, p.y - Math.sin(ang + 0.45) * 16);
        ctx.closePath();
        ctx.fill();
      };
      // Outlined in white so it shows on the dark board.
      ctx.lineJoin = "round";
      ctx.save();
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 3;
      head(6, "#fff");
      ctx.stroke();
      ctx.restore();
      head(3, m.color);
      drawn.push({ id: m.id, style: "arrow", x: p.x, y: p.y, length: s });
      if (m.label) markerTag(ctx, { x: tail.x, y: tail.y }, m.label, m.color, -1);
      ctx.restore();
      continue;
    }
    if ((m.style ?? "probe") === "probe") {
      // Body: a tapered shaft from the tip to a grip, outlined in white so black shows on a dark board.
      const tip = { x: p.x + d * s * 0.08, y: p.y - s * 0.08 };
      const end = { x: p.x + d * s * 0.95, y: p.y - s * 0.95 };
      ctx.lineCap = "round";
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = s * 0.26 + 4;
      ctx.beginPath();
      ctx.moveTo(tip.x, tip.y);
      ctx.lineTo(end.x, end.y);
      ctx.stroke();
      ctx.strokeStyle = m.color;
      ctx.lineWidth = s * 0.26;
      ctx.stroke();
      // The needle: thin and grey, ending exactly on the spot.
      ctx.strokeStyle = "#e5e7eb";
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(p.x + d * s * 0.3, p.y - s * 0.3);
      ctx.stroke();
      ctx.fillStyle = m.color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4.5, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    } else if (m.style === "ring") {
      // A part's ring is round its pads (radiusMm), never smaller than `size` px across (batch 27 e1).
      const r = Math.max(s / 2, (m.radiusMm ?? 0) * view.scale + 6);
      ctx.beginPath();
      ctx.arc(p.x, p.y, r, 0, 2 * Math.PI);
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.strokeStyle = m.color;
      ctx.lineWidth = 3;
      ctx.stroke();
      drawn.push({ id: m.id, style: "ring", x: p.x, y: p.y, r });
      if (m.label) markerTag(ctx, { x: p.x + r * 0.72, y: p.y - r * 0.72 }, m.label, m.color, d);
      ctx.restore();
      continue;
    } else {
      ctx.fillStyle = m.color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, s / 4, 0, 2 * Math.PI);
      ctx.fill();
      ctx.stroke();
    }
    if (m.label) {
      // A filled tag in the probe's colour at the end of its body, on the outer side.
      ctx.font = "bold 14px system-ui, sans-serif";
      const w = ctx.measureText(m.label).width + 12, h = 22;
      const x = d > 0 ? p.x + s * 1.02 : p.x - s * 1.02 - w, y = p.y - s * 1.02 - h / 2;
      ctx.fillStyle = m.color;
      ctx.strokeStyle = "#fff";
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.roundRect(x, y, w, h, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#fff";
      ctx.textBaseline = "middle";
      ctx.fillText(m.label, x + 6, y + h / 2 + 0.5);
    }
    ctx.restore();
  }
}

/** A filled tag with `text` beside `at`, on the right (dir 1) or left (-1). */
function markerTag(ctx: CanvasRenderingContext2D, at: { x: number; y: number }, text: string, color: string, dir: number) {
  ctx.save();
  ctx.font = "bold 14px system-ui, sans-serif";
  const w = ctx.measureText(text).width + 12, h = 22;
  const x = dir > 0 ? at.x + 4 : at.x - 4 - w, y = at.y - h / 2;
  ctx.fillStyle = color;
  ctx.strokeStyle = "#fff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 6);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#fff";
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 6, y + h / 2 + 0.5);
  ctx.restore();
}

/** Highlight rings on pads, drawn on the overlay (3D uses it; 2D tints the copper instead). */
export function drawPadRings(ctx: CanvasRenderingContext2D, view: OverlayView, points: Point[], color: string) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2.5;
  for (const pt of points) {
    const p = view.project(pt);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 7, 0, 2 * Math.PI);
    ctx.stroke();
  }
  ctx.restore();
}
