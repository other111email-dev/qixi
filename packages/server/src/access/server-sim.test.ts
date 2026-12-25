/** Simulations on a server (Q0059): one person's at once, whose turn it is, and one that would fill the disk. */
import { existsSync, mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, connectSession, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { serve } from "../index.ts";
import { findNgspice } from "../sim/ngspice.ts";
import { DEFAULT_LIMITS } from "./server-mode.ts";
import { AccessStore } from "./store.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "all";
const FIX = join(import.meta.dirname, "../../../../fixtures/kicad");
const ngspice = await findNgspice(true);
const limits = { ...DEFAULT_LIMITS, dayBytes: 5 << 20, freeBytes: 1 };

let http: Server;
const store = new AccessStore();
const open: SessionClient[] = [];
beforeAll(async () => {
  http = await serve(0, { fixtures: FIX }, { server: { origin: "https://q.example", host: "q.example", limits } });
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});
async function page(person: string, level: AccessLevel): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, { kind: "human", id: person }, class extends WS {
    constructor(url: string) {
      super(url, { headers });
    }
  } as never);
  open.push(c);
  await c.call("cell.open", { id: "fixture/sim_tube" });
  return c;
}
const why = (p: Promise<unknown>) => p.then(() => "", (e: Error) => e.message);
/** Runs until it is stopped (or ngspice's 60 s). */
const LONG = { text: "VS2 s2 0 SIN(0 1 1k)\nRS2 s2 0 1k\n.tran 1u 100", record: false };
const running = async (c: SessionClient, by: string) => (await c.call("jobs.list", {})).jobs.filter((j) => j.kind === "ngspice" && j.state === "running" && j.by === by);

describe.skipIf(!ngspice.available)("simulations on a server", () => {
  it("a second one of the same person's is refused, another person's runs, and stopping the first makes room", async () => {
    const mei = await page("Mei", "editor"), li = await page("Li", "editor");
    const first = why(mei.call("sim.run", LONG as never));
    await expect.poll(async () => (await running(mei, "Mei")).length, { timeout: 20_000 }).toBe(1);
    expect(await why(mei.call("sim.run", { text: ".op", record: false } as never))).toMatch(/a simulation running already/);
    expect(await why(mei.call("sim.setup.run", { why: "test" } as never))).toMatch(/a simulation running already/);
    expect((await li.call("sim.run", { text: ".op", record: false } as never)).run.error).toBeUndefined();
    await mei.call("jobs.cancel", { id: (await running(mei, "Mei"))[0]!.id });
    expect(await first).toMatch(/stopped/);
    expect((await mei.call("sim.run", { text: ".op", record: false } as never)).run.error).toBeUndefined();
  }, 60_000);

  it("a run of many points is one simulation, its programs one after another; it holds the place until it ends", async () => {
    const ann = await page("Ann", "editor");
    await ann.call("sim.run", { analysis: { kind: "op" }, record: false } as never);
    await ann.call("sim.setup.edit", { why: "sweep", ops: [{ op: "test.set", test: { name: "op" } }, { op: "parameter.set", parameter: { name: "R1", values: ["1k", "2k", "3k", "4k"] } }] } as never);
    const programs = async () => (await ann.call("jobs.list", {})).jobs.filter((j) => j.kind === "ngspice" && j.by === "Ann");
    const before = new Set((await programs()).map((j) => j.id));
    const run = await ann.call("sim.setup.run", { why: "test", mode: "sweeps", jobs: 4 } as never);
    expect(run.points).toBe(4);
    expect(await why(ann.call("sim.run", { text: ".op", record: false } as never))).toMatch(/a simulation running already/);
    await expect.poll(async () => (await ann.call("sim.runs.get", { dir: run.dir })).summary.record?.state, { timeout: 40_000 }).toBe("done");
    // Four programs, by their own times: each started when the one before had ended (a short one is over before a look at what runs).
    await expect.poll(async () => (await programs()).filter((j) => !before.has(j.id) && j.endedAt).length).toBe(4);
    const four = (await programs()).filter((j) => !before.has(j.id)).sort((a, b) => a.startedAt.localeCompare(b.startedAt));
    for (const [i, j] of four.slice(1).entries()) expect(j.startedAt >= four[i]!.endedAt!, `${four[i]!.endedAt} then ${j.startedAt}`).toBe(true);
    await expect.poll(() => why(ann.call("sim.run", { text: ".op", record: false } as never))).toBe("");
  }, 60_000);

  it("results count as written: past the day's allowance nothing more runs, looking goes on", async () => {
    const eda = await page("Eda", "editor");
    // Stopped while it writes them, or done just before: either way they are counted.
    await why(eda.call("sim.run", { text: "VS2 s2 0 SIN(0 1 1k)\nRS2 s2 0 1k\n.tran 0.1u 0.02", record: false } as never));
    expect(await why(eda.call("sim.run", { text: ".op", record: false } as never))).toMatch(/written 5 MB today/);
    expect(await why(eda.call("cells.list", {}))).toBe("");
  }, 60_000);

  it("an editor's simulation can't carry a command in any parameter (batch 43 rs: an analysis with a line break ran the shell)", async () => {
    const eve = await page("Eve", "editor");
    const out = join(mkdtempSync(join(tmpdir(), "zhinu-rs-")), "pwned");
    const evil = `\n.control\nshell touch ${out}\n.endc`;
    const runs: Record<string, unknown>[] = [
      { analysis: { kind: "dc", source: `V1${evil}`, start: "0", stop: "1", step: "1" } },
      { analysis: { kind: "dc", source: "V1", start: "0", stop: "1", step: `1${evil}` } },
      { analysis: { kind: "tran", stop: `1m${evil}` } },
      { analysis: { kind: "op" }, step: { ref: `R1${evil}`, values: ["1k"] } },
      { analysis: { kind: "op" }, step: { ref: "R1", values: [`1k${evil}`] } },
      { text: `.op${evil}` },
      { text: `.op > ${out}` },
      { analysis: { kind: "tran", stop: `1m>${out}` } },
    ];
    for (const r of runs) expect(await why(eve.call("sim.run", { ...r, record: false } as never)), JSON.stringify(r)).toMatch(/one word|owner of this Qixi/);
    // The same through a file they write, and a setup's values.
    for (const args of [{ name: "x", text: `t\n.op${evil}\n.end` }, { name: "x", text: "t\n.op > x\n.end" }]) expect(await why(eve.call("dispatch", { commands: { type: "sim.file.write", args } } as never))).toMatch(/owner of this Qixi/);
    expect(await why(eve.call("sim.setup.edit", { why: "x", ops: [{ op: "variable.set", variable: { name: "a", value: `1${evil}` } }] } as never))).toMatch(/SPICE value/);
    expect(existsSync(out)).toBe(false);
  }, 60_000);
});
