/**
 * Simulation through the live session (D0097–D0099): netlist, ngspice runs on
 * the fixtures with their expected results (fixtures/kicad/sim_* /sim.json),
 * results as knowledge that goes out of date. Skips the ngspice parts when
 * ngspice isn't installed (program or shared library), like the KiCad oracle
 * tests do without kicad-cli.
 */
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, enrichedNetlist, isRunStale, isStale, type SessionClient, SIM_FACT_TOPIC, traceOfNet, valueAt, voltageOf } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runTool, type ToolContext } from "@zhinu/agent";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));

const REPO = join(import.meta.dirname, "../../..");
const FIX = join(REPO, "fixtures/kicad");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "sim-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const expected = (name: string) => JSON.parse(readFileSync(join(FIX, name, "sim.json"), "utf8"));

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
const near = (a: number, b: number, rel = 0.01) => Math.abs(a - b) <= Math.max(Math.abs(b) * rel, 1e-6);

async function open(c: SessionClient, name: string) {
  await c.call("cell.open", { id: `fixture/${name}` });
  const s = await c.call("state.get", {});
  return s!.project;
}

describe("simulation: netlist (no ngspice needed)", () => {
  it("builds the SPICE netlist and says which parts have no model", async () => {
    const c = await connect(ben);
    await open(c, "sim_opamp");
    const n = await c.call("sim.netlist", { write: true });
    expect(n.text).toMatch(/^V2 \/IN GND DC 1$/m);
    expect(n.missing.map((m) => m.ref)).toEqual(["U1"]);
    expect(n.missing[0]!.suggestions[0]).toBe("opamp");
    expect(n.file).toMatch(/exports[\\/]spice[\\/]sim_opamp\.cir$/);
    if (n.file!.includes("/views/schematic/")) expect(n.file).toMatch(/\/views\/schematic\/derived\/exports\/spice\//);
    // The export is the netlist with a line saying it is a snapshot (D0140).
    const exported = readFileSync(n.file!, "utf8").split("\n");
    expect(exported[1]).toMatch(/^\* Snapshot exported .*not used by Zhinü's simulations/);
    expect([exported[0], ...exported.slice(2)].join("\n")).toBe(n.text);
    const st = await c.call("sim.status", {});
    expect(st.available ? st.version : st.install).toBeTruthy();
    c.close();
  });
});

describe.skipIf(!ngspice.available)(`simulation with ${ngspice.version ?? "ngspice"} (${ngspice.via ?? "none"})`, () => {
  it("divider: operating point as knowledge facts and value overlays, out of date after an edit", async () => {
    const want = expected("sim_divider");
    const c = await connect(ben);
    await open(c, "sim_divider");
    const { run, recorded } = await c.call("sim.run", { analysis: { kind: "op" } });
    expect(recorded).toBe(true);
    for (const [net, v] of Object.entries(want.op as Record<string, number>)) expect(near(voltageOf(run, net)!.volts, v)).toBe(true);
    expect(near(Math.abs(run.op!.currents["R1"]!), want.currents.R1)).toBe(true);
    expect(run.models.map((m) => `${m.ref}:${m.source}`).sort()).toEqual(["R1:inferred", "R2:inferred", "V1:fields"]);

    let p = (await c.call("state.get", {}))!.project;
    const facts = Object.values(p.knowledge).filter((f) => f.topic === SIM_FACT_TOPIC);
    expect(facts.map((f) => (f.target as { name: string }).name).sort()).toEqual(["/VIN", "/VOUT"]);
    const vout = facts.find((f) => (f.target as { name: string }).name === "/VOUT")!;
    expect(vout.expected).toMatchObject({ method: "simulated", unit: "V" });
    expect(p.provenance[vout.uuid]).toMatchObject({ origin: "human", source: { type: "simulation", designRev: run.designHash } });
    expect(isStale(p, vout)).toBe(false);
    const ov = Object.values(p.overlays).filter((o) => o.kind === "value");
    expect(ov.map((o) => o.label)).toContain("3.84 V");
    expect(enrichedNetlist(p).nets.find((n) => n.name === "/VOUT")!.facts.some((f) => f.expected?.method === "simulated")).toBe(true);

    // Change R2: the results are out of date.
    const r2 = Object.values(p.sheets)[0]!.symbols.find((s) => s.annotations[0]!.reference === "R2")!;
    await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r2.uuid, name: "Value", value: "10k" } } });
    p = (await c.call("state.get", {}))!.project;
    expect(isStale(p, p.knowledge[vout.uuid]!)).toBe(true);
    const n = await c.call("sim.netlist", {});
    expect(isRunStale(p.simulation!.runs[run.uuid]!, n.designHash)).toBe(true);

    // A new run replaces the same fact (no pile-up) and it's current again.
    const again = await c.call("sim.run", { analysis: { kind: "op" } });
    expect(near(voltageOf(again.run, "VOUT")!.volts, 6)).toBe(true);
    p = (await c.call("state.get", {}))!.project;
    expect(isStale(p, p.knowledge[vout.uuid]!)).toBe(false);
    expect(Object.values(p.knowledge).filter((f) => f.topic === SIM_FACT_TOPIC)).toHaveLength(2);
    c.close();
  });

  it("RC: transient step response and AC −3 dB point", async () => {
    const want = expected("sim_rc");
    const c = await connect(agent);
    await open(c, "sim_rc");
    const tran = (await c.call("sim.run", { analysis: { kind: "tran", stop: want.tran.stop, step: want.tran.step } })).run;
    const plot = tran.plots[0]!;
    const out = traceOfNet(plot, want.tran.net)!;
    expect(near(valueAt(plot.x.values, out.y, want.tran.at)!, want.tran.volts, 0.02)).toBe(true);

    const ac = (await c.call("sim.run", { analysis: { kind: "ac", start: "1", stop: "100k", points: 50 } })).run;
    expect(ac.plots).toHaveLength(2); // magnitude and phase
    const mag = traceOfNet(ac.plots[0]!, want.ac.net)!;
    const f = ac.plots[0]!.x.values;
    const i = mag.y.findIndex((db) => db < -3);
    expect(near(f[i]!, want.ac.f3db, 0.1)).toBe(true);
    c.close();
  });

  it("op-amp stage: no model until a stand-in is picked; recorded with provenance", async () => {
    const want = expected("sim_opamp");
    const c = await connect(agent);
    let p = await open(c, "sim_opamp");
    const u1 = Object.values(p.sheets)[0]!.symbols.find((s) => s.annotations[0]!.reference === "U1")!;
    await c.call("dispatch", { commands: { type: "sim.model.set", args: { symbol: u1.uuid, standIn: want.standIns.U1, why: "no LM2904 model; ideal is enough for DC gain" } } });
    p = (await c.call("state.get", {}))!.project;
    // A design edit since D0124: fields on the part, changed by the agent.
    const u1now = Object.values(p.sheets)[0]!.symbols.find((s) => s.uuid === u1.uuid)!;
    expect(u1now.fields).toMatchObject({ "Zhinu.Sim.StandIn": want.standIns.U1, "Zhinu.Sim.Note": "no LM2904 model; ideal is enough for DC gain" });
    expect(p.provenance[u1.uuid]).toMatchObject({ modifiedBy: agent });
    const { run } = await c.call("sim.run", { analysis: { kind: "op" } });
    for (const [net, v] of Object.entries(want.op as Record<string, number>)) expect(near(voltageOf(run, net)!.volts, v, 0.002)).toBe(true);
    expect(run.models.find((m) => m.ref === "U1A")).toMatchObject({ source: "stand-in" });
    expect(run.leftOut).toEqual([]);

    // Sweep R2: gain = 1 + R2/10k.
    const swept = (await c.call("sim.run", { analysis: { kind: "op" }, step: { ref: "R2", values: ["10k", "20k", "30k"] } })).run;
    const outTrace = swept.plots[0]!.traces.find((t) => t.name === "V(/OUT)")!;
    expect(outTrace.y.map((v) => Math.round(v * 100) / 100)).toEqual([2, 3, 4]);
    c.close();
  });

  it("agent tools: models, stand-in, simulate, voltage at a net and a pin, sweep", async () => {
    const c = await connect(agent);
    const before = await open(c, "sim_opamp");
    // The design stays open in this server: forget the stand-in an earlier test picked.
    for (const sym of Object.values(before.sheets).flatMap((d) => d.symbols)) if (sym.fields["Zhinu.Sim.StandIn"]) await c.call("dispatch", { commands: { type: "sim.model.clear", args: { symbol: sym.uuid } } });
    const ctx: ToolContext = { call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project };
    const ok = async (name: string, args: unknown) => {
      const r = await runTool(name, args, ctx);
      expect(r.isError, r.text).toBe(false);
      return r.text;
    };
    expect(await ok("sim_models", {})).toMatch(/No model:\n {2}U1 .*stand-ins that may fit: opamp/);
    expect(await ok("pick_stand_in", { ref: "U1", stand_in: "opamp", why: "no LM2904 model" })).toMatch(/U1 now simulates as XU1A: stand-in: Op-amp/);
    const sim = await ok("simulate", { analysis: { kind: "op" } });
    expect(sim).toMatch(/V\(OUT\): 2(\.000)? V/);
    expect(sim).toMatch(/Stand-in models \(not the real parts\): U1A/);
    expect(await ok("sim_value", { target: "OUT" })).toMatch(/^V\(OUT\) \(\/OUT\): 2(\.000)? V to ground, simulated/);
    // Every written form (D0502).
    for (const target of ["V(OUT)", "/OUT", "v(/out)"]) expect(await ok("sim_value", { target })).toMatch(/^V\(OUT\) \(\/OUT\): 2(\.000)? V/);
    expect(await ok("sim_value", { target: "U1.2" })).toMatch(/U1\.2 \(unnamed net \(U1A pin -\)\): 1(\.000)? V/);
    expect(await ok("sweep", { ref: "R2", from: 10000, to: 30000, count: 3 })).toMatch(/V\(OUT\): min 2 V, max 4 V[\s\S]*Nothing was opened on the person's screen/); // D0598: in the background
    expect(await ok("export_spice", {})).toMatch(/XU1A \/IN Net-_U1A--_ \/OUT \+12V GND zhinu_opamp_XU1A/);
    c.close();
  });

  it("a Value or Reference with a .control script never runs (D0124 review, batch 33), through the agent's simulate", async () => {
    const marker = join(mkdtempSync(join(tmpdir(), "zhinu-inject-")), "pwned");
    const shell = `\n.control\nshell touch ${marker}\n.endc`;
    const c = await connect(ben);
    const p = await open(c, "sim_divider");
    const syms = Object.values(p.sheets)[0]!.symbols;
    const r1 = syms.find((s) => s.annotations[0]!.reference === "R1")!;
    const r2 = syms.find((s) => s.annotations[0]!.reference === "R2")!;
    const set = (uuid: string, name: string, value: string) => c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid, name, value } } });
    const a = await connect(agent);
    const ctx: ToolContext = { call: ((m: never, x: never) => a.call(m, x)) as ToolContext["call"], project: async () => (await a.call("state.get", {}))?.project };
    try {
      for (const [uuid, name, value] of [[r1.uuid, "Value", `10k${shell}`], [r2.uuid, "Reference", `R2${shell}`]] as const) {
        await set(uuid, name, value);
        const n = await c.call("sim.netlist", {});
        expect(n.text, name).not.toMatch(/\.control|shell/);
        // Left out (a Value the parser can't read says so first; a Reference: "a line break").
        expect(n.missing.some((m) => m.ref.startsWith(name === "Value" ? "R1" : "R2\n")), `${name}: ${JSON.stringify(n.missing)}`).toBe(true);
        const r = await runTool("simulate", { analysis: { kind: "op" } }, ctx);
        expect(existsSync(marker), `${name}: ${r.text}`).toBe(false);
        await set(uuid, name, name === "Value" ? "10k" : "R2");
      }
    } finally {
      await set(r1.uuid, "Value", "10k");
      await set(r2.uuid, "Reference", "R2");
      a.close();
      c.close();
    }
  });

  it("says what went wrong when ngspice can't run the circuit", async () => {
    const c = await connect(ben);
    await open(c, "sim_rc");
    await expect(c.call("sim.run", { analysis: { kind: "dc", source: "R9", start: 0, stop: 1, step: 0.1 } })).rejects.toThrow(/R9 isn't in the simulated circuit/);
    c.close();
  });
});
