/**
 * Pointing while talking (Qixi Q0530; Ben, 2026-12-31: "allow mic on PC and phone to see taps, drags, etc in addition to
 * drawing"): while one speaks, what is clicked or tapped, dragged, and circled is noted with its time, and goes among the
 * words as a chip, as strokes do (talk-ink.ts, D0165): "make this ⟨tapped R4⟩ 10k".
 *
 * It only looks on: no event is stopped or changed, so every gesture does what it does without the microphone. A circle is
 * made with the mouse alone (no button held, so the talk key and the mouse are enough) or with a finger. With Draw on the
 * strokes say it. The names come from the draw targets; elsewhere from what a screen reader would say. The chat, the
 * message box, forms and dialogs are never noted. Plain code, no model, no network.
 */
import type { InkSpace, Overlay, Pt, Stroke } from "@zhinu/core";
import { inkSpaceKey } from "@zhinu/core";
import { drawMode, type DrawTarget, drawTargets } from "../ink/draw-mode.ts";
import { talkInk } from "./talk-ink.ts";

/** A place the pointer was, in screen px, and when (performance.now()). */
export interface TrailPoint extends Pt {
  t: number;
}

/** Numbers of the gestures, all FITTED (guesses; tune on real use): px, and ms. */
const TAP_PX = 8, LOOP_PX = 24, LOOP_MS = 5000, AGAIN_MS = 1500, LOOK_MS = 60, MOST_NAMES = 6;

/**
 * The closed loop that ends at the last point of a trail, or none: it comes back to where it was, once round, at least
 * LOOP_PX wide and high, and holds a real area (a stroke there and back holds none). `gap`: how near its start it must
 * come, as a share of its size.
 */
export function loopAtEnd<P extends Pt>(trail: P[], gap = 0.2): P[] | undefined {
  const end = trail.at(-1);
  if (!end) return undefined;
  let length = 0, area = 0, best: { from: number; gap: number } | undefined;
  let x0 = end.x, x1 = end.x, y0 = end.y, y1 = end.y;
  for (let i = trail.length - 2; i >= 0; i--) {
    const p = trail[i]!, q = trail[i + 1]!;
    length += Math.hypot(q.x - p.x, q.y - p.y);
    area += (p.x - end.x) * (q.y - end.y) - (q.x - end.x) * (p.y - end.y); // closed over the end
    x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    const w = x1 - x0, h = y1 - y0, off = Math.hypot(end.x - p.x, end.y - p.y);
    if (w < LOOP_PX || h < LOOP_PX) continue;
    const round = (2 * Math.PI * Math.abs(area)) / (length * length); // 1 for a circle, 0 for a line there and back
    if (off <= gap * Math.hypot(w, h) && round >= 0.45 && (!best || off < best.gap)) best = { from: i, gap: off };
    else if (best) break; // past the closest: a second round isn't part of it
  }
  return best && trail.slice(best.from);
}

const inside = (p: Pt, poly: readonly Pt[]) => {
  let is = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) is = !is;
  }
  return is;
};
const boxOf = (ps: readonly Pt[]) => ({ min: { x: Math.min(...ps.map((p) => p.x)), y: Math.min(...ps.map((p) => p.y)) }, max: { x: Math.max(...ps.map((p) => p.x)), y: Math.max(...ps.map((p) => p.y)) } });

/**
 * What lies in a loop, by asking what is at points of it: things that end inside it come before what goes on beyond it
 * (the lid a circled knob sits on), which is named only when there is nothing else. `LOOK_MS` at most: asking a big model costs.
 */
export function namesInLoop(loop: readonly Pt[], at: (x: number, y: number) => string | undefined, now: () => number = () => performance.now()): string[] {
  const b = boxOf(loop), w = b.max.x - b.min.x, h = b.max.y - b.min.y, c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }, until = now() + LOOK_MS;
  const spots: Pt[] = [];
  for (let i = 0; i < 7; i++) for (let j = 0; j < 7; j++) spots.push({ x: b.min.x + (w * (i + 0.5)) / 7, y: b.min.y + (h * (j + 0.5)) / 7 });
  const near = (p: Pt) => Math.hypot(p.x - c.x, p.y - c.y);
  const found = new Map<string, number>();
  for (const p of spots.filter((s) => inside(s, loop)).sort((x, y) => near(x) - near(y))) {
    const n = at(p.x, p.y);
    if (n) found.set(n, (found.get(n) ?? 0) + 1);
    if (now() > until) break;
  }
  if (found.size < 2) return [...found.keys()];
  const beyond = new Set<string>();
  for (let k = 0; k < 8 && now() < until + LOOK_MS; k++) {
    const n = at(c.x + 0.75 * w * Math.cos((k * Math.PI) / 4), c.y + 0.75 * h * Math.sin((k * Math.PI) / 4));
    if (n) beyond.add(n);
  }
  const by = [...found].sort((x, y) => y[1] - x[1]).map(([n]) => n), whole = by.filter((n) => !beyond.has(n));
  return whole.length ? whole : by;
}

// ---------- Names ----------

/** Never noted, nor anything in it: what one writes, says or fills in, and what Draw does itself. */
const NOT_THERE = '.chat, .phone-foot, .people-pop, .people-here, .uink, .mic, form, input, textarea, select, [contenteditable="true"], [role="dialog"], .settings, .account, .account-part';
const CONTROL = 'button, a, summary, [role="button"], [role="tab"], [role="treeitem"], [role="option"], [role="row"], [role="menuitem"], [role="gridcell"]';
const short = (s: string, n = 60) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const list = (names: string[]) => (names.length > MOST_NAMES ? `${names.slice(0, MOST_NAMES).join(", ")} and ${names.length - MOST_NAMES} more` : names.join(", "));

/** What a screen reader would say of the control something is in, or nothing. */
function controlName(el: Element): string | undefined {
  const c = el.closest(CONTROL);
  const t = (c?.getAttribute("aria-label") ?? c?.textContent ?? "").replace(/\s+/g, " ").trim() || c?.getAttribute("title")?.trim();
  return t ? `“${short(t)}”` : undefined;
}

/** The innermost window that ink could land in here, and the place in it. */
function placeAt(el: Element, p: Pt): { t: DrawTarget; space: InkSpace } | undefined {
  let best: { t: DrawTarget; e: Element } | undefined;
  for (const t of drawTargets.all()) {
    const e = t.el();
    if (e?.contains(el) && (!best || (best.e !== e && best.e.contains(e)) || (best.e === e && t.describe))) best = { t, e };
  }
  const space = best?.t.spaceAt(p.x, p.y);
  return best && space ? { t: best.t, space } : undefined;
}

/** What a mark on a design would be on, by the design's own words (ink-describe.ts). */
function marked(at: { t: DrawTarget; space: InkSpace }, points: Pt[], shape?: "ellipse"): string[] {
  const pts = points.map((p) => at.t.toSpace(at.space, p.x, p.y));
  const stroke = { id: "pointing", tool: "pen", color: "", width: 0, points: pts, ...(shape ? { shape } : {}) } as unknown as Stroke;
  const d = at.t.describe!([{ uuid: "pointing", kind: "ink", anchor: { type: "point", at: pts[0] }, ink: { strokes: [stroke], space: at.space } } as unknown as Overlay]);
  return [...new Set(d.marks.flatMap((m) => m.targets.map((t) => t.name)))];
}

function nameAt(el: Element, p: Pt): string | undefined {
  const at = placeAt(el, p);
  // A control over a drawing (a card's button, a menu) is what was meant.
  const control = controlName(el);
  if (control || !at) return control;
  return at.t.thingAt ? at.t.thingAt(p.x, p.y) : at.t.describe ? marked(at, [p])[0] : undefined;
}

function namesIn(el: Element, loop: Pt[]): string[] {
  const b = boxOf(loop), at = placeAt(el, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
  if (!at) return [];
  if (at.t.thingAt) return namesInLoop(loop, (x, y) => at.t.thingAt!(x, y, true));
  if (at.t.describe) return marked(at, [b.min, b.max], "ellipse");
  const q = at.t.toSpace(at.space, b.min.x, b.min.y), r = at.t.toSpace(at.space, b.max.x, b.max.y);
  return (at.t.info?.(at.space).wordsIn?.({ min: q, max: r }, NOT_THERE) ?? []).map((w) => `“${short(w)}”`);
}

// ---------- Watching ----------

interface Press { id: number; x: number; y: number; t: number; touch: boolean; el: Element; from: string | undefined; at: { t: DrawTarget; space: InkSpace; key: string; was: Pt } | undefined; trail: TrailPoint[]; loop?: TrailPoint[]; moved: boolean; off?: boolean }
let stop: (() => void) | undefined;
let chosen: { names: string[]; t: number } | undefined;

/** The loop that was seen, for a moment, so that the person knows; it can't be touched. */
function showLoop(loop: readonly Pt[]) {
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg"), line = document.createElementNS("http://www.w3.org/2000/svg", "polygon");
  svg.setAttribute("class", "talk-loop");
  svg.setAttribute("aria-hidden", "true");
  line.setAttribute("points", loop.map((p) => `${p.x},${p.y}`).join(" "));
  svg.append(line);
  document.body.append(svg);
  setTimeout(() => svg.remove(), 1000);
}

function watch(): () => void {
  let press: Press | undefined, waiting: ReturnType<typeof setTimeout> | undefined, late: (() => void) | undefined;
  let hover: TrailPoint[] = [];
  const fingers = new Set<number>();
  let last: { chip: string; end: number } | undefined;
  const note = (start: number, end: number, chip: string) => {
    if (last?.chip === chip && start - last.end < AGAIN_MS) return void (last.end = end);
    last = { chip, end };
    talkInk.point(start, end, chip);
  };
  const circled = (el: Element | null, loop: TrailPoint[]): boolean => {
    if (!el || el.closest(NOT_THERE)) return false;
    const names = namesIn(el, loop);
    if (!names.length) return false;
    note(loop[0]!.t, loop.at(-1)!.t, `circled ${list(names)}`);
    showLoop(loop);
    return true;
  };
  const middle = (loop: TrailPoint[]) => {
    const b = boxOf(loop);
    return document.elementFromPoint((b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2);
  };
  const flush = () => {
    clearTimeout(waiting);
    late?.();
    late = undefined;
  };
  /** A finished press, once the app has done what it does with it (a box's selection is known then). */
  const finish = (g: Press, x: number, y: number, end: number) => {
    const did = g.touch ? "tapped" : "clicked";
    if (!g.moved) return g.from ? note(g.t, end, `${did} ${g.from}`) : undefined;
    const box = !g.from && chosen && chosen.t >= g.t ? chosen.names : [];
    if (box.length) return note(g.t, end, `selected ${list(box)}`);
    const b = boxOf(g.trail), closed = Math.hypot(x - g.x, y - g.y) <= 0.35 * Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y);
    const loop = g.loop ?? (closed ? loopAtEnd(g.trail, 0.35) : undefined);
    if (loop && circled(middle(loop), loop)) return;
    // From one thing to another; not when the picture itself was moved or turned.
    if (!g.from || !g.at) return;
    const now = g.at.t.spaceAt(x, y);
    if (!now || inkSpaceKey(now) !== g.at.key) return;
    const p = g.at.t.toSpace(now, g.x, g.y);
    if (Math.hypot(p.x - g.at.was.x, p.y - g.at.was.y) * g.at.t.pxPerUnit(now) > TAP_PX) return;
    const el = document.elementFromPoint(x, y), to = el && !el.closest(NOT_THERE) ? nameAt(el, { x, y }) : undefined;
    const dx = x - g.x, dy = y - g.y, way = Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? "right" : "left") : dy > 0 ? "down" : "up";
    note(g.t, end, `dragged ${g.from} ${to && to !== g.from ? `to ${to}` : way === "right" || way === "left" ? `to the ${way}` : way}`);
  };

  const down = (e: PointerEvent) => {
    hover = [];
    if (e.pointerType === "touch") fingers.add(e.pointerId);
    // Two fingers move the picture; the other mouse buttons have menus and the like.
    if (fingers.size > 1 || e.button !== 0) return void (press && (press.off = true));
    flush();
    press = undefined;
    const el = e.target;
    if (drawMode.on || !(el instanceof Element) || el.closest(NOT_THERE)) return;
    const p = { x: e.clientX, y: e.clientY, t: performance.now() }, at = placeAt(el, p);
    press = { id: e.pointerId, ...p, touch: e.pointerType === "touch", el, from: nameAt(el, p), at: at && { ...at, key: inkSpaceKey(at.space), was: at.t.toSpace(at.space, p.x, p.y) }, trail: [p], moved: false };
  };
  const move = (e: PointerEvent) => {
    if (drawMode.on) return void (hover = []);
    const p = { x: e.clientX, y: e.clientY, t: performance.now() };
    if (press && e.pointerId === press.id) {
      const q = press.trail.at(-1)!;
      if (Math.hypot(p.x - press.x, p.y - press.y) > TAP_PX) press.moved = true;
      if (Math.hypot(p.x - q.x, p.y - q.y) < 3 || press.trail.length > 600) return;
      press.trail.push(p);
      if (press.moved) press.loop ??= loopAtEnd(press.trail, 0.1);
      return;
    }
    if (e.pointerType !== "mouse" || e.buttons) return;
    const q = hover.at(-1);
    if (q && Math.hypot(p.x - q.x, p.y - q.y) < 3) return;
    hover = [...hover.filter((x) => p.t - x.t < LOOP_MS), p];
    const loop = loopAtEnd(hover, 0.12);
    if (!loop) return;
    circled(middle(loop), loop);
    hover = [];
  };
  const up = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
    const g = press;
    if (!g || g.id !== e.pointerId) return;
    press = undefined;
    if (g.off || drawMode.on) return;
    const x = e.clientX, y = e.clientY, end = performance.now();
    late = () => finish(g, x, y, end);
    waiting = setTimeout(flush, 50);
  };
  const cancel = (e: PointerEvent) => {
    fingers.delete(e.pointerId);
    if (press?.id === e.pointerId) press = undefined; // a list scrolled
  };
  const on = [["pointerdown", down], ["pointermove", move], ["pointerup", up], ["pointercancel", cancel]] as const;
  // Before the page's own listeners: what is under the pointer is what the person saw when they pressed.
  for (const [k, f] of on) window.addEventListener(k, f, { capture: true, passive: true });
  return () => {
    for (const [k, f] of on) window.removeEventListener(k, f, { capture: true });
    flush();
  };
}

export const talkPoints = {
  /** From here on, what the person points at is noted (talkInk has begun). */
  begin() {
    stop?.();
    chosen = undefined;
    stop = typeof window === "undefined" ? undefined : watch();
  },
  /** The person has finished speaking: a tap from here on isn't part of it. */
  end() {
    stop?.();
    stop = undefined;
  },
  /** A window's selection has changed to these: what a box or a lasso chose is said by it. */
  selected(names: string[]) {
    if (stop) chosen = { names, t: performance.now() };
  },
};
