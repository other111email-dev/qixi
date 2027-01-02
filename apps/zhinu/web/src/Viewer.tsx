/**
 * Canvas schematic viewer: pan, zoom (wheel / pinch), fit, pick, select by area.
 * Mouse, touch and pen all go through pointer events (D0020: same UI on phones).
 * With a mouse, as in KiCad (D0329): left-drag selects (a box by default), middle- or right-drag and
 * Space+left-drag pan, the wheel zooms (Shift+wheel and a trackpad's sideways scroll pan). Touch: one
 * finger pans, two pinch-zoom.
 */
import { BoxGrid, type Point } from "@zhinu/core";
import type { Scene, Theme } from "@zhinu/render";
import { clampScale, LOD, lodHit, placeSheetName, readablePx, zoomLimits } from "@zhinu/render";
import { typingIn } from "./app-keys.ts";
import { useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { drawScene, textBoxes, fieldKey, objectBoxes, type Tint, type View } from "./draw.ts";

export interface ViewerHandle {
  fit(): void;
  /** Paint the live layer again over the cached rest of the page (a drag's pointer move, e15, D0487): no React render. */
  redrawLive(): void;
  /** Move the camera to show a box (sheet mm): only for the person's own Go to and Find (Q0044: a show never moves the view). */
  focus(box: { min: { x: number; y: number }; max: { x: number; y: number } }): void;
}

/** `field`: on one of the part's texts (D0584). */
type Hit = { id: string; kind: string; field?: string } | undefined;

/**
 * Editing tool hooks (Editor.ts). Points are in sheet millimetres. A tool can
 * take over a press (`down` returns true), e.g. to drag a part, instead of panning.
 */
export interface ViewerTool {
  /** `mods`: Shift / Ctrl (or ⌘) held, which make a left-drag a selection box (D0329). */
  /** `touch`: a finger, which pans unless it starts on something selected (D0050). */
  down?(p: { x: number; y: number }, hit: Hit, mods?: { shift: boolean; ctrl: boolean; touch?: boolean }): boolean;
  /** The press the tool took is over without a drop: a second finger came down (a pinch), or the browser took the pointer. */
  cancel?(): void;
  /** `hover`: what is under the pointer when no button is down (undefined while dragging). */
  move?(p: { x: number; y: number }, hover?: Hit): void;
  up?(p: { x: number; y: number }): void;
  /** A click without dragging; return true if handled (then nothing is picked). */
  tap?(p: { x: number; y: number }, hit: Hit): boolean;
  doubleTap?(p: { x: number; y: number }, hit: Hit): boolean;
  cursor?: string;
}

/**
 * What moves during a drag (e15, D0487): drawn by the layer over a cached image of the rest of the page,
 * so a pointer move repaints only the moving parts and their wires.
 */
export interface LiveLayer {
  /** Objects the layer draws instead of the page (the moving parts and the wires that follow). */
  hidden: Set<string>;
  draw(ctx: CanvasRenderingContext2D, view: View): void;
  /** The layer shows an edit's result before the server's answer (an optimistic drop). */
  settled?: boolean;
}

/** How far a finger may wander and still be tapping, px: Android's own (ViewConfiguration TOUCH_SLOP, 8 dp). */
const TOUCH_SLOP = 8;
/** What a fingertip covers around its point, px: half the 24 px target WCAG 2.2 asks for at least (2.5.8). */
const FINGER = 12;
/** Android's ViewConfiguration DOUBLE_TAP_TIMEOUT. */
const DOUBLE_TAP_MS = 300;

/** A drag-selection on empty space (sheet mm). Box: `greedy` when dragged right-to-left (KiCad's rule). */
export interface AreaSelect {
  poly: { x: number; y: number }[];
  greedy: boolean;
  /** Shift: add to the selection. */
  add: boolean;
  /**
   * Ctrl+Shift: take away from it; Ctrl: toggle each (KiCad 9.0.8 common/tool/selection_tool.cpp
   * SELECTION_TOOL::setModifiersState: m_subtractive = Ctrl+Shift, m_additive = Shift, m_exclusive_or = Ctrl).
   */
  remove?: boolean;
  toggle?: boolean;
}

interface Props {
  scene: Scene;
  theme: Theme;
  /** Selected object ids, drawn in the highlight colour. */
  selected?: Set<string>;
  /** "infinite": no paper frame, Fit shows the circuit; "bounded": the paper is the drawing (D0037). */
  page?: "infinite" | "bounded";
  /** Mouse drag on empty space selects with this shape; right/middle drag pans. */
  selectShape?: "lasso" | "box";
  onSelectArea?(a: AreaSelect): void;
  highlightColor: string;
  /** Highlighted things, drawn in a colour instead of boxed (overlays, walkthroughs). */
  tint?: Tint;
  tool?: ViewerTool;
  /** Click: `add` with Shift (add to the selection), `toggle` with Ctrl. */
  /** `at`: where, in sheet coordinates. */
  onPick(id: string | undefined, kind?: string, mods?: { add: boolean; toggle: boolean }, at?: Point): void;
  /** Double-click on an object; `at` is where, in sheet mm (to find which exploded sub-sheet, D0081). */
  onOpen(id: string, kind: string, at: { x: number; y: number }): void;
  /** Right-click (a press that didn't pan): `at` in sheet mm, `client` where on the page (D0091). */
  onContextMenu?(at: { x: number; y: number }, client: { x: number; y: number }): void;
  /** Drawn under the schematic, in screen space (a proposal's removed things and soft edges, D0162). */
  drawUnder?: (ctx: CanvasRenderingContext2D, view: View) => void;
  /** Objects left out of the drawing, though still there (a proposal's new things while Before is held, D0162). */
  hidden?: Set<string>;
  /** Drawn on top of the schematic, in screen space (overlays, presence). */
  drawExtra?: (ctx: CanvasRenderingContext2D, view: View) => void;
  /** A drag in progress or just dropped (e15, D0487): drawn over a cached image of the rest. */
  live?: LiveLayer;
  /** The pointer moved over something (or nothing) with no button down; `at` in px within the viewer. */
  onHover?(id: string | undefined, kind: string | undefined, at: { x: number; y: number }, name?: string): void;
  /** Where the pointer is (sheet mm), pressed or not; undefined when it leaves: for the other people here (D0524). */
  onPointer?(at: Point | undefined): void;
  /** Called when the camera moves (for things drawn as HTML over the canvas, like notes). */
  onViewChange?: (view: View) => void;
  ref?: Ref<ViewerHandle>;
}

export function Viewer({ scene: fullScene, page = "infinite", theme, selected, selectShape = "lasso", onSelectArea, highlightColor, tint, tool, onPick, onOpen, onContextMenu, drawUnder, hidden, drawExtra, live, onViewChange, onHover, onPointer, ref }: Props) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawnScene = useRef<Scene | undefined>(undefined);
  /** The page without the live layer's objects, painted once per drag (and per pan / zoom during it). */
  const base = useRef<HTMLCanvasElement | undefined>(undefined);
  const liveNow = useRef(live);
  liveNow.current = live;
  const stamped = useRef<LiveLayer | undefined>(undefined);
  // Infinite page: the paper frame isn't drawn.
  const scene = useMemo(() => (page === "infinite" ? { ...fullScene, prims: fullScene.prims.filter((p) => p.role !== "paper") } : fullScene), [fullScene, page]);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const [view, setView] = useState<View>({ scale: 3, ox: 0, oy: 0 });
  const [hover, setHover] = useState<string>();
  /** Drag-selection in progress (screen px). */
  const [area, setArea] = useState<{ pts: { x: number; y: number }[]; greedy: boolean; add: boolean; remove?: boolean; toggle?: boolean }>();
  /** Space held: a left-drag pans (D0329). Watched, never consumed (Space is also hold-to-talk). */
  const [spaceHeld, setSpaceHeld] = useState(false);
  useEffect(() => {
    const win = canvasRef.current?.ownerDocument.defaultView ?? window;
    // A space typed in a text box (the chat, find, a field) isn't a held Space: no re-render per word.
    const down = (e: KeyboardEvent) => e.key === " " && !e.repeat && !typingIn(e.target) && setSpaceHeld(true);
    const up = (e: KeyboardEvent) => e.key === " " && setSpaceHeld(false);
    const blur = () => setSpaceHeld(false);
    win.addEventListener("keydown", down);
    win.addEventListener("keyup", up);
    win.addEventListener("blur", blur);
    return () => {
      win.removeEventListener("keydown", down);
      win.removeEventListener("keyup", up);
      win.removeEventListener("blur", blur);
    };
  }, []);
  const boxes = useMemo(() => objectBoxes(scene), [scene]);
  /** The boxes in a grid (e15, D0487): a press or hover looks only near the pointer, in the boxes' own order. */
  const boxGrid = useMemo(() => {
    const g = new BoxGrid<[string, (typeof boxes extends Map<string, infer B> ? B : never)]>(10);
    for (const e of boxes) g.add(e[1], e);
    return g;
  }, [boxes]);
  /** The parts' texts and the net labels', picked on their own (D0584). */
  const textGrid = useMemo(() => {
    const g = new BoxGrid<ReturnType<typeof textBoxes>[number]>(10);
    for (const f of textBoxes(scene)) g.add(f.box, f);
    return g;
  }, [scene]);
  /**
   * Zoom limits from the design, not fixed (D0159): out until the design is a few dozen px, in until
   * its smallest text (deep inside exploded sub-sheets, drawn scaled down) fills the view.
   */
  const smallestText = useMemo(() => {
    let small = Infinity;
    for (const p of scene.prims) if (p.t === "text" && p.size > 0 && p.size < small) small = p.size;
    return small;
  }, [scene]);
  const designSize = useMemo(() => {
    let w = scene.paper.x, h = scene.paper.y;
    if (page === "infinite" && boxes.size) {
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const b of boxes.values()) (x0 = Math.min(x0, b.min.x)), (y0 = Math.min(y0, b.min.y)), (x1 = Math.max(x1, b.max.x)), (y1 = Math.max(y1, b.max.y));
      (w = x1 - x0), (h = y1 - y0);
    }
    return Math.max(w, h, 1);
  }, [scene, boxes, page]);
  const limits = useMemo(() => zoomLimits(designSize, size, smallestText), [designSize, size, smallestText]);
  /** The zoom level shows briefly while zooming (D0159), so a person far in or out knows where they are. */
  const [zoomShown, setZoomShown] = useState(false);
  const zoomTimer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const userMoved = useRef(false);

  const fit = useCallback(() => {
    // Bounded: the whole paper. Infinite: the circuit itself (the paper if the sheet is empty).
    let min = { x: 0, y: 0 }, max = { x: scene.paper.x, y: scene.paper.y };
    if (page === "infinite" && boxes.size) {
      const bs = [...boxes.values()];
      min = { x: Math.min(...bs.map((b) => b.min.x)), y: Math.min(...bs.map((b) => b.min.y)) };
      max = { x: Math.max(...bs.map((b) => b.max.x)), y: Math.max(...bs.map((b) => b.max.y)) };
    }
    const pw = Math.max(max.x - min.x, 20), ph = Math.max(max.y - min.y, 20);
    const scale = Math.min(size.w / (pw * 1.1 + 10), size.h / (ph * 1.1 + 10), 40);
    setView({ scale, ox: (size.w - (min.x + max.x) * scale) / 2, oy: (size.h - (min.y + max.y) * scale) / 2 });
  }, [scene, size, page, boxes]);
  const focus = useCallback(
    (box: { min: { x: number; y: number }; max: { x: number; y: number } }) => {
      // The part goes in the middle of what the info card leaves free: left of it on a wide window,
      // above it on a phone (where the card sits at the bottom).
      const free = { x: 0, y: 0, w: size.w, h: size.h };
      const cv = canvasRef.current, card = cv?.parentElement?.querySelector(".panel.info");
      if (cv && card) {
        const c = cv.getBoundingClientRect(), r = card.getBoundingClientRect();
        const left = r.left - c.left, top = r.top - c.top;
        if (left > size.w * 0.3 && left >= top) free.w = left;
        else if (top > size.h * 0.3) free.h = top;
      }
      const w = Math.max(box.max.x - box.min.x, 20), h = Math.max(box.max.y - box.min.y, 15);
      const scale = Math.min(Math.min(free.w / (w * 2.2), free.h / (h * 2.2)), 25);
      const cx = (box.min.x + box.max.x) / 2, cy = (box.min.y + box.max.y) / 2;
      userMoved.current = true;
      setView({ scale, ox: free.x + free.w / 2 - cx * scale, oy: free.y + free.h / 2 - cy * scale });
    },
    [size],
  );
  const viewNow = useRef<View>({ scale: 3, ox: 0, oy: 0 });
  /** Blit the cached page, then the live layer (e15, D0487). */
  const paintLive = useCallback(() => {
    const el = canvasRef.current, b = base.current, l = liveNow.current;
    if (!el || !b || !l) return;
    const ctx = el.getContext("2d")!;
    const dpr = el.ownerDocument.defaultView?.devicePixelRatio || 1;
    const t0 = performance.now();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(b, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    l.draw(ctx, viewNow.current);
    el.dataset.liveMs = (performance.now() - t0).toFixed(2);
    // An optimistic result painted: what the drop-to-redraw measure waits for (tests/e2e/drag-perf.spec.ts).
    if (l.settled && stamped.current !== l) (stamped.current = l), (el.dataset.sceneAt = performance.now().toFixed(1));
  }, []);
  useImperativeHandle(ref, () => ({ fit, focus, redrawLive: paintLive }), [fit, focus, paintLive]);
  // Keep the page fitted (new sheet, window resized) until the user pans or zooms.
  useEffect(() => {
    userMoved.current = false;
  }, [scene.path, scene.file]);
  useEffect(() => {
    if (!userMoved.current) fit();
  }, [fit]);
  // Nothing re-aims the view when the window resizes (Q0044, batch 38 b8: showing never moves the view; it was kept on
  // the last thing shown here). A fitted page stays fitted until the person pans or zooms, as before.

  // Track the element size (and redraw sharply on high-DPI screens).
  useEffect(() => {
    const el = canvasRef.current!;
    const win = (el.ownerDocument.defaultView ?? window) as typeof window;
    const ro = new win.ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(() => {
    const el = canvasRef.current!;
    viewNow.current = view;
    const dpr = el.ownerDocument.defaultView?.devicePixelRatio || 1;
    const w = Math.round(size.w * dpr), h = Math.round(size.h * dpr);
    el.width = w;
    el.height = h;
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = theme.background;
    ctx.fillRect(0, 0, size.w, size.h);
    const ids = new Set([...(selected ?? []), ...(hover ? [hover] : [])]);
    // Only what a person can see at this zoom (D0149); the time it took, for tests and the big-design check.
    const win = () => el.ownerDocument.defaultView ?? window;
    const t0 = performance.now();
    const stats = { visited: 0, skippedSheets: 0, items: 0 };
    // `window.zhinuDrawAll = true` (debugging, comparing timings) draws everything as before D0149.
    const all = (win() as { zhinuDrawAll?: boolean }).zhinuDrawAll;
    drawUnder?.(ctx, view);
    const out = live?.hidden.size ? new Set([...(hidden ?? []), ...live.hidden]) : hidden;
    const shown = out?.size ? { ...scene, prims: scene.prims.filter((p) => !p.ref || !(out.has(p.ref.id) || (p.ref.field && out.has(fieldKey(p.ref.id, p.ref.field))))) } : scene;
    drawScene(ctx, shown, view, theme, ids.size ? { ids, color: highlightColor } : undefined, tint, all ? undefined : { w: size.w, h: size.h, dpr, stats });
    el.dataset.frameMs = (performance.now() - t0).toFixed(2);
    // When a changed scene (an edit's result, the server's answer) was first painted: the drop-to-redraw measure (e15, D0487).
    if (drawnScene.current !== scene) (drawnScene.current = scene), (el.dataset.sceneAt = el.dataset.confirmedAt = performance.now().toFixed(1));
    el.dataset.drawn = String(stats.items);
    drawExtra?.(ctx, view);
    // For browser tests (and debugging): where sheet millimetres land on screen.
    el.dataset.view = JSON.stringify(view);
    el.dataset.zoomLimits = JSON.stringify(limits);
    if (zoomShown) zoomPill(ctx, view.scale, size.h, theme);
    // The selection area being dragged
    if (area && area.pts.length > 1) {
      ctx.save();
      ctx.beginPath();
      area.pts.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
      ctx.closePath();
      ctx.fillStyle = highlightColor;
      ctx.globalAlpha = 0.08;
      ctx.fill();
      ctx.globalAlpha = 0.9;
      ctx.strokeStyle = highlightColor;
      ctx.lineWidth = 1;
      ctx.setLineDash(area.greedy ? [5, 4] : []);
      ctx.stroke();
      ctx.restore();
    }
    // A drag in progress: this frame (without the moving things) is kept as an image, the live layer goes over it (e15, D0487).
    if (live && w && h) {
      const b = (base.current ??= el.ownerDocument.createElement("canvas"));
      b.width = w;
      b.height = h;
      b.getContext("2d")!.drawImage(el, 0, 0);
      paintLive();
    } else base.current = undefined;
  }, [scene, view, theme, size, selected, hover, highlightColor, tint, drawUnder, hidden, drawExtra, area, limits, zoomShown, live]);
  useEffect(() => onViewChange?.(view), [view, onViewChange]);

  const toSheet = (sx: number, sy: number) => ({ x: (sx - view.ox) / view.scale, y: (sy - view.oy) / view.scale });
  /**
   * The name of what is under the pointer when it is too small to read at this zoom (D0149: dots,
   * boxes, parts inside exploded sub-sheets, sub-sheet names that were dropped), else undefined.
   */
  const unreadableName = (p: { x: number; y: number }): string | undefined => {
    const g = lodHit(scene, toSheet(p.x, p.y), 3 / view.scale, true);
    if (!g?.label) return undefined;
    const dpr = canvasRef.current?.ownerDocument.defaultView?.devicePixelRatio || 1;
    const text = g.prims.find((q) => q.t === "text" && (q.role === "reference" || q.role === "sheetName" || q.text === g.label));
    if (!text || text.t !== "text") return g.label;
    // A sub-sheet's name is readable while it is drawn somewhere (at KiCad's place or inside the box).
    if (text.role === "sheetName") return placeSheetName(text, g.body, g.prims, view.scale, { dpr }).some((t) => t.a > 0.5) ? undefined : g.label;
    return text.size * view.scale < readablePx(dpr) * LOD.fadeBand ? g.label : undefined;
  };

  /** Smallest object box containing the point (with a few px of slack); for a finger, else the nearest one it covers. */
  const pick = (sx: number, sy: number, finger = false) => {
    const p = toSheet(sx, sy), slack = 4 / view.scale;
    let best: { id: string; kind: string; field?: string; words?: boolean; area: number } | undefined;
    // A part's text or a label's, where it can be read: only right on it, so a wire or a part beside it is still easy to get.
    const readable = readablePx(canvasRef.current?.ownerDocument.defaultView?.devicePixelRatio || 1);
    const off = (b: { min: Point; max: Point }) => Math.hypot(Math.max(b.min.x - p.x, 0, p.x - b.max.x), Math.max(b.min.y - p.y, 0, p.y - b.max.y));
    const text = (f: ReturnType<typeof textBoxes>[number]) => f.size * view.scale >= readable && !hidden?.has(f.id);
    for (const f of textGrid.query({ min: p, max: p })) {
      if (off(f.box) > 0 || !text(f)) continue;
      const area = (f.box.max.x - f.box.min.x) * (f.box.max.y - f.box.min.y);
      if (!best || area < best.area) best = { id: f.id, kind: f.kind, ...(f.field ? { field: f.field } : {}), words: true, area };
    }
    for (const [id, b] of boxGrid.query({ min: { x: p.x - slack, y: p.y - slack }, max: { x: p.x + slack, y: p.y + slack } })) {
      if (p.x < b.min.x - slack || p.x > b.max.x + slack || p.y < b.min.y - slack || p.y > b.max.y + slack) continue;
      const area = (b.max.x - b.min.x + slack) * (b.max.y - b.min.y + slack);
      // Right on a wire that runs through a text, the wire is what one means; beside it, still on the text, the text.
      const thin = b.kind === "wire" && Math.min(b.max.x - b.min.x, b.max.y - b.min.y) < 1e-6 && off(b) < 2 / view.scale;
      if (thin && best?.words) best = undefined;
      if (!best || area < best.area) best = { id, kind: b.kind, area };
    }
    if (best || !finger) return best;
    const reach = FINGER / view.scale;
    let near = reach;
    for (const [id, b] of boxGrid.query({ min: { x: p.x - reach, y: p.y - reach }, max: { x: p.x + reach, y: p.y + reach } })) {
      const d = off(b);
      if (d < near) (near = d), (best = { id, kind: b.kind, area: 0 });
    }
    for (const f of textGrid.query({ min: { x: p.x - reach, y: p.y - reach }, max: { x: p.x + reach, y: p.y + reach } })) {
      const d = off(f.box);
      if (d < near && text(f)) (near = d), (best = { id: f.id, kind: f.kind, ...(f.field ? { field: f.field } : {}), area: 0 });
    }
    return best;
  };

  // Pointer handling: one pointer pans, two pointers pinch-zoom.
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  /** Where this press began. A finger never lies still: within TOUCH_SLOP of it, the press is a tap (D0050). */
  const press = useRef({ x: 0, y: 0 });
  const lastTap = useRef<{ x: number; y: number; t: number } | undefined>(undefined);
  const byTouch = useRef(false);
  /** The tool took over the current press (e.g. dragging a part). */
  const toolGesture = useRef(false);
  /** This press draws a selection area (mouse, left button, on empty space). */
  const selecting = useRef(false);
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** `pan`: how far the point itself went, for two fingers that move while they pinch. */
  const zoomAt = (sx: number, sy: number, factor: number, pan = { x: 0, y: 0 }) => {
    userMoved.current = true;
    setZoomShown(true);
    clearTimeout(zoomTimer.current);
    zoomTimer.current = setTimeout(() => setZoomShown(false), 1200);
    setView((v) => {
      const scale = clampScale(v.scale, factor, limits);
      const k = scale / v.scale;
      return { scale, ox: sx - (sx - pan.x - v.ox) * k, oy: sy - (sy - pan.y - v.oy) * k };
    });
  };

  const doubleTap = (p: Point, hit: Hit) => {
    if (tool?.doubleTap?.(toSheet(p.x, p.y), hit)) return;
    if (hit) onOpen(hit.id, hit.kind, toSheet(p.x, p.y));
  };

  return (
    <canvas
      ref={canvasRef}
      className="viewer"
      style={{ cursor: spaceHeld ? "grab" : tool?.cursor ?? (hover ? "pointer" : "default"), touchAction: "none" }}
      onWheel={(e) => {
        // Shift+wheel, or a trackpad's sideways two-finger scroll: pan (D0329). Otherwise zoom, as KiCad's default.
        if (e.shiftKey || Math.abs(e.deltaX) > Math.abs(e.deltaY)) {
          userMoved.current = true;
          const dx = e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX, dy = e.shiftKey && !e.deltaX ? 0 : e.deltaY;
          setView((v) => ({ ...v, ox: v.ox - dx, oy: v.oy - dy }));
          return;
        }
        const p = local(e);
        zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
      }}
      onPointerDown={(e) => {
        canvasRef.current!.setPointerCapture(e.pointerId);
        if (e.button === 1) e.preventDefault(); // middle-drag pans: no autoscroll, no X11 middle-click paste
        const p = local(e);
        if (e.pointerType === "mouse") pointers.current.clear(); // one pointer: anything left of it is a lost button-up (as Board2D)
        pointers.current.set(e.pointerId, p);
        const touch = (byTouch.current = e.pointerType === "touch");
        if (pointers.current.size > 1) {
          // A second finger: a pinch, never a tap, and what the first one had picked up goes back.
          moved.current = true;
          lastTap.current = undefined;
          if (toolGesture.current) tool?.cancel?.();
          toolGesture.current = false;
          return;
        }
        moved.current = false;
        press.current = p;
        const hit = pick(p.x, p.y, touch);
        toolGesture.current = !spaceHeld && pointers.current.size === 1 && e.button === 0 && !!tool?.down?.(toSheet(p.x, p.y), hit, { shift: e.shiftKey, ctrl: e.ctrlKey || e.metaKey, ...(touch ? { touch } : {}) });
        // KiCad-style (D0329): with a mouse, a left-drag the tool didn't take selects; right/middle drag and Space+drag pan.
        // Touch: one finger pans. KiCad 9.0.8 sch_selection_tool.cpp SCH_SELECTION_TOOL::Main: a drag not starting on the
        // selection runs selectMultiple().
        selecting.current = !toolGesture.current && !spaceHeld && !!onSelectArea && e.pointerType === "mouse" && e.button === 0 && pointers.current.size === 1;
        const ctrl = e.ctrlKey || e.metaKey;
        if (selecting.current) setArea({ pts: [p], greedy: false, add: e.shiftKey && !ctrl, ...(e.shiftKey && ctrl ? { remove: true } : {}), ...(ctrl && !e.shiftKey ? { toggle: true } : {}) });
      }}
      onContextMenu={(e) => e.preventDefault()}
      onPointerMove={(e) => {
        const p = local(e);
        onPointer?.(toSheet(p.x, p.y));
        const prev = pointers.current.get(e.pointerId);
        if (prev && !moved.current && e.pointerType === "touch" && Math.hypot(p.x - press.current.x, p.y - press.current.y) < TOUCH_SLOP) return;
        if (prev && selecting.current) {
          if (Math.hypot(p.x - prev.x, p.y - prev.y) > 0) moved.current = true;
          setArea((a) => {
            if (!a) return a;
            const start = a.pts[0]!;
            if (selectShape === "box") return { ...a, pts: [start, { x: p.x, y: start.y }, p, { x: start.x, y: p.y }], greedy: p.x < start.x };
            const last = a.pts.at(-1)!;
            return Math.hypot(p.x - last.x, p.y - last.y) > 3 ? { ...a, pts: [...a.pts, p] } : a;
          });
          pointers.current.set(e.pointerId, p);
          return;
        }
        if (!prev || toolGesture.current) {
          const over = prev ? undefined : pick(p.x, p.y);
          if (!prev) {
            setHover(over?.id);
            onHover?.(over?.id, over?.kind, p, unreadableName(p));
          }
          else {
            if (Math.hypot(p.x - press.current.x, p.y - press.current.y) > 3) moved.current = true;
            pointers.current.set(e.pointerId, p);
          }
          tool?.move?.(toSheet(p.x, p.y), over);
          return;
        }
        if (pointers.current.size === 1) {
          if (Math.hypot(p.x - prev.x, p.y - prev.y) > 0) (moved.current = userMoved.current = true);
          setView((v) => ({ ...v, ox: v.ox + p.x - prev.x, oy: v.oy + p.y - prev.y }));
        } else if (pointers.current.size === 2) {
          const [a, b] = [...pointers.current.entries()].map(([id, q]) => (id === e.pointerId ? p : q)) as [typeof p, typeof p];
          const [a0, b0] = [...pointers.current.values()] as [typeof p, typeof p];
          const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y), d1 = Math.hypot(a.x - b.x, a.y - b.y);
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (d0 > 0) zoomAt(mid.x, mid.y, d1 / d0, { x: mid.x - (a0.x + b0.x) / 2, y: mid.y - (a0.y + b0.y) / 2 });
          moved.current = true;
        }
        pointers.current.set(e.pointerId, p);
      }}
      onPointerLeave={() => {
        // Nothing is under the pointer once it has left: no hover highlight stays behind.
        setHover(undefined);
        onHover?.(undefined, undefined, { x: 0, y: 0 });
        onPointer?.(undefined);
      }}
      onPointerUp={(e) => {
        const p = local(e);
        const wasTap = pointers.current.size === 1 && !moved.current;
        pointers.current.delete(e.pointerId);
        if (selecting.current) {
          selecting.current = false;
          const a = area;
          setArea(undefined);
          if (a && !wasTap && a.pts.length > 2) {
            onSelectArea?.({ poly: a.pts.map((q) => toSheet(q.x, q.y)), greedy: a.greedy, add: a.add, ...(a.remove ? { remove: true } : {}), ...(a.toggle ? { toggle: true } : {}) });
            return;
          }
        }
        if (toolGesture.current) {
          toolGesture.current = false;
          tool?.up?.(toSheet(p.x, p.y));
          if (!wasTap) return;
        }
        if (wasTap && e.button === 2 && onContextMenu) return onContextMenu(toSheet(p.x, p.y), { x: e.clientX, y: e.clientY });
        if (wasTap) {
          const hit = pick(p.x, p.y, e.pointerType === "touch");
          if (e.pointerType === "touch") {
            // The double tap is counted here: not every phone's browser sends dblclick.
            const t = lastTap.current, again = !!t && e.timeStamp - t.t < DOUBLE_TAP_MS && Math.hypot(p.x - t.x, p.y - t.y) < 2 * FINGER;
            lastTap.current = again ? undefined : { ...p, t: e.timeStamp };
            if (again) return doubleTap(p, hit);
          }
          if (tool?.tap?.(toSheet(p.x, p.y), hit)) return;
          onPick(hit?.id, hit?.kind, { add: e.shiftKey, toggle: e.ctrlKey || e.metaKey }, toSheet(p.x, p.y));
        }
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId);
        if (toolGesture.current) tool?.cancel?.();
        toolGesture.current = false;
      }}
      onDoubleClick={(e) => {
        if (byTouch.current) return; // counted in onPointerUp
        const p = local(e);
        doubleTap(p, pick(p.x, p.y));
      }}
    />
  );
}

/** Zoom as a multiple of real size (1 mm on paper = 1 mm on a 96 dpi screen), short at any magnitude. */
export function zoomText(scale: number): string {
  const x = scale / (96 / 25.4);
  const short = (v: number) => (v >= 100 ? Math.round(v).toString() : v >= 10 ? v.toFixed(0) : v >= 1 ? v.toFixed(1) : v.toPrecision(2));
  if (x >= 1e9) return `${short(x / 1e9)}G×`;
  if (x >= 1e6) return `${short(x / 1e6)}M×`;
  if (x >= 1e4) return `${short(x / 1e3)}k×`;
  return `${short(x)}×`;
}

/** The zoom level, bottom left, while zooming (D0159). */
function zoomPill(ctx: CanvasRenderingContext2D, scale: number, h: number, theme: Theme) {
  const text = `Zoom ${zoomText(scale)}`;
  ctx.save();
  ctx.font = "12px system-ui, sans-serif";
  const w = ctx.measureText(text).width + 16;
  ctx.globalAlpha = 0.85;
  ctx.fillStyle = theme.background;
  ctx.strokeStyle = theme.field;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.roundRect(8, h - 30, w, 22, 11);
  ctx.fill();
  ctx.stroke();
  ctx.globalAlpha = 1;
  ctx.fillStyle = theme.field;
  ctx.textBaseline = "middle";
  ctx.fillText(text, 16, h - 19);
  ctx.restore();
}
