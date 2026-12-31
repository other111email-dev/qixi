/** Runs one agent program inside the wall, with bounds on time and output, and ends it with all it started. */
import { spawn, type ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { began } from "./placeholders.ts";
import { socketFilter } from "./syscalls.ts";
import { bwrapPath, wallArgs, wallWorks, type Wall } from "./wall.ts";
import { readyOnMac } from "./wall-mac.ts";
import { readyOnWindows } from "./wall-windows.ts";

/** A line can hold a whole tool result, a picture too. Chosen, not measured. */
const LINE = 32 * 1024 * 1024, ALL = 512 * 1024 * 1024, TAIL = 4000;

/** The only things of this program's environment that an agent gets. No key of its maker, nothing of the desktop. */
const PASS = ["LANG", "LC_ALL", "TZ", "HTTPS_PROXY", "HTTP_PROXY", "NO_PROXY", "https_proxy", "http_proxy", "no_proxy"];
export function agentEnv(home: string, more: Record<string, string>): Record<string, string> {
  const env: Record<string, string> = {};
  for (const k of PASS) if (process.env[k]) env[k] = process.env[k]!;
  return { ...env, HOME: home, PATH: "/nowhere", TERM: "dumb", NO_COLOR: "1", ...more };
}

export interface Start {
  wall: Wall;
  command: string[];
  env: Record<string, string>;
  /** All it is given, at once. */
  stdin?: string;
  /** Instead: it is given lines while it runs, by `write`, until a `line` returned "end" or it is ended. */
  open?: (write: (line: string) => void) => void;
  ms: number;
  signal?: AbortSignal;
  /** Each whole line of its output. `"end"`: it has said all it will; it gets a moment to close by itself. */
  line?: (line: string) => "end" | "stop" | undefined;
  /** A line that shows it past what may not be cut off (Codex: renewing its sign-in). Without this nothing is waited for. */
  past?: (line: string) => boolean;
  /** The first process inside, by its number out here. */
  inside?: (pid: number) => void;
}
/** Where bubblewrap says who that is: after the filter's place, which stays empty without one. */
const INFO_FD = 4;
/**
 * How a stopped one ends. Codex 0.180.0 takes SIGTERM as "interrupt" (codex-rs/exec/src/lib.rs) and drops what it was doing 100 ms later
 * (core/src/tasks/mod.rs), a renewal of the sign-in too: its maker has then given a new one that is saved nowhere. So one that may be at that is
 * first left alone for a moment. A renewal that takes longer than both together can still be lost.
 */
const ALONE_MS = 3000, ASKED_MS = 4000;
export interface Ended {
  why: "exit" | "stopped" | "tooLong" | "tooMuch" | "refused";
  code: number | null;
  /** The end of each stream, for finding out what went wrong. */
  out: string;
  err: string;
}

/** An agent's program that runs, as each system starts and ends it. */
export interface Running {
  child: ChildProcess;
  /** Ends it now, with all it started. Only ever what was started here. */
  kill(): void;
  /** Whether it can be asked to end by itself, or be left alone for a moment before it is ended. */
  begun(): boolean;
  /** Asks it to end by itself. False: that isn't possible here (any more). */
  ask(): boolean;
}

/**
 * The wall is up and was tried (Q0480); what is left is to start the AI in it. In one go with listening to it, so that nothing it says, its failing to
 * start neither, goes unheard.
 */
export interface Ready {
  start(): Running;
  /** It isn't wanted any more. */
  not(): void;
}

/** Why nothing was started, when it was the wall's doing (Windows and a Mac): the person hears that, and not that the AI is broken. */
export const wallSays = (e: Ended): string | undefined => (e.code === null && e.err.startsWith("Not started: ") ? e.err : undefined);
export async function runInWall(o: Start): Promise<Ended> {
  const not = (err: string, why: Ended["why"] = "exit"): Ended => ({ why, code: null, out: "", err });
  if (process.platform === "linux") {
    const r = o.signal?.aborted ? undefined : startOnLinux(o);
    return typeof r === "string" ? not(r) : r ? follow(o, r) : not("", "stopped");
  }
  const works = wallWorks();
  if (!works.ok) return not(works.says);
  const from = Date.now(), r = await (process.platform === "darwin" ? readyOnMac(o) : readyOnWindows(o));
  if (o.signal?.aborted) return typeof r === "string" ? not(r, "stopped") : (r.not(), not("", "stopped"));
  return typeof r === "string" ? not(r) : follow({ ...o, ms: Math.max(1, o.ms - (Date.now() - from)) }, r.start());
}

function startOnLinux(o: Start): Running | string {
  const bwrap = bwrapPath();
  if (!bwrap) return "bubblewrap is missing";
  const filter = socketFilter(process.arch);
  if (!filter) return "no filter for this kind of computer";
  const child: ChildProcess = spawn(bwrap, ["--info-fd", String(INFO_FD), ...wallArgs(o.wall), ...o.command], { env: o.env, detached: true, stdio: ["pipe", "pipe", "pipe", o.wall.desktopSockets ? "ignore" : "pipe", "pipe"], shell: false });
  let first: { pid: number; at: string } | undefined, info = "";
  // bubblewrap reads it to its end and starts nothing when it isn't whole (its length is no multiple of 8) or refused.
  const at3 = child.stdio[3] as Writable | undefined;
  at3?.on("error", () => {});
  at3?.end(filter);
  (child.stdio[INFO_FD] as Readable | undefined)?.on("error", () => {}).on("data", (d: Buffer) => {
    const pid = /"child-pid": (\d+)/.exec((info += d.toString("latin1")).slice(0, 2000))?.[1];
    if (!pid || Number(pid) <= 1 || first) return;
    const at = began(Number(pid));
    if (at) first = { pid: Number(pid), at };
    o.inside?.(Number(pid));
  });
  return {
    child,
    // Only ever this child, by Node's own hold on it. bubblewrap's end takes everything inside with it (--die-with-parent, its own process list).
    kill: () => void child.kill("SIGKILL"),
    begun: () => !!first,
    /** The one inside, while bubblewrap still holds its number: it is bubblewrap's child, so nobody else can have it by then. */
    ask() {
      if (!first || child.exitCode !== null || child.signalCode !== null || began(first.pid) !== first.at) return false;
      try {
        process.kill(first.pid, "SIGTERM");
        return true;
      } catch {
        return false;
      }
    },
  };
}

function follow(o: Start, r: Running): Promise<Ended> {
  return new Promise((done) => {
    const { child, kill } = r;
    let why: Ended["why"] = "exit", out = "", err = "", rest: Buffer[] = [], restBytes = 0, bytes = 0, over = false, closing: NodeJS.Timeout | undefined;
    let passed = !o.past, asked = false, ending: NodeJS.Timeout | undefined;
    const please = () => {
      if (asked) return;
      asked = true;
      clearTimeout(ending);
      if (!r.ask()) return kill();
      ending = setTimeout(kill, ASKED_MS);
    };
    const end = (w: Ended["why"]) => {
      if (over) return;
      over = true;
      why = w;
      if (o.open) child.stdin!.end();
      // One that reached for something else, or floods, gets no more time.
      if (w === "refused" || w === "tooMuch" || !r.begun()) kill();
      else if (passed) please();
      else ending = setTimeout(please, ALONE_MS);
    };
    const stop = () => end("stopped");
    const timer = setTimeout(() => end("tooLong"), o.ms);
    o.signal?.addEventListener("abort", stop, { once: true });
    if (o.signal?.aborted) stop(); // Meanwhile, while it was started.
    const take = (line: string) => {
      if (!passed && o.past!(line)) {
        passed = true;
        if (over) please();
      }
      if (over || !line.trim()) return;
      const now = o.line?.(line);
      if (now === "stop") end("refused");
      else if (now === "end") {
        if (o.open) child.stdin!.end();
        closing ??= setTimeout(() => end("exit"), 10_000);
      }
    };
    child.stdout!.on("data", (d: Buffer) => {
      if (over && passed) return;
      bytes += d.length;
      if (bytes > ALL) return over ? kill() : end("tooMuch");
      out = (out + d.toString("utf8", Math.max(0, d.length - TAIL))).slice(-TAIL);
      let from = 0;
      for (let at = d.indexOf(10); at >= 0; at = d.indexOf(10, from)) {
        const line = Buffer.concat([...rest, d.subarray(from, at)]).toString("utf8");
        rest = [];
        restBytes = 0;
        from = at + 1;
        take(line);
        if (over && passed) return;
      }
      if (from < d.length) {
        rest.push(d.subarray(from));
        restBytes += d.length - from;
        if (restBytes > LINE) over ? kill() : end("tooMuch");
      }
    });
    child.stderr!.on("data", (d: Buffer) => (err = (err + d.toString("utf8", Math.max(0, d.length - TAIL))).slice(-TAIL)));
    child.stdin!.on("error", () => {});
    if (o.open) o.open((l) => void (child.stdin!.writable && child.stdin!.write(`${l}\n`)));
    else child.stdin!.end(o.stdin ?? "");
    let finished = false;
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      if (rest.length) take(Buffer.concat(rest).toString("utf8"));
      clearTimeout(timer);
      clearTimeout(closing);
      clearTimeout(ending);
      o.signal?.removeEventListener("abort", stop);
      done({ why, code, out, err });
    };
    child.on("error", (e) => {
      err += e.message;
      finish(null);
    });
    child.on("close", finish);
  });
}
