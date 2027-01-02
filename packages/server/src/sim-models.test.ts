/**
 * Agent-written simulation models (D0122) through the live session: stand-ins
 * for Ben's Y1 (XO32 oscillator), the model library in a knowledge base,
 * datasheet checks run in ngspice (pass and fail), a validated model used by a
 * design, human-only verification, the agent tools, and a Verilog-A model
 * compiled with OpenVAF. ngspice parts skip without ngspice; the Verilog-A
 * part skips without OpenVAF.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, type SessionClient, SIM_MODELS_DIR, type SimModelWrite, traceOfNet, voltageOf } from "@zhinu/core";
import { KB_METRICS_DIR, newKbFiles } from "@zhinu/kb";
import { initKb } from "@zhinu/kb-host";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "@zhinu/agent";
import { serve } from "./index.ts";
import { findOpenvaf } from "./sim/models.ts";
import { findNgspice, runNgspice } from "./sim/ngspice.ts";
import { simViewDir } from "./sim/view.ts";
import { checkCommands, checkDeck, evaluateCheck, standInById, standInParams } from "@zhinu/core";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const WS = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
initKb(WS, newKbFiles("models test"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const FIX = join(import.meta.dirname, "../../../fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "model-agent", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const ngspice = await findNgspice(true);
const openvaf = await findOpenvaf(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: FIX });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);
async function open(c: SessionClient, name: string) {
  await c.call("cell.open", { id: `fixture/${name}` });
  return (await c.call("state.get", {}))!.project;
}
const symId = (p: Awaited<ReturnType<typeof open>>, ref: string) => Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;

/** A 1N4148 written from its datasheet; `vf100m` is the 100 mA point (a wrong one makes the check fail). */
const diodeModel = (vf100m: number): SimModelWrite => ({
  part: { mpn: "1N4148", manufacturer: "onsemi", aliases: ["1N4148W"] },
  form: "subckt",
  text: ".subckt D1N4148Z a k\n* agent-written: Shockley diode fitted to the datasheet's typical VF curve\nD1 a k dz\n.model dz D(is=2.52n n=1.752 rs=0.568 bv=100 ibv=5u cjo=4p tt=4n)\n.ends",
  name: "D1N4148Z",
  ports: ["a", "k"],
  datasheet: { source: "1N4148 small signal diode datasheet (test)", pages: "2-3" },
  method: "SPICE diode: is, n, rs fitted to the typical VF vs IF curve; bv, cjo, trr from the table.",
  numbers: [
    { name: "bv", value: "100", unit: "V", from: "datasheet", where: "VRRM" },
    { name: "is", value: "2.52n", unit: "A", from: "FITTED" },
    { name: "n", value: "1.752", from: "FITTED" },
  ],
  checks: [{
    id: "vf", quantity: "forward voltage", unit: "V",
    bench: "I1 0 a DC 10m\nXDUT a 0 {model}", analysis: "dc I1 1m 200m 1m",
    measure: { kind: "at", vector: "v(a)" },
    points: [{ x: "10m", expect: 0.72, rel: 0.05, from: "datasheet", where: "Fig. 1, VF at IF = 10 mA, typ" }, { x: "100m", expect: vf100m, rel: 0.08, from: "datasheet", where: "Fig. 1, VF at IF = 100 mA, typ" }],
  }],
  limits: "temperature, reverse recovery shape",
});

describe("stand-ins and the model library (no ngspice needed)", () => {
  it("Y1 Oscillator:XO32 1MHz gets the oscillator stand-in; D1 1N4148 has none suggested", async () => {
    const c = await connect(ben);
    await open(c, "sim_clock");
    const n = await c.call("sim.netlist", {});
    const y1 = n.missing.find((m) => m.ref === "Y1")!;
    expect(y1).toMatchObject({ libId: "Oscillator:XO32", value: "1MHz", suggestions: ["oscillator"] });
    expect(n.missing.find((m) => m.ref === "D1")!.suggestions[0]).toBe("diode");
    c.close();
  });

  it("writes a model into the knowledge base (KB engine, provenance), not used until validated; refuses unsafe text", async () => {
    const c = await connect(agent);
    const r = await c.call("sim.model.write", { ...diodeModel(0.86), validate: false });
    expect(r.model.usable).toBe(false);
    expect(r.model.status).toMatch(/not validated/);
    // Q0020: no cell has the part number, so a new cell in the own library holds it, as its `agent` entry.
    const side = join(WS, "libraries/parts/1N4148.cell/views/models/agent/entry.json");
    expect(existsSync(join(WS, "libraries/parts/1N4148.cell/views/models/agent/agent.lib"))).toBe(true);
    expect(existsSync(join(WS, SIM_MODELS_DIR))).toBe(false);
    expect(r.message).toMatch(/new cell libraries\/parts\/1N4148/);
    const doc = JSON.parse(readFileSync(side, "utf8"));
    expect(doc.provenance).toMatchObject({ origin: "ai", model: "claude-opus-5-5", on_behalf_of: "Ben", verification: { level: "unverified" } });
    expect(r.message).toMatch(/1N4148/);
    // The KB engine counted the write.
    expect(readFileSync(join(WS, KB_METRICS_DIR, "writes.jsonl"), "utf8")).toContain("model:parts-1n4148:agent");
    await expect(c.call("sim.model.write", { ...diodeModel(0.86), text: ".subckt D1N4148Z a k\n.control\nshell ls\n.endc\n.ends" })).rejects.toThrow(/no \.control/);
    // Not validated: designs don't use it.
    await open(c, "sim_clock");
    expect((await c.call("sim.netlist", {})).missing.map((m) => m.ref)).toContain("D1");
    // Only people verify (D0016).
    await expect(c.call("sim.model.review", { id: "1N4148", level: "verified" })).rejects.toThrow(/Only a person/);
    c.close();
  });
});

describe.skipIf(!ngspice.available)(`model checks with ${ngspice.version ?? "ngspice"}`, () => {
  it("the BVD crystal stand-in resonates at its frequency with its ESR", async () => {
    const s = standInById("crystal")!;
    const { models } = s.spice("XY", ["a", "b"], standInParams(s, "16MHz", {}));
    const e = { doc: { part: { mpn: "x" }, name: "zhinu_xtal_XY", form: "subckt" } as never, text: models[0]! };
    const fs = { id: "fs", quantity: "series resonance", unit: "Hz", bench: "V1 in 0 AC 1\nVT in a 0\nXDUT a 0 {model}", analysis: "ac lin 2001 15.995Meg 16.005Meg", measure: { kind: "x_at_max" as const, vector: "mag(i(vt))" }, points: [{ expect: 16e6, rel: 2e-6, from: "datasheet" as const }] };
    const esr = { ...fs, id: "esr", measure: { kind: "min" as const, vector: "1/mag(i(vt))" }, points: [{ expect: 40, rel: 0.02, from: "datasheet" as const }] };
    for (const c of [fs, esr]) {
      const out = await runNgspice(checkDeck(e, c), [checkCommands(c)]);
      expect(evaluateCheck(c, out.plots[0]).pass, JSON.stringify(evaluateCheck(c, out.plots[0]).points)).toBe(true);
    }
  });

  it("Y1's oscillator stand-in: a 1 MHz square wave 0…VCC on CLK", async () => {
    const c = await connect(ben);
    const p = await open(c, "sim_clock");
    await c.call("dispatch", { commands: { type: "sim.model.set", args: { symbol: symId(p, "Y1"), standIn: "oscillator" } } });
    const n = await c.call("sim.netlist", {});
    expect(n.elements.find((e) => e.ref === "Y1")!.model).toMatch(/Clock oscillator.*freq=1Meg/);
    const { run } = await c.call("sim.run", { analysis: { kind: "tran", stop: "5u", step: "5n" } });
    const plot = run.plots[0]!;
    const clk = traceOfNet(plot, "/CLK")!;
    expect(Math.max(...clk.y)).toBeGreaterThan(4.9);
    expect(Math.min(...clk.y)).toBeLessThan(0.05);
    const rises = plot.x.values.filter((_, i) => i > 0 && clk.y[i - 1]! < 2.5 && clk.y[i]! >= 2.5);
    expect(rises.length).toBe(5);
    expect(rises[1]! - rises[0]!).toBeCloseTo(1e-6, 8);
    c.close();
  });

  it("validates against the datasheet: a mismatch fails and stays out; a match becomes the default; a person verifies", async () => {
    const a = await connect(agent);
    const bad = await a.call("sim.model.write", diodeModel(0.6));
    expect(bad.validation!.pass).toBe(false);
    const pts = bad.validation!.checks[0]!.points;
    expect(pts[0]!.pass).toBe(true);
    expect(pts[1]).toMatchObject({ pass: false, expect: 0.6 });
    expect(pts[1]!.got).toBeGreaterThan(0.8);
    expect(bad.model.usable).toBe(false);

    const good = await a.call("sim.model.write", diodeModel(0.86));
    expect(good.validation!.pass, JSON.stringify(good.validation)).toBe(true);
    expect(good.model).toMatchObject({ usable: true, verification: "unverified" });

    // sim_clock's D1 (1N4148, no Sim.* fields) now uses the library model.
    await open(a, "sim_clock");
    const n = await a.call("sim.netlist", {});
    const d1 = n.elements.find((e) => e.ref === "D1")!;
    expect(d1).toMatchObject({ source: "library", library: { id: "model:parts-1n4148:agent", verification: "unverified" } });
    expect(n.partModels!.find((u) => u.ref === "D1")).toMatchObject({ source: "entry", cell: "parts-1n4148", entry: "agent", level: "electrical" });
    expect(n.text).toMatch(/^XD1 \/VD GND D1N4148Z$/m);
    const { run } = await a.call("sim.run", { analysis: { kind: "op" } });
    expect(run.models.find((m) => m.ref === "D1")!.source).toBe("library");
    // 5 V through 1k: about 4.3 mA, so VF ≈ 0.66 V.
    expect(voltageOf(run, "VD")!.volts).toBeGreaterThan(0.6);
    expect(voltageOf(run, "VD")!.volts).toBeLessThan(0.72);

    const b = await connect(ben);
    const v = await b.call("sim.model.review", { id: "1N4148", level: "verified", note: "checked VF against Fig. 1" });
    expect(v.model.verification).toBe("verified");
    // Rewording the description keeps it; changing the model drops it back to unverified and not validated.
    const reworded = await a.call("sim.model.write", { ...diodeModel(0.86), validate: false, method: "SPICE diode, fitted to Fig. 1" });
    expect(reworded.model).toMatchObject({ verification: "verified", usable: true });
    const changed = await a.call("sim.model.write", { ...diodeModel(0.86), validate: false, text: diodeModel(0.86).text.replace("rs=0.568", "rs=0.6") });
    expect(changed.model).toMatchObject({ verification: "unverified", usable: false, checksPass: false });
    a.close();
    b.close();
  });

  it("Q0020: a cell holds two entries (vendor and fitted); a run records which one each part used", async () => {
    const a = await connect(agent);
    const cell = "parts-1n4148";
    const vendor = { ...diodeModel(0.86), cell, entry: "vendor", source: { kind: "vendor" as const }, name: "D1N4148V", text: diodeModel(0.86).text.replace("D1N4148Z", "D1N4148V"), validate: false };
    const fitted = { ...diodeModel(0.86), cell, entry: "fitted", source: { kind: "fitted" as const }, name: "D1N4148F", text: diodeModel(0.86).text.replace("D1N4148Z", "D1N4148F").replace("rs=0.568", "rs=0.6"), validate: false };
    await a.call("sim.model.write", vendor);
    await a.call("sim.model.write", fitted);
    // The vendor entry takes over as the default (explicitly); the fitted one passes but stays a second entry.
    expect((await a.call("sim.model.validate", { id: `${cell}:vendor`, makeDefault: true })).model.usable).toBe(true);
    const f = await a.call("sim.model.validate", { id: `${cell}:fitted` });
    expect(f.validation.pass).toBe(true);
    expect(f.model.usable).toBe(false);
    const entries = await a.call("sim.model.entries", { cell });
    expect(entries.entries.map((e) => `${e.entry}${e.default ? "*" : ""}`)).toEqual(["agent", "fitted", "vendor*"]);
    // A run of a cell that places it records which entry it used, with its hash, in run.json.
    const runJson = async () => {
      await a.call("sim.run", { analysis: { kind: "op" } });
      const files = await a.call("sim.files", {});
      const latest = files.runs[0]!;
      const runRel = latest.dir.replace(/^sims\//, "").replace(/\/points\/.*$/, "");
      const rec = JSON.parse(readFileSync(join(simViewDir(files.dir!), runRel, "run.json"), "utf8"));
      return rec.partModels.find((u: { ref: string }) => u.ref === "D1");
    };
    await open(a, "sim_clock");
    expect(await runJson()).toMatchObject({ source: "entry", cell, entry: "vendor", id: `model:${cell}:vendor`, model: "subckt D1N4148V" });
    // Make the fitted one the default: the next run says so.
    await a.call("sim.model.default", { id: `model:${cell}:fitted`, on: true });
    const used = await runJson();
    expect(used).toMatchObject({ source: "entry", entry: "fitted" });
    expect(used.hash).toMatch(/^[0-9a-f]+$/);
    // A part's own pick (g9's configs choose the same way) uses a non-default entry, recorded as a fallback with why.
    const n = await a.call("sim.netlist", {});
    expect(n.partModels!.find((u) => u.ref === "D1")!.entry).toBe("fitted");
    a.close();
  });

  it("agent tools: write, list and validate report each point", async () => {
    const c = await connect(agent);
    const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
    const run = async (name: string, args: unknown) => {
      const r = await runTool(name, args, ctx);
      expect(r.isError, r.text).toBe(false);
      return r.text;
    };
    const m = diodeModel(0.86);
    const w = await run("sim_model_write", { ...m, part: { mpn: "1N914", aliases: [] }, why_this_form: undefined });
    expect(w).toMatch(/Validation PASS: 1\/1 checks, 2\/2 points/);
    expect(w).toMatch(/match at 10 m: datasheet 720 mV, model 69\d\.\d* mV/);
    expect(w).toMatch(/FITTED \(not from the datasheet\): is, n/);
    expect(w).toMatch(/now the default/);
    expect(await run("sim_model_list", { part: "1N914" })).toMatch(/model:parts-1n914:agent: 1N914, subckt D1N4148Z\(a k\): checks pass, default, unverified/);
    expect(await run("sim_model_list", { cell: "parts-1n914" })).toMatch(/Cell parts-1n914 \(libraries\/parts\/1N914\.cell\): 1 model entry: agent \(default\) \[electrical, spice, agent, validated\]/);
    expect(await run("sim_model_validate", { id: "1N914", make_default: false })).toMatch(/✓ vf \(forward voltage, V\)/);
    c.close();
  });
});

describe.skipIf(!ngspice.available || !openvaf.available)(`Verilog-A with ${openvaf.version ?? "OpenVAF"}`, () => {
  it("compiles a hand-written Verilog-A resistor to OSDI and checks it in ngspice", async () => {
    const c = await connect(ben);
    const r = await c.call("sim.model.write", {
      part: { mpn: "VA-RES-1K", aliases: [] },
      form: "verilog-a",
      text: '`include "disciplines.vams"\nmodule vres(p, n);\n  inout p, n;\n  electrical p, n;\n  parameter real r = 1k;\n  analog I(p, n) <+ V(p, n) / r;\nendmodule\n',
      name: "vres",
      ports: ["p", "n"],
      vaParams: "r=1k",
      datasheet: { source: "hand-written test" },
      method: "Ohm's law in Verilog-A",
      whyThisForm: "test of the OSDI path (a resistor needs no Verilog-A)",
      checks: [{ id: "i", quantity: "current at 1 V", unit: "A", bench: "V1 a 0 1\nXDUT a 0 {model}", analysis: "op", measure: { kind: "at", vector: "-i(v1)" }, points: [{ expect: 1e-3, rel: 0.001, from: "datasheet" }] }],
    });
    expect(r.validation?.pass, `${r.validateError ?? ""} ${JSON.stringify(r.validation)}`).toBe(true);
    c.close();
  });
});
