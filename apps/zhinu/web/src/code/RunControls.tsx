/**
 * Play / Pause, Step back, Step, To breakpoint, and the run's clock (batch 45 item 5): the same buttons in the Code
 * window and under the Plot. Someone else's run is only watched, unless they let others work it (D0532).
 */
import type { LiveState } from "@zhinu/core";
import { LiveSoundControls, stopWord, WhoseRun } from "@qixi/workbench";
import { useEffect, useRef } from "react";
import { watchControls } from "./controls-in-view.ts";
import type { Live } from "./use-live.ts";

const isOver = (s: LiveState | null) => !s || s.status === "ended" || s.status === "error";
/** What Play / Pause and Space do; nothing in a run one only watches. */
export const playPause = (live: Live, program: string | undefined): void =>
  live.state?.may === "watch" && !isOver(live.state) ? undefined :
  void (isOver(live.state) ? program && live.start(program) : live.act({ do: live.state!.status === "playing" ? "pause" : "play" }));

export function RunControls({ live, program, disabled, main }: {
  live: Live;
  /** What Play starts when nothing runs. */
  program?: string | undefined;
  /** Why it can't run, in words. */
  disabled?: string | undefined;
  /** The Code window's: while these are on screen the Plot leaves its own out. */
  main?: boolean;
}) {
  const s = live.state;
  const over = isOver(s);
  const playing = s?.status === "playing";
  const play = () => playPause(live, program);
  const box = useRef<HTMLSpanElement>(null);
  useEffect(() => (main && program ? watchControls(box.current!, program) : undefined), [main, program]);
  const watching = !over && s?.may === "watch", theirs = `This is ${s?.by}'s run: you can watch it`;
  const off = watching || (over && (!program || !!disabled));
  return (
    <span className="run-controls" ref={box} role="group" aria-label="Run">
      <button className="primary" onClick={play} disabled={off} title={watching ? theirs : off ? (disabled ?? "Nothing to run here") : playing ? "Pause the run, in every window" : over ? "Run the program with its circuit" : "Go on from here"}>{playing ? "Pause" : "Play"} <kbd>Space</kbd></button>
      <button className="chip" onClick={() => void live.act({ do: "back" })} disabled={over || playing || watching} title="Back to the source line before this one">Step back</button>
      <button className="chip" onClick={() => (over ? program && void live.start(program, true) : void live.act({ do: "step" }))} disabled={off || playing} title={over ? "Start, stopped at the first line of setup" : "Run to the next source line"}>Step</button>
      <button className="chip" onClick={() => void live.act({ do: "toBreak" })} disabled={over || playing || watching} title="Run until a line with a breakpoint">To breakpoint</button>
      {s && s.mayStop !== false && <button className="chip" onClick={(e) => void (e.detail < 2 && live.act({ do: "stop" }))} title="End this run in every window">{stopWord(s)}</button>}
      <WhoseRun state={s} start={program && !disabled ? () => void live.start(program) : undefined} allow={(o) => void live.allow(o)} />
      <LiveSoundControls state={s} listen={live.listen} />
    </span>
  );
}

/** 0.4 is 2.5 times slower, 0.036 is 28 times: no more figures than a speed that wavers has. */
const slower = (speed: number) => (speed > 0.1 ? Number((1 / speed).toFixed(1)) : Number((1 / speed).toPrecision(2)));

/** Where the run is, in words: "1.2000 s · stopped at a breakpoint, before line 20". */
export function runWords(s: LiveState): string {
  const t = `${s.t.toFixed(4)} s`;
  if (s.status === "error") return `${t} · ${s.error ?? "The run failed"}`;
  if (s.status === "ended") return `${t} · ended`;
  if (s.status === "playing") return `${t} · playing${s.speed > 0 && s.speed < 0.5 ? `, about ${slower(s.speed)} times slower than real time` : s.speed > 0 && (s.speed < 0.95 || s.speed > 1.05) ? `, ${s.speed.toFixed(1)} × real time` : ""}`;
  return `${t} · paused${s.stopped && s.stopped !== "you paused" ? ` (${s.stopped})` : ""}${s.at ? `, ${s.stopped === "you paused" ? "in" : "before"} line ${s.at.line}` : ""}`;
}
