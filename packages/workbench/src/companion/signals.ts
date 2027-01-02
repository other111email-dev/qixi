/**
 * What the companion reacts to (D0131): things passing or failing in the
 * session (a simulation run, an export, the electrical check). Any part of the
 * app may send one; the companion listens only while it is on. Nothing is kept.
 */
import type { Side } from "./handoffs.ts";

export interface Outcome {
  ok: boolean;
  /** e.g. "simulation", "export", "erc" */
  what: string;
}

export const OUTCOME_EVENT = "zhinu-outcome";

export function signalOutcome(ok: boolean, what: string): void {
  window.dispatchEvent(new CustomEvent<Outcome>(OUTCOME_EVENT, { detail: { ok, what } }));
}

/**
 * What Zhinü (the app, an agent, a walkthrough) is pointing at in one view, in
 * page px of the window that view is in (D0147). Views send it whenever it or
 * the camera changes; the companion, if on, goes and stands by the newest.
 * `sticky`: a walkthrough step, where she stays while it shows.
 */
export interface Pointing {
  source: string;
  /** Whose window it is in, which decides who goes there when both companions are on the page (Qixi Q0090); not given: Zhinü's. */
  side?: Side;
  doc?: Document;
  /** `stand`: a spot beside it where she covers nothing drawn (her feet), if the view found one. */
  items: { key: string; rect: { x: number; y: number; w: number; h: number }; stand?: { x: number; y: number }; sticky?: boolean }[];
}

export const POINT_EVENT = "zhinu-point";

/**
 * What each view said last, for a companion that arrives after it: both start in the same update, and a view that
 * reported before she listened wasn't heard, so the next thing pointed at passed for its first word, old news (batch 46 item 1).
 */
export const lastPointings = new Map<string, Pointing>();

export function signalPointing(p: Pointing): void {
  if (p.doc) lastPointings.set(p.source, p);
  else lastPointings.delete(p.source);
  window.dispatchEvent(new CustomEvent<Pointing>(POINT_EVENT, { detail: p }));
}
