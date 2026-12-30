/**
 * Where Zhinü is and what she's doing as she roams the app (D0147): walking
 * along ledges (the bottom of a window, the tops of the panels), hopping
 * between them, flying (a celestial weaver with her cloud-ribbon), going to
 * what Zhinü points at, stepping out of the way of a drag, and travelling
 * between the main window and popped-out ones.
 *
 * Plain functions of a clock and a description of the windows, so it's tested
 * with a fake one; no DOM. Positions are her feet, in CSS px of the window
 * she's in. Randomness is a seeded counter, so the same start gives the same walk.
 */
import { hash01 } from "./logic.ts";

export interface P { x: number; y: number }
export interface Rect { x: number; y: number; w: number; h: number }
/** Something to stand on, in a window's px. */
export interface Ledge { x0: number; x1: number; y: number }
/** A window she can be in: its size, where it is on the screen, and its ledges. */
export interface Place {
  id: string; w: number; h: number; screenX: number; screenY: number; ledges: Ledge[]; home?: P;
  /** Cards and popups people read (the walkthrough, the proposals card, toasts, menus): she never stands inside one (D0195). */
  avoid?: Rect[];
  /** Everything she shouldn't cover: `avoid`, the controls and the words on the page (batch 45 K). Not given: nothing to keep clear of. */
  blocked?: Rect[];
}
/** What Zhinü points at, in a window's px. */
export interface Goal { win: string; rect: Rect; key: string; stand?: P }

export type Act =
  | { k: "stand"; until: number }
  | { k: "walk"; to: number; speed: number }
  | { k: "hop"; from: P; to: P; t0: number; dur: number; h: number }
  | { k: "fly"; from: P; to: P; t0: number; dur: number; cross?: { win: string; at: P; then: P }; goal?: string }
  | { k: "spin"; t0: number; dur: number; until: number }
  | { k: "point"; key: string; face: 1 | -1 }
  | { k: "rest" };

export interface Roam {
  win: string;
  x: number;
  y: number;
  face: 1 | -1;
  act: Act;
  /** Random draws so far (the seed's counter). */
  n: number;
  /** Livelier until then (after a click). */
  lively: number;
  /** Goals already visited, and when: a highlight that stays is visited once, for a while. */
  seen: Record<string, number>;
  /** What she was doing before a click interrupted it (pointing at something). */
  resume?: Act;
  /** When she last stepped aside from the cursor: she lets it come close for a while after that. */
  dodged?: number;
}

export interface Ctx {
  places: Place[];
  goal?: Goal | undefined;
  /** A walkthrough step: she stays while it shows. Otherwise she stays at a goal for VISIT ms. */
  goalSticky?: boolean;
  /** "rest": asleep, on a break or weaving (she stays where she is); "wander": free. */
  mode: "wander" | "rest";
  roam: boolean;
  /** false: reduced motion; she appears where she's going instead of moving. */
  motion: boolean;
  /** A press being dragged near her (window, px): she steps out of the way. */
  dodge?: { win: string; p: P } | undefined;
  /** The pointer moving near her, no button down (window, px): she steps aside, then lets it come for a while (Ben, 2026-11-21: "Step aside near cursor"). */
  cursor?: { win: string; p: P } | undefined;
  /**
   * The pointer is on her (no button down): she holds still, so a person can rest on her and click
   * (a hop already in the air lands first). Without it she could walk or hop out from under a
   * pointer resting on her, and never become clickable (the flaky e2e of next-batch item 5).
   */
  held?: boolean;
  /**
   * The person moved the pointer onto her bubble or her settings: it is on its way to a button there, not coming
   * after her. She stays, so the button does too (batch 47 item 7; she stepped aside from it, or left for what
   * Zhinü points at, taking the button along).
   */
  staying?: boolean;
}

/**
 * Speeds (px/s) and the length of a hop. Slow enough to follow and react to (Ben, 2026-11-21: "a bit
 * too flighty. have her bounce around more, slower so humans can better react to her"): she mostly
 * hops and walks, and flies less, more slowly, faster only on her way to something pointed at.
 */
export const WALK = 28, WALK_LIVELY = 50, FLY = 140, FLY_GOAL = 240, HOP = 950;
/** How long she stands at something pointed at (unless it's a walkthrough step, where she stays). */
export const VISIT = 20_000;
/** How close a drag (or a moving cursor) may come before she moves. */
export const DODGE = 110;
/** After stepping aside from the cursor she lets it come close for this long, so a person who wants to click her can. */
export const DODGE_REST = 3000;
/** Her size on screen (feet at the bottom middle). */
export const SIZE = { w: 88, h: 80 };
const TOP = 70;

export function start(places: Place[], now: number, seed = 0): Roam {
  const p = places[0]!;
  const home = homeOf(p);
  return { win: p.id, x: home.x, y: home.y, face: -1, act: { k: "stand", until: now + 3000 }, n: seed * 1000, lively: 0, seen: {} };
}

/**
 * She comes only once the page holds still. While it loads, windows are still coming and the chat's message box grows
 * from one line to two: her corner was then the ledge above that box, and the box grew under her (batch 50; Ben's
 * rule: never on the text box). Settled: what she can stand on is the same for SETTLE ms, or SETTLE_MOST have passed.
 */
export const SETTLE = 700, SETTLE_MOST = 4000;
export interface Settling { key: string; since: number; from: number }
export function settling(was: Settling | undefined, places: readonly Place[], now: number): Settling & { settled: boolean } {
  const key = JSON.stringify(places.map((p) => [p.id, p.w, p.h, p.home, p.ledges]));
  const from = was?.from ?? now, since = was?.key === key ? was.since : now;
  return { key, since, from, settled: now - since >= SETTLE || now - from >= SETTLE_MOST };
}

/** Her corner: the window's own (the schematic's empty bottom-right corner), else its bottom right. */
/**
 * Her corner: the place's home (the biggest schematic's bottom-right), else the window's; moved to the
 * nearest spot of a ledge when that isn't one (a ledge cut under a button, see cutLedges: she started on
 * the chat's Send button before).
 */
export const homeOf = (p: Place): P => {
  const h = p.home ?? { x: Math.max(40, p.w - 70), y: p.h - 2 };
  if (!p.ledges.length || p.ledges.some((l) => Math.abs(l.y - h.y) < 3 && h.x >= l.x0 && h.x <= l.x1)) return h;
  const spot = (l: Ledge) => ({ x: clamp(h.x, Math.min(l.x0 + 20, (l.x0 + l.x1) / 2), Math.max(l.x1 - 20, (l.x0 + l.x1) / 2)), y: l.y });
  return p.ledges.map(spot).sort((a, b) => Math.hypot(a.x - h.x, a.y - h.y) - Math.hypot(b.x - h.x, b.y - h.y))[0]!;
};

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const ease = (t: number) => t * t * (3 - 2 * t);

/** Where she is now within an act that moves (hop and fly are timed arcs). */
export function at(r: Roam, now: number): P {
  const a = r.act;
  if (a.k === "hop" || a.k === "fly") {
    const t = a.dur <= 0 ? 1 : clamp((now - a.t0) / a.dur, 0, 1);
    const e = a.k === "hop" ? t : ease(t);
    const lift = a.k === "hop" ? a.h * 4 * t * (1 - t) : Math.sin(Math.PI * t) * Math.min(60, Math.abs(a.to.x - a.from.x) * 0.15);
    return { x: a.from.x + (a.to.x - a.from.x) * e, y: a.from.y + (a.to.y - a.from.y) * e - lift };
  }
  if (a.k === "spin") {
    const t = clamp((now - a.t0) / a.dur, 0, 1);
    return { x: r.x, y: r.y - 26 * 4 * t * (1 - t) };
  }
  return { x: r.x, y: r.y };
}

/**
 * Where to stand next to a goal: just right of it, feet at its bottom, facing it (left of it near the window's right
 * edge). Where that would cover a control or words (`blocked`), the first of its other sides that doesn't; if they
 * all do, the first choice: she's there to point at it.
 */
export function besideOf(g: Rect, p: Place, stand?: P): { at: P; face: 1 | -1 } {
  const mid = g.x + g.w / 2;
  const spot = (x: number, y: number): { at: P; face: 1 | -1 } => ({ at: clearOf({ x: clamp(x, 30, p.w - 30), y: clamp(y, TOP, p.h - 2) }, p), face: mid >= x ? 1 : -1 });
  const right = g.x + g.w + 26, left = g.x - 26, foot = g.y + g.h;
  const sides = right <= p.w - 30 ? [spot(right, foot), spot(left, foot)] : [spot(left, foot)];
  const first = stand ? { at: clearOf({ x: clamp(stand.x, 20, p.w - 20), y: clamp(stand.y, TOP, p.h - 2) }, p), face: mid >= stand.x ? 1 as const : -1 as const } : sides[0]!;
  if (!covers(first.at, p)) return first;
  return [...sides, spot(right + SIZE.w / 2, g.y), spot(left - SIZE.w / 2, g.y), spot(mid, g.y - 4), spot(mid, foot + SIZE.h + 4)].find((s) => !covers(s.at, p) && !overlaps(s.at, g)) ?? first;
}

/**
 * A spot moved off the cards people read (D0195; Ben, 2026-11-23: "she's in the way of walkthrough
 * text"): where her body would overlap one of the place's `avoid` rects, she stands on that card's top
 * edge instead, or just under it when there's no room above (the proposals card at the top). A few
 * rounds, for cards stacked on each other.
 */
export function clearOf(at: P, p: Place): P {
  const avoid = p.avoid ?? [];
  const half = SIZE.w / 2;
  let q = at;
  for (let round = 0; round < 4; round++) {
    const hit = avoid.find((a) => q.x + half > a.x && q.x - half < a.x + a.w && q.y > a.y && q.y - SIZE.h < a.y + a.h);
    if (!hit) return q;
    q = hit.y - SIZE.h >= TOP ? { x: q.x, y: hit.y } : { x: q.x, y: Math.min(p.h - 2, hit.y + hit.h + SIZE.h) };
  }
  return q;
}

/** Her square with her feet at `q`, against a rect; her feet on its top edge (to a px) don't count. */
const overlaps = (q: P, a: Rect) => q.x + SIZE.w / 2 > a.x && q.x - SIZE.w / 2 < a.x + a.w && q.y > a.y + 1 && q.y - SIZE.h < a.y + a.h;

/** Whether she covers a control or words standing there (batch 45 K). */
export const covers = (q: P, p: Place): boolean => !!p.blocked?.some((a) => overlaps(q, a));

/** The nearest spot on a ledge that covers nothing, and (`away`) isn't close to the pointer; undefined when there is none. */
export function clearSpot(p: Place, from: P, away?: P): P | undefined {
  let best: P | undefined, bestD = Infinity;
  for (const l of p.ledges) {
    const mid = (l.x0 + l.x1) / 2, a = Math.min(l.x0 + 20, mid), b = Math.max(l.x1 - 20, mid);
    const xs = [clamp(from.x, a, b), ...(away ? [clamp(away.x - 190, a, b), clamp(away.x + 190, a, b)] : [])];
    for (const x of xs) {
      const q = { x, y: l.y }, d = Math.hypot(q.x - from.x, q.y - from.y);
      if (d >= bestD || covers(q, p) || (away && Math.hypot(away.x - q.x, away.y - (q.y - SIZE.h / 2)) < DODGE + 20)) continue;
      best = q;
      bestD = d;
    }
  }
  return best;
}

/** Leaving one window toward another: the edge she flies out of, and where she comes in. */
export function crossing(from: Place, to: Place, y: number): { out: P; in: P } {
  const right = to.screenX + to.w / 2 >= from.screenX + from.w / 2;
  const sy = from.screenY + y;
  const iy = clamp(sy - to.screenY, TOP, to.h - 2);
  return { out: { x: right ? from.w + SIZE.w / 2 : -SIZE.w / 2, y }, in: { x: right ? -SIZE.w / 2 : to.w + SIZE.w / 2, y: iy } };
}

function rnd(r: Roam, seed = 5): number {
  return hash01(r.n++, seed);
}

/** The ledge she is standing on, if any. */
/**
 * Ledges without the stretches where she'd stand over a text box or a button (Ben, 2026-11-21, on
 * her standing on the chat's Send button: "yes please"): a control whose box comes within her height
 * above a ledge cuts it from half her width before the control to half her width after, so no part of
 * her covers it. What's left of a ledge over empty space stays (the schematic's bottom edge); bits too
 * short to stand on go.
 */
export function cutLedges(ledges: Ledge[], controls: Rect[]): Ledge[] {
  const half = SIZE.w / 2, MIN = 24;
  return ledges.flatMap((ledge) => {
    let out = [ledge];
    for (const c of controls) {
      // Her body over this ledge spans [y - SIZE.h, y]; the control must overlap that band.
      if (c.y >= ledge.y || c.y + c.h <= ledge.y - SIZE.h) continue;
      const a = c.x - half, b = c.x + c.w + half;
      if (b <= ledge.x0 || a >= ledge.x1) continue;
      out = out.flatMap((l) => (b <= l.x0 || a >= l.x1 ? [l] : [{ ...l, x1: Math.min(l.x1, a) }, { ...l, x0: Math.max(l.x0, b) }].filter((q) => q.x1 - q.x0 >= MIN)));
      if (!out.length) break;
    }
    return out;
  });
}

/**
 * Somewhere clear to stand in a window whose usual ledges are all cut (words and buttons along its bottom): the
 * lowest height, going up in steps, where a stretch covers nothing (batch 45 K). [] when the window is full.
 */
export function clearLedges(box: Rect, blocked: Rect[]): Ledge[] {
  for (let y = Math.round(box.y + box.h - 6); y - SIZE.h >= Math.max(box.y, TOP); y -= 24) {
    const cut = cutLedges([{ x0: box.x + SIZE.w / 2, x1: box.x + box.w - SIZE.w / 2, y }], blocked);
    if (cut.length) return cut;
  }
  return [];
}

export function ledgeAt(p: Place, x: number, y: number): Ledge | undefined {
  return p.ledges.find((l) => Math.abs(l.y - y) < 3 && x >= l.x0 - 1 && x <= l.x1 + 1);
}

const placeOf = (c: Ctx, id: string) => c.places.find((p) => p.id === id);

function flyTo(r: Roam, now: number, to: P, c: Ctx, extra: Partial<Extract<Act, { k: "fly" }>> = {}): Act {
  const from = { x: r.x, y: r.y };
  const d = Math.hypot(to.x - from.x, to.y - from.y);
  r.face = to.x >= from.x ? 1 : -1;
  return { k: "fly", from, to, t0: now, dur: c.motion ? Math.max(500, (d / (extra.goal ? FLY_GOAL : FLY)) * 1000) : 0, ...extra };
}

/** Go to a point, in this window or another (out of one edge, in at the other window's). */
function travel(r: Roam, now: number, win: string, to: P, c: Ctx, goal?: string): Act {
  const here = placeOf(c, r.win), there = placeOf(c, win);
  if (!here || !there || win === r.win) return flyTo(r, now, to, c, goal ? { goal } : {});
  const x = crossing(here, there, r.y);
  return flyTo(r, now, x.out, c, { cross: { win, at: x.in, then: to }, ...(goal ? { goal } : {}) });
}

/** Choose what to do next while free. */
function wander(r: Roam, now: number, c: Ctx): Act {
  const p = placeOf(c, r.win)!;
  const lively = now < r.lively;
  if (!c.roam) {
    const home = homeOf(p);
    if (Math.abs(r.x - home.x) > 2 || Math.abs(r.y - home.y) > 2) return travel(r, now, r.win, home, c);
    return { k: "stand", until: now + 8000 };
  }
  const u = rnd(r);
  const on = ledgeAt(p, r.x, r.y);
  if (!on) {
    // In the air or the panels moved: down to the nearest ledge.
    const best = clearSpot(p, r) ?? (p.ledges.length ? homeOf(p) : undefined);
    return best ? flyTo(r, now, best, c) : { k: "stand", until: now + 4000 };
  }
  const others = c.places.filter((q) => q.id !== r.win && q.ledges.length);
  if (others.length && u < 0.03) {
    const q = others[Math.floor(rnd(r) * others.length)]!, l = q.ledges[Math.floor(rnd(r) * q.ledges.length)]!;
    return travel(r, now, q.id, { x: l.x0 + 20 + rnd(r) * Math.max(0, l.x1 - l.x0 - 40), y: l.y }, c);
  }
  // Hops: up or down to a nearby ledge, now and then.
  if (u < (lively ? 0.16 : 0.12)) {
    const near = p.ledges.filter((l) => l !== on && Math.abs(l.y - r.y) < 260 && l.x1 - l.x0 > 60);
    if (near.length) {
      const l = near[Math.floor(rnd(r) * near.length)]!;
      const to = { x: clamp(r.x + (rnd(r) - 0.5) * 300, l.x0 + 20, l.x1 - 20), y: l.y };
      r.face = to.x >= r.x ? 1 : -1;
      return { k: "hop", from: { x: r.x, y: r.y }, to, t0: now, dur: c.motion ? HOP * 1.2 : 0, h: 40 + Math.abs(to.y - r.y) * 0.4 };
    }
  }
  // A short fly, rarely.
  if (u < (lively ? 0.2 : 0.15)) {
    const l = p.ledges[Math.floor(rnd(r) * p.ledges.length)]!;
    return flyTo(r, now, { x: l.x0 + 20 + rnd(r) * Math.max(0, l.x1 - l.x0 - 40), y: l.y }, c);
  }
  // Bounces along her ledge: the most common thing she does.
  if (u < (lively ? 0.6 : 0.5)) {
    const step = (40 + rnd(r) * 80) * (rnd(r) < 0.5 ? -1 : 1);
    const x = clamp(r.x + step, on.x0 + 20, on.x1 - 20);
    r.face = x >= r.x ? 1 : -1;
    return { k: "hop", from: { x: r.x, y: r.y }, to: { x, y: r.y }, t0: now, dur: c.motion ? HOP : 0, h: lively ? 30 : 22 };
  }
  if (u < (lively ? 0.85 : 0.72)) {
    const to = clamp(on.x0 + 20 + rnd(r) * Math.max(0, on.x1 - on.x0 - 40), on.x0 + 20, on.x1 - 20);
    r.face = to >= r.x ? 1 : -1;
    return { k: "walk", to, speed: lively ? WALK_LIVELY : WALK };
  }
  if (lively && u < 0.95) return { k: "spin", t0: now, dur: c.motion ? 600 : 0, until: now + 900 };
  return { k: "stand", until: now + (lively ? 1200 : 4000 + rnd(r) * 7000) };
}

/** Whether the current act has finished. */
function done(r: Roam, now: number): boolean {
  const a = r.act;
  switch (a.k) {
    case "stand": return now >= a.until;
    case "walk": return Math.abs(r.x - a.to) < 0.5;
    case "hop":
    case "fly": return now >= a.t0 + a.dur;
    case "spin": return now >= a.until;
    case "point":
    case "rest": return false;
  }
}

/** A click on her: a bounce and a spin, and livelier for a while. */
export function poke(r: Roam, now: number, motion = true): Roam {
  const p = at(r, now);
  const keep = r.act.k === "point" ? r.act : undefined;
  const { resume: _old, ...rest } = r;
  return { ...rest, x: p.x, y: keep ? r.y : p.y, lively: now + 20_000, act: { k: "spin", t0: now, dur: motion ? 700 : 0, until: now + 1200 }, ...(keep ? { resume: keep } : {}) };
}

/** Time passes: move, and decide what's next. */
export function step(prev: Roam, now: number, dt: number, c: Ctx): Roam {
  const r: Roam = { ...prev, seen: prev.seen };
  let p = placeOf(c, r.win);
  if (!p) {
    // Her window closed: back in the main window, at her corner.
    p = c.places[0]!;
    const h = homeOf(p);
    return { ...r, win: p.id, x: h.x, y: h.y, act: { k: "stand", until: now + 1500 } };
  }
  const a = r.act;
  // Keep her inside the window (it may have been resized), except while flying out of it.
  if (!(a.k === "fly" && a.cross)) {
    r.x = clamp(r.x, 20, Math.max(20, p.w - 20));
    r.y = clamp(r.y, TOP, Math.max(TOP, p.h - 2));
  }

  // Moving along.
  if (a.k === "walk") {
    const d = a.to - r.x, s = (c.motion ? a.speed : 1e6) * (dt / 1000);
    r.x = Math.abs(d) <= s ? a.to : r.x + Math.sign(d) * s;
  }
  if ((a.k === "hop" || a.k === "fly") && now >= a.t0 + a.dur) {
    r.x = a.to.x;
    r.y = a.to.y;
    if (a.k === "fly" && a.cross) {
      r.win = a.cross.win;
      r.x = a.cross.at.x;
      r.y = a.cross.at.y;
      r.act = flyTo(r, now, a.cross.then, c, a.goal ? { goal: a.goal } : {});
      return r;
    }
  }

  // What she says or her settings are being read or clicked: what she is in the middle of ends, then she stays.
  if (c.staying && !c.dodge) {
    if ((r.act.k === "hop" || r.act.k === "fly" || r.act.k === "spin") && !done(r, now)) return r;
    if (r.act.k === "spin" && (r.resume?.k === "point" || r.resume?.k === "rest")) {
      const { resume, ...rest } = r;
      return { ...rest, act: resume };
    }
    if (r.act.k !== "point" && r.act.k !== "rest") r.act = { k: "stand", until: now + 1000 };
    return r;
  }

  // A drag, or the cursor moving, coming close: out of the way (never while she's already flying off).
  // The cursor only every DODGE_REST, so chasing her and pausing on her catches her.
  // Standing on a control or words (the page changed under her, and nowhere is clear), she always gives way to it.
  const settled = a.k === "stand" || a.k === "walk" || a.k === "rest";
  const covering = settled && covers(r, p);
  const near = c.dodge ?? (c.cursor && (covering || now - (r.dodged ?? -Infinity) >= DODGE_REST) ? c.cursor : undefined);
  if (near && near.win === r.win && a.k !== "fly" && a.k !== "hop") {
    const me = at(r, now);
    if (Math.hypot(near.p.x - me.x, near.p.y - (me.y - SIZE.h / 2)) < DODGE) {
      r.x = me.x;
      r.y = me.y;
      if (!c.dodge) r.dodged = now;
      const away = near.p.x < me.x ? 1 : -1;
      let x = me.x + away * 190;
      if (x < 30 || x > p.w - 30) x = me.x - away * 190;
      const to = { x: clamp(x, 30, p.w - 30), y: me.y };
      // Never aside onto a button or words: the nearest clear spot away from the pointer instead.
      r.act = flyTo(r, now, covers(to, p) ? (clearSpot(p, me, near.p) ?? to) : to, c);
      return r;
    }
  }

  // The pointer on her: she holds still (unless Zhinü points at something, or she's resting anyway).
  if (c.held && !covering && !c.goal && c.mode === "wander" && (r.act.k === "walk" || r.act.k === "stand" || (r.act.k === "hop" && done(r, now)))) {
    r.act = { k: "stand", until: now + 1000 };
    return r;
  }

  // A reaction plays out first.
  if (r.act.k === "spin" && !done(r, now)) return r;

  // What Zhinü points at comes first.
  const g = c.goal;
  const visiting = g && (c.goalSticky || (r.seen[g.key] ?? now) > now - VISIT);
  if (g && visiting && placeOf(c, g.win)) {
    if (!r.seen[g.key]) r.seen = { ...r.seen, [g.key]: now };
    const gp = placeOf(c, g.win)!;
    const b = besideOf(g.rect, gp, g.stand);
    if (r.act.k === "point" && r.act.key === g.key && r.win === g.win) {
      // The view moved: keep beside it.
      r.x = b.at.x;
      r.y = b.at.y;
      r.face = b.face;
      return r;
    }
    const flying = r.act.k === "fly" && r.act.goal === g.key;
    if (flying && !done(r, now)) {
      // Follow it if it moved while she was on her way (same window only).
      const f = r.act as Extract<Act, { k: "fly" }>;
      if (!f.cross && (Math.abs(f.to.x - b.at.x) > 4 || Math.abs(f.to.y - b.at.y) > 4)) r.act = { ...f, to: b.at };
      return r;
    }
    if (flying || (r.win === g.win && Math.abs(r.x - b.at.x) < 3 && Math.abs(r.y - b.at.y) < 3)) {
      r.x = b.at.x;
      r.y = b.at.y;
      r.face = b.face;
      r.act = { k: "point", key: g.key, face: b.face };
      return r;
    }
    if (r.act.k !== "spin") {
      r.act = travel(r, now, g.win, b.at, c, g.key);
      return r;
    }
  } else if (r.act.k === "point" || (r.act.k === "fly" && r.act.goal && !r.act.cross)) {
    // Nothing pointed at any more (or she has seen it long enough): free again.
    if (r.act.k === "fly") {
      const q = at(r, now);
      r.x = q.x;
      r.y = q.y;
    }
    r.act = { k: "stand", until: now + 1500 };
    return r;
  }

  // Something came up where she stands (a panel's words, a button, a card), asleep or not: to the nearest clear spot.
  if (covering && (r.act.k === "stand" || r.act.k === "walk" || r.act.k === "rest")) {
    const to = clearSpot(p, r);
    if (to) {
      r.act = flyTo(r, now, to, c);
      return r;
    }
  }

  // Asleep, on a break or weaving: she stays (after landing).
  if (c.mode === "rest" && (r.act.k === "stand" || r.act.k === "walk" || r.act.k === "rest" || done(r, now))) {
    if (r.act.k === "rest") return r;
    if (!ledgeAt(p, r.x, r.y)) {
      const best = clearSpot(p, r);
      if (best) {
        r.act = flyTo(r, now, best, c);
        return r;
      }
    }
    r.act = { k: "rest" };
    return r;
  }
  if (r.act.k === "rest" && c.mode !== "rest") r.act = { k: "stand", until: now + 1200 };

  // The ledge she stood on moved a little (a text box grew under her: the chat's message box is one line on the
  // first frame, then two; batch 22 e2e fixes): onto it now, not when her stand is over, so she isn't left
  // standing on the control in between. Only a ledge just above or below her at her x: a stand beside something
  // Zhinü pointed at, away from any ledge, still plays out.
  if ((r.act.k === "stand" || r.act.k === "walk") && !ledgeAt(p, r.x, r.y)) {
    const moved = p.ledges.filter((l) => r.x >= l.x0 - 1 && r.x <= l.x1 + 1 && Math.abs(l.y - r.y) <= SIZE.h).sort((a, b) => Math.abs(a.y - r.y) - Math.abs(b.y - r.y))[0];
    if (moved) {
      r.act = flyTo(r, now, { x: clamp(r.x, moved.x0 + 20, moved.x1 - 20), y: moved.y }, c);
      return r;
    }
  }

  if (done(r, now)) {
    if (r.act.k === "spin" && r.resume) {
      const { resume, ...rest } = r;
      return { ...rest, act: resume };
    }
    r.act = wander(r, now, c);
  }
  return r;
}

/** How she looks right now, for the drawing. */
export type Look = Act["k"];
