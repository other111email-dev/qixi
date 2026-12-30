/** Runs one agent program inside the wall, with bounds on time and output, and ends it with all it started. */
import { spawn, type ChildProcess } from "node:child_process";
import type { Writable } from "node:stream";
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
  stdin?: string;
  ms: number;
  signal?: AbortSignal;
  /** Each whole line of its output. `"end"`: it has said all it will; it gets a moment to close by itself. */
  line?: (line: string) => "end" | "stop" | undefined;
}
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
    const child: ChildProcess = spawn(bwrap, [...wallArgs(o.wall), ...o.command], { env: o.env, stdio: ["pipe", "pipe", "pipe", ...(o.wall.desktopSockets ? [] : ["pipe" as const])], shell: false });
    let why: Ended["why"] = "exit", out = "", err = "", rest: Buffer[] = [], restBytes = 0, bytes = 0, over = false, closing: NodeJS.Timeout | undefined;
    // Only ever this child, by Node's own hold on it. bubblewrap's end takes everything inside with it (--die-with-parent, its own process list).
    const end = (w: Ended["why"]) => {
      if (over) return;
      over = true;
      why = w;
      child.kill("SIGKILL");
    };
    const stop = () => end("stopped");
    const timer = setTimeout(() => end("tooLong"), o.ms);
    o.signal?.addEventListener("abort", stop, { once: true });
    const take = (line: string) => {
      if (over || !line.trim()) return;
      const r = o.line?.(line);
      if (r === "stop") end("refused");
      else if (r === "end") closing ??= setTimeout(() => end("exit"), 10_000);
    };
    child.stdout!.on("data", (d: Buffer) => {
      if (over) return;
      bytes += d.length;
      if (bytes > ALL) return end("tooMuch");
      out = (out + d.toString("utf8", Math.max(0, d.length - TAIL))).slice(-TAIL);
      let from = 0;
      for (let at = d.indexOf(10); at >= 0; at = d.indexOf(10, from)) {
        const line = Buffer.concat([...rest, d.subarray(from, at)]).toString("utf8");
        rest = [];
        restBytes = 0;
        from = at + 1;
        take(line);
        if (over) return;
      }
      if (from < d.length) {
        rest.push(d.subarray(from));
        restBytes += d.length - from;
        if (restBytes > LINE) end("tooMuch");
      }
    });
    child.stderr!.on("data", (d: Buffer) => (err = (err + d.toString("utf8", Math.max(0, d.length - TAIL))).slice(-TAIL)));
    // bubblewrap reads it to its end and starts nothing when it isn't whole (its length is no multiple of 8) or refused.
    const at3 = child.stdio[3] as Writable | undefined;
    at3?.on("error", () => {});
    at3?.end(filter);
    child.stdin!.on("error", () => {});
    child.stdin!.end(o.stdin ?? "");
    let finished = false;
    const finish = (code: number | null) => {
      if (finished) return;
      finished = true;
      if (rest.length) take(Buffer.concat(rest).toString("utf8"));
      clearTimeout(timer);
      clearTimeout(closing);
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
