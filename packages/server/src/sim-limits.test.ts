/**
 * The limit watcher (D0599) through the live session: a resistor of a library whose datasheet record (made up) says 3 V
 * and 0.1 W, in the divider. Nothing is set up: every way a run starts compares, stops at the first limit, says what it
 * left out; going on gives the same verdict and the whole run.
 */
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, connectSession, parseRun, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
import { placeOf } from "./workspace.ts";

const KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = KB;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core"; // simulation is core, and so is this (D0127)
const ngspice = await findNgspice(true);
const ben: Actor = { kind: "human", id: "Ben" };

const by = { kind: "agent", id: "test", at: "2027-01-01T00:00:00.000Z" };
const RECORD = (version: number) => [
  { kind: "datasheet", schemaVersion: version, id: "datasheet:TR-3V", part: { mpn: "TR-3V", manufacturer: "made up" }, aliases: [], packages: [], partClass: "resistor", sources: [{ id: "s1", name: "t.pdf", hash: "0" }], title: "TR-3V", provenance: { origin: "ai", by: "test", date: "2027-01-01", verification: { level: "unverified" } } },
  ...["1", "2"].map((n) => ({ kind: "claim", id: `p${n}`, by, from: { page: 1, source: "s1" }, quantity: "pin", pin: { name: n, numbers: { "0603": n }, type: "passive" } })),
  { kind: "claim", id: "vmax", by, from: { page: 2, source: "s1", table: "Absolute maximum ratings" }, quantity: "max_voltage", max: "3", unit: "V" },
  { kind: "claim", id: "pmax", by, from: { page: 2, source: "s1", table: "Absolute maximum ratings" }, quantity: "max_power", max: "0.1", unit: "W" },
  { kind: "claim", id: "tj", by, from: { page: 2, source: "s1", table: "Absolute maximum ratings" }, quantity: "junction_temperature", max: "150", unit: "degC" },
].map((x) => JSON.stringify(x)).join("\n") + "\n";
const cell = join(KB, "libraries/parts/tr-3v.cell"), file = join(cell, "views/datasheet/datasheet.jsonl");

let url = "", close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(import.meta.dirname, "../../../fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
  mkdirSync(join(cell, "views/datasheet"), { recursive: true });
  writeFileSync(join(cell, "README.md"), "---\nid: parts-tr-3v\nkind: cell\nschemaVersion: 3\ntitle: TR-3V\nlibrary: parts\nname: TR-3V\nsourcing:\n  mpn: TR-3V\n---\nA made-up resistor.\n");
  writeFileSync(file, RECORD(4));
});
afterAll(() => close());

async function divider(): Promise<SessionClient> {
  const c = await connectSession(url, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_divider" });
  const p = (await c.call("state.get", {}))!.project;
  const r2 = Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R2")!;
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r2.uuid, name: "MPN", value: "TR-3V" } } });
  return c;
}

describe.skipIf(!ngspice.available)("every run is compared with the datasheet records", () => {
  it("a sweep stops at the first limit; going on keeps it all and says the same; run.json and out.raw agree", async () => {
    const c = await divider();
    const sweep = { kind: "dc", source: "V1", start: "0", stop: "10", step: "0.1" } as const;
    const stop = await c.call("sim.run", { analysis: sweep }), on = await c.call("sim.run", { analysis: sweep, limits: "goOn" });
    const f = stop.run.limits!.findings[0]!;
    expect(f).toMatchObject({ ref: "R2", part: "TR-3V", what: "voltage across it", limit: 3, page: 2, sure: "passed", side: "over" });
    expect(on.run.limits!.findings).toEqual(stop.run.limits!.findings);
    expect(stop.run.limits!.checked).toEqual([{ ref: "R2", part: "TR-3V", limits: 2 }]);
    expect(stop.run.limits!.notChecked.map((x) => x.ref)).toContain("R1");
    expect(stop.run.limits!.notSimulated).toEqual(["temperature"]);
    const last = (r: typeof stop) => r.run.plots[0]!.x.values.at(-1)!;
    expect(last(on)).toBeCloseTo(10, 6);
    expect(last(stop)).toBeLessThan(f.from! + 0.11);
    const dir = (await c.call("sim.files", {})).dir!, folder = placeOf(dir, stop.run.dir!);
    expect(parseRun(readFileSync(join(folder, "out.raw")), [])[0]!.vectors[0]!.real.at(-1)).toBeCloseTo(last(stop), 9);
    expect(JSON.parse(readFileSync(join(folder, "../../../run.json"), "utf8"))).toMatchObject({ limitMode: "stop", limits: { limitsSchemaVersion: 1, findings: [{ ref: "R2" }] } });
    c.close();
  });

  it("the agent's tools say it without being asked, and run past it when told", async () => {
    const c = await divider();
    const ctx = { call: ((m: never, p: never) => c.call(m, p)) as never, project: async () => (await c.call("state.get", {}))?.project, netlist: async () => undefined } as unknown as ToolContext;
    const text = (await runTool("sim_run_deck", { lines: ".dc V1 0 10 0.1" }, ctx)).text;
    expect(text).toMatch(/Past a datasheet limit: R2/);
    expect(text).toMatch(/R2 \(TR-3V\) may be damaged: voltage across it reached .* over its limit of 3 V \(datasheet p2\)/);
    expect(text).toMatch(/The results stop at the first limit passed/);
    expect(text).toMatch(/Not checked:\n.*R1/);
    const past = (await runTool("sim_run_deck", { lines: ".dc V1 0 10 0.1", past_limits: true }, ctx)).text;
    expect(past).toMatch(/Past a datasheet limit: R2/);
    expect(past).not.toMatch(/The results stop/);
    c.close();
  });

  it("the setup's run: a stopped point's outputs have no value, going on gives them", async () => {
    const c = await divider();
    await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "lim", text: "Limits\n.include ../schematic/derived/circuit.cir\n.dc V1 0 10 0.1\n.end\n" } } });
    await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "lim" } }, { op: "output.set", output: { test: "lim", name: "top", expr: "1 + 1" } }] });
    const a = await c.call("sim.setup.run", { wait: true }), b = await c.call("sim.setup.run", { wait: true, limits: "goOn" });
    expect(a.record.limits!.findings).toContainEqual(expect.objectContaining({ ref: "R2", point: 1, test: "lim" }));
    const line = async (dir: string) => (await c.call("sim.runs.get", { dir })).results[0]!;
    const one = await line(a.dir), two = await line(b.dir);
    expect(one.tests["lim"]!.limits!.stopped).toHaveLength(1);
    expect(one.outputs["lim/top"]).toMatchObject({ value: null, error: expect.stringMatching(/results stop where a datasheet limit was passed \(R2/) });
    expect(two.tests["lim"]!.limits!.stopped).toEqual([]);
    expect(two.outputs["lim/top"]!.error ?? "").not.toMatch(/datasheet limit/);
    // Evaluating again later must not take a number from the cut results either.
    await c.call("sim.runs.reevaluate", { dir: a.dir });
    expect((await line(a.dir)).outputs["lim/top"]!.value).toBeNull();
    c.close();
  });

  it("a record this Qixi can't read is said, never passed over", async () => {
    const c = await divider();
    writeFileSync(file, RECORD(99));
    const r = await c.call("sim.run", { analysis: { kind: "op" } });
    writeFileSync(file, RECORD(4));
    expect(r.run.limits!.checked).toEqual([]);
    expect(r.run.limits!.notChecked.find((x) => x.ref === "R2")!.why).toMatch(/can't be read/);
    c.close();
  });
});
