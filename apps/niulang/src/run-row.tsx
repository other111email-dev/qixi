/**
 * The row under the 3D view for whatever runs in it (Niulang 0257): Play, steps, Stop and the timeline. It knows nothing
 * of what is simulated: a layer on the view (the breadboard's live run so far) hands it a `Timeline`, and shows it only
 * when what is on screen has something to run.
 *
 * Its words come and go while it runs ("12 % of real speed"), so they have a place of a fixed width, there before Play too:
 * a row that wrapped for them changed the picture's height, and the knob just aimed at was 10 px further on.
 */
import { type ReactNode, useRef, useState } from "react";

export interface Timeline {
  /** Seconds: now, and how far the run has got. */
  t: number;
  reached: number;
  /** A run is there (playing, paused or ended). */
  on: boolean;
  playing: boolean;
  /** What Play says: "Play", "Pause", "Play again". */
  playWord: string;
  /** Why Play can't be pressed. */
  why?: string | undefined;
  /** What it is doing, in words. */
  words: string;
  play(): void;
  stop(): void;
  /** Someone else's run: only looked at here. */
  watch?: boolean;
  /** What Stop says, when it is someone else's. */
  stopWord?: string;
  /** And not ended from here either. */
  noStop?: boolean;
  seek(t: number): Promise<unknown>;
  /** Steps this simulation has, in order. */
  steps?: { label: string; run(): void }[];
}

export function RunRow({ line, children, after }: { line: Timeline; /** Choices of this simulation's own, before Play. */ children?: ReactNode; /** What belongs to this run, after its words: whose it is, its sound. */ after?: ReactNode }) {
  // The slider keeps its own place until the run has answered: put back to the old time in mid-drag, it would send that.
  const [scrub, setScrub] = useState<number>();
  const busy = useRef<{ on: boolean; next?: number }>({ on: false });
  const seek = (t: number) => {
    setScrub(t);
    busy.current.next = t;
    if (busy.current.on) return;
    busy.current.on = true;
    void (async () => {
      while (busy.current.next !== undefined) {
        const next = busy.current.next;
        delete busy.current.next;
        await line.seek(next);
      }
      busy.current.on = false;
      setScrub(undefined);
    })();
  };
  return (
    <div className="nl-tool-row nl-run-row" role="toolbar" aria-label="Run" data-testid="run-row">
      {children}
      <button type="button" className="primary" disabled={!!line.why} title={line.why} onClick={line.play} data-testid="run-play">{line.playWord}</button>
      {line.steps?.map((x) => <button key={x.label} type="button" className="chip" disabled={!line.on || line.playing || line.watch} onClick={x.run}>{x.label}</button>)}
      <button type="button" className="chip" disabled={!line.on || line.noStop} onClick={(e) => { if (e.detail < 2) line.stop(); }}>{line.stopWord ?? "Stop"}</button>
      <input type="range" min={0} max={Math.max(line.reached, 0.001)} step={0.001} value={scrub ?? line.t} disabled={!line.on || line.watch} aria-label="Time in the run" onChange={(e) => seek(Number(e.target.value))} />
      <span className={`nl-small nl-run-clock${line.playing ? " playing" : ""}`} data-testid="run-clock">{line.on ? `${line.t.toFixed(3)} s of ${line.reached.toFixed(1)}` : ""} {line.words}</span>
      {after}
      {!line.on && !line.words && line.why && <span className="nl-small muted">{line.why}</span>}
    </div>
  );
}
