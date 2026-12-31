/**
 * The live run's worker (D0528): plays the run beside the clock on the wall, in slices short enough to hear a pause, a
 * knob or a new breakpoint in between. The emulated code reaches nothing here: its flash, memory and pins are arrays, and
 * the only way out are the messages of live-types.ts.
 */
import { parentPort, workerData } from "node:worker_threads";
import { type ArmsDriver, type LiveState } from "@zhinu/core";
import { readElf } from "./elf.ts";
import { LiveRun } from "./live-run.ts";
import type { LiveAsk, LiveJob } from "./live-types.ts";
import { debugInfo } from "./pins.ts";

const port = parentPort!;
const { debug, ...job } = workerData as LiveJob;
let run: LiveRun;
/** Start listening. A run whose servos turn an assembly's arms has them from live-arms-worker.ts; this file loads nothing for them. */
export function listen(arms?: ArmsDriver): void {
  run = new LiveRun(debug ? { ...job, ...debugInfo(readElf(Buffer.from(debug.elf.buffer, debug.elf.byteOffset, debug.elf.byteLength)), debug.sources) } : job, undefined, arms);
  if (job.room !== undefined) run.room(job.room);
  port.on("message", (m: { n: number; q: LiveAsk }) => {
    answer(m.q).then(
      (result) => port.postMessage({ n: m.n, result }),
      (e: unknown) => port.postMessage({ n: m.n, error: (e as Error).message }),
    );
  });
}

/** Real milliseconds of one slice, and between two states sent while playing. */
const SLICE = 12;
const EVERY = 50;
/** Longest run at full speed towards a breakpoint or the next line. */
const SEEK_MS = job.seekMs ?? 30_000;

let status: LiveState["status"] = "paused";
let stopped: string | undefined;
let error: string | undefined;
/** "play" keeps to real time; "toBreak", "step" and "ahead" go as fast as they can. */
let mode: "play" | "toBreak" | "step" | "ahead" = "play";
/** Where "ahead" goes (clock cycle). */
let aim = Infinity;
let resume = false;
let sent = 0;
/** Wall clock and simulated time that belong together while playing at real time. */
let wall0 = 0, sim0 = 0;
let speeds: { wall: number; sim: number }[] = [];
let timer: NodeJS.Timeout | NodeJS.Immediate | undefined;
let waiting: (() => void)[] = [];

const speed = () => {
  const a = speeds[0], b = speeds[speeds.length - 1];
  return a && b && b.wall - a.wall > 20 ? (b.sim - a.sim) / ((b.wall - a.wall) / 1000) : 0;
};
const state = (): LiveState => ({ ...run.state(status, speed(), stopped), ...(error ? { error } : {}) });
const send = () => {
  sent = performance.now();
  port.postMessage({ state: state() });
};

function pause(why?: string): void {
  status = "paused";
  stopped = why;
  run.endStep();
  resume = true;
  if (timer) (clearTimeout(timer as NodeJS.Timeout), clearImmediate(timer as NodeJS.Immediate));
  timer = undefined;
  for (const w of waiting.splice(0)) w();
  send();
}

function go(m: typeof mode): void {
  mode = m;
  status = "playing";
  stopped = undefined;
  wall0 = performance.now();
  sim0 = run.t;
  speeds = [{ wall: wall0, sim: sim0 }];
  if (!timer) timer = setImmediate(slice);
}

function slice(): void {
  timer = undefined;
  if (status !== "playing") return;
  try {
    const begin = performance.now();
    let now = begin, target = mode === "ahead" ? aim / run.hz : Infinity;
    if (mode === "play") {
      target = sim0 + (begin - wall0) / 1000;
      // Behind by more than a frame: this laptop can't keep up, so the lost time isn't chased.
      if (target - run.t > 0.1) {
        wall0 = begin;
        sim0 = run.t;
        target = run.t + 0.05;
      }
    }
    while (now - begin < SLICE && run.t < target) {
      const stop = run.run(Math.min(mode === "ahead" ? aim : target * run.hz, run.emu.cycles + 0.001 * run.hz), true, resume);
      resume = false;
      if (stop) return void pause(stop);
      now = performance.now();
    }
    speeds.push({ wall: now, sim: run.t });
    if (mode === "ahead" && run.emu.cycles >= aim) return void pause("the time asked for");
    // Flat out for a stop that never comes: it isn't left at that.
    if (mode !== "play" && now - wall0 > SEEK_MS * (mode === "ahead" ? 4 : 1)) return void pause(mode === "ahead" ? `it got this far in ${(4 * SEEK_MS) / 1000} s: ask again to go on` : `no ${mode === "step" ? "next line" : "breakpoint"} reached in ${SEEK_MS / 1000} s`);
    while (speeds.length > 2 && now - speeds[0]!.wall > 1000) speeds.shift();
    if (now - sent >= EVERY) send();
    timer = mode === "play" && run.t >= target ? setTimeout(slice, Math.max(1, (run.t - sim0) * 1000 - (now - wall0) + 4)) : setImmediate(slice);
  } catch (e) {
    fail(e);
  }
}

function fail(e: unknown): void {
  error = `The run stopped: ${(e as Error).message}`;
  status = "error";
  for (const w of waiting.splice(0)) w();
  send();
}

const lined = () => {
  if (!run.hasLines()) throw new Error("This program's source lines aren't known, so it can't go line by line: play, pause, and go to a time instead");
};
/** A step is nearly always over at once; a line that waits a second (delay) answers while it still runs. */
const settle = () => new Promise<void>((done) => {
  if (status !== "playing") return done();
  const t = setTimeout(done, 1500);
  waiting.push(() => (clearTimeout(t), done()));
});

async function answer(q: LiveAsk): Promise<unknown> {
  if (status === "error" && q.ask !== "room" && q.ask !== "state" && q.ask !== "traces") throw new Error(error);
  switch (q.ask) {
    case "begin":
      run.toSetup();
      resume = true;
      break;
    case "play":
      if (status !== "playing" || mode !== "play") go("play");
      break;
    case "toBreak":
      if (!run.hasBreaks()) throw new Error("There is no breakpoint on a line that runs: set one first");
      go("toBreak");
      await settle();
      break;
    case "step":
      lined();
      if (status === "playing") pause("you paused");
      run.beginStep();
      go("step");
      await settle();
      break;
    case "pause":
      if (status === "playing") pause("you paused");
      break;
    case "back":
      lined();
      if (status === "playing") pause("you paused");
      stopped = run.back() ? "step" : "the start of the run";
      resume = true;
      send();
      break;
    case "seek":
      if (status === "playing") pause("you paused");
      run.goTo(Math.round(q.t * run.hz));
      stopped = undefined;
      resume = true;
      send();
      break;
    case "ahead":
      if (q.t <= run.t) throw new Error(`The run is at ${run.t.toFixed(3)} s already: go back with a seek`);
      aim = Math.round(q.t * run.hz);
      go("ahead");
      await settle();
      break;
    case "breaks":
      run.setBreaks(q.breaks);
      return undefined;
    case "room":
      run.room(q.bytes);
      return undefined;
    case "input":
      if (q.newest && run.emu.cycles < run.reached) break;
      if (status === "playing") {
        // An instruction on first: turned at the very cycle of a state that was shown, going back to that state would show it turned.
        const stop = run.run(run.emu.cycles + 1, true, resume);
        resume = false;
        if (stop) pause(stop);
      }
      if (!run.input(q.ref, q.input)) throw new Error(`${q.ref} isn't a ${{ position: "knob", pressed: "button", arm: "servo", draw: "servo", temperature: "temperature sensor", humidity: "humidity sensor", distance: "distance sensor", serial: "board that can be sent text over Serial here (so far only an ESP32 can)" }[q.input.kind]} in this run`);
      if (status !== "playing" || performance.now() - sent > EVERY) send();
      break;
    case "traces":
      return run.traces(q.from, q.to, q.names, q.points);
    case "at":
      return run.at(q.t);
    case "startAt":
      return run.startAt(q.t);
    case "probe":
      return run.probe(q.seconds);
    case "state":
      break;
  }
  return state();
}

if (!job.arms) listen();
