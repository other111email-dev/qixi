/**
 * Batch 33 g1 (D0511): the new generic cells run in ngspice with no Sim fields, placed with `libraries.place`
 * and their inputs: a voltage source by its waveform, an SPDT switch changing throw during a run (break before
 * make), a battery through its internal resistance, E and H controlled sources. Nets as labels, as in
 * sim-generic.test.ts; a local GND label is tied to node 0 by a 0 V source. Skips when ngspice isn't installed.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, isUnsourcedText, pinLocation, type SessionClient, traceOfNet, unsourcedText, voltageOf } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { findNgspice } from "./sim/ngspice.ts";

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const ngspice = await findNgspice(true);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

type Part = { cell: string; parameters?: Record<string, string>; fields?: Record<string, string>; at: [number, number] };
/** A new cell of generic parts placed with their inputs; `nets` puts a label named after the net on each pin. */
async function circuit(c: SessionClient, name: string, parts: Part[], nets: Record<string, string[]>) {
  await c.call("cell.create", { name });
  for (const p of parts) {
    const r = await c.call("libraries.place", { library: "generic", cell: p.cell, ...(p.parameters ? { parameters: p.parameters } : {}), at: { x: p.at[0], y: p.at[1] } });
    for (const [k, v] of Object.entries(p.fields ?? {})) await c.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r.uuid!, name: k, value: v } }] });
  }
  const project = (await c.call("state.get", {}))!.project;
  const commands = Object.entries(nets).flatMap(([net, pins]) => pins.map((rp) => {
    const [ref, pin] = rp.split(".");
    const at = pinLocation(project, ref!, pin!)!.at;
    return { type: "label.add" as const, args: { sheet: project.rootFile, kind: "local" as const, text: net, at } };
  }));
  await c.call("dispatch", { commands });
  const n = await c.call("sim.netlist", {});
  expect(n.missing).toEqual([]);
  return n.text;
}
/** A trace's value at time t (the nearest sample). */
const at = (x: number[], y: number[], t: number) => y[x.reduce((best, v, i) => (Math.abs(v - t) < Math.abs(x[best]! - t) ? i : best), 0)]!;

describe.skipIf(!ngspice.available)("generic sources, battery and switch simulate in ngspice (D0511)", () => {
  it("a power symbol with no source behind it is said in the run; with one, or with one in the test, it isn't", { timeout: 60_000 }, async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await c.call("cell.create", { name: "gen-dead" });
    const place = async (cell: string, x: number, y: number, parameters?: Record<string, string>) => (await c.call("libraries.place", { library: "generic", cell, ...(parameters ? { parameters } : {}), at: { x, y } })).uuid!;
    await place("R", 50.8, 50.8, { value: "10k" });
    const p1 = async (ref: string, pin: string) => pinLocation((await c.call("state.get", {}))!.project, ref, pin)!.at;
    const top = await p1("R1", "1"), low = await p1("R1", "2");
    await place("VCC", top.x, top.y);
    await place("GND", low.x, low.y);
    const run = async (text: string) => (await c.call("sim.run", { text, record: false, facts: false, overlays: false })).run.warnings.filter(isUnsourcedText);
    expect(await run(".op")).toEqual([unsourcedText(["VCC"])]);
    expect(await run(".tran 10u 1m")).toEqual([unsourcedText(["VCC"])]);
    // What a review found said wrongly: the rail has its voltage in each.
    for (const [feeds, volts] of [
      ["Vtest VCC 0 DC 5\n.op", 4.9],
      ["V1 sup 0 5\nRs sup VCC 0.1\n.op", 4.9],
      ["V1 p 0 SIN(0 10 1k)\nL1 p 0 1m\nL2 s 0 1m\nK1 L1 L2 0.99\nD1 s VCC dm\nC1 VCC 0 1u\n.model dm D\n.tran 10u 3m", 5],
      ["C1 VCC 0 1u IC=5\n.tran 10u 1m uic", 4],
      ["V1 clk 0 PULSE(0 5 0 1u 1u 50u 100u)\nC1 clk a 1u\nD1 0 a dm\nD2 a VCC dm\nC2 VCC 0 1u\n.model dm D\n.tran 1u 2m", 1],
    ] as const) {
      const { run: r } = await c.call("sim.run", { text: feeds, record: false, facts: false, overlays: false });
      const t = r.plots.map((x) => traceOfNet(x, "VCC")).find(Boolean);
      expect(Math.max(...(t?.y ?? [voltageOf(r, "VCC")?.volts ?? 0])), feeds).toBeGreaterThan(volts);
      expect(r.warnings.filter(isUnsourcedText), feeds).toEqual([]);
    }
    // The setup's own run says it in its record, which the Simulation window reads; not with a source in its test.
    for (const [extra, says] of [["", [unsourcedText(["VCC"])]], ["Rs sup VCC 0.1\nV1 sup 0 5\n", []]] as const) {
      await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: `T\n.include ../schematic/derived/circuit.cir\n${extra}.tran 10u 1m\n.end\n` } } });
      const { dir } = await c.call("sim.setup.run", { wait: true });
      expect((await c.call("sim.runs.get", { dir })).summary.record.warnings.filter(isUnsourcedText)).toEqual(says);
    }
    await place("V", 101.6, 50.8, { value: "5" });
    for (const [pin, net] of [["1", "VCC"], ["2", "GND"]] as const) { const a = await p1("V1", pin); await place(net, a.x, a.y); }
    expect(await run(".op")).toEqual([]);
    c.close();
  });

  it("no advice to add a source where an Arduino feeds the rail once its program is built", { timeout: 60_000 }, async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const { designId } = await c.call("examples.add", { id: "knob-servo" });
    await c.call("cell.open", { id: designId });
    const { run } = await c.call("sim.run", { text: ".op", record: false, facts: false, overlays: false });
    expect(run.warnings.filter(isUnsourcedText)).toEqual([]);
    c.close();
  });

  it("an SPDT switch moves from throw 1 to throw 2 at 1 ms: A has the 5 V source's voltage before, B after", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    const deck = await circuit(c, "gen-spdt", [
      { cell: "V", parameters: { value: "5" }, at: [25.4, 50.8] },
      { cell: "Switch", parameters: { poles: "1", throws: "2", form: "toggle" }, fields: { Switching: "2 at 1ms" }, at: [76.2, 50.8] },
      { cell: "R", parameters: { value: "1k" }, at: [127, 38.1] }, { cell: "R", parameters: { value: "1k" }, at: [127, 76.2] },
    ], { IN: ["V1.1", "SW1.2"], A: ["SW1.1", "R1.1"], B: ["SW1.3", "R2.1"], GND: ["V1.2", "R1.2", "R2.2"] });
    expect(deck).toMatch(/^SSW1_1_2 /m);
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\n.tran 10u 2m", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    const p = run.plots[0]!;
    const a = traceOfNet(p, "/A")!.y, b = traceOfNet(p, "/B")!.y, x = p.x.values;
    expect(at(x, a, 0.5e-3)).toBeGreaterThan(4.9);
    expect(at(x, b, 0.5e-3)).toBeLessThan(0.01);
    expect(at(x, a, 1.5e-3)).toBeLessThan(0.01);
    expect(at(x, b, 1.5e-3)).toBeGreaterThan(4.9);
    c.close();
  }, 60_000);

  it("a 9 V battery with 1 Ω inside into 8 Ω: 8 V at its pins", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-battery", [{ cell: "Battery", parameters: { cells: "several", value: "9V", r: "1" }, at: [50.8, 50.8] }, { cell: "R", parameters: { value: "8" }, at: [101.6, 50.8] }], { OUT: ["BT1.1", "R1.1"], GND: ["BT1.2", "R1.2"] });
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\n.op", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    expect(voltageOf(run, "OUT")!.volts).toBeCloseTo(8, 3);
    c.close();
  }, 30_000);

  it("E (gain 10) from 0.1 V gives 1 V; H (1 kΩ) from 1 mA through its sense pins gives 1 V", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-controlled", [
      { cell: "V", parameters: { value: "0.1" }, at: [25.4, 50.8] },
      { cell: "Controlled", parameters: { type: "E", value: "10" }, at: [63.5, 50.8] },
      { cell: "R", parameters: { value: "1k" }, at: [88.9, 50.8] },
      { cell: "V", parameters: { value: "1" }, at: [25.4, 101.6] },
      { cell: "R", parameters: { value: "1k" }, at: [50.8, 101.6] },
      { cell: "Controlled", parameters: { type: "H", value: "1k" }, at: [88.9, 101.6] },
      { cell: "R", parameters: { value: "1k" }, at: [114.3, 101.6] },
    ], {
      IN: ["V1.1", "E1.3"], OUT: ["E1.1", "R1.1"], VS: ["V2.1", "R2.1"], SENSE: ["R2.2", "H1.3"], HOUT: ["H1.1", "R3.1"],
      GND: ["V1.2", "E1.4", "E1.2", "R1.2", "V2.2", "H1.4", "H1.2", "R3.2"],
    });
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\n.op", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    expect(voltageOf(run, "OUT")!.volts).toBeCloseTo(1, 4);
    expect(voltageOf(run, "HOUT")!.volts).toBeCloseTo(1, 4);
    c.close();
  }, 30_000);

  it("a voltage source placed as Sine writes SIN(0 1 1k) in its value: a 1 V peak at 1 kHz", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-sine", [{ cell: "V", parameters: { waveform: "sine" }, at: [50.8, 50.8] }, { cell: "R", parameters: { value: "1k" }, at: [101.6, 50.8] }], { OUT: ["V1.1", "R1.1"], GND: ["V1.2", "R1.2"] });
    const project = (await c.call("state.get", {}))!.project;
    expect(Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.fields["Reference"] === "V1")!.fields["Value"]).toBe("SIN(0 1 1k)");
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\n.tran 5u 1m", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    const p = run.plots[0]!;
    const y = traceOfNet(p, "/OUT")!.y;
    expect(Math.max(...y)).toBeGreaterThan(0.99);
    expect(at(p.x.values, y, 0.25e-3)).toBeGreaterThan(0.99);
    c.close();
  }, 30_000);
});
