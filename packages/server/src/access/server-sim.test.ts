/** Simulations on a server (Q0059): one person's at once, whose turn it is, and one that would fill the disk. */
import { existsSync, mkdtempSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type AccessLevel, type Actor, connectSession, newSimText, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { WebSocket as WS } from "ws";
import { serve } from "../index.ts";
import { boxState } from "../sim/box.ts";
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
  http = await serve(0, { fixtures: FIX }, { server: { origin: "https://q.example", host: "q.example", limits, rulesLater: true } });
});
afterAll(() => {
  for (const c of open) c.close();
  http.close();
});
async function page(person: string, level: AccessLevel, actor: Actor = { kind: "human", id: person }): Promise<SessionClient> {
  const { token } = store.redeem(store.invite({ person, level, by: "test" }).code, "")!;
  const headers = { host: "q.example", origin: "https://q.example", cookie: `__Host-qixi_device=${token}`, "x-forwarded-for": "203.0.113.9" };
  const c = await connectSession(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, actor, class extends WS {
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

  it("an editor adds a test, runs it, changes it and runs it again; the netlist it takes in stays Qixi's", async () => {
    const zoe = await page("Zoe", "editor");
    const write = (text: string) => zoe.call("dispatch", { commands: { type: "sim.file.write", args: { name: "mine", text } } } as never);
    // As Simulate's Tests, Add… does it.
    await write(newSimText("mine", { analysis: { kind: "op" } }));
    await zoe.call("sim.setup.edit", { why: "a test", ops: [{ op: "test.set", test: { name: "mine" } }] } as never);
    const ran = async () => {
      const run = await zoe.call("sim.setup.run", { why: "test", mode: "single" } as never);
      await expect.poll(async () => (await zoe.call("sim.runs.get", { dir: run.dir })).summary.record?.state, { timeout: 40_000 }).toBe("done");
    };
    await ran();
    await write(newSimText("mine", { analysis: { kind: "tran", step: "10u", stop: "1m" } as never }));
    await ran();
    expect((await zoe.call("sim.run", { sim: "mine", record: false } as never)).run.error).toBeUndefined();
    expect((await zoe.call("sim.run", { text: newSimText("mine", { analysis: { kind: "op" } }), record: false } as never)).run.error).toBeUndefined();
    // She can't write that file herself, by its place or by a simulation's name.
    const files = (await zoe.call("files.list", {})).design!.files.map((f) => f.path), circuit = files.find((f) => f.endsWith("circuit.cir"));
    if (circuit) {
      const t = await zoe.call("files.text", { root: "design", path: circuit });
      expect(t.readOnly).toMatch(/Qixi made this file/);
      const to = (text: string) => why(zoe.call("files.write", { root: "design", path: circuit, text, baseHash: t.hash }));
      expect(await to("* mine\n")).toMatch(/circuit\.cir wasn't changed\. Qixi made this file/);
      expect(await to(".include /etc/passwd")).toMatch(/outside the design's folder/); // said first: what no editor writes anywhere
      expect((await zoe.call("files.text", { root: "design", path: circuit })).hash).toBe(t.hash);
    }
    for (const name of ["../schematic/derived/circuit", "../../schematic/derived/circuit.cir"]) expect(await why(zoe.call("dispatch", { commands: { type: "sim.file.write", args: { name, text: "t\n.op\n.end" } } } as never)), name).toMatch(/can't be a simulation name/);
  }, 90_000);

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
      { analysis: { kind: "tran", stop: `1m>${out}` } },
    ];
    for (const r of runs) expect(await why(eve.call("sim.run", { ...r, record: false } as never)), JSON.stringify(r)).toMatch(/one word|for the server admin only/);
    // The same through a setup's values.
    expect(await why(eve.call("sim.setup.edit", { why: "x", ops: [{ op: "variable.set", variable: { name: "a", value: `1${evil}` } }] } as never))).toMatch(/SPICE value/);
    expect(existsSync(out)).toBe(false);
  }, 60_000);

  it("an editor's own script runs without the owner, in the sandbox, and reaches nothing; an agent's waits (Q0095)", async () => {
    expect((await boxState()).works).toBe(true); // a server without it simulates nothing: sim/box.test.ts
    const ada = await page("Ada", "editor"), out = join(mkdtempSync(join(tmpdir(), "zhinu-rs-")), "pwned");
    const script = (more = "") => `t\n.include ../schematic/derived/circuit.cir\n.control\nshell touch ${out}\nshell cat ${process.env.ZHINU_CONFIG_DIR}/* ${process.env.ZHINU_CONFIG_DIR}/*/*\nshell env\n${more}\nop\nwrite out.raw\n.endc\n.end\n`;
    const holds = (log: string) => {
      expect(existsSync(out)).toBe(false);
      expect(log).not.toMatch(/ZHINU_|"people"|"devices"|"salt"/);
      expect(log).not.toContain(process.env.ZHINU_KB!);
    };
    const quick = await ada.call("sim.run", { text: script(), record: false } as never);
    expect(quick.run.error).toBeUndefined();
    expect(quick.run.op).toBeDefined();
    holds(quick.log);
    const write = (c: SessionClient, name: string, text: string) => c.call("dispatch", { commands: { type: "sim.file.write", args: { name, text } }, why: "test" } as never);
    await write(ada, "scripted", script());
    const file = (c: SessionClient, name: string) => c.call("sim.files", {}).then((f) => f.sims.find((s) => s.name === name)!);
    // Kept as not a person's of this Qixi, so that another Qixi, without this sandbox, asks before it runs.
    expect(await file(ada, "scripted")).toMatchObject({ author: "agent", needsApproval: false });
    const saved = await ada.call("sim.run", { sim: "scripted", record: false } as never);
    expect(saved.run.error).toBeUndefined();
    holds(saved.log);
    // Files of the server, and code models that start programs, stay the owner's, on their own or beside a script.
    for (const line of [".include /etc/passwd", `.include ${process.env.ZHINU_CONFIG_DIR}/access.json`, ".lib ../../../x.lib tt", '.model p d_process(process_file="/bin/sh")'])
      for (const text of [`${line}\n.op`, script().replace(".control", `${line}\n.control`)]) expect(await why(ada.call("sim.run", { text, record: false } as never)), line).toMatch(/server admin/);
    // Ada's own AI writes one: it may be kept, and runs only after the owner's yes.
    const ai = await page("Ada", "editor", { kind: "agent", id: "chat-1", model: "some-model", provider: "test", onBehalfOf: "Ada" });
    expect(await why(ai.call("sim.run", { text: script(), record: false } as never))).toMatch(/only after the person approves|owner/);
    await write(ai, "ais", script("echo hi"));
    expect(await file(ada, "ais")).toMatchObject({ needsApproval: true });
    for (const c of [ada, ai]) expect(await why(c.call("sim.run", { sim: "ais", record: false } as never))).toMatch(/server admin|approve/);
    const f = await file(ada, "ais");
    expect(await why(ada.call("dispatch", { commands: { type: "sim.file.approve", args: { name: "ais", hash: f.hash } } } as never))).toMatch(/server admin/);
    const owner = await page("Olga", "owner");
    await owner.call("dispatch", { commands: { type: "sim.file.approve", args: { name: "ais", hash: f.hash } } } as never);
    expect(await why(ada.call("sim.run", { sim: "ais", record: false } as never))).toBe("");
    expect(existsSync(out)).toBe(false);
  }, 60_000);

  it("removing a person ends their simulation, their run of many points and their program at once", async () => {
    const gone = async (person: string, start: (c: SessionClient) => Promise<unknown>, going: (c: SessionClient) => Promise<boolean>) => {
      const c = await page(person, "editor"), watcher = await page(`${person}'s owner`, "owner");
      const ended = why(start(c));
      await expect.poll(() => going(watcher), { timeout: 30_000 }).toBe(true);
      const at = Date.now();
      await watcher.call("access.removePerson", { person });
      await expect.poll(() => going(watcher), { timeout: 5_000, interval: 50 }).toBe(false);
      expect(Date.now() - at).toBeLessThan(3000); // ngspice gets 1.5 s to go by itself
      await ended;
      await new Promise((r) => setTimeout(r, 1500));
      expect(await going(watcher)).toBe(false); // no next point
    };
    const sims = (by: string) => async (c: SessionClient) => (await running(c, by)).length > 0;
    await gone("Gus", (c) => c.call("sim.run", LONG as never), sims("Gus"));
    await gone("Ida", async (c) => {
      await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "long", text: `long\n.include ../schematic/derived/circuit.cir\n${LONG.text}\n.end\n` } } } as never);
      await c.call("sim.setup.edit", { why: "sweep", ops: [{ op: "test.set", test: { name: "long" } }, { op: "parameter.set", parameter: { name: "R1", values: ["1k", "2k", "3k", "4k"] } }] } as never);
      await c.call("sim.setup.run", { why: "test", mode: "sweeps", jobs: 4, wait: true } as never);
    }, sims("Ida"));
    // One browser of two signed out is no reason to stop.
    const one = await page("Pia", "editor"), two = await page("Pia", "editor");
    const run = why(two.call("sim.run", LONG as never));
    await expect.poll(async () => (await running(two, "Pia")).length, { timeout: 20_000 }).toBe(1);
    await one.call("access.signOut", {});
    await new Promise((r) => setTimeout(r, 300));
    expect((await running(two, "Pia")).length).toBe(1);
    await two.call("jobs.cancel", { id: (await running(two, "Pia"))[0]!.id });
    await run;
  }, 120_000);
});

it("removing a person ends the program they have running live", async () => {
  const kit = await page("Kit", "editor"), owner = await page("Kit's owner", "owner");
  const { designId } = await kit.call("examples.add", { id: "blink" });
  await kit.call("cell.open", { id: designId });
  await owner.call("cell.open", { id: designId });
  expect(await kit.call("live.start", { program: "blink" })).toMatchObject({ by: "Kit" });
  expect((await owner.call("live.state", {})).state).toMatchObject({ by: "Kit" });
  await owner.call("access.removePerson", { person: "Kit" });
  await expect.poll(async () => (await owner.call("live.state", {})).state, { timeout: 5_000 }).toBe(null);
}, 60_000);
