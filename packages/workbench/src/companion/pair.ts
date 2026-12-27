/**
 * What two companions on one page share (Qixi Q0090), so that neither knows something the other doesn't: the person's
 * break, and the meeting going on. Kept by the page, so it outlives a companion that comes and goes with its window.
 */
import type { Met, Side } from "./handoffs.ts";
import { type BreakState, startBreaks } from "./logic.ts";
import type { Pointing } from "./signals.ts";

export interface Pair { breaks: { current: BreakState }; met: { current: Met | undefined } }
export const newPair = (now: number): Pair => ({ breaks: { current: startBreaks(now) }, met: { current: undefined } });

/** Whether a companion goes to what is pointed at: with two on the page, only the one whose windows it is in. */
export const hears = (p: Pick<Pointing, "side">, side: Side | undefined): boolean => !side || (p.side ?? "zhinu") === side;
