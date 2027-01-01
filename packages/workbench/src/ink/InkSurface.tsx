/**
 * A drawing surface laid over a view (D0073): mouse, pen and touch through
 * Pointer Events, so all three draw the same strokes.
 *
 * - **Pen:** pressure sets the width; coalesced events keep fast strokes smooth.
 * - **Touch:** one finger draws, two fingers pass through to the view (pan,
 *   zoom). Once a pen has been used, touch no longer draws (palm rejection).
 * - **Mouse:** the left button draws; other buttons pass through (pan).
 * - **Eraser** tool (or the pen's eraser end): removes strokes it touches.
 *
 * The host gives the coordinate mapping and keeps the strokes (as commands);
 * this component only turns gestures into strokes.
 */
import { type InkPoint, type Stroke, strokeOutline } from "@zhinu/core";
import { useEffect, useRef } from "react";
import { phoneLayout } from "../shell/narrow.ts";
import { distanceToStroke, drawStroke, thin } from "./draw.ts";

type Pt = { x: number; y: number };

export interface InkSurfaceProps {
  /** Screen (client px) → space units (mm). */
  toSpace(clientX: number, clientY: number): Pt;
  /** Space units → canvas px (relative to the surface). */
  toScreen(p: Pt): Pt;
  /** Canvas px per space unit, for widths. */
  pxPerUnit: number;
  tool: InkTool;
  color: string;
  /** Pen width in px on screen (stored in space units). */
  widthPx: number;
  /** The same three as chosen by now: a key counts from the press, `tool`, `color` and `widthPx` once the page has drawn it. */
  chosen?(): Pick<InkSurfaceProps, "tool" | "color" | "widthPx">;
  dark: boolean;
  /** Strokes already there, drawn under the one being drawn (and hit by the eraser). */
  strokes: Stroke[];
  /** `time`: when it was drawn (performance.now(), ms), for speech while drawing (D0165). */
  onStroke(stroke: Stroke, time?: { start: number; end: number }): void;
  onErase(ids: string[]): void;
  /** Strokes under the eraser that aren't in `strokes` (a window draws them itself): their ids, for `onErase`. */
  eraseAlso?(clientX: number, clientY: number, reachPx: number): string[];
  /** Bumps when the view moves, so the surface redraws. */
  viewKey?: unknown;
  /** Text tool: a click asks the host for the words at this spot (space units); the host may open text already there instead (D0175). */
  onText?(at: Pt): void;
  /** Select tool: a double-click at this spot (space units), to edit text there (D0175). */
  onDouble?(at: Pt): void;
  /** Step tool: the number the next step gets. */
  nextStep?: string;
  /** Select tool: the picked stroke (host state), picking, and moving it by (dx, dy) space units. */
  selected?: string | undefined;
  onSelect?(id: string | undefined): void;
  onMove?(id: string, dx: number, dy: number): void;
  /** Where a stroke may show, in canvas px (the window it's in, D0107): drawn, erased and picked only there. */
  clipOf?(id: string): { x: number; y: number; w: number; h: number } | undefined;
  /** Things that aren't strokes the select tool can pick first (board sketch shapes): the id at a point, and its box (space units). */
  pickExtra?(at: Pt, reach: number, inside: boolean): string | undefined;
  extraBox?(id: string): { x: number; y: number; w: number; h: number } | undefined;
}

/** Drawing tools (D0084): pick and move, freehand, drawn shapes, numbered steps, text; marker and eraser stay for older habits and the pen's eraser end. */
export type InkTool = "select" | "pen" | "marker" | "eraser" | "line" | "arrow" | "rect" | "ellipse" | "step" | "text";
const SHAPE_TOOLS = new Set<InkTool>(["line", "arrow", "rect", "ellipse"]);
/** Step discs and text, in screen px (stored in space units at the zoom they were made). */
export const STEP_PX = 22, TEXT_PX = 16;

/** A press that stays within this many px is a tap, not a stroke, on a list that takes taps. */
const TAP_PX = 8;
const newId = () => (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`);

/** A finger on a phone's chat line or a card there while a pen is drawing is the hand that holds it; Draw's own row still takes fingers. */
export const handRests = (pointer: string, on: Pick<Element, "closest"> | null, penDraws: boolean): boolean =>
  penDraws && pointer === "touch" && !!on?.closest(".phone-foot") && !on.closest(".phone-tools");

export function InkSurface(props: InkSurfaceProps) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef(props);
  live.current = props;
  /** The props, with the tool, colour and width as chosen by now. */
  const now = (): InkSurfaceProps => ({ ...live.current, ...live.current.chosen?.() });
  const current = useRef<{ id: number; points: InkPoint[]; erasing: boolean; erased: Set<string>; started?: number; shape?: "line" | "arrow" | "rect" | "ellipse"; moving?: { id: string; from: Pt; by: Pt }; /** Began on a list that takes taps. */ press?: PointerEvent } | undefined>(undefined);
  const touches = useRef(new Map<number, PointerEvent>());
  /** Pointers handed to the view underneath (pan/zoom), by id. */
  const forwarded = useRef(new Set<number>());
  const penSeen = useRef(false);

  const redraw = () => {
    const el = canvas.current;
    if (!el) return;
    const dpr = el.ownerDocument.defaultView?.devicePixelRatio || 1;
    const w = el.clientWidth, h = el.clientHeight;
    if (el.width !== Math.round(w * dpr) || el.height !== Math.round(h * dpr)) {
      el.width = Math.round(w * dpr);
      el.height = Math.round(h * dpr);
    }
    const ctx = el.getContext("2d")!;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const p = now(), c = current.current;
    const mv = c?.moving;
    for (const s of p.strokes) {
      if (c?.erased.has(s.id)) continue;
      const shown = mv && mv.id === s.id ? { ...s, points: s.points.map((q) => ({ ...q, x: q.x + mv.by.x, y: q.y + mv.by.y })) } : s;
      const clip = p.clipOf?.(s.id);
      if (clip) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(clip.x, clip.y, clip.w, clip.h);
        ctx.clip();
      }
      drawStroke(ctx, shown, p.toScreen, p.pxPerUnit, p.dark);
      if (clip) ctx.restore();
      // The picked one: a dashed box round it.
      if (s.id === p.selected) {
        const o = strokeOutline(shown).map(p.toScreen);
        const xs = o.map((q) => q.x), ys = o.map((q) => q.y), pad = 6;
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = p.dark ? "#c4b5fd" : "#7c3aed";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(Math.min(...xs) - pad, Math.min(...ys) - pad, Math.max(...xs) - Math.min(...xs) + 2 * pad, Math.max(...ys) - Math.min(...ys) + 2 * pad);
        ctx.restore();
      }
    }
    // A picked shape that isn't ink (a board shape): the same dashed box, following a drag.
    const xb = p.selected && !p.strokes.some((s) => s.id === p.selected) ? p.extraBox?.(p.selected) : undefined;
    if (xb) {
      const d = mv && mv.id === p.selected ? mv.by : { x: 0, y: 0 };
      const a = p.toScreen({ x: xb.x + d.x, y: xb.y + d.y }), b = p.toScreen({ x: xb.x + xb.w + d.x, y: xb.y + xb.h + d.y }), pad = 6;
      ctx.save();
      ctx.setLineDash([5, 4]);
      ctx.strokeStyle = p.dark ? "#c4b5fd" : "#7c3aed";
      ctx.lineWidth = 1.5;
      ctx.strokeRect(Math.min(a.x, b.x) - pad, Math.min(a.y, b.y) - pad, Math.abs(b.x - a.x) + 2 * pad, Math.abs(b.y - a.y) + 2 * pad);
      ctx.restore();
    }
    if (c && !c.erasing && !c.moving) drawStroke(ctx, { points: c.points, width: p.widthPx / p.pxPerUnit, color: p.color, tool: p.tool === "marker" ? "marker" : "pen", ...(c.shape ? { shape: c.shape } : {}) }, p.toScreen, p.pxPerUnit, p.dark);
  };
  useEffect(redraw);

  useEffect(() => {
    const el = canvas.current!;
    const win = (el.ownerDocument.defaultView ?? window) as typeof window;
    const ro = new win.ResizeObserver(redraw);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const point = (e: PointerEvent): InkPoint => {
    const s = live.current.toSpace(e.clientX, e.clientY);
    return e.pointerType === "pen" && e.pressure > 0 ? { ...s, p: e.pressure } : s;
  };

  /** Is this canvas point where the stroke shows (its window), D0107. */
  const shownAt = (id: string, q: Pt) => {
    const k = live.current.clipOf?.(id);
    if (!k) return true;
    const s = live.current.toScreen(q);
    return s.x >= k.x && s.x <= k.x + k.w && s.y >= k.y && s.y <= k.y + k.h;
  };
  const erase = (c: NonNullable<typeof current.current>, e: PointerEvent) => {
    const p = live.current.toSpace(e.clientX, e.clientY);
    const reach = 12 / live.current.pxPerUnit;
    for (const s of live.current.strokes) if (!c.erased.has(s.id) && distanceToStroke(p, s) <= reach + s.width / 2 && shownAt(s.id, p)) c.erased.add(s.id);
    for (const id of live.current.eraseAlso?.(e.clientX, e.clientY, 12) ?? []) c.erased.add(id);
  };

  // Native listeners: React's pointer events don't give coalesced events, and touch-action must be decided per pointer.
  useEffect(() => {
    const el = canvas.current!;
    const doc = el.ownerDocument;
    const win = (doc.defaultView ?? window) as typeof window;
    // On a phone two fingers move the view, not the page: zoomed a little by the same fingers, the page stood shifted to one side with its
    // tools cut off (Qixi Q0575). One that is zoomed already can still be zoomed back.
    const vv = win.visualViewport;
    const hold = () => void (el.style.touchAction = phoneLayout() && (vv?.scale ?? 1) <= 1.01 ? "none" : "pinch-zoom");
    hold();
    vv?.addEventListener("resize", hold);
    /** The element under the surface at this point (the view itself). */
    const below = (x: number, y: number): Element | null => {
      el.style.pointerEvents = "none";
      const t = doc.elementFromPoint(x, y);
      el.style.pointerEvents = "";
      return t;
    };
    /** Give a gesture to the view underneath, as if the surface weren't there. */
    const forward = (e: PointerEvent | WheelEvent) => {
      const t = below(e.clientX, e.clientY);
      if (!t || t === el) return;
      const wheel = e instanceof win.WheelEvent;
      const Ctor = (wheel ? win.WheelEvent : win.PointerEvent) as typeof PointerEvent;
      const copy = new Ctor(e.type, e);
      t.dispatchEvent(copy);
      // A made-up wheel event doesn't scroll by itself: scroll what's under it (a PDF, a table) unless a view used it (D0107).
      if (wheel && !copy.defaultPrevented) {
        for (let n: Element | null = t; n; n = n.parentElement) {
          const st = win.getComputedStyle(n);
          if (/(auto|scroll)/.test(st.overflowY + st.overflowX) && (n.scrollHeight > n.clientHeight || n.scrollWidth > n.clientWidth)) {
            n.scrollBy({ left: (e as WheelEvent).deltaX, top: (e as WheelEvent).deltaY });
            break;
          }
        }
      }
      e.preventDefault();
      e.stopPropagation();
    };
    /** Where a press began that is a click for what is under the surface, if it stays there. */
    let tap: { x: number; y: number; on: Element | null; within: number } | undefined;
    const PRESSABLE = "button, a, input, textarea, select, summary, [role=button], [role=tab], [role=menuitem], [role=option]";
    const onDraws = () => !!tap?.on?.closest("[data-ink-through]");
    const tapAt = (e: PointerEvent, within = 8) => (tap = { x: e.clientX, y: e.clientY, on: below(e.clientX, e.clientY)?.closest(PRESSABLE) ?? null, within });
    const handOver = (e: PointerEvent) => {
      forwarded.current.add(e.pointerId);
      // One finger, or the main button: a made-up press and release make no click by themselves (see `click`).
      if (e.button === 0 && touches.current.size <= 1) tapAt(e);
      else tap = undefined;
      forward(e);
    };
    /**
     * The browser's own click after a press that was given to the view underneath: it lands on this surface, so it is
     * passed on too, or no button works while drawing (Ben, 2026-12-28: "Select mode in draw mode should still be able
     * click other buttons").
     */
    const click = (e: MouseEvent) => {
      const from = tap;
      tap = undefined;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > from.within) return;
      const t = below(e.clientX, e.clientY);
      // What was pressed may have closed on the press: what lies behind it isn't clicked.
      if (!t || t === el || (t.closest(PRESSABLE) ?? null) !== from.on) return;
      e.preventDefault();
      e.stopPropagation();
      const box = t.closest<HTMLElement>("input, textarea, select, [contenteditable]");
      box?.focus();
      t.dispatchEvent(new win.MouseEvent("click", e));
      if (box?.tagName === "SELECT") {
        try {
          (box as HTMLSelectElement).showPicker();
        } catch { /* a browser without it: the keys still work */ }
      }
    };
    /** When the pen was last here, near or on the glass. */
    let penAt = -Infinity;
    const down = (e: PointerEvent) => {
      tap = undefined;
      if (e.pointerType === "touch") {
        touches.current.set(e.pointerId, e);
        // A second finger, or a pen in use: the fingers pan/zoom the view instead.
        if (touches.current.size > 1 || penSeen.current) {
          if (current.current && touches.current.has(current.current.id)) {
            const first = touches.current.get(current.current.id)!;
            current.current = undefined;
            redraw();
            handOver(new win.PointerEvent("pointerdown", first));
          }
          handOver(e);
          // With a pen in use a finger may be the palm: it moves the view, and presses a button only with Select or on Draw's own.
          if (penSeen.current && (e.timeStamp - penAt < 500 || (now().tool !== "select" && !onDraws()))) tap = undefined;
          return;
        }
      } else if (e.pointerType === "mouse" && e.button !== 0) return handOver(e);
      if (e.pointerType === "pen") (penSeen.current = true), (penAt = e.timeStamp);
      // The button that ends drawing works with every tool; a stroke never starts on it.
      const under = below(e.clientX, e.clientY);
      if (under?.closest("[data-ink-through]")) return handOver(e);
      // Lists that open things (the Workspace, Files, a window with nothing open) take a tap while drawing too, and a drag draws (Qixi Q0575).
      const list = !!under?.closest("[data-ink-taps]");
      const p = now(), tool = p.tool;
      // The pen's eraser end (button 5) erases whatever tool is chosen.
      const erasing = tool === "eraser" || (e.pointerType === "pen" && (e.button === 5 || (e.buttons & 32) !== 0));
      if (!erasing && tool === "select") {
        // Pick what's under the pointer and drag it; on empty space, the view pans as usual.
        const at = p.toSpace(e.clientX, e.clientY), reach = 10 / p.pxPerUnit;
        // Topmost first; a rectangle or ellipse is picked inside too, not only on its edge.
        const inside = (s: Stroke) => {
          if (s.shape !== "rect" && s.shape !== "ellipse") return false;
          const [a, b] = s.points;
          return !!a && !!b && at.x >= Math.min(a.x, b.x) && at.x <= Math.max(a.x, b.x) && at.y >= Math.min(a.y, b.y) && at.y <= Math.max(a.y, b.y);
        };
        const top = [...p.strokes].reverse().filter((s) => shownAt(s.id, at));
        // Board shapes' marks and edges first, then ink, then inside a board shape (the outline).
        const extra = (within: boolean) => {
          const x = p.pickExtra?.(at, reach, within);
          return x ? { id: x } : undefined;
        };
        const hit = extra(false) ?? top.find((s) => distanceToStroke(at, s) <= reach + s.width / 2) ?? top.find(inside) ?? extra(true);
        p.onSelect?.(hit?.id);
        if (!hit) return handOver(e);
        // Ink that lies on a button: a drag moves the ink, a tap presses the button as well.
        if (under?.closest("button, a, input, textarea, select, summary, [role=button], [role=tab]")) tapAt(e, 2);
        e.preventDefault();
        e.stopPropagation();
        el.setPointerCapture(e.pointerId);
        current.current = { id: e.pointerId, points: [], erasing: false, erased: new Set(), moving: { id: hit.id, from: at, by: { x: 0, y: 0 } } };
        return;
      }
      if (!erasing && (tool === "step" || tool === "text")) {
        if (list) return handOver(e);
        e.preventDefault();
        e.stopPropagation();
        const at = p.toSpace(e.clientX, e.clientY);
        if (tool === "text") p.onText?.(at);
        else p.onStroke({ id: newId(), points: [at], width: p.widthPx / p.pxPerUnit, color: p.color, tool: "pen", shape: "step", text: p.nextStep ?? "1", size: STEP_PX / p.pxPerUnit }, { start: performance.now(), end: performance.now() });
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      const shape = !erasing && SHAPE_TOOLS.has(tool) ? (tool as "line" | "arrow" | "rect" | "ellipse") : undefined;
      current.current = { id: e.pointerId, points: [point(e)], erasing, erased: new Set(), started: performance.now(), ...(shape ? { shape } : {}), ...(list ? { press: e } : {}) };
      if (erasing) erase(current.current, e);
      redraw();
    };
    const move = (e: PointerEvent) => {
      if (e.pointerType === "pen") penAt = e.timeStamp;
      if (e.pointerType === "touch" && touches.current.has(e.pointerId)) touches.current.set(e.pointerId, e);
      if (forwarded.current.has(e.pointerId)) return forward(e);
      const c = current.current;
      // Hovering (no button down) still reaches the view, for its hover info.
      if (!c && e.buttons === 0) return forward(e);
      if (!c || c.id !== e.pointerId) return;
      e.preventDefault();
      const events = typeof e.getCoalescedEvents === "function" ? e.getCoalescedEvents() : [e];
      if (c.moving) {
        const at = live.current.toSpace(e.clientX, e.clientY);
        c.moving.by = { x: at.x - c.moving.from.x, y: at.y - c.moving.from.y };
        return redraw();
      }
      // A shape follows the pointer from where it started.
      if (c.shape) {
        c.points = [c.points[0]!, point(e)];
        return redraw();
      }
      for (const ev of events.length ? events : [e]) {
        if (c.erasing) erase(c, ev);
        else c.points.push(point(ev));
      }
      redraw();
    };
    const up = (e: PointerEvent) => {
      if (e.pointerType === "touch") touches.current.delete(e.pointerId);
      if (forwarded.current.delete(e.pointerId)) return forward(e);
      const c = current.current;
      if (!c || c.id !== e.pointerId) return;
      current.current = undefined;
      const p = now();
      const far = c.press && (Math.hypot(e.clientX - c.press.clientX, e.clientY - c.press.clientY) > TAP_PX || c.points.some((q) => Math.hypot(q.x - c.points[0]!.x, q.y - c.points[0]!.y) * p.pxPerUnit > TAP_PX));
      if (c.press && !far && !c.erased.size && e.type === "pointerup") {
        // The browser's click comes next, and is passed on (see `click`).
        tapAt(c.press, TAP_PX);
        forward(c.press);
        forward(e);
      } else if (c.moving) {
        const { id, by } = c.moving;
        if (e.type !== "pointercancel" && Math.hypot(by.x, by.y) * p.pxPerUnit > 2) p.onMove?.(id, by.x, by.y);
      } else if (c.erasing) {
        if (c.erased.size) p.onErase([...c.erased]);
      } else if (c.shape) {
        const [a, b] = c.points;
        // A click without a drag makes no shape.
        if (e.type !== "pointercancel" && a && b && Math.hypot(b.x - a.x, b.y - a.y) * p.pxPerUnit > 4) p.onStroke({ id: newId(), points: [{ x: a.x, y: a.y }, { x: b.x, y: b.y }], width: p.widthPx / p.pxPerUnit, color: p.color, tool: "pen", shape: c.shape }, { start: c.started ?? performance.now(), end: performance.now() });
      } else if (e.type !== "pointercancel") {
        // Thin to about half a screen pixel, so strokes stay small without losing shape.
        const points = thin(c.points, 0.5 / p.pxPerUnit);
        p.onStroke({ id: newId(), points, width: p.widthPx / p.pxPerUnit, color: p.color, tool: p.tool === "marker" ? "marker" : "pen" }, { start: c.started ?? performance.now(), end: performance.now() });
      }
      redraw();
    };
    // A forwarded finger is often captured by the view underneath (it pans), so its up never reaches the surface:
    // forget it when it ends anywhere, or the next single finger would count as a second one (D0074).
    const ended = (e: PointerEvent) => {
      touches.current.delete(e.pointerId);
      forwarded.current.delete(e.pointerId);
    };
    win.addEventListener("pointerup", ended);
    win.addEventListener("pointercancel", ended);
    // Select: a double-click opens Draw text for editing (D0175).
    const dbl = (e: MouseEvent) => {
      if (now().tool !== "select" || !live.current.onDouble) return;
      e.preventDefault();
      e.stopPropagation();
      live.current.onDouble(live.current.toSpace(e.clientX, e.clientY));
    };
    el.addEventListener("click", click);
    el.addEventListener("dblclick", dbl);
    el.addEventListener("pointerdown", down);
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", up);
    el.addEventListener("pointercancel", up);
    // The wheel zooms/pans the view underneath, but not in the middle of a stroke: its points are read with the view as it
    // is at the end, so the first ones would land elsewhere (Qixi Q0088).
    const wheel = (e: WheelEvent) => {
      if (!current.current) return forward(e);
      e.preventDefault();
      e.stopPropagation();
    };
    el.addEventListener("wheel", wheel, { passive: false });
    // A phone's chat line and cards lie over this surface (Qixi Q0126), so its rule is kept there too: while a pen draws, the
    // hand rests on them and a finger presses nothing. The pen itself does: it answers a question or writes a line.
    let palm = false;
    const over = !!el.closest(".uink");
    const palmDown = (e: PointerEvent) => {
      palm = handRests(e.pointerType, e.target as Element | null, penSeen.current && now().tool !== "select");
      if (palm) e.stopImmediatePropagation();
    };
    // No click, no focus and no keyboard from it (a pointer's press comes before its touch).
    const palmTouch = (e: TouchEvent) => {
      if (!palm) return;
      if (e.cancelable) e.preventDefault();
      e.stopImmediatePropagation();
    };
    if (over) {
      doc.addEventListener("pointerdown", palmDown, true);
      doc.addEventListener("touchstart", palmTouch, { capture: true, passive: false });
    }
    return () => {
      vv?.removeEventListener("resize", hold);
      el.removeEventListener("click", click);
      el.removeEventListener("dblclick", dbl);
      el.removeEventListener("wheel", wheel);
      doc.removeEventListener("pointerdown", palmDown, true);
      doc.removeEventListener("touchstart", palmTouch, true);
      win.removeEventListener("pointerup", ended);
      win.removeEventListener("pointercancel", ended);
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
    };
  }, []);

  return (
    <canvas
      ref={canvas}
      className="ink-surface"
      data-tool={props.tool}
      // A right-drag pans the view under it; no browser menu ("Save image as…") afterwards, as on the bare view.
      // A view that gives meaning by right-click (a whiteboard, D0173: data-ink-menu) gets it while drawing too.
      onContextMenu={(e) => {
        e.preventDefault();
        const el = canvas.current!;
        el.style.pointerEvents = "none";
        const t = el.ownerDocument.elementFromPoint(e.clientX, e.clientY);
        el.style.pointerEvents = "";
        if (t?.closest("[data-ink-menu]")) t.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: e.clientX, clientY: e.clientY, button: 2 }));
      }}
      // Single touches draw; the browser mustn't scroll the page with them.
      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", touchAction: "pinch-zoom", cursor: props.tool === "eraser" ? "cell" : props.tool === "select" ? "default" : props.tool === "text" ? "text" : "crosshair" }}
      aria-label={props.tool === "eraser" ? "Erase ink" : props.tool === "select" ? "Select drawings" : "Draw"}
    />
  );
}
