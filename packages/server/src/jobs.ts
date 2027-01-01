/**
 * The job runner (D0251, D0252): heavy work in processes of its own, so it has
 * its own memory, can be stopped, and a crash comes back to the caller as an
 * error instead of ending (or hanging) the session.
 *
 * Two shapes, one list of jobs:
 *  - `run()`: a one-shot program run to the end (ngspice -b, ngspice-shared.py).
 *    A non-zero exit is not an error here (ngspice exits 1 with a useful log);
 *    the caller reads `code`. Cancel, timeout, a signal nobody sent, or a
 *    program that won't start reject with a `JobError`.
 *  - `worker()`: a long-lived child speaking one JSON object per line
 *    (@zhinu/core jobs.ts, WORKER_PROTOCOL). Each `request()` is a job. The
 *    worker starts on the first request and again after a crash.
 *
 * Messages are plain JSON both ways, so a worker could run on another machine
 * later without its callers changing (Niulang D0022 §2).
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { type ChildProcess, spawn } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { type FromWorker, type JobFailure, type JobInfo, type ToWorker, WORKER_PROTOCOL, type WorkerInfo, withoutKbEnv } from "@zhinu/core";

/**
 * A worker started as `process.execPath` (the router, the pour filler) inside the desktop app is Electron's own
 * program: without ELECTRON_RUN_AS_NODE it would start a second Qixi (which the single-instance lock turns into
 * focusing the first) instead of running the worker script. With it, Electron runs as plain Node (Q0051).
 */
export function childEnv(command: string, env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return process.versions["electron"] && command === process.execPath ? { ...env, ELECTRON_RUN_AS_NODE: "1" } : env;
}

export class JobError extends Error {
  readonly reason: JobFailure;
  /** What the program printed before it ended (one-shot jobs). */
  readonly stdout: string;
  readonly stderr: string;
  constructor(reason: JobFailure, message: string, out: { stdout?: string; stderr?: string } = {}) {
    super(message);
    this.name = "JobError";
    this.reason = reason;
    this.stdout = out.stdout ?? "";
    this.stderr = out.stderr ?? "";
  }
}

export interface JobOwner {
  /** Who asked (a person's handle or an agent's model). */
  by?: string;
  /** For people: what the job does. */
  label?: string;
}

export interface RunSpec extends JobOwner {
  kind: string;
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Stop it after this long (default: none). */
  timeoutMs?: number;
  /** Bytes kept of stdout and of stderr (default 32 MB, like execFile's maxBuffer). */
  maxBuffer?: number;
  /** How far it is, from a line it wrote on stdout; undefined for a line that doesn't say. Shown in the job list. */
  progress?: (line: string) => { fraction?: number; text?: string } | undefined;
  /** For a program that runs another one (the simulation box): the signal that ended that one, from the code it ends with. */
  endedBy?: (code: number) => string | undefined;
  /** The command is bubblewrap: stopping it ends what is in its box first. */
  boxed?: boolean;
}

export interface RunResult {
  stdout: string;
  stderr: string;
  code: number | null;
}

export interface Job<T> {
  id: string;
  done: Promise<T>;
}

export interface WorkerSpec {
  /** Unique per runner, e.g. "engine:wasm". */
  name: string;
  kind: string;
  command: string;
  args?: string[];
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** How long a cancelled request may take to answer before the worker is restarted (default 2 s). */
  cancelGraceMs?: number;
  /** How long the worker may take to say ready (default 30 s). */
  readyTimeoutMs?: number;
  /**
   * For work that holds the worker and stands alone (a fill, a route, a touch-up): it gets one request at a time, so
   * stopping one, or one that crashes it, leaves the others waiting, and they go on in a new worker.
   */
  oneAtATime?: boolean;
}

export interface RequestOptions extends JobOwner {
  timeoutMs?: number;
  onProgress?: (p: { fraction?: number; text?: string }) => void;
}

const KEEP_FINISHED = 20;
const KILL_GRACE_MS = 1500;

/** Stop a child: SIGTERM, then SIGKILL if it's still there. */
function stop(child: ChildProcess, grace = KILL_GRACE_MS): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  const t = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
  }, grace);
  t.unref();
  child.once("exit", () => clearTimeout(t));
}

/**
 * Stop bubblewrap and what is in it (Linux). A signal to bubblewrap alone isn't enough: ended while it is still making
 * its box, it leaves the half-made one behind for ever, holding our pipes (Q0095). So: hold it still, end what it started
 * (the first process of a box takes the rest along), then itself. It is our child and held still, so its children's
 * numbers can't be another program's.
 */
function stopBox(child: ChildProcess): void {
  if (child.exitCode !== null || child.signalCode !== null || !child.pid) return;
  child.kill("SIGSTOP");
  try {
    const proc = `/proc/${child.pid}`, until = performance.now() + 50;
    while (!/\) [TZX]/.test(readFileSync(`${proc}/stat`, "utf8")) && performance.now() < until);
    for (const p of readFileSync(`${proc}/task/${child.pid}/children`, "utf8").split(" ").map(Number)) if (Number.isInteger(p) && p > 1) process.kill(p, "SIGKILL");
  } catch {
    // ended meanwhile
  }
  child.kill("SIGKILL");
}

/** Resident memory of a process in bytes (Linux; undefined elsewhere). */
function rss(pid: number | undefined): number | undefined {
  if (!pid || process.platform !== "linux") return undefined;
  try {
    const kb = /VmRSS:\s+(\d+)/.exec(readFileSync(`/proc/${pid}/status`, "utf8"))?.[1];
    return kb ? Number(kb) * 1024 : undefined;
  } catch {
    return undefined;
  }
}

const duration = (ms: number) => (ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`);
const lastLines = (s: string, n = 6) => s.split("\n").map((l) => l.trim()).filter(Boolean).slice(-n).join(" · ");

/** One signed-in person's work, whoever does it for them. Ended when they may no longer be here: nothing more starts for it. */
export class PersonWork {
  readonly person: string;
  /** Which person of that name (the list's id). */
  id: string | undefined;
  ended = false;
  constructor(person: string, id?: string) {
    this.person = person;
    this.id = id;
  }
}
const working = new AsyncLocalStorage<PersonWork>();
/** Run a call for a person: every job in it, and in what it starts, is theirs. */
export const workFor = <T>(w: PersonWork | undefined, fn: () => T): T => (w ? working.run(w, fn) : fn());
const LEFT = "their sign-in ending";

interface Live {
  work?: PersonWork | undefined;
  info: JobInfo;
  cancel: (by?: string) => void;
}

export class JobRunner {
  private live = new Map<string, Live>();
  private finished: JobInfo[] = [];
  private workers = new Map<string, Worker>();
  private listeners = new Set<() => void>();

  /** Called whenever a job starts, moves on or ends, or a worker changes. Returns the unsubscribe. */
  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  /** @internal */
  changed(): void {
    for (const fn of this.listeners) {
      try {
        fn();
      } catch {
        // a listener's problem isn't the job's
      }
    }
  }

  /** Running jobs first, then the last few that ended. */
  list(): JobInfo[] {
    return [...[...this.live.values()].map((l) => ({ ...l.info })), ...this.finished.map((j) => ({ ...j }))];
  }

  running(): JobInfo[] {
    return [...this.live.values()].map((l) => ({ ...l.info }));
  }

  get(id: string): JobInfo | undefined {
    const l = this.live.get(id);
    return l ? { ...l.info } : this.finished.find((j) => j.id === id);
  }

  /** Stop a running job. False if there's no such running job. */
  cancel(id: string, by?: string): boolean {
    const l = this.live.get(id);
    if (!l) return false;
    l.cancel(by);
    return true;
  }

  /** Stop everything of a person's, and let nothing more of it start (the next points of a run). */
  endWork(w: PersonWork, by = LEFT): void {
    w.ended = true;
    for (const l of [...this.live.values()]) if (l.work === w) l.cancel(by);
  }
  /** @internal A job for somebody who may no longer be here: listed as stopped, never started. */
  refused<T>(info: Omit<JobInfo, "id" | "startedAt" | "state">): Job<T> | undefined {
    if (!working.getStore()?.ended) return undefined;
    const { id } = this.begin(info, () => undefined);
    this.end(id, "cancelled", { cancelledBy: LEFT });
    return { id, done: Promise.reject(new JobError("cancelled", `${info.label} was stopped by ${LEFT}`)) };
  }

  /** @internal Track a job; `end` moves it to the finished list. */
  begin(info: Omit<JobInfo, "id" | "startedAt" | "state">, cancel: (by?: string) => void): JobInfo {
    const full: JobInfo = { ...info, id: randomUUID(), startedAt: new Date().toISOString(), state: "running" };
    this.live.set(full.id, { info: full, cancel, work: working.getStore() });
    this.changed();
    return full;
  }

  /** @internal */
  end(id: string, state: Exclude<JobInfo["state"], "running">, extra: { error?: string; cancelledBy?: string } = {}): void {
    const l = this.live.get(id);
    if (!l) return;
    this.live.delete(id);
    const { pid: _pid, ...rest } = l.info;
    this.finished.unshift({ ...rest, state, endedAt: new Date().toISOString(), ...(extra.error ? { error: extra.error } : {}), ...(extra.cancelledBy ? { cancelledBy: extra.cancelledBy } : {}) });
    this.finished.length = Math.min(this.finished.length, KEEP_FINISHED);
    this.changed();
  }

  /** @internal */
  progress(id: string, p: { fraction?: number; text?: string }): void {
    const l = this.live.get(id);
    if (!l) return;
    l.info.progress = { ...(p.fraction !== undefined ? { fraction: Math.max(0, Math.min(1, p.fraction)) } : {}), ...(p.text ? { text: p.text.slice(0, 200) } : {}) };
    this.changed();
  }

  /** Run a program to the end as a job. */
  run(spec: RunSpec): Job<RunResult> {
    let child: ChildProcess | undefined;
    let cancelledBy: string | undefined;
    let cancelled = false;
    let timedOut = false;
    const what = { kind: spec.kind, label: spec.label ?? spec.kind, ...(spec.by ? { by: spec.by } : {}) }, no = this.refused<RunResult>(what);
    if (no) return no;
    const info = this.begin(what, (by) => {
      cancelled = true;
      cancelledBy = by;
      if (child) (spec.boxed ? stopBox : stop)(child);
    });
    const max = spec.maxBuffer ?? 32 << 20;
    const done = new Promise<RunResult>((resolve, reject) => {
      let stdout = "", stderr = "", part = "";
      try {
        child = spawn(spec.command, spec.args ?? [], { cwd: spec.cwd, env: childEnv(spec.command, spec.env ?? withoutKbEnv(process.env)), stdio: ["ignore", "pipe", "pipe"], windowsHide: true });
      } catch (e) {
        this.end(info.id, "failed", { error: (e as Error).message });
        reject(new JobError("failed", `${spec.command} didn't start: ${(e as Error).message}`));
        return;
      }
      const live = this.live.get(info.id);
      if (live && child.pid) live.info.pid = child.pid;
      if (cancelled) (spec.boxed ? stopBox : stop)(child);
      child.stdout!.setEncoding("utf8").on("data", (d: string) => {
        if (stdout.length < max) stdout += d;
        if (!spec.progress) return;
        const lines = (part + d).split("\n");
        part = lines.pop()!;
        for (const l of lines) {
          const p = spec.progress(l);
          if (p) this.progress(info.id, p);
        }
      });
      child.stderr!.setEncoding("utf8").on("data", (d: string) => {
        if (stderr.length < max) stderr += d;
      });
      const timer = spec.timeoutMs ? setTimeout(() => {
        timedOut = true;
        if (child) (spec.boxed ? stopBox : stop)(child);
      }, spec.timeoutMs) : undefined;
      let settled = false;
      child.once("error", (e) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        this.end(info.id, "failed", { error: e.message });
        reject(new JobError("failed", `${spec.command} didn't start: ${e.message}`, { stdout, stderr }));
      });
      child.once("close", (code, own) => {
        const signal = own ?? (code === null ? undefined : spec.endedBy?.(code));
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (cancelled) {
          const msg = `${spec.label ?? spec.kind} was stopped${cancelledBy ? ` by ${cancelledBy}` : ""}`;
          this.end(info.id, "cancelled", cancelledBy ? { cancelledBy } : {});
          reject(new JobError("cancelled", msg, { stdout, stderr }));
        } else if (timedOut) {
          const msg = `${spec.label ?? spec.kind} took longer than ${duration(spec.timeoutMs!)} and was stopped`;
          this.end(info.id, "failed", { error: msg });
          reject(new JobError("timeout", msg, { stdout, stderr }));
        } else if (signal) {
          const msg = `${spec.label ?? spec.kind} crashed (${signal})${lastLines(stderr) ? `: ${lastLines(stderr)}` : ""}`;
          this.end(info.id, "failed", { error: msg });
          reject(new JobError("crashed", msg, { stdout, stderr }));
        } else {
          this.end(info.id, "done");
          resolve({ stdout, stderr, code });
        }
      });
    });
    return { id: info.id, done };
  }

  /** A long-lived worker (made once per name; later calls return the same one). */
  worker(spec: WorkerSpec): Worker {
    let w = this.workers.get(spec.name);
    if (!w) {
      w = new Worker(this, spec);
      this.workers.set(spec.name, w);
    }
    return w;
  }

  workerInfo(): WorkerInfo[] {
    return [...this.workers.values()].map((w) => w.info());
  }

  /** Stop every job and worker (the server is shutting down). */
  close(): void {
    for (const l of this.live.values()) l.cancel("the server stopping");
    for (const w of this.workers.values()) w.close();
  }
}

interface Pending {
  jobId: string;
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  onProgress?: RequestOptions["onProgress"];
  timer?: ReturnType<typeof setTimeout>;
  cancelledBy?: string;
  cancelled?: boolean;
  label: string;
  /** What to send, kept until it is sent. */
  method: string;
  params?: unknown;
}

/** A child process that answers requests, one JSON object per line (D0252). */
export class Worker {
  private runner: JobRunner;
  private spec: WorkerSpec;
  private child: ChildProcess | undefined;
  private ready: Promise<void> | undefined;
  private pending = new Map<string, Pending>();
  private state: WorkerInfo["state"] = "stopped";
  private startedAt: string | undefined;
  private title: string | undefined;
  private lines: string[] | undefined;
  private lastError: string | undefined;
  private stderr = "";
  private closing = false;
  /** Ended because a person stopped a request it didn't let go of: not a crash. */
  private endedByStop = false;
  /** `oneAtATime`: the requests not sent yet, and the one the worker has. */
  private queue: string[] = [];
  private running: string | undefined;
  /** The worker was told to drop what it has; it may end for that, whatever it was given since. */
  private told = false;

  constructor(runner: JobRunner, spec: WorkerSpec) {
    this.runner = runner;
    this.spec = spec;
  }

  info(): WorkerInfo {
    const pid = this.child?.pid;
    const mem = this.state === "ready" ? rss(pid) : undefined;
    return {
      name: this.spec.name, state: this.state,
      ...(this.title ? { title: this.title } : {}), ...(pid && (this.state === "ready" || this.state === "starting") ? { pid } : {}),
      ...(this.startedAt ? { startedAt: this.startedAt } : {}), ...(mem ? { memory: mem } : {}),
      ...(this.lines ? { lines: this.lines } : {}), ...(this.lastError ? { lastError: this.lastError } : {}),
    };
  }

  /** The worker's process id while it runs (tests kill it to check crash handling). */
  get pid(): number | undefined {
    return this.state === "ready" || this.state === "starting" ? this.child?.pid : undefined;
  }

  private start(): Promise<void> {
    if (this.ready) return this.ready;
    this.closing = false;
    this.endedByStop = false;
    this.state = "starting";
    this.stderr = "";
    this.startedAt = new Date().toISOString();
    const child = spawn(this.spec.command, this.spec.args ?? [], { cwd: this.spec.cwd, env: childEnv(this.spec.command, this.spec.env ?? withoutKbEnv(process.env)), stdio: ["pipe", "pipe", "pipe"], windowsHide: true });
    this.child = child;
    // Writing to a worker that just died: its exit handler reports it, the pipe error is not news.
    child.stdin!.on("error", () => undefined);
    this.runner.changed();
    this.ready = new Promise<void>((resolve, reject) => {
      let buf = "";
      let isReady = false;
      const readyTimer = setTimeout(() => {
        if (!isReady) {
          reject(new JobError("failed", `${this.spec.name} didn't say it was ready within ${Math.round((this.spec.readyTimeoutMs ?? 30_000) / 1000)} s`));
          stop(child);
        }
      }, this.spec.readyTimeoutMs ?? 30_000);
      readyTimer.unref();
      child.stdout!.setEncoding("utf8").on("data", (d: string) => {
        buf += d;
        let nl: number;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          let msg: FromWorker;
          try {
            msg = JSON.parse(line) as FromWorker;
          } catch {
            continue; // a stray print from a library: not a message
          }
          if (msg.type === "ready") {
            if (msg.protocol !== WORKER_PROTOCOL) {
              reject(new JobError("failed", `${this.spec.name} speaks ${msg.protocol}, not ${WORKER_PROTOCOL}`));
              stop(child);
              continue;
            }
            isReady = true;
            clearTimeout(readyTimer);
            this.state = "ready";
            this.title = msg.title;
            this.lines = msg.lines;
            this.lastError = undefined;
            this.runner.changed();
            resolve();
          } else this.onMessage(msg);
        }
      });
      child.stderr!.setEncoding("utf8").on("data", (d: string) => {
        this.stderr = (this.stderr + d).slice(-8000);
      });
      child.once("error", (e) => {
        clearTimeout(readyTimer);
        this.lastError = e.message;
        reject(new JobError("failed", `${this.spec.name} didn't start: ${e.message}`));
      });
      child.once("exit", (code, signal) => {
        clearTimeout(readyTimer);
        const wasClosing = this.closing;
        this.child = undefined;
        this.ready = undefined;
        const why = `${this.spec.name} ${signal ? `was killed (${signal})` : `exited (code ${code})`}${lastLines(this.stderr) ? `: ${lastLines(this.stderr)}` : ""}`;
        this.state = wasClosing || this.endedByStop ? "stopped" : "crashed";
        if (this.state === "crashed") this.lastError = why;
        if (!isReady) reject(new JobError("crashed", why));
        // Every request still waiting gets an error: the caller never hangs on a dead worker.
        // One at a time: only the one it had is concerned, the others go on in a new worker.
        const had = this.running, others = !!this.spec.oneAtATime && !wasClosing, told = this.told;
        this.running = undefined;
        this.told = false;
        if (others && had && told && this.pending.has(had) && !this.pending.get(had)!.cancelled) this.queue.unshift(had);
        if (wasClosing) this.queue = [];
        for (const [id, p] of this.pending) {
          if (others && this.queue.includes(id)) continue;
          clearTimeout(p.timer);
          this.pending.delete(id);
          if (p.cancelled) {
            this.runner.end(p.jobId, "cancelled", p.cancelledBy ? { cancelledBy: p.cancelledBy } : {});
            p.reject(new JobError("cancelled", `${p.label} was stopped${p.cancelledBy ? ` by ${p.cancelledBy}` : ""}`));
          } else {
            this.runner.end(p.jobId, "failed", { error: why });
            p.reject(new JobError(wasClosing ? "cancelled" : "crashed", why));
          }
        }
        this.runner.changed();
        this.next();
      });
    });
    // A failed start is reported to the request that caused it; don't leave an unhandled rejection.
    this.ready.catch(() => undefined);
    return this.ready;
  }

  private send(msg: ToWorker): void {
    const stdin = this.child?.stdin;
    if (stdin && !stdin.destroyed) stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private onMessage(msg: FromWorker): void {
    if (msg.type === "ready") return;
    if (msg.type !== "progress" && msg.id === this.running) {
      this.running = undefined;
      queueMicrotask(() => this.next());
    }
    const p = this.pending.get(msg.id);
    if (!p) return;
    if (msg.type === "progress") {
      const pr = { ...(msg.fraction !== undefined ? { fraction: msg.fraction } : {}), ...(msg.text ? { text: msg.text } : {}) };
      this.runner.progress(p.jobId, pr);
      p.onProgress?.(pr);
      return;
    }
    clearTimeout(p.timer);
    this.pending.delete(msg.id);
    if (p.cancelled) {
      this.runner.end(p.jobId, "cancelled", p.cancelledBy ? { cancelledBy: p.cancelledBy } : {});
      p.reject(new JobError("cancelled", `${p.label} was stopped${p.cancelledBy ? ` by ${p.cancelledBy}` : ""}`));
    } else if (msg.type === "result") {
      this.runner.end(p.jobId, "done");
      p.resolve(msg.result);
    } else {
      this.runner.end(p.jobId, "failed", { error: msg.message });
      p.reject(new JobError("failed", msg.message));
    }
  }

  /** Ask the worker something; a job in the runner's list until it answers. */
  request<T = unknown>(method: string, params?: unknown, opts: RequestOptions = {}): Job<T> {
    const id = randomUUID();
    const label = opts.label ?? `${this.spec.name}: ${method}`;
    const what = { kind: this.spec.kind, label, worker: this.spec.name, ...(opts.by ? { by: opts.by } : {}) }, no = this.runner.refused<T>(what);
    if (no) return no;
    const info = this.runner.begin(what, (by) => this.cancelRequest(id, by));
    const done = new Promise<T>((resolve, reject) => {
      const p: Pending = { jobId: info.id, resolve: resolve as (v: unknown) => void, reject, label, method, ...(params !== undefined ? { params } : {}), ...(opts.onProgress ? { onProgress: opts.onProgress } : {}) };
      this.pending.set(id, p);
      if (opts.timeoutMs) {
        p.timer = setTimeout(() => {
          if (!this.pending.has(id)) return;
          this.pending.delete(id);
          const msg = `${label} took longer than ${duration(opts.timeoutMs!)} and was stopped`;
          this.runner.end(info.id, "failed", { error: msg });
          reject(new JobError("timeout", msg));
          if (this.spec.oneAtATime && id !== this.running) this.queue = this.queue.filter((q) => q !== id);
          else this.drop(id);
        }, opts.timeoutMs);
      }
      if (this.spec.oneAtATime) {
        this.queue.push(id);
        this.next();
      } else this.give(id);
    });
    return { id: info.id, done };
  }

  /** Send a request once the worker is up. */
  private give(id: string): void {
    this.start().then(() => {
      const p = this.pending.get(id);
      if (p) this.send({ type: "request", id, method: p.method, ...(p.params !== undefined ? { params: p.params } : {}) });
      else if (this.running === id) (this.running = undefined), this.next(); // cancelled or timed out before the worker was up
    }, (e: Error) => {
      const p = this.pending.get(id);
      if (p) {
        clearTimeout(p.timer);
        this.pending.delete(id);
        this.runner.end(p.jobId, "failed", { error: e.message });
        p.reject(e);
      }
      if (this.running === id) (this.running = undefined), this.next();
    });
  }

  /** `oneAtATime`: the next one waiting, when the worker has none. */
  private next(): void {
    if (this.running !== undefined) return;
    this.running = this.queue.shift();
    if (this.running !== undefined) this.give(this.running);
  }

  /** Tell the worker to drop what it is doing; one deep in its work, which reads nothing until it is done, is ended. */
  private drop(id: string): void {
    this.told = true;
    this.send({ type: "cancel", id });
    if (!this.spec.oneAtATime) return;
    const child = this.child;
    setTimeout(() => {
      if (!child || this.child !== child || (this.running !== undefined && this.running !== id)) return;
      this.endedByStop = true;
      stop(child);
    }, this.spec.cancelGraceMs ?? 2000).unref();
  }

  private cancelRequest(id: string, by?: string): void {
    const p = this.pending.get(id);
    if (!p) return;
    p.cancelled = true;
    if (by) p.cancelledBy = by;
    if (this.state !== "ready" || (this.spec.oneAtATime && id !== this.running)) {
      // Not sent yet: answer now.
      this.queue = this.queue.filter((q) => q !== id);
      clearTimeout(p.timer);
      this.pending.delete(id);
      this.runner.end(p.jobId, "cancelled", by ? { cancelledBy: by } : {});
      p.reject(new JobError("cancelled", `${p.label} was stopped${by ? ` by ${by}` : ""}`));
      return;
    }
    this.told = true;
    this.send({ type: "cancel", id });
    // A worker deep in an engine call may not read stdin until it's done: restart it if it doesn't answer.
    const child = this.child;
    const t = setTimeout(() => {
      if (!this.pending.has(id) || !child || this.child !== child) return;
      this.endedByStop = true;
      stop(child);
    }, this.spec.cancelGraceMs ?? 2000);
    t.unref();
  }

  /** Whether a request is waiting for the worker's answer. */
  get busy(): boolean {
    return this.pending.size > 0;
  }

  /**
   * Stop the worker only if it isn't working on something (batch 41 s3, Qixi Q0055: an idle stop never cuts a build
   * short). True when it's stopped (or wasn't running). It starts again on the next request.
   */
  closeIfIdle(): boolean {
    if (this.pending.size) return false;
    this.close();
    return true;
  }

  /** Stop the worker (pending requests get an error). It starts again on the next request. */
  close(): void {
    if (!this.child) return;
    this.closing = true;
    this.send({ type: "stop" });
    stop(this.child);
  }
}

/** The server's job runner: one per process, which is one Qixi server (D0251). */
export const jobs = new JobRunner();
