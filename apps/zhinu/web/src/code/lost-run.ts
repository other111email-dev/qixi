/** A live run that ended with the page's connection, said once the page has loaded itself again (batch 49). */
import type { LiveState } from "@zhinu/core";

const LOST_RUN = "qixi-live-run-lost";
export interface LostRun { id: string; cell?: string; program: string }
let lost: LostRun | null | undefined;
/** The run this page was showing when its connection went, from before the page loaded itself again. */
export function lostRun(): LostRun | null {
  if (lost !== undefined) return lost;
  try {
    lost = JSON.parse(sessionStorage.getItem(LOST_RUN) ?? "null") as LostRun | null;
    sessionStorage.removeItem(LOST_RUN);
  } catch {
    lost = null;
  }
  return lost;
}
/** What to say of a run that was there before the connection went, and isn't any more; undefined: nothing. */
export const endedWords = (was: LostRun | null, now: LiveState | null, cell: string | undefined): string | undefined =>
  was && was.id !== now?.id && (was.cell === undefined || was.cell === cell) ? `The live run of ${was.program} has ended: Qixi was restarted, or this page lost its connection. Run starts it again.` : undefined;
const stopped = new Set<string>();
/** This page stopped it: no news when it is gone. */
export function stoppedHere(id: string | undefined): void {
  if (id !== undefined) stopped.add(id);
}
export function keepLostRun(run: LostRun): void {
  if (stopped.has(run.id)) return;
  try {
    sessionStorage.setItem(LOST_RUN, JSON.stringify(run));
  } catch { /* nothing to say it with */ }
}
/** Something runs on that cell again: no more to say. */
export function saidLostRun(cell: string | undefined): void {
  if (lostRun()?.cell === cell) lost = null;
}
