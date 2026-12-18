/**
 * A warm worker (Zhinü D0503): a long-running process that answers one JSON
 * line per JSON line (worker.py in the person's Python, or pyodide-host.ts),
 * so a recompute doesn't pay Python's start-up each time. One request at a
 * time; a request over its time limit kills the process (the next one starts
 * a new one). It stops itself after a while unused.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { createInterface } from "node:readline";

export interface WorkerCommand {
  cmd: string;
  args: string[];
  env?: Record<string, string>;
}

type Answer = Record<string, unknown> & { id?: number; ok?: boolean; error?: string };

export class WarmWorker {
  private proc?: ChildProcess;
  private nextId = 1;
  private pending = new Map<number, (a: Answer) => void>();
  private queue: Promise<unknown> = Promise.resolve();
  private idle?: ReturnType<typeof setTimeout>;
  private started?: Promise<Answer>;
  private stderr = "";
  /** The ping's answer (versions) once it has started. */
  info?: Answer;

  readonly name: string;
  private command: () => WorkerCommand;
  private opts: { startMs: number; idleMs: number };
  constructor(name: string, command: () => WorkerCommand, opts: { startMs: number; idleMs: number }) {
    this.name = name;
    this.command = command;
    this.opts = opts;
  }

  get running() {
    return !!this.proc && this.proc.exitCode === null && !this.proc.killed;
  }

  /** Start it (if it isn't running) and wait until it answers a ping. */
  start(): Promise<Answer> {
    if (this.running && this.started) return this.started;
    const c = this.command();
    const proc = spawn(c.cmd, c.args, { stdio: ["pipe", "pipe", "pipe"], env: c.env ?? { PATH: process.env.PATH ?? "", LANG: process.env.LANG ?? "C.UTF-8" } });
    this.proc = proc;
    this.stderr = "";
    this.info = undefined;
    const rl = createInterface({ input: proc.stdout! });
    rl.on("line", (line) => {
      let a: Answer;
      try {
        a = JSON.parse(line) as Answer;
      } catch {
        return; // not an answer (a stray line): ignored
      }
      if (typeof a.id !== "number") {
        if (a["fatal"]) this.failAll(String(a.error ?? "The worker stopped"));
        return; // "ready"
      }
      const done = this.pending.get(a.id);
      if (done) {
        this.pending.delete(a.id);
        done(a);
      }
    });
    proc.stderr!.on("data", (d: Buffer) => {
      this.stderr = (this.stderr + d.toString()).slice(-2000);
    });
    // A process stopped on purpose (a time limit) is no longer this worker's: its exit says nothing about the next one.
    proc.on("error", (e) => this.proc === proc && this.failAll(`${this.name} didn't start: ${e.message}`));
    proc.on("exit", (code, sig) => {
      if (this.proc !== proc) return;
      this.proc = undefined;
      this.started = undefined;
      this.failAll(`${this.name} stopped (${sig ?? `exit ${code}`})${this.stderr.trim() ? `: ${this.stderr.trim().split("\n").slice(-2).join(" ")}` : ""}`);
    });
    proc.stdin!.on("error", () => undefined);
    this.started = this.send({ ping: true }, this.opts.startMs).then((a) => {
      if (a.ok) this.info = a;
      return a;
    });
    this.touch();
    return this.started;
  }

  /** Run one request (one at a time); a request over `timeoutMs` kills the worker. */
  request(req: Record<string, unknown>, timeoutMs: number): Promise<Answer> {
    const run = async (): Promise<Answer> => {
      const ping = await this.start();
      if (!ping.ok) return ping;
      return this.send(req, timeoutMs);
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => undefined);
    return p;
  }

  private send(req: Record<string, unknown>, timeoutMs: number): Promise<Answer> {
    const proc = this.proc;
    if (!proc) return Promise.resolve({ ok: false, error: `${this.name} isn't running` });
    const id = this.nextId++;
    return new Promise<Answer>((resolve) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        resolve({ id, ok: false, error: `Stopped after ${Math.round(timeoutMs / 1000)} s (the time limit for a script)`, timeout: true });
        this.stop();
      }, timeoutMs);
      this.pending.set(id, (a) => {
        clearTimeout(timer);
        resolve(a);
      });
      proc.stdin!.write(`${JSON.stringify({ ...req, id })}\n`);
      this.touch();
    });
  }

  private failAll(error: string) {
    for (const [id, done] of [...this.pending]) {
      this.pending.delete(id);
      done({ id, ok: false, error });
    }
  }

  private touch() {
    if (this.idle) clearTimeout(this.idle);
    this.idle = setTimeout(() => this.stop(), this.opts.idleMs);
    this.idle.unref?.();
  }

  stop() {
    if (this.idle) clearTimeout(this.idle);
    const p = this.proc;
    this.proc = undefined;
    this.started = undefined;
    if (p && p.exitCode === null) {
      p.kill("SIGKILL");
    }
  }
}
