/**
 * The smoke run's steps (ZHINU_SMOKE=1, batch 40 q4). The first installed Qixi on Windows hung in its smoke check with
 * nothing to say where (GitHub Release run 50298831772): now each step is printed as it starts, flushed, on stdout and,
 * with ZHINU_SMOKE_LOG=<file>, appended to that file (a GUI program's stdout may not reach a redirect on every system).
 *
 * main.mjs imports this module first, so its first line comes before the server's modules load (a hang while loading
 * them shows as "process started" with nothing after). Also in a smoke run:
 *   - a time limit over the whole run (ZHINU_SMOKE_LIMIT_S, default 540 s), saying the step it stopped at;
 *   - an uncaught exception ends the run with the step and the error, instead of Electron's "A JavaScript error occurred
 *     in the main process" box, which waits for a click no one gives on a test machine;
 *   - an unhandled rejection is printed (with its step), not fatal.
 * A blocked main thread runs no timer: the check scripts also limit the program from outside.
 * Outside a smoke run this module does nothing.
 */
import { appendFileSync } from "node:fs";

const on = process.env.ZHINU_SMOKE === "1";
const logFile = process.env.ZHINU_SMOKE_LOG;
const t0 = Date.now();
let current = "start";

function say(line) {
  try {
    process.stdout.write(line + "\n");
  } catch {
    // no stdout (a GUI program on some systems): the log file still has it
  }
  if (logFile) {
    try {
      appendFileSync(logFile, line + "\n");
    } catch {
      // the log is a help, never a reason to fail
    }
  }
}

/** A step starts (smoke runs only). */
export function smokeStep(name) {
  if (!on) return;
  current = name;
  say(`ZHINU_SMOKE_STEP ${name} +${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

/** The step the smoke run is at. */
export const smokeStage = () => current;

/** End a smoke run as failed, saying where and why. */
export function smokeFail(why) {
  say(`ZHINU_SMOKE failed at ${current}: ${why}`);
  process.exit(1);
}

if (on) {
  smokeStep("process started, loading Qixi's modules");
  const limit = Number(process.env.ZHINU_SMOKE_LIMIT_S) > 0 ? Number(process.env.ZHINU_SMOKE_LIMIT_S) : 540;
  setTimeout(() => smokeFail(`timed out after ${limit} s`), limit * 1000).unref?.();
  process.on("uncaughtException", (e) => smokeFail(`uncaught exception: ${e?.stack ?? e}`));
  process.on("unhandledRejection", (e) => say(`ZHINU_SMOKE_WARN unhandled rejection at ${current}: ${e?.stack ?? e}`));
}
