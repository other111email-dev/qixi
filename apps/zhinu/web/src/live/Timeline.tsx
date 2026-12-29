/** The run's timeline (D0530), one slim row: where it is, how far it was taken, which stretches were run again in full SPICE. */
import type { LiveDetail, LiveState } from "@zhinu/core";
import { useState } from "react";
import { runWords } from "../code/RunControls.tsx";
import { clock } from "./live-view.ts";

export function Timeline({ state: s, brief, onSeek, onStretch }: { state: LiveState; /** The time only: the rest is said in the Code window, or there is no room. */ brief: boolean; onSeek(t: number): void; onStretch(d: LiveDetail): void }) {
  const end = Math.max(s.reached, 0.001);
  const shown = s.detail.filter((d) => d.state !== "failed");
  const failed = s.detail.filter((d) => d.state === "failed").at(-1);
  const [about, setAbout] = useState(false);
  const [closed, setClosed] = useState<string>();
  return (
    <div className="live-time">
      {failed && failed.id !== closed && (
        <p className="live-failed" role="alert">
          <span>The detailed run of {clock(failed.from, 0.01)} to {clock(failed.to, 0.01)} didn't work: {failed.error ?? "no reason was given"}</span>
          <button className="mini" onClick={() => setClosed(failed.id)}>Close</button>
        </p>
      )}
      <div className="live-time-row">
        <strong className="live-clock" title={runWords(s)}>{brief && s.status !== "error" ? clock(s.t) : runWords(s)}</strong>
        <div className="live-scrub">
          <input type="range" min={0} max={end} step="any" value={Math.min(s.t, end)} onChange={(e) => onSeek(Number(e.target.value))} title={`${clock(s.reached)} run so far`} aria-label="Time in the run" aria-valuetext={clock(s.t)} />
          {shown.length > 0 && (
            <div className="live-band" aria-label="Stretches in full SPICE" role="group">
              {shown.map((d) => (
                <button key={d.id} className={d.state === "running" ? "running" : ""} style={{ left: `${(d.from / end) * 100}%`, width: `max(6px, ${((d.to - d.from) / end) * 100}%)` }} disabled={d.state !== "done"} onClick={() => onStretch(d)} title={d.state === "done" ? `Full SPICE from ${clock(d.from, 0.01)} to ${clock(d.to, 0.01)}: click to look` : "SPICE is working on this stretch"} aria-label={`Full SPICE from ${clock(d.from, 0.01)} to ${clock(d.to, 0.01)}`} />
              ))}
            </div>
          )}
        </div>
        <button className={`mini${about ? " on" : ""}`} aria-expanded={about} onClick={() => setAbout(!about)}>What's simplified</button>
      </div>
      {about && (
        <div className="live-about" role="note">
          <p>{shown.some((d) => d.state === "done") ? "The shaded stretches are full SPICE. The rest is the quick run of a simple circuit." : "This is the quick run of a simple circuit: not SPICE values."}</p>
          {s.notes.map((n) => <p key={n}>{n}</p>)}
        </div>
      )}
    </div>
  );
}
