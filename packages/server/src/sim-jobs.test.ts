/**
 * ngspice on the job runner (D0251, D0098): a running simulation is a job; stopping it or ngspice crashing
 * comes back to the caller as an error and the session keeps going. Both paths: a stand-in `ngspice`
 * program (no ngspice needed), and the real shared library when it's installed.
 */
import { chmodSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type JobInfo } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "qixi-simjobs-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "qixi-simjobs-cfg-"));
process.env.ZHINU_FEATURES = "session-map";

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "claude-opus-5-5", model: "claude-opus-5-5", provider: "test", onBehalfOf: "Ben" };

// The real ngspice library, looked for before the stand-in program is put on ZHINU_NGSPICE.
process.env.ZHINU_NGSPICE = "none";
const library = await findNgspice(true);

/** A stand-in ngspice program: --version answers; a run hangs or crashes, as FAKE_NGSPICE says. */
const bin = mkdtempSync(join(tmpdir(), "qixi-fake-ngspice-"));
const FAKE = join(bin, "ngspice");
writeFileSync(FAKE, `#!/bin/sh
if [ "$1" = "--version" ]; then echo "ngspice-43 : Circuit level simulation program"; exit 0; fi
case "$(cat "${bin}/mode")" in
  crash) echo "doAnalyses: about to fail" >&2; kill -SEGV $$ ;;
  *) exec sleep 60 ;;
esac
`);
chmodSync(FAKE, 0o755);
const mode = (m: "hang" | "crash") => writeFileSync(join(bin, "mode"), m);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

/** The ngspice job started since `since` (an ISO time), once it runs. */
async function runningJob(c: Awaited<ReturnType<typeof connectSession>>, since: string): Promise<JobInfo> {
  const end = Date.now() + 15_000;
  for (;;) {
    const { jobs } = await c.call("jobs.list", {});
    const j = jobs.find((x) => x.kind === "ngspice" && x.state === "running" && x.startedAt >= since);
    if (j) return j;
    if (Date.now() > end) throw new Error("no running ngspice job");
    await new Promise((r) => setTimeout(r, 50));
  }
}

// The stand-in is a #!/bin/sh script, which Windows can't start (batch 40 q6).
describe.skipIf(process.platform === "win32")("the ngspice program on the job runner (a stand-in program)", () => {
  beforeAll(async () => {
    process.env.ZHINU_NGSPICE = FAKE;
    expect((await findNgspice(true)).via).toBe("program");
  });

  it("a running simulation is a job; an agent stopping it errors the caller and the session goes on", async () => {
    mode("hang");
    const c = await connectSession(url, ben, WebSocket as never);
    const a = await connectSession(url, agent, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_tube" });
    const events: JobInfo[][] = [];
    c.on("jobs", (e) => events.push(e.jobs));
    const before = (await c.call("sim.files", {})).runs.length;
    const t0 = new Date().toISOString();
    const run = c.call("sim.run", { analysis: { kind: "op" } }).then(() => undefined, (e: Error) => e);

    const job = await runningJob(a, t0);
    expect(job).toMatchObject({ kind: "ngspice", label: "simulate op", by: "Ben", state: "running" });
    // The session map shows it as a box while it runs.
    const map = await c.call("session.map", {});
    expect(map.nodes.find((n) => n.id === `job:${job.id}`)).toMatchObject({ title: "simulate op", status: "running", column: "outputs" });

    // The jobs event is sent at most every 200 ms (session.ts): wait for the one that shows it running before
    // stopping it, or a quick cancel beats the first broadcast (seen in batch 38 b1's standalone run).
    for (const end = Date.now() + 5_000; !events.some((list) => list.some((j) => j.id === job.id && j.state === "running")) && Date.now() < end; ) await new Promise((r) => setTimeout(r, 25));
    const res = await a.call("jobs.cancel", { id: job.id });
    expect(res.cancelled).toBe(true);
    const err = await run;
    expect(err?.message).toMatch(/The simulation was stopped: simulate op was stopped by claude-opus-5-5/);
    // Still up: the same connection reads and runs things.
    expect((await c.call("jobs.list", {})).jobs.find((j) => j.id === job.id)).toMatchObject({ state: "cancelled", cancelledBy: "claude-opus-5-5" });
    expect((await c.call("session.map", {})).nodes.some((n) => n.id === `job:${job.id}`)).toBe(false);
    expect(events.some((list) => list.some((j) => j.id === job.id && j.state === "running"))).toBe(true);
    // No run was recorded for the stopped one.
    expect((await c.call("sim.files", {})).runs.length).toBe(before);
    // Cancelling it again says it had ended.
    expect((await a.call("jobs.cancel", { id: job.id })).cancelled).toBe(false);
    c.close();
    a.close();
  });

  it("ngspice crashing comes back as the run's error, not a hang", async () => {
    mode("crash");
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_tube" });
    const r = await c.call("sim.run", { analysis: { kind: "op" } });
    expect(r.run.error).toMatch(/simulate op crashed \(SIGSEGV\)/);
    c.close();
  });
});

describe.skipIf(!library.available)("the ngspice shared library on the job runner", () => {
  beforeAll(async () => {
    process.env.ZHINU_NGSPICE = "none";
    expect((await findNgspice(true)).via).toBe("shared library");
  });

  it("a long transient is stopped and the next run in the same session works", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.open", { id: "fixture/sim_tube" });
    // Long enough to still be running when it's stopped (a tiny step over a long time).
    const t0 = new Date().toISOString();
    const run = c.call("sim.run", { text: ".tran 1n 100m" }).then(() => undefined, (e: Error) => e);
    const job = await runningJob(c, t0);
    await c.call("jobs.cancel", { id: job.id });
    expect((await run)?.message).toMatch(/was stopped by Ben/);
    const op = await c.call("sim.run", { analysis: { kind: "op" } });
    expect(op.run.error, op.log).toBeUndefined();
    c.close();
  });
});
