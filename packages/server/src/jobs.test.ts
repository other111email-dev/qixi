/**
 * The job runner (D0251, D0252): one-shot programs and long-lived workers; stopping one, a crash and a
 * timeout each come back to the caller as an error, never a hang.
 */
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WORKER_PROTOCOL } from "@zhinu/core";
import { afterAll, describe, expect, it } from "vitest";
import { JobError, JobRunner, PersonWork, workFor } from "./jobs.ts";

const node = process.execPath;
const dir = mkdtempSync(join(tmpdir(), "qixi-jobs-"));

/** A small worker speaking the line protocol: echo, slow (honours cancel), stuck (ignores it), boom (crashes). */
const WORKER = join(dir, "worker.mjs");
writeFileSync(WORKER, `
import { createInterface } from "node:readline";
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
const timers = new Map();
console.log("a library printing something that isn't a message");
send({ type: "ready", protocol: ${JSON.stringify(WORKER_PROTOCOL)}, title: "test engine 1.0", lines: ["engine: test"] });
createInterface({ input: process.stdin }).on("line", (line) => {
  const m = JSON.parse(line);
  if (m.type === "stop") process.exit(0);
  if (m.type === "cancel") {
    const t = timers.get(m.id);
    if (t) { clearInterval(t); timers.delete(m.id); send({ type: "error", id: m.id, message: "cancelled" }); }
    return;
  }
  if (m.method === "echo") send({ type: "result", id: m.id, result: { got: m.params } });
  else if (m.method === "fail") send({ type: "error", id: m.id, message: "no such shape s9" });
  else if (m.method === "slow") {
    let n = 0;
    timers.set(m.id, setInterval(() => { n++; send({ type: "progress", id: m.id, fraction: n / 100, text: "step " + n }); }, 20));
  } else if (m.method === "stuck") { const end = Date.now() + 60000; while (Date.now() < end) {} }
  else if (m.method === "boom") process.kill(process.pid, "SIGKILL");
});
`);

const runners: JobRunner[] = [];
const fresh = () => {
  const r = new JobRunner();
  runners.push(r);
  return r;
};
afterAll(() => {
  for (const r of runners) r.close();
});

const until = async (ok: () => boolean, ms = 5000) => {
  const end = Date.now() + ms;
  while (!ok()) {
    if (Date.now() > end) throw new Error("timed out waiting");
    await new Promise((r) => setTimeout(r, 20));
  }
};

describe("one-shot jobs", () => {
  it("runs a program to the end; a non-zero exit is the caller's to read, not an error", async () => {
    const r = fresh();
    const seen: string[] = [];
    r.onChange(() => seen.push(r.list()[0]?.state ?? ""));
    const job = r.run({ kind: "test", label: "say hi", by: "Ben", command: node, args: ["-e", "console.log('hi'); console.error('warn'); process.exit(3)"] });
    const out = await job.done;
    expect(out).toEqual({ stdout: "hi\n", stderr: "warn\n", code: 3 });
    expect(r.get(job.id)).toMatchObject({ state: "done", label: "say hi", by: "Ben", kind: "test" });
    expect(seen[0]).toBe("running");
    expect(r.running()).toEqual([]);
  });

  it("cancel stops it and the caller gets an error saying who stopped it", async () => {
    const r = fresh();
    const job = r.run({ kind: "test", label: "long run", command: node, args: ["-e", "setInterval(() => {}, 1000)"] });
    await until(() => !!r.get(job.id)?.pid);
    expect(r.cancel(job.id, "Ben")).toBe(true);
    const err = await job.done.catch((e: unknown) => e);
    expect(err).toBeInstanceOf(JobError);
    expect((err as JobError).reason).toBe("cancelled");
    expect((err as JobError).message).toBe("long run was stopped by Ben");
    expect(r.get(job.id)).toMatchObject({ state: "cancelled", cancelledBy: "Ben" });
    expect(r.cancel(job.id)).toBe(false);
  });

  it("what an answer in a room began ends with it, and nothing of anybody else's (Q0572)", async () => {
    const r = fresh(), mine = new PersonWork("Ben", "p-ben"), long = { kind: "test", label: "sweep", command: node, args: ["-e", "setInterval(() => {}, 1000)"] };
    const its = workFor(mine, () => r.run(long)), other = workFor(new PersonWork("Ben", "p-ben"), () => r.run(long));
    await until(() => !!r.get(its.id)?.pid && !!r.get(other.id)?.pid);
    r.endWork(mine, "the end of the answer that began it");
    expect(((await its.done.catch((e: unknown) => e)) as Error).message).toBe("sweep was stopped by the end of the answer that began it");
    expect(r.get(other.id)?.state).toBe("running");
    r.cancel(other.id);
    await other.done.catch(() => undefined);
  });

  it("a timeout and a crash are errors too", async () => {
    const r = fresh();
    const slow = r.run({ kind: "test", label: "slow", command: node, args: ["-e", "setInterval(() => {}, 1000)"], timeoutMs: 200 });
    await expect(slow.done).rejects.toMatchObject({ reason: "timeout", message: "slow took longer than 200 ms and was stopped" });
    // A crash by a signal is POSIX: Windows has no SIGSEGV (batch 40 q6).
    if (process.platform === "win32") return;
    const crash = r.run({ kind: "test", label: "crashy", command: node, args: ["-e", "console.error('segfault here'); process.kill(process.pid, 'SIGSEGV')"] });
    const err = (await crash.done.catch((e: unknown) => e)) as JobError;
    expect(err.reason).toBe("crashed");
    expect(err.message).toMatch(/^crashy crashed \(SIGSEGV\): segfault here/);
    expect(r.get(crash.id)?.state).toBe("failed");
  });

  it("a program that isn't there fails, it doesn't hang", async () => {
    const r = fresh();
    await expect(r.run({ kind: "test", command: join(dir, "no-such-program") }).done).rejects.toMatchObject({ reason: "failed" });
  });
});

describe("workers", () => {
  it("answers requests, reports progress, and says what it is", async () => {
    const r = fresh();
    const w = r.worker({ name: "engine:test", kind: "engine", command: node, args: [WORKER] });
    expect(r.worker({ name: "engine:test", kind: "engine", command: node })).toBe(w);
    await expect(w.request("echo", { a: 1 }, { by: "Ben" }).done).resolves.toEqual({ got: { a: 1 } });
    expect(r.workerInfo()[0]).toMatchObject({ name: "engine:test", state: "ready", title: "test engine 1.0", lines: ["engine: test"] });
    await expect(w.request("fail").done).rejects.toMatchObject({ reason: "failed", message: "no such shape s9" });
    expect(r.list()[0]).toMatchObject({ state: "failed", error: "no such shape s9", worker: "engine:test" });

    const steps: number[] = [];
    const slow = w.request("slow", undefined, { label: "pad sketch-1", onProgress: (p) => steps.push(p.fraction ?? 0) });
    await until(() => steps.length >= 2);
    expect(r.get(slow.id)?.progress?.text).toMatch(/^step \d+$/);
    r.cancel(slow.id, "claude-opus-5-5");
    await expect(slow.done).rejects.toMatchObject({ reason: "cancelled", message: "pad sketch-1 was stopped by claude-opus-5-5" });
    // Still the same worker, still answering.
    await expect(w.request("echo", 2).done).resolves.toEqual({ got: 2 });
  });

  it("a worker that doesn't answer a cancel is restarted; a killed worker fails its requests and starts again", async () => {
    const r = fresh();
    const w = r.worker({ name: "engine:stuck", kind: "engine", command: node, args: [WORKER], cancelGraceMs: 200 });
    await w.request("echo", 1).done;
    const first = w.pid;
    const stuck = w.request("stuck");
    await new Promise((res) => setTimeout(res, 100));
    r.cancel(stuck.id, "Ben");
    await expect(stuck.done).rejects.toMatchObject({ reason: "cancelled" });
    expect(r.workerInfo()[0]!.state).toBe("stopped"); // on purpose: not said to have crashed
    expect(r.workerInfo()[0]!.lastError).toBeUndefined();
    await expect(w.request("echo", 3).done).resolves.toEqual({ got: 3 });
    expect(w.pid).not.toBe(first);

    // Killed from outside while a request waits: the request gets an error naming the signal.
    const slow = w.request("slow");
    await until(() => (r.get(slow.id)?.progress?.fraction ?? 0) > 0);
    process.kill(w.pid!, "SIGKILL");
    const err = (await slow.done.catch((e: unknown) => e)) as JobError;
    expect(err.reason).toBe("crashed");
    // Windows ends a killed process with an exit code, not a signal (batch 40 q6).
    expect(err.message).toMatch(process.platform === "win32" ? /engine:stuck exited/ : /engine:stuck was killed \(SIGKILL\)/);
    expect(r.workerInfo()[0]).toMatchObject({ state: "crashed" });

    // It crashes on its own: same.
    await expect(w.request("boom").done).rejects.toMatchObject({ reason: "crashed" });
    // And comes back for the next request.
    await expect(w.request("echo", 4).done).resolves.toEqual({ got: 4 });
    expect(r.workerInfo()[0]?.state).toBe("ready");
  });

  it("one at a time: stopping one, or one that crashes it, leaves the others waiting, and they go on in a new worker (D0551)", async () => {
    const r = fresh();
    const w = r.worker({ name: "touch", kind: "touchup", command: node, args: [WORKER], cancelGraceMs: 200, oneAtATime: true });
    const stuck = w.request("stuck"), dropped = w.request("echo", "dropped"), next = w.request("echo", "next"), boom = w.request("boom"), last = w.request("echo", "last");
    const [a, b, c] = [expect(stuck.done).rejects.toMatchObject({ reason: "cancelled" }), expect(dropped.done).rejects.toMatchObject({ reason: "cancelled" }), expect(boom.done).rejects.toMatchObject({ reason: "crashed" })];
    await until(() => r.workerInfo()[0]?.state === "ready");
    const first = w.pid;
    // One that waits is stopped at once, and the running one isn't disturbed.
    r.cancel(dropped.id, "Ben");
    await b;
    await new Promise((res) => setTimeout(res, 300));
    expect(w.pid).toBe(first);
    r.cancel(stuck.id, "Ben");
    await a;
    await expect(next.done).resolves.toEqual({ got: "next" });
    await c;
    await expect(last.done).resolves.toEqual({ got: "last" });
    expect(w.pid).not.toBe(first);
    expect(w.busy).toBe(false);

    // One that takes too long is ended too, and the next one goes on.
    const long = w.request("stuck", undefined, { timeoutMs: 300 }), after = w.request("echo", 5);
    await expect(long.done).rejects.toMatchObject({ reason: "timeout" });
    await expect(after.done).resolves.toEqual({ got: 5 });

    // The server stopping ends them all.
    const p = w.request("stuck"), q = w.request("echo", 6), ends = [expect(p.done).rejects.toBeInstanceOf(JobError), expect(q.done).rejects.toBeInstanceOf(JobError)];
    await new Promise((res) => setTimeout(res, 100));
    r.close();
    await Promise.all(ends);
  });

  it("one at a time: a worker that can't start fails each request, it doesn't hang", async () => {
    const r = fresh();
    const w = r.worker({ name: "none", kind: "touchup", command: node, args: [join(dir, "not-there.mjs")], oneAtATime: true });
    const both = [w.request("echo", 1), w.request("echo", 2)];
    for (const j of both) await expect(j.done).rejects.toMatchObject({ reason: "crashed" });
  });

  it("closeIfIdle stops an idle worker but never one that is working (batch 41 s3, Q0055); it starts again on the next request", async () => {
    const r = fresh();
    const w = r.worker({ name: "engine:idle", kind: "engine", command: node, args: [WORKER] });
    expect(w.closeIfIdle()).toBe(true); // never started: nothing to stop
    await expect(w.request("echo", 1).done).resolves.toEqual({ got: 1 });
    const slow = w.request("slow");
    await until(() => w.busy);
    expect(w.closeIfIdle()).toBe(false);
    expect(r.workerInfo()[0]?.state).toBe("ready");
    r.cancel(slow.id);
    await expect(slow.done).rejects.toMatchObject({ reason: "cancelled" });
    expect(w.busy).toBe(false);
    expect(w.closeIfIdle()).toBe(true);
    await until(() => r.workerInfo()[0]?.state === "stopped");
    expect(w.pid).toBeUndefined();
    await expect(w.request("echo", 2).done).resolves.toEqual({ got: 2 });
    expect(r.workerInfo()[0]?.state).toBe("ready");
  });

  it("a worker speaking another protocol is refused", async () => {
    const r = fresh();
    const other = join(dir, "other.mjs");
    writeFileSync(other, `process.stdout.write(JSON.stringify({ type: "ready", protocol: "qixi-worker/99" }) + "\\n"); setInterval(() => {}, 1000);`);
    await expect(r.worker({ name: "other", kind: "engine", command: node, args: [other] }).request("echo").done).rejects.toThrow(/speaks qixi-worker\/99/);
  });
});
