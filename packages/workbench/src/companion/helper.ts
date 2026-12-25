/**
 * Where a character's helper is (Niulang's ox, Niulang D0021; batch 11 item 6, Niulang D0024): it walks in
 * while work runs and lies down **beside the companion, wherever he is**: the same window, the same ledge,
 * just beside him; it comes in by the window's side nearer to him and trots when far, so it's there within a
 * second or two. Pure, so it's tested without a DOM (helper.test.ts); Companion.tsx calls it every frame.
 *
 * Before (batch 10) the ox's target was picked once, as it came in, from the boy's x taken in whatever window
 * he was in, and it walked along the main window's lowest ledge. So with the boy in a pop-out, or standing on
 * a window's top edge, or moving on after the ox arrived, the ox ended at the window's bottom-left, under the
 * Items panel, far from him (Ben, 2026-11-26: "still dont see ox").
 */

import type { Rect } from "./roam.ts";

export type HelperPhase = "off" | "in" | "rest" | "out";

export interface HelperState {
  phase: HelperPhase;
  /** The window it is in (a Place id: "main", "popout-1"…). */
  win: string;
  /** Its middle and its feet, in that window's CSS px. */
  x: number;
  y: number;
  /** 1: facing right; -1: left. */
  face: 1 | -1;
}

export interface HelperInput {
  /** Work has run long enough for it to come (and it isn't night). */
  wanted: boolean;
  /** The companion: his window, his middle and feet there, and whether he's off the ground (flying, hopping). */
  her: { win: string; x: number; y: number; airborne: boolean };
  /** The width of the companion's window. */
  winWidth: number;
  /** The helper's drawn width (CSS px). */
  w: number;
  /** Its drawn height, and the controls and words of his window: it lies on the side of him where it covers none (batch 45 K). */
  h?: number;
  blocked?: readonly Rect[] | undefined;
  /** ms since the last step. */
  dt: number;
  /** Animation on: walk; off: be there (or gone) at once. */
  animate: boolean;
}

/** Walking speed, CSS px per second. */
export const HELPER_WALK = 60;
/** Gap between the companion's drawn body and the helper. */
const GAP = 4;
/** The companion's drawn body is narrower than his square (SIZE): about this far from his middle to his side. */
const HALF_BODY = 26;
/** It lies down this close to its spot, and gets up again only once he's this far off (so it isn't up and down while he strolls). */
const ARRIVE = 12, GET_UP = 32;
/** Margin from the window's sides. */
const EDGE = 8;

export const HELPER_OFF: HelperState = { phase: "off", win: "main", x: -100, y: 0, face: 1 };

/** Whether the helper, `w` × `h` with its feet at `at`, covers a control or words. */
export const helperCovers = (at: { x: number; y: number }, w: number, h: number, blocked: readonly Rect[] | undefined): boolean =>
  !!blocked?.some((a) => at.x + w / 2 > a.x && at.x - w / 2 < a.x + a.w && at.y > a.y + 1 && at.y - h < a.y + a.h);

/** Where it lies: behind him on the left, or on his right when there's no room on the left, or it would cover something there and not on the right. */
export function helperSpot(her: { x: number; y: number }, winWidth: number, w: number, h = 0, blocked?: readonly Rect[]): { x: number; y: number } {
  const left = her.x - HALF_BODY - GAP - w / 2;
  const right = her.x + HALF_BODY + GAP + w / 2;
  const min = w / 2 + EDGE, max = winWidth - w / 2 - EDGE;
  if (left >= min && right <= max && helperCovers({ x: left, y: her.y }, w, h, blocked) && !helperCovers({ x: right, y: her.y }, w, h, blocked)) return { x: right, y: her.y };
  const x = left >= min ? left : right <= max ? right : Math.max(min, Math.min(max, left));
  return { x, y: her.y };
}

/** Faster than walking when it's far from him, so it's there within a second or two of a turn starting. */
export const HELPER_TROT = 3; // of the distance left, per second
export const HELPER_MAX = 600; // CSS px per second

/** Its speed with this far to go (CSS px per second). */
export const helperSpeed = (d: number) => Math.min(HELPER_MAX, Math.max(HELPER_WALK, Math.abs(d) * HELPER_TROT));

/** One frame of the helper. */
export function helperStep(s: HelperState, i: HelperInput): HelperState {
  // It comes in and goes out by the window's side nearer to him.
  const edge = (x: number) => (x < i.winWidth / 2 ? -i.w : i.winWidth + i.w);
  if (!i.wanted) {
    if (s.phase === "off") return s;
    const to = edge(s.x);
    if (!i.animate) return { ...s, phase: "off", x: to };
    const d = to - s.x, step = (helperSpeed(d) * i.dt) / 1000;
    return Math.abs(d) <= step ? { ...s, phase: "off", x: to, face: d > 0 ? 1 : -1 } : { ...s, phase: "out", x: s.x + Math.sign(d) * step, face: d > 0 ? 1 : -1 };
  }
  // He went to another window (a pop-out, back to the main one): it comes in there.
  let cur = s;
  if (cur.phase === "off" || cur.win !== i.her.win) cur = { ...cur, phase: "in", win: i.her.win, x: edge(i.her.x), y: i.her.y };
  const spot = helperSpot(i.her, i.winWidth, i.w, i.h, i.blocked);
  // Its feet on his ledge; while he's in the air it stays on the ground it had.
  const y = i.her.airborne ? cur.y : spot.y;
  if (!i.animate) return { phase: "rest", win: i.her.win, x: spot.x, y: spot.y, face: 1 };
  const d = spot.x - cur.x;
  // Resting and he hasn't gone far: it stays down (no shuffling for every small step of his).
  if (cur.phase === "rest" && Math.abs(d) <= GET_UP) return { ...cur, y };
  const step = (helperSpeed(d) * i.dt) / 1000;
  if (Math.abs(d) <= Math.max(step, ARRIVE)) return { phase: "rest", win: i.her.win, x: Math.abs(d) <= step ? spot.x : cur.x, y, face: cur.face };
  return { phase: "in", win: i.her.win, x: cur.x + Math.sign(d) * step, y, face: d > 0 ? 1 : -1 };
}
