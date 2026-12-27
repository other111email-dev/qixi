/**
 * What two companions on one page share (Qixi Q0090), so that neither knows something the other doesn't: the person's
 * break, and the meeting going on. Kept by the page, so it outlives a companion that comes and goes with its window.
 */
import type { Met, Side } from "./handoffs.ts";
import { type BreakState, type Bubble, startBreaks, tick } from "./logic.ts";
import type { CompanionSettings } from "./settings.ts";
import type { Pointing } from "./signals.ts";

export interface Pair { breaks: { current: BreakState }; met: { current: Met | undefined } }
export const newPair = (now: number): Pair => ({ breaks: { current: startBreaks(now) }, met: { current: undefined } });

/**
 * Time passes on the shared break clock: what is to be said now, if anything. A suggestion is given out once, so the
 * quiet one of two never moves the clock: he would take it, and it would be said by nobody (batch 51).
 */
export function passTime(breaks: Pair["breaks"], now: number, set: CompanionSettings, quiet = false): Bubble | undefined {
  if (quiet) return undefined;
  const r = tick(breaks.current, now, set);
  breaks.current = r.state;
  return r.bubble;
}

/** Whether a companion goes to what is pointed at: with two on the page, only the one whose windows it is in. */
export const hears = (p: Pick<Pointing, "side">, side: Side | undefined): boolean => !side || (p.side ?? "zhinu") === side;
