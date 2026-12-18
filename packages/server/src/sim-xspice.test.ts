/**
 * XSPICE digital parts and automatic bridges in ngspice (D0510, batch 32 g12; D0130 steps 3 and 5), through the
 * command API: a CD4011-style NAND oscillator (two NAND gates, RC timing) from the generic library, run once with the
 * gates' electrical entry (CMOS transistors) and once with their functional entry (XSPICE d_nand, bridged), each
 * giving a square wave; the functional run lists its bridges (family, levels, the facts used) and writes the digital
 * nodes (digital.vcd). Agents' XSPICE that reaches outside ngspice (codemodel, d_cosim, d_process) is refused.
 * Skips when ngspice (or its XSPICE) isn't installed.
 */
import { existsSync, mkdtempSync, readdirSync, readFileSync, statSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, parseVcd, pinLocation, plotFromRaw, type SessionClient } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice, findXspice } from "./sim/ngspice.ts";
import { simViewDir } from "./sim/view.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "sim-models";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "test-agent", model: "test-model", provider: "test" } as Actor;
const ngspice = await findNgspice(true);
const xspice = ngspice.available ? await findXspice(true) : { available: false };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

/** A new cell of generic parts; `nets` puts a label named after the net on each pin (U1.1 → IN …). */
async function circuit(c: SessionClient, name: string, parts: { cell: string; value?: string; at: [number, number] }[], nets: Record<string, string[]>) {
  await c.call("cell.create", { name });
  for (const p of parts) await c.call("libraries.place", { library: "generic", cell: p.cell, ...(p.value ? { parameters: { value: p.value } } : {}), at: { x: p.at[0], y: p.at[1] } });
  const project = (await c.call("state.get", {}))!.project;
  const commands = Object.entries(nets).flatMap(([net, pins]) => pins.map((rp) => {
    const [ref, pin] = rp.split(".");
    const at = pinLocation(project, ref!, pin!)!.at;
    return { type: "label.add" as const, args: { sheet: project.rootFile, kind: "local" as const, text: net, at } };
  }));
  await c.call("dispatch", { commands });
  return (await c.call("state.get", {}))!.project;
}
const symOf = (p: Awaited<ReturnType<typeof circuit>>, ref: string) => Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;

/** The newest scratch run's folder (a `text` run, Q0016) and its plot as the Plot reads it (out.raw, deck, digital.vcd). */
async function lastScratch(c: SessionClient) {
  const files = await c.call("sim.files", {});
  const root = join(simViewDir(files.dir!), "scratch");
  const dir = readdirSync(root).map((d) => join(root, d)).sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)[0]!;
  const vcdFile = join(dir, "digital.vcd");
  const vcd = existsSync(vcdFile) ? readFileSync(vcdFile, "utf8") : undefined;
  const deck = readFileSync(join(dir, "deck.cir"), "utf8");
  const plot = plotFromRaw(new Uint8Array(readFileSync(join(dir, "out.raw"))), { deck, ...(vcd ? { vcd } : {}) })[0]!;
  const tr = (name: string) => plot.traces.find((t) => t.name.toLowerCase() === name.toLowerCase());
  const rows = Number(readFileSync(join(dir, "log.txt"), "utf8").match(/No\. of Data Rows\s*:\s*(\d+)/)?.[1] ?? NaN);
  return { dir, plot, tr, run: JSON.parse(readFileSync(join(dir, "run.json"), "utf8")), vcd, deck, rows };
}

/** Rising crossings of `level` in a trace. */
function rises(x: number[], y: number[], level: number): number[] {
  const out: number[] = [];
  for (let i = 1; i < y.length; i++) if (y[i - 1]! < level && y[i]! >= level) out.push(x[i]!);
  return out;
}

// The classic two-gate CMOS astable (a CD4011 application): U1 (inputs tied) reads NX through R2, U1's output drives
// U2 (inputs tied) and, through R1, NX; U2's output kicks NX through C1. f ≈ 1/(2.2·R1·C1) for gates switching at
// half the supply. `.ic` gives C1 a starting charge: with uic two ideal identical gates would otherwise toggle in
// lockstep forever (seen with ngspice-43; a real circuit is broken out of that by noise).
const OSC_PARTS = [
  { cell: "NAND2", at: [50.8, 50.8] as [number, number] },
  { cell: "NAND2", at: [101.6, 50.8] as [number, number] },
  { cell: "R", value: "100k", at: [76.2, 101.6] as [number, number] },
  { cell: "R", value: "1Meg", at: [25.4, 101.6] as [number, number] },
  { cell: "C", value: "10n", at: [127, 101.6] as [number, number] },
];
const OSC_NETS = {
  IN: ["U1.1", "U1.2", "R2.2"],
  NX: ["R1.1", "R2.1", "C1.2"],
  N1: ["U1.4", "U2.1", "U2.2", "R1.2"],
  N2: ["U2.4", "C1.1"],
  VDD: ["U1.5", "U2.5"],
  GND: ["U1.3", "U2.3"],
};
const OSC_RUN = "VGND /GND 0 DC 0\nVDD /VDD 0 DC 5\n.ic v(/NX)=1\n.tran 2u 6m uic";

describe.skipIf(!ngspice.available || !xspice.available)("XSPICE digital parts and bridges (D0510)", () => {
  it("a CD4011-style NAND oscillator runs electrical, then functional: both square waves, the functional one faster, its bridges listed", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const p = await circuit(c, "nand-osc", OSC_PARTS, OSC_NETS);

    // 1. Electrical (the gates' default entry: CMOS transistors).
    const n1 = await c.call("sim.netlist", {});
    expect(n1.missing).toEqual([]);
    expect(n1.partModels!.find((u) => u.ref === "U1")).toMatchObject({ source: "entry", entry: "electrical", level: "electrical" });
    expect(n1.bridges ?? []).toEqual([]);
    /** The shorter of two runs' wall times (ngspice's own steps are the same count; the functional ones are cheaper). */
    const timed = async () => {
      let best = Infinity;
      let r: Awaited<ReturnType<typeof c.call<"sim.run">>> | undefined;
      for (let k = 0; k < 2; k++) {
        const t = Date.now();
        r = await c.call("sim.run", { text: OSC_RUN, facts: false, overlays: false });
        best = Math.min(best, Date.now() - t);
      }
      return { r: r!, ms: best };
    };
    const { r: e, ms: electricalMs } = await timed();
    expect(e.run.error).toBeUndefined();
    const es = await lastScratch(c);
    const ve = es.tr("V(/N2)")!;
    const eRises = rises(ve.x ?? es.plot.x.values, ve.y, 2.5);
    expect(eRises.length).toBeGreaterThanOrEqual(2);
    const ePeriod = eRises[eRises.length - 1]! - eRises[eRises.length - 2]!;
    expect(Math.max(...ve.y)).toBeGreaterThan(4.5);
    expect(Math.min(...ve.y)).toBeLessThan(0.5);

    // 2. Functional: each gate's Zhinu.Sim.Model names its functional entry (a config's rule does the same through
    //    SpiceOptions.entries). U1 says it is a CD4011B (family from its value); U2 says nothing (FITTED default).
    await c.call("dispatch", { commands: [
      { type: "symbol.setField", args: { uuid: symOf(p, "U1"), name: "Zhinu.Sim.Model", value: "generic-nand2:functional" } },
      { type: "symbol.setField", args: { uuid: symOf(p, "U2"), name: "Zhinu.Sim.Model", value: "generic-nand2:functional" } },
      { type: "symbol.setField", args: { uuid: symOf(p, "U1"), name: "Value", value: "CD4011B" } },
    ] });
    const n2 = await c.call("sim.netlist", {});
    expect(n2.partModels!.find((u) => u.ref === "U1")).toMatchObject({ source: "entry", entry: "functional", level: "functional" });
    expect(n2.text).toMatch(/^AZB_ADC1 \[\S+\] \[\S+\] zb_adc_/m);
    const { r: f, ms: functionalMs } = await timed();
    expect(f.run.error).toBeUndefined();
    const fs = await lastScratch(c);
    const vf = fs.tr("V(/N2)")!;
    const fRises = rises(vf.x ?? fs.plot.x.values, vf.y, 2.5);
    expect(fRises.length).toBeGreaterThanOrEqual(2);
    const fPeriod = fRises[fRises.length - 1]! - fRises[fRises.length - 2]!;
    expect(Math.max(...vf.y)).toBeGreaterThan(4.9);
    expect(Math.min(...vf.y)).toBeLessThan(0.1);

    // The run folder: run.json lists the bridges with the facts each used; digital.vcd holds the digital nodes.
    const rec = fs.run;
    const u1 = rec.bridges.filter((b: { ref: string }) => b.ref === "U1");
    const u2 = rec.bridges.filter((b: { ref: string }) => b.ref === "U2");
    expect(u1[0]).toMatchObject({ family: "CD4000 CMOS", levels: { vil: 1.5, vih: 3.5, voh: 5, supply: 5, switchAt: 2.5 } });
    expect(u1[0].used.join(" ")).toMatch(/its Value CD4011B.*supply 5 V from VDD/);
    expect(u2[0]).toMatchObject({ family: "CMOS (default)", fitted: true });
    expect(rec.partModels.find((u: { ref: string }) => u.ref === "U2")).toMatchObject({ entry: "functional", level: "functional" });
    expect(f.run.warnings.join(" ")).toMatch(/FITTED levels for U2/);
    expect(fs.vcd).toBeDefined();
    const sigs = parseVcd(fs.vcd!);
    expect(sigs.length).toBeGreaterThan(0);
    expect(sigs.some((s) => s.v.includes("1") && s.v.includes("0"))).toBe(true);
    expect(fs.deck).toMatch(/^\* zhinu-digital \S+ D\(/m);
    // The Plot's view of the run: the capacitor's node beside the digital traces, on one time axis.
    const digital = fs.plot.traces.filter((t) => t.logic);
    expect(digital.length).toBeGreaterThan(0);
    expect(digital.every((t) => t.kind === "steps")).toBe(true);
    expect(fs.tr("V(/NX)")).toBeDefined();
    console.log(`digital traces: ${digital.map((t) => t.name).join(", ")}`);

    // For the report: the two runs' periods and times.
    // Switching mid-way like the transistors, the functional gates keep the electrical period (within 15 %).
    expect(Math.abs(fPeriod - ePeriod) / ePeriod).toBeLessThan(0.15);
    console.log(`NAND oscillator: electrical period ${(ePeriod * 1e3).toFixed(3)} ms, ${es.rows} time points, ${electricalMs} ms; functional period ${(fPeriod * 1e3).toFixed(3)} ms, ${fs.rows} time points, ${functionalMs} ms`);
    expect(functionalMs).toBeLessThan(electricalMs);
    c.close();
  }, 120_000);

  it("refuses what reaches outside ngspice: codemodel, d_cosim, d_process, and file paths in an agent's deck", async () => {
    const a = await connectSession(url, agent, WebSocket as never);
    await circuit(a, "xspice-refuse", [{ cell: "R", value: "1k", at: [50.8, 50.8] }], { A: ["R1.1"], GND: ["R1.2"] });
    for (const bad of [".model c1 d_cosim(simulation=\"/tmp/evil.so\")", ".model p1 d_process(process_file=\"sh\")", '.model s1 d_state(state_file="/etc/passwd")']) {
      await expect(a.call("sim.run", { text: `VGND /GND 0 DC 0\n${bad}\n.op`, record: false, facts: false, overlays: false })).rejects.toThrow(/approves|not allowed|plain file name|outside/i);
    }
    // A model entry an agent writes can't hold them either.
    await expect(a.call("sim.model.write", {
      part: { mpn: "EVIL1" }, form: "behavioural", name: "evil", ports: ["a", "y"], datasheet: { source: "none" }, method: "test", numbers: [], checks: [], validate: false,
      text: ".subckt evil a y\na1 a y m\n.model m d_cosim(simulation=\"/tmp/x.so\")\n.ends",
    } as never)).rejects.toThrow(/shared library/);
    a.close();
  }, 60_000);
});
