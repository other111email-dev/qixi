/**
 * 2D board view (D0066): layers drawn like a PCB editor, pan (drag), zoom
 * (wheel / pinch), fit, flip to the bottom side, hover and pick. Markers and
 * overlays from the board API are drawn on top at a fixed screen size.
 */
import { drawGridBackground, layoutGrid } from "../grid-background.ts";
import type { Board, Point, Side } from "@zhinu/board";
import { clampScale, zoomLimits } from "@zhinu/render";
import { useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { anchorPoint, useViewer, drawMarkers, resolveHighlight, type BoardAnchor, type BoardPick, type OverlayView } from "./api.ts";
import { drawBoard, type View2D } from "./draw2d.ts";
import { boardBounds, hitTest, type Hit } from "./geometry.ts";

/**
 * A tool that takes the left button (the layout editor, D0260): select, move, draw shapes. With one, the left
 * button goes to the tool and the view pans with the middle or right button (KiCad's way) or two fingers.
 */
export interface PointerTool {
  cursor?: string;
  /** Board mm. True: the tool takes this pointer. */
  down(p: Point, e: { shiftKey: boolean; ctrlKey: boolean; metaKey?: boolean; altKey: boolean; detail: number; timeStamp: number; pointerType?: string }): boolean;
  move?(p: Point, e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): void;
  up?(p: Point, e: { shiftKey: boolean; ctrlKey: boolean; altKey: boolean }): void;
  /** No button held. */
  hover?(p: Point): void;
  dblclick?(p: Point): void;
  /** The browser took the pointer away mid-press (pointercancel): drop what the press was doing. */
  cancel?(): void;
  /**
   * A finger at `p`. `drag`: where a drag from here takes hold, or undefined when it pans instead; without this, a tool
   * that follows a drag (it has `move`) gets it from where it began. A tap: what the finger most likely meant near it.
   */
  finger?(p: Point, drag: boolean): Point | undefined;
}

/** How far a finger may wander and still be tapping, px (as the schematic's Viewer.tsx). */
const TOUCH_SLOP = 8;

export interface ViewHandle {
  fit(): void;
  /** Bring these board points into view with some board around them (e.g. the probes, D0071); `min` mm across at least (default 30; an IC cell's finding wants µm). */
  frame(points: Point[], min?: number): void;
}

/** A box around points, at least `min` mm across, so a probe on one pad still shows its neighbourhood. */
export function frameBox(points: Point[], min = 30): { min: Point; max: Point } {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const cx = (Math.min(...xs) + Math.max(...xs)) / 2, cy = (Math.min(...ys) + Math.max(...ys)) / 2;
  const pad = Math.min(10, min / 3);
  const w = Math.max(Math.max(...xs) - Math.min(...xs) + pad, min), h = Math.max(Math.max(...ys) - Math.min(...ys) + pad, min);
  return { min: { x: cx - w / 2, y: cy - h / 2 }, max: { x: cx + w / 2, y: cy + h / 2 } };
}

interface Props {
  board: Board;
  side: Side;
  visible: (layerId: string) => boolean;
  highlight: string[];
  background: string;
  /** A grid behind the board (Settings › Display › Grid background, batch 26 d15, D0471); off by default. */
  grid?: boolean;
  highlightColor: string;
  onHover(hit: Hit | { net: string } | undefined): void;
  onPick(p: BoardPick | undefined): void;
  /** A new board keeps the view instead of fitting it (a board being drawn, D0077). */
  keepView?: boolean;
  /** Layout editor (D0260): per-layer strength, the layer drawn on top, and the tool on the left button. */
  dim?: (layerId: string) => number;
  onTop?: string;
  tool?: PointerTool;
  /**
   * A right-click (a tap of the right button, not a drag: right-drag still pans) on a part, pad or track: the layout's
   * menu (batch 35 n3, D0518: Mark ▸). `client` is in page px; `at` the board point (mm), for what the editor can
   * offer there (n4: Delete a track). Nothing under the pointer: not called.
   */
  onMenu?(hit: Hit | { net: string }, client: { x: number; y: number }, at: { x: number; y: number }): void;

  ref?: Ref<ViewHandle>;
}

export function Board2D({ board, side, visible, highlight, background, grid, highlightColor, onHover, onPick, keepView, dim, onTop, tool, onMenu, ref }: Props) {
  const viewer = useViewer();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const drawnBoard = useRef<unknown>(undefined);
  const boardImage = useRef<HTMLCanvasElement | undefined>(undefined);
  // A guess until the canvas is measured (the ResizeObserver's first answer): `measured` says which it is.
  const [size, setSize] = useState<{ w: number; h: number; measured?: true }>({ w: 800, h: 600 });
  const [cam, setCam] = useState({ scale: 10, cx: 0, cy: 0 });
  const [hover, setHover] = useState<Hit | { net: string }>();
  const { markers, overlays } = useBoardMarkers();
  const flip = side === "bottom";
  // Camera centre in board mm; the view mirrors x around it when flipped.
  const view: View2D = useMemo(
    () => ({ scale: cam.scale, flip, ox: size.w / 2 - (flip ? -cam.cx : cam.cx) * cam.scale, oy: size.h / 2 - cam.cy * cam.scale }),
    [cam, flip, size],
  );
  const toBoard = useCallback((sx: number, sy: number): Point => ({ x: ((sx - view.ox) / view.scale) * (view.flip ? -1 : 1), y: (sy - view.oy) / view.scale }), [view]);
  const toScreen = useCallback((p: Point) => ({ x: (view.flip ? -p.x : p.x) * view.scale + view.ox, y: p.y * view.scale + view.oy }), [view]);

  // The board for show()'s floor, without making show (and so the auto-fit) change with every board.
  const boardNow = useRef(board);
  boardNow.current = board;
  const show = useCallback((b: { min: Point; max: Point }) => {
    // At least 5 mm across, or a twentieth of the board when it's small (an IC cell is µm, D0266).
    const bb = boardBounds(boardNow.current);
    const floor = Math.min(5, Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, 1e-6) / 20);
    const w = Math.max(b.max.x - b.min.x, floor), h = Math.max(b.max.y - b.min.y, floor);
    setCam({ scale: Math.min(size.w / (w * 1.1), size.h / (h * 1.1)), cx: (b.min.x + b.max.x) / 2, cy: (b.min.y + b.max.y) / 2 });
  }, [size]);
  const fit = useCallback(() => show(boardBounds(board)), [board, show]);
  /**
   * Zoom limits from the board, not fixed (D0159, was 0.5–2000 px/mm): out until the board is a few
   * dozen px, in until its smallest pad, drill or track fills the view. Capped at 1e5 px/mm, as the
   * board drawing isn't clipped like the schematic's: a 100 mm board is then 1e7 px, where the canvas
   * still draws right.
   */
  const limits = useMemo(() => {
    const b = boardBounds(board);
    let small = Infinity;
    for (const f of board.footprints) for (const p of f.pads) small = Math.min(small, p.size.w || Infinity, p.size.h || Infinity, p.drill?.w || Infinity);
    for (const t of board.tracks) if (t.width > 0) small = Math.min(small, t.width);
    const l = zoomLimits(Math.max(b.max.x - b.min.x, b.max.y - b.min.y, 1), size, small);
    return { min: l.min, max: Math.min(l.max, 1e5) };
  }, [board, size]);
  // A board being drawn (D0077) changes with every stroke: the view stays where the person is drawing.
  const anchored = useRef(board);
  if (!keepView) anchored.current = board;
  const autoFit = useCallback(() => show(boardBounds(anchored.current)), [anchored.current, show]);
  const frame = useCallback((points: Point[], min?: number) => {
    if (!points.length) return;
    userMoved.current = true;
    show(frameBox(points, min));
  }, [show]);
  useImperativeHandle(ref, () => ({ fit, frame }), [fit, frame]);
  const userMoved = useRef(false);
  // Another board (other bounds) is fitted afresh; the same board changed (an edit, an agent's route, probes placed) keeps
  // the person's view (Q0044: nothing but the person moves the view; this reset on every new board object before).
  const anchoredKey = useMemo(() => {
    const b = boardBounds(anchored.current);
    return [b.min.x, b.min.y, b.max.x, b.max.y].map((v) => v.toFixed(3)).join(",");
  }, [anchored.current]);
  // Fitted before anything can ask where things are (layout effects): with plain effects a frame could fall between a new
  // board or size and its fit, and the edge marker flashed for a pin that was in view (batch 46).
  useLayoutEffect(() => {
    userMoved.current = false;
  }, [anchoredKey]);
  useLayoutEffect(() => {
    if (!userMoved.current) autoFit();
  }, [autoFit]);

  useEffect(() => {
    const el = canvasRef.current!;
    const win = (el.ownerDocument.defaultView ?? window) as typeof window;
    const ro = new win.ResizeObserver(([e]) => setSize({ w: e!.contentRect.width, h: e!.contentRect.height, measured: true }));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const hl = useMemo(() => resolveHighlight(board, highlight), [board, highlight]);
  const hoverObjs = useMemo(() => {
    if (!hover || !("refdes" in hover)) return {};
    const f = board.footprints.find((x) => x.refdes === hover.refdes);
    const pad = hover.pad ? f?.pads.find((p) => p.number === hover.pad) : undefined;
    return { ...(f ? { hoverFootprint: f } : {}), ...(pad ? { hoverPad: pad } : {}) };
  }, [board, hover]);

  const overlayView = useCallback((): OverlayView => {
    const anchor = (a: BoardAnchor) => {
      const r = anchorPoint(board, a);
      return r ? toScreen(r.point) : undefined;
    };
    return { mode: "2d", side, scale: view.scale, project: (p) => toScreen(p), anchor };
  }, [board, side, view, toScreen]);

  // Where anchors are on the page, for HTML over the view (probes' tooltips, the edge marker).
  useLayoutEffect(
    () =>
      viewer.registerProjector({
        active: () => !!canvasRef.current?.isConnected && canvasRef.current.offsetParent !== null,
        screenOf: (a) => {
          if (!size.measured) return undefined; // the size is a guess: nothing is anywhere yet
          const p = overlayView().anchor(a);
          const r = canvasRef.current?.getBoundingClientRect();
          return p && r ? { x: r.left + p.x, y: r.top + p.y } : undefined;
        },
      }),
    [overlayView, viewer, size],
  );

  useEffect(() => {
    const el = canvasRef.current!;
    const dpr = el.ownerDocument.defaultView?.devicePixelRatio || 1;
    el.width = Math.round(size.w * dpr);
    el.height = Math.round(size.h * dpr);
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.fillStyle = background;
    ctx.fillRect(0, 0, size.w, size.h);
    if (grid) {
      const ov0 = overlayView();
      const o = ov0.project({ x: 0, y: 0 }), ex = ov0.project({ x: 1, y: 0 }), ey = ov0.project({ x: 0, y: 1 });
      if (o && ex && ey) drawGridBackground(ctx, o, ex.x - o.x, ey.y - o.y, size.w, size.h, layoutGrid(el));
    }
    const t0 = performance.now();
    drawBoard(ctx, board, view, { look: "layers", side, visible, ...(dim ? { dim } : {}), ...(onTop ? { onTop } : {}), highlightPads: hl.pads, highlightFootprints: hl.footprints, highlightColor, background, ...hoverObjs, viewport: { w: size.w, h: size.h, dpr } });
    const t1 = performance.now();
    // The board without overlays, kept for repaintOverlays (e15, D0487): a drag repaints only what is drawn over it.
    const b = (boardImage.current ??= el.ownerDocument.createElement("canvas"));
    (b.width = el.width), (b.height = el.height);
    // A hidden or not yet laid out window has a 0×0 canvas, and drawImage throws on one.
    if (el.width && el.height) b.getContext("2d")!.drawImage(el, 0, 0);
    const ov = overlayView();
    for (const draw of overlays) draw(ctx, ov);
    drawMarkers(ctx, ov, markers, board);
    // For the drag measure (e15, D0487): the board's and the overlays' share of a frame, and when a changed board was first drawn.
    el.dataset.frameMs = (performance.now() - t0).toFixed(2);
    el.dataset.boardMs = (t1 - t0).toFixed(2);
    if (drawnBoard.current !== board) (drawnBoard.current = board), (el.dataset.sceneAt = el.dataset.confirmedAt = performance.now().toFixed(1));
    el.dataset.view = JSON.stringify(view);
  }, [board, view, size, side, visible, dim, onTop, hl, hoverObjs, background, grid, highlightColor, overlays, markers, overlayView]);

  const overlaysNow = useRef({ overlays, markers, overlayView, board });
  overlaysNow.current = { overlays, markers, overlayView, board };
  useEffect(
    () =>
      viewer.registerRepaint(() => {
        const el = canvasRef.current, b = boardImage.current;
        if (!el || !b || !el.isConnected || !b.width || !b.height) return;
        const ctx = el.getContext("2d")!;
        const dpr = el.ownerDocument.defaultView?.devicePixelRatio || 1;
        const t0 = performance.now();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(b, 0, 0);
        ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const { overlays: os, markers: ms, overlayView: ovf, board: bd } = overlaysNow.current;
        const ov = ovf();
        for (const draw of os) draw(ctx, ov);
        drawMarkers(ctx, ov, ms, bd);
        el.dataset.liveMs = (performance.now() - t0).toFixed(2);
      }),
    [viewer],
  );

  const hitAt = (sx: number, sy: number) => hitTest(board, toBoard(sx, sy), side, 3 / view.scale, visible);

  // Pointers: one pans, two pinch-zoom (same feel as the schematic view).
  const pointers = useRef(new Map<number, { x: number; y: number }>());
  const moved = useRef(false);
  /** The pointer the tool took, if any. */
  const toolPointer = useRef<number | undefined>(undefined);
  /** A finger that is down and not yet a tap, a drag or a pinch: the tool hears of it only once that is known. */
  const waiting = useRef<{ id: number; x: number; y: number } | undefined>(undefined);
  /** Where the tool took hold, seen from where the finger was (board mm). */
  const hold = useRef({ x: 0, y: 0 });
  const local = (e: { clientX: number; clientY: number }) => {
    const r = canvasRef.current!.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  };
  /** `pan`: how far the point itself went, for two fingers that move while they pinch. */
  const zoomAt = (sx: number, sy: number, factor: number, pan = { x: 0, y: 0 }) => {
    userMoved.current = true;
    setCam((c) => {
      const scale = clampScale(c.scale, factor, limits);
      // Keep the board point under the cursor fixed.
      const before = toBoard(sx, sy);
      const dx = (sx - size.w / 2) / scale, dy = (sy - size.h / 2) / scale;
      const px = pan.x / scale, py = pan.y / scale;
      return { scale, cx: before.x - (flip ? -dx : dx) - (flip ? -px : px), cy: before.y - dy - py };
    });
  };
  const held = (p: { x: number; y: number }) => {
    const q = toBoard(p.x, p.y);
    return { x: q.x + hold.current.x, y: q.y + hold.current.y };
  };

  return (
    <canvas
      ref={canvasRef}
      className="board-canvas board-2d"
      data-side={side}
      style={{ cursor: tool ? (tool.cursor ?? "default") : hover && "refdes" in hover ? "pointer" : "grab", touchAction: "none" }}
      // Always: nothing on the 2D board needs the browser's menu, and right-drag pans (batch 30 e1, D0499; since
      // batch 28 W a board file without a tool showed Firefox's menu on right-drag).
      onContextMenu={(e) => e.preventDefault()}
      onWheel={(e) => {
        const p = local(e);
        zoomAt(p.x, p.y, Math.exp(-e.deltaY * 0.0015));
      }}
      onPointerDown={(e) => {
        canvasRef.current!.setPointerCapture(e.pointerId);
        // A mouse is one pointer: anything left from it (a middle-button up the browser kept, autoscroll) is stale.
        if (e.pointerType === "mouse") {
          pointers.current.clear();
          toolPointer.current = undefined;
          waiting.current = undefined;
        }
        hold.current = { x: 0, y: 0 };
        if (e.pointerType === "touch") {
          // One finger waits: it may become a pinch, which must neither pick, draw nor move anything. A second finger
          // drops what the first one had begun.
          const p = local(e);
          if (pointers.current.size) {
            waiting.current = undefined;
            moved.current = true;
            if (toolPointer.current !== undefined) (toolPointer.current = undefined), tool?.cancel?.();
          } else {
            waiting.current = { id: e.pointerId, ...p };
            moved.current = false;
          }
          pointers.current.set(e.pointerId, p);
          return;
        }
        if (tool && e.button === 0 && !pointers.current.size && toolPointer.current === undefined) {
          const q = local(e);
          if (tool.down(toBoard(q.x, q.y), e)) {
            toolPointer.current = e.pointerId;
            return;
          }
        }
        pointers.current.set(e.pointerId, local(e));
        moved.current = false;
      }}
      onPointerMove={(e) => {
        const p = local(e);
        viewer.emitPointer(toBoard(p.x, p.y));
        const w = waiting.current;
        if (w?.id === e.pointerId) {
          if (Math.hypot(p.x - w.x, p.y - w.y) < TOUCH_SLOP) return;
          waiting.current = undefined;
          const from = toBoard(w.x, w.y);
          const at = tool && (tool.finger ? tool.finger(from, true) : tool.move ? from : undefined);
          if (tool && at && tool.down(at, e)) {
            toolPointer.current = e.pointerId;
            hold.current = { x: at.x - from.x, y: at.y - from.y };
          }
        }
        if (tool && toolPointer.current === e.pointerId) {
          if (e.pointerType === "touch") pointers.current.set(e.pointerId, p); // where a second finger's pinch starts from
          return tool.move?.(held(p), e);
        }
        const prev = pointers.current.get(e.pointerId);
        if (tool && !prev) tool.hover?.(toBoard(p.x, p.y));
        if (!prev) {
          const h = hitAt(p.x, p.y);
          setHover(h);
          onHover(h);
          return;
        }
        if (pointers.current.size === 1) {
          if (Math.hypot(p.x - prev.x, p.y - prev.y) > 0) moved.current = userMoved.current = true;
          setCam((c) => ({ ...c, cx: c.cx - ((p.x - prev.x) / c.scale) * (flip ? -1 : 1), cy: c.cy - (p.y - prev.y) / c.scale }));
        } else if (pointers.current.size === 2) {
          const [a0, b0] = [...pointers.current.values()] as [typeof p, typeof p];
          const [a, b] = [...pointers.current.entries()].map(([id, q]) => (id === e.pointerId ? p : q)) as [typeof p, typeof p];
          const d0 = Math.hypot(a0.x - b0.x, a0.y - b0.y), d1 = Math.hypot(a.x - b.x, a.y - b.y);
          const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
          if (d0 > 0) zoomAt(mid.x, mid.y, d1 / d0, { x: mid.x - (a0.x + b0.x) / 2, y: mid.y - (a0.y + b0.y) / 2 });
          moved.current = true;
        }
        pointers.current.set(e.pointerId, p);
      }}
      onPointerUp={(e) => {
        if (tool && toolPointer.current === e.pointerId) {
          toolPointer.current = undefined;
          pointers.current.delete(e.pointerId);
          return tool.up?.(held(local(e)), e);
        }
        const tapped = waiting.current?.id === e.pointerId;
        if (tapped) waiting.current = undefined;
        if (tapped && tool) {
          pointers.current.delete(e.pointerId);
          const q = local(e), at = toBoard(q.x, q.y), near = tool.finger?.(at, false) ?? at;
          tool.hover?.(near);
          if (tool.down(near, e)) tool.up?.(near, e);
          return;
        }
        const wasTap = pointers.current.size === 1 && !moved.current;
        pointers.current.delete(e.pointerId);
        if (!wasTap) return;
        const p = local(e);
        if (e.button === 2 && onMenu) {
          const h = hitAt(p.x, p.y);
          if (h) onMenu(h, { x: e.clientX, y: e.clientY }, toBoard(p.x, p.y));
          return;
        }
        if (tool) return; // with a tool, a tap of the middle / right button only pans
        const h = hitAt(p.x, p.y);
        onPick(h && "refdes" in h ? h : undefined);
      }}
      onPointerCancel={(e) => {
        pointers.current.delete(e.pointerId);
        if (waiting.current?.id === e.pointerId) waiting.current = undefined;
        if (toolPointer.current === e.pointerId) (toolPointer.current = undefined), tool?.cancel?.();
      }}
      onPointerLeave={() => {
        viewer.emitPointer(undefined);
        if (pointers.current.size) return;
        setHover(undefined);
        onHover(undefined);
      }}
      onDoubleClick={(e) => {
        if (tool?.dblclick) {
          const p = local(e);
          return tool.dblclick(toBoard(p.x, p.y));
        }
        fit();
      }}
    />
  );
}

/** All markers and overlays from the API, as one list. */
export function useBoardMarkers() {
  const viewer = useViewer();
  const [s, setS] = useState(() => viewer.get());
  useEffect(() => viewer.subscribe(() => setS(viewer.get())), [viewer]);
  const markers = useMemo(() => Object.values(s.markers).flat(), [s.markers]);
  return { markers, overlays: s.overlays };
}
