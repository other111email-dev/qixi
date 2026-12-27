/** Whose live run is on screen, and what to do about it (D0532). Nothing for one's own run that nobody else sees. */
import type { LiveState } from "@zhinu/core";

const list = (n: readonly string[]) => (n.length < 2 ? n.join("") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`);

/** Stop, saying whose when it isn't one's own. The second click of a double click mustn't count: the first may have brought another person's run on screen. */
export const stopWord = (s: LiveState | null): string => (s?.by && s.may !== undefined && s.may !== "own" ? `Stop ${s.by}'s run` : "Stop");

/** `start`: a run of one's own; left out: nothing to start here. `allow`: let the others work this one. */
export function WhoseRun({ state, start, allow }: { state: LiveState | null; start?: (() => void) | undefined; allow(others: boolean): void }) {
  const over = !state || state.status === "ended" || state.status === "error";
  if (over || !state.by) return null;
  if (state.may !== "own")
    return (
      <span className="run-controls" data-testid="whose-run">
        <span className="small">{state.by}'s run. {state.may === "steer" ? "You may work it too." : "You are watching."}</span>
        {start && <button type="button" className="chip" onClick={start}>Start my own</button>}
      </span>
    );
  if (!state.others && !state.watching?.length) return null;
  return (
    <span className="run-controls" data-testid="whose-run">
      {!!state.watching?.length && <span className="small">{list(state.watching)} {state.watching.length === 1 ? "is" : "are"} watching.</span>}
      <button type="button" className={`chip${state.others ? " on" : ""}`} aria-pressed={!!state.others} title={state.others ? "Others on this cell can pause this run, move in it and turn its knobs" : "Others on this cell can only watch this run"} onClick={() => allow(!state.others)}>Let others work it</button>
    </span>
  );
}
