/** Runs one agent program inside the wall, with bounds on time and output, and ends it with all it started. */
import { spawn, type ChildProcess } from "node:child_process";
import type { Readable, Writable } from "node:stream";
import { began } from "./placeholders.ts";
import { socketFilter } from "./syscalls.ts";
import { bwrapPath, wallArgs, type Wall } from "./wall.ts";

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

export function runInWall(o: Start): Promise<Ended> {
  return new Promise((done) => {
    const bwrap = bwrapPath();
    if (!bwrap) return done({ why: "exit", code: null, out: "", err: "bubblewrap is missing" });
    const filter = socketFilter(process.arch);
    if (!filter) return done({ why: "exit", code: null, out: "", err: "no filter for this kind of computer" });
    if (o.signal?.aborted) return done({ why: "stopped", code: null, out: "", err: "" });
    const child: ChildProcess = spawn(bwrap, ["--info-fd", String(INFO_FD), ...wallArgs(o.wall), ...o.command], { env: o.env, detached: true, stdio: ["pipe", "pipe", "pipe", o.wall.desktopSockets ? "ignore" : "pipe", "pipe"], shell: false });
    let why: Ended["why"] = "exit", out = "", err = "", rest: Buffer[] = [], restBytes = 0, bytes = 0, over = false, closing: NodeJS.Timeout | undefined;
    let first: { pid: number; at: string } | undefined, passed = !o.past, asked = false, ending: NodeJS.Timeout | undefined;
    // Only ever this child, by Node's own hold on it. bubblewrap's end takes everything inside with it (--die-with-parent, its own process list).
    const kill = () => void child.kill("SIGKILL");
    /** The one inside, while bubblewrap still holds its number: it is bubblewrap's child, so nobody else can have it by then. */
    const please = () => {
      if (asked) return;
      asked = true;
      clearTimeout(ending);
      if (!first || child.exitCode !== null || child.signalCode !== null || began(first.pid) !== first.at) return kill();
      try {
        process.kill(first.pid, "SIGTERM");
      } catch {
        return kill();
      }
      ending = setTimeout(kill, ASKED_MS);
    };
    const end = (w: Ended["why"]) => {
      if (over) return;
      over = true;
      why = w;
      if (o.open) child.stdin!.end();
      // One that reached for something else, or floods, gets no more time.
      if (w === "refused" || w === "tooMuch" || !first) kill();
      else if (passed) please();
      else ending = setTimeout(please, ALONE_MS);
    };
    const stop = () => end("stopped");
    const timer = setTimeout(() => end("tooLong"), o.ms);
    o.signal?.addEventListener("abort", stop, { once: true });
    const take = (line: string) => {
      if (!passed && o.past!(line)) {
        passed = true;
        if (over) please();
      }
      if (over || !line.trim()) return;
      const r = o.line?.(line);
      if (r === "stop") end("refused");
      else if (r === "end") {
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
    // bubblewrap reads it to its end and starts nothing when it isn't whole (its length is no multiple of 8) or refused.
    const at3 = child.stdio[3] as Writable | undefined;
    at3?.on("error", () => {});
    at3?.end(filter);
    let info = "";
    (child.stdio[INFO_FD] as Readable | undefined)?.on("error", () => {}).on("data", (d: Buffer) => {
      const pid = /"child-pid": (\d+)/.exec((info += d.toString("latin1")).slice(0, 2000))?.[1];
      if (!pid || Number(pid) <= 1 || first) return;
      const at = began(Number(pid));
      if (at) first = { pid: Number(pid), at };
      o.inside?.(Number(pid));
    });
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
