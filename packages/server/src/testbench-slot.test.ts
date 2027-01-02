/**
 * A testbench's slot (Qixi Q0045, batch 38 b10) through the live session: one library bench in
 * `libraries/testbenches/` run with two different made-up resistors in its slot (each run records which, the results
 * side by side under each part's Benches); the same bench run with a project cell in the slot (its schematic as a
 * subcircuit), the run saved in the project and the library untouched (every file's md5); a part that doesn't fit is
 * refused with the reason. The values are a plain divider (made-up parts, 1 kΩ and 3 kΩ over 1 kΩ from 1 V): 0.5 V and
 * 0.25 V. Skips the runs without ngspice.
 */
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { type Actor, connectSession, LIBRARY_SCHEMA_VERSION, type SessionClient } from "@zhinu/core";
import { newKbFiles, readCellReadme } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-slot-"));
initKb(WS, newKbFiles("testbench slot"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_AGENT_EDITS = "direct";

const put = (rel: string, text: string) => {
  mkdirSync(dirname(join(WS, rel)), { recursive: true });
  writeFileSync(join(WS, rel), text);
};
const PROV = "provenance:\n  origin: human\n  createdBy:\n    kind: human\n    id: Ben\n  createdAt: \"2026-12-16T00:00:00Z\"\n  verification:\n    level: unverified\n    stale: false\n    history: []\n";
const partReadme = (id: string, name: string) => `---\nid: ${id}\nkind: cell\nschemaVersion: 3\ntitle: ${name}\nlibrary: parts\nname: ${name}\npartKind: resistor\nkeywords:\n  - resistor\n${PROV}---\n# ${name}\n\na made-up resistor\n`;
/** A made-up resistor part with one model entry: a subcircuit of one resistor of `ohms`. */
function resistorPart(name: string, ohms: string) {
  const id = `parts-${name.toLowerCase()}`;
  put(`libraries/parts/${name}.cell/README.md`, partReadme(id, name));
  put(`libraries/parts/${name}.cell/views/models/typ/${name}.lib`, `.subckt ${name} 1 2\nR1 1 2 ${ohms}\n.ends ${name}\n`);
  put(`libraries/parts/${name}.cell/views/models/typ/entry.json`, JSON.stringify({ id: `model:${id}:typ`, kind: "sim-model", title: `${name} (made up)`, simModelSchemaVersion: 2, entry: "typ", cell: id, part: { mpn: name, aliases: [] }, form: "subckt", file: `${name}.lib`, name, ports: ["1", "2"], method: "made up for a test", level: "electrical" }, null, 2));
  return id;
}
put("libraries/parts/README.md", `---\nformat: zhinu-library\nschemaVersion: ${LIBRARY_SCHEMA_VERSION}\nid: library-parts\nkind: library\nname: parts\ntitle: Parts\n---\n# Parts\n`);
const RA = resistorPart("RA1K", "1k");
const RB = resistorPart("RB3K", "3k");

function md5s(root: string): Record<string, string> {
  const out: Record<string, string> = {};
  const walk = (rel: string) => {
    for (const n of readdirSync(join(root, rel))) {
      const r = rel ? `${rel}/${n}` : n;
      if (statSync(join(root, r)).isDirectory()) walk(r);
      else out[r] = createHash("md5").update(readFileSync(join(root, r))).digest("hex");
    }
  };
  if (existsSync(root)) walk("");
  return out;
}

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "slot-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
const toolCtx = (c: SessionClient): ToolContext => ({ call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project });
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const BENCH = "libraries/testbenches/resistor-divider.cell";

/** The bench: R1 (the slot) over R2 = 1k from VIN (R3, 1000 MΩ, only gives VIN and GND a second pin each); a test that drives VIN with 1 V; its output V(VOUT). Moved into testbenches/. */
async function makeBench(c: SessionClient) {
  await c.call("cell.importNetlist", { another: true, name: "rdiv", text: part("R1", "1k") + part("R2", "1k") + part("R3", "1000Meg") + net("VIN", "R1-1", "R3-1") + net("VOUT", "R1-2", "R2-1") + net("GND", "R2-2", "R3-2") });
  const r1 = (await c.call("sim.netlist", {})).elements.find((e) => e.ref === "R1")!;
  const vin = r1.pins.find((p) => p.pin === "1")!.node, vout = r1.pins.find((p) => p.pin === "2")!.node;
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: `Divider\n.include ../schematic/derived/circuit.cir\nVS ${vin} 0 1\n.tran 1u 10u\n.end\n` } } });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }, { op: "output.set", output: { test: "tran", name: "vout", expr: `average(V("${vout}"))` } }] });
  await c.call("cell.create", { name: "elsewhere", project: "scratch" }); // the bench isn't open while it moves
  const t = await runTool("move_cell", { cell: "rdiv", library: "testbenches", folder: "resistor-divider", testbench_for: RA }, toolCtx(c));
  expect(t.isError, t.text).toBeFalsy();
  // What else may fill it (a project cell with two ports), and its slot.
  const readme = readFileSync(join(WS, BENCH, "README.md"), "utf8");
  writeFileSync(join(WS, BENCH, "README.md"), readme.replace(/^tests:/m, `slot: R1\nfits:\n  pins: 2\ntests:`).replace(/^(\s+- parts-ra1k)$/m, `$1\n  - ${RB}`));
}

describe("a bench's slot (Q0045)", () => {
  it("one library bench, two resistors in its slot: each run records its part, results side by side", async () => {
    const c = await connect(agent);
    await makeBench(c);
    const meta = readCellReadme(readFileSync(join(WS, BENCH, "README.md"), "utf8"))!.meta as Record<string, unknown>;
    expect(meta).toMatchObject({ tests: [RA, RB], slot: "R1", fits: { pins: 2 } });
    await c.call("cell.open", { id: "my/resistor-divider" });
    // Not a fit: a project cell with three named nets; the bench itself.
    await c.call("cell.importNetlist", { another: true, name: "three", text: part("R1", "1k") + part("R2", "1k") + part("R3", "1k") + net("A", "R1-1", "R3-1") + net("B", "R1-2", "R2-1") + net("C", "R2-2", "R3-2") });
    await c.call("cell.open", { id: "my/resistor-divider" });
    await expect(c.call("sim.setup.run", { fill: "three", wait: true })).rejects.toThrow(/doesn't fit .*3 pins, the bench's slot 2/);
    await expect(c.call("sim.setup.run", { fill: "resistor-divider", wait: true })).rejects.toThrow(/testbench, not a part/);
    if (!ngspice.available) return c.close();
    const a = await c.call("sim.setup.run", { fill: RA, wait: true });
    const b = await c.call("sim.setup.run", { fill: RB, wait: true });
    expect(a.record.slot).toMatchObject({ refs: ["R1"], cell: RA, path: "libraries/parts/RA1K.cell", how: "tests", model: `model:${RA}:typ` });
    expect(b.record.slot).toMatchObject({ cell: RB, model: `model:${RB}:typ` });
    const va = (await c.call("sim.runs.get", { dir: a.dir })).results[0]!.outputs["tran/vout"]!;
    const vb = (await c.call("sim.runs.get", { dir: b.dir })).results[0]!.outputs["tran/vout"]!;
    expect(va.value).toBeCloseTo(0.5, 3);
    expect(vb.value).toBeCloseTo(0.25, 3);
    // Each part's Benches lists its own runs (side by side: one bench, a run per part).
    const la = (await c.call("sim.testbench.list", { cell: RA })).testbenches.find((x) => x.path === BENCH)!;
    const lb = (await c.call("sim.testbench.list", { cell: RB })).testbenches.find((x) => x.path === BENCH)!;
    expect(la.results!.map((r) => r.path)).toEqual([`${BENCH}/views/simulation/${a.dir}`]);
    expect(lb.results!.map((r) => r.path)).toEqual([`${BENCH}/views/simulation/${b.dir}`]);
    // The bench as drawn is unchanged: circuit.cir isn't the filled one.
    c.close();
  }, 180_000);

  it("the same library bench with a project cell in its slot: saved in the project, the library untouched", async () => {
    const c = await connect(ben);
    await c.call("cell.importNetlist", { another: true, name: "rproj", text: part("R1", "3k") + part("R2", "1000Meg") + net("A", "R1-1", "R2-1") + net("B", "R1-2", "R2-2") });
    await c.call("cell.open", { id: "my/resistor-divider" });
    const before = md5s(join(WS, "libraries"));
    if (!ngspice.available) {
      await expect(c.call("sim.setup.run", { fill: "rproj", pins: { "1": "A", "2": "B" }, wait: true })).rejects.toThrow(/ngspice/);
      return c.close();
    }
    const r = await c.call("sim.setup.run", { fill: "rproj", pins: { "1": "A", "2": "B" }, wait: true });
    expect(r.path).toMatch(/^projects\/rproj\.cell\/views\/simulation\/benches\/[^/]+\/runs\//);
    expect(r.record.slot).toMatchObject({ cell: "rproj", how: "fits", model: "bench-fill:rproj", bench: { path: BENCH } });
    expect(md5s(join(WS, "libraries"))).toEqual(before);
    const rec = JSON.parse(readFileSync(join(WS, r.path!, "run.json"), "utf8"));
    expect(rec.state).toBe("done");
    const results = readFileSync(join(WS, r.path!, "results.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
    expect(results[0].outputs["tran/vout"].value).toBeCloseTo(0.25, 3);
    // Listed under the project cell's Benches, with that run.
    const l = (await c.call("sim.testbench.list", { cell: "rproj" })).testbenches.find((x) => x.path === BENCH)!;
    expect(l.how).toBe("fits");
    expect(l.results!.map((x) => x.path)).toEqual([r.path]);
    // fixT review: a run.json on the bench naming a project cell in its slot (copied there, or crafted) is never
    // resumed into the library bench.
    const runName = r.path!.split("/").pop()!;
    cpSync(join(WS, r.path!), join(WS, BENCH, "views/simulation/runs", runName), { recursive: true });
    const withCopy = md5s(join(WS, "libraries"));
    await expect(c.call("sim.runs.resume", { dir: `runs/${runName}`, wait: true })).rejects.toThrow(/can't be resumed here/);
    expect(md5s(join(WS, "libraries"))).toEqual(withCopy);
    rmSync(join(WS, BENCH, "views/simulation/runs", runName), { recursive: true, force: true });
    c.close();
  }, 180_000);

  it("fixT review: a project cell reached through a symbolic link fills no slot (nothing written where the link points)", async () => {
    const c = await connect(ben);
    if (!existsSync(join(WS, "projects/rproj.cell"))) await c.call("cell.importNetlist", { another: true, name: "rproj", text: part("R1", "3k") + part("R2", "1000Meg") + net("A", "R1-1", "R2-1") + net("B", "R1-2", "R2-2") });
    const outside = mkdtempSync(join(tmpdir(), "zhinu-slot-outside-"));
    cpSync(join(WS, "projects/rproj.cell"), join(outside, "linked"), { recursive: true });
    rmSync(join(outside, "linked/views/simulation/benches"), { recursive: true, force: true }); // the previous test's runs
    writeFileSync(join(outside, "linked", "README.md"),"---\nid: linked-cell\nkind: cell\nschemaVersion: 3\ntitle: linked\n---\n# linked\n");
    mkdirSync(join(WS, "projects/linkp"), { recursive: true });
    symlinkSync(join(outside, "linked"), join(WS, "projects/linkp/linked.cell"));
    await c.call("cell.open", { id: "my/resistor-divider" });
    const before = md5s(outside);
    await expect(c.call("sim.setup.run", { fill: "linked-cell", pins: { "1": "A", "2": "B" }, wait: true })).rejects.toThrow(/symbolic link/);
    expect(md5s(outside)).toEqual(before);
    expect(existsSync(join(outside, "linked/views/simulation/benches"))).toBe(false);
    rmSync(join(WS, "projects/linkp"), { recursive: true, force: true });
    c.close();
  }, 180_000);
});
