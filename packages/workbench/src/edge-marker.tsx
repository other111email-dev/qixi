/**
 * Showing something never moves the view (Qixi Q0044, batch 38 b8). Ben, 2026-12-15: "for walkthrough and probes and
 * anything else where it might show me stuff, i don't like how it zooms in. i'd like my big picture view to stay where
 * it is. i can zoom in myself if need me."
 *
 * So a window that shows something (a highlight, a walkthrough step, a probe, an agent's show) only marks it where it
 * is. When the thing is outside what the window shows, this small marker sits at the window's edge pointing at it,
 * with "Go to" for the person who wants to go there. Nothing moves on its own: Go to is the person's click.
 *
 * Shared by every window of both apps: the schematic, the layout (2D and 3D), Niulang's 3D view.
 */
import { useEffect, useRef, useState } from "react";

export interface Pt {
  x: number;
  y: number;
}

/** Where the edge marker goes for a target at `p` (window px, origin top left) in a `w` × `h` window. */
export interface EdgeSpot {
  /** The marker's place: on the window's edge, `margin` px in. */
  x: number;
  y: number;
  /** The direction to the target, radians (0 = right, π/2 = down: screen y grows down). */
  angle: number;
  /** Which edge it's on. */
  side: "left" | "right" | "top" | "bottom";
}

/**
 * The spot on the window's edge where the line from the window's centre to `p` leaves it, `margin` px in;
 * undefined when `p` is inside the window (on screen: nothing to point at). Pure, for the tests.
 */
export function edgeSpot(p: Pt, w: number, h: number, margin = 18): EdgeSpot | undefined {
  if (!(w > 0 && h > 0) || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return undefined;
  if (p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h) return undefined;
  const cx = w / 2, cy = h / 2, dx = p.x - cx, dy = p.y - cy;
  const angle = Math.atan2(dy, dx);
  const hw = Math.max(cx - margin, 0), hh = Math.max(cy - margin, 0);
  // Scale the direction until it touches the inner box (window less the margin).
  const tx = dx ? hw / Math.abs(dx) : Infinity, ty = dy ? hh / Math.abs(dy) : Infinity;
  const t = Math.min(tx, ty);
  const side: EdgeSpot["side"] = tx <= ty ? (dx > 0 ? "right" : "left") : dy > 0 ? "bottom" : "top";
  return { x: cx + dx * t, y: cy + dy * t, angle, side };
}

/** The point of several to point at: their middle (a part's pads, a probe pair). Undefined if none. */
export function middleOf(ps: readonly Pt[]): Pt | undefined {
  if (!ps.length) return undefined;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of ps) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 };
}

/**
 * How the marker's card is placed from its arrow (a CSS translate), so it stays inside the window (fixABV): inward from
 * the edge it's on, and along that edge it hangs toward the window's middle when near a corner (centred it would reach
 * past the window, over the controls beside it). `along` is the spot's place along its edge, 0 to 1.
 */
export function cardShift(side: EdgeSpot["side"], along: number): string {
  const third = along < 1 / 3 ? "0" : along > 2 / 3 ? "-100%" : "-50%";
  if (side === "right") return `translate(-100%, ${third})`;
  if (side === "left") return `translate(0, ${third})`;
  return side === "top" ? `translate(${third}, 0)` : `translate(${third}, -100%)`;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** The fractions of the card's own size that `cardShift` moves it by (x, y). */
function shiftOf(side: EdgeSpot["side"], along: number): [number, number] {
  const third = along < 1 / 3 ? 0 : along > 2 / 3 ? -1 : -0.5;
  return side === "right" ? [-1, third] : side === "left" ? [0, third] : side === "top" ? [third, 0] : [third, -1];
}

/**
 * Where the card (`w` × `h`) lands for a marker at (`x`, `y`), as style.css places it: 12 px out from the arrow, 14 px
 * inward on the edge's own axis (`.edge-left .edge-marker-card` …), then `cardShift`.
 */
export function cardBox(side: EdgeSpot["side"], along: number, x: number, y: number, w: number, h: number): Box {
  const [fx, fy] = shiftOf(side, along);
  const ml = side === "left" ? 14 : side === "right" ? -14 : 12;
  const mt = side === "top" ? 14 : side === "bottom" ? -14 : 12;
  return { x: x + ml + fx * w, y: y + mt + fy * h, w, h };
}

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, area: Box) => a.x >= area.x && a.y >= area.y && a.x + a.w <= area.x + area.w && a.y + a.h <= area.y + area.h;

/**
 * Slides the marker along its edge so its card (`card`: w × h) is clear of the window's own cards and controls
 * (`obstacles`, px in the same frame as `area`) and inside `area` (fixABV: the R1 card covered the marker's Go to, or the
 * marker covered the card). The nearest clear place wins; none: where it was (it is drawn under them then, never over).
 */
export function dodge<S extends { side: EdgeSpot["side"]; x: number; y: number }>(spot: S, card: { w: number; h: number }, area: Box, obstacles: readonly Box[]): S & { along: number } {
  const vertical = spot.side === "left" || spot.side === "right";
  const at = (d: number): S & { along: number; box: Box } => {
    const x = vertical ? spot.x : spot.x + d, y = vertical ? spot.y + d : spot.y;
    const along = vertical ? (y - area.y) / area.h : (x - area.x) / area.w;
    return { ...spot, x, y, along, box: cardBox(spot.side, along, x, y, card.w, card.h) };
  };
  const here = at(0);
  const clear = (c: ReturnType<typeof at>) => inside(c.box, area) && !obstacles.some((o) => overlaps(c.box, o));
  if (!obstacles.some((o) => overlaps(here.box, o))) return strip(here);
  // Step along the edge both ways, nearest first (the card's own shift changes with its place, so no single jump).
  const span = vertical ? area.h : area.w;
  for (let d = 8; d <= span; d += 8) {
    for (const c of [at(d), at(-d)]) if (clear(c)) return strip(c);
  }
  return strip(here);
}
function strip<T>(c: T & { box: Box }): T {
  const { box: _box, ...rest } = c;
  return rest as unknown as T;
}

/** At most this often (ms) is where the target is asked again: `where` may walk a net's wires and read layout boxes. */
const EVERY_MS = 80;

/** True when any of the points is inside a `w` × `h` window: then what's shown is (partly) on screen. */
export function anyOnScreen(ps: readonly Pt[], w: number, h: number): boolean {
  return ps.some((p) => p.x >= 0 && p.x <= w && p.y >= 0 && p.y <= h);
}

interface Props {
  /**
   * Where the shown thing is now, in px relative to the window's element (`host`): one point, or several (any on
   * screen hides the marker). Asked again on every animation frame while mounted, so it follows the person's pans.
   * Undefined: nothing to point at.
   */
  where(): Pt | readonly Pt[] | undefined;
  /** The window's element, whose size is the window's (the marker is drawn inside it, `position: absolute`). */
  host: HTMLElement | null | undefined;
  /** The window's drawing inside `host` (px from host's top left), when it isn't all of it; `where` is then in this box's px. */
  area?(): { x: number; y: number; w: number; h: number } | undefined;
  /**
   * The window's own cards and controls the marker keeps clear of (a CSS selector, matched inside `host`): the info card,
   * the check pane, … (fixABV).
   */
  avoid?: string;
  /** What's shown, for the marker's words ("R3 is off screen"). */
  label: string;
  /** The person's Go to: the one way the view moves for a show. */
  onGo(): void;
  /** Dismissed (×): the marker goes until something else is shown. */
  onClose?(): void;
}

/** The edge marker (see the file's comment). Draws nothing while the target is on screen. */
export function EdgeMarker({ where, host, area, avoid, label, onGo, onClose }: Props) {
  const [spot, setSpot] = useState<EdgeSpot & { along: number }>();
  const whereNow = useRef(where);
  whereNow.current = where;
  const areaNow = useRef(area);
  areaNow.current = area;
  const avoidNow = useRef(avoid);
  avoidNow.current = avoid;
  const card = useRef<HTMLSpanElement>(null);
  /** A press on the marker isn't over: it stays where it is, or a card opening just then would move Go to out from under it and the click be lost (batch 46 item 1). */
  const pressed = useRef(false);
  useEffect(() => {
    if (!host) return;
    const win = host.ownerDocument.defaultView ?? window;
    let raf = 0, last = "", ran = -Infinity;
    const tick = (now: number) => {
      raf = win.requestAnimationFrame(tick);
      if (now - ran < EVERY_MS || pressed.current) return;
      ran = now;
      const w = whereNow.current();
      const ps = w === undefined ? [] : Array.isArray(w) ? (w as readonly Pt[]) : [w as Pt];
      const a = areaNow.current?.() ?? { x: 0, y: 0, w: host.clientWidth, h: host.clientHeight };
      const m = ps.length && !anyOnScreen(ps, a.w, a.h) ? middleOf(ps) : undefined;
      const e = m ? edgeSpot(m, a.w, a.h) : undefined;
      let s: (EdgeSpot & { along: number }) | undefined;
      if (e) {
        const hr = host.getBoundingClientRect();
        const sel = avoidNow.current;
        const obstacles = sel
          ? [...host.querySelectorAll<HTMLElement>(sel)].flatMap((el) => {
              if (card.current && (el.contains(card.current) || card.current.contains(el))) return [];
              const r = el.getBoundingClientRect();
              return r.width > 0 && r.height > 0 ? [{ x: r.left - hr.left, y: r.top - hr.top, w: r.width, h: r.height }] : [];
            })
          : [];
        // The card's size as last drawn (before the first draw, about one line of words and two buttons).
        const size = card.current ? { w: card.current.offsetWidth, h: card.current.offsetHeight } : { w: 140, h: 26 };
        s = dodge({ ...e, x: e.x + a.x, y: e.y + a.y }, size, { x: a.x, y: a.y, w: a.w, h: a.h }, obstacles);
      }
      const key = s ? `${Math.round(s.x)},${Math.round(s.y)},${s.angle.toFixed(2)},${s.along > 2 / 3 ? 2 : s.along < 1 / 3 ? 0 : 1}` : "";
      if (key !== last) (last = key), setSpot(s);
    };
    raf = win.requestAnimationFrame(tick);
    const over = () => (pressed.current = false);
    for (const e of ["pointerup", "pointercancel"]) win.addEventListener(e, over, true);
    return () => {
      win.cancelAnimationFrame(raf);
      over();
      for (const e of ["pointerup", "pointercancel"]) win.removeEventListener(e, over, true);
    };
  }, [host]);
  if (!spot) return null;
  const deg = (spot.angle * 180) / Math.PI;
  // The words sit inside the window from the arrow: left of it on the right edge, below it on the top edge, toward the middle near a corner.
  const words = cardShift(spot.side, spot.along);
  return (
    <div className={`edge-marker edge-${spot.side}`} style={{ left: spot.x, top: spot.y }} onPointerDown={() => (pressed.current = true)} role="status" aria-label={`${label} is off screen`} data-testid="edge-marker">
      <span className="edge-marker-arrow" style={{ transform: `translate(-50%, -50%) rotate(${deg}deg)` }} aria-hidden />
      <span className="edge-marker-card" ref={card} style={{ transform: words }}>
        <span className="edge-marker-label">{label}</span>
        <button type="button" className="mini" onClick={onGo} title={`Go to ${label}: the view moves there (only when you ask)`}>Go to</button>
        {onClose && <button type="button" className="mini" onClick={onClose} aria-label="Hide this marker" title="Hide this marker">×</button>}
      </span>
    </div>
  );
}

/**
 * The card line for something shown on another sheet / page (Q0044): the window stays on its sheet; this line says
 * where it is, with Go to.
 */
export function ElsewhereLine({ label, where, onGo, onClose }: { label: string; where: string; onGo(): void; onClose(): void }) {
  return (
    <div className="elsewhere-line" role="status" data-testid="elsewhere-line">
      <span>{label} is on {where}</span>
      <button type="button" className="mini" onClick={onGo} title={`Open ${where} at ${label} (the view moves only when you ask)`}>Go to</button>
      <button type="button" className="mini" onClick={onClose} aria-label="Hide this line" title="Hide this line">×</button>
    </div>
  );
}
