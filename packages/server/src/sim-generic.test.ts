/**
 * The generic library's models run in ngspice (batch 7 item D; D0206 rule 4, D0208): small circuits made only
 * of generic parts, placed with `libraries.place` and joined by net labels, simulated through `sim.run` with the
 * sources as extra lines (`text`; nets keep their sheet path, /IN, and a local GND label is tied to node 0 by a 0 V source). RC low-pass (−3 dB at 1/2πRC), a common-emitter BJT stage biased into its
 * active region, and an op-amp follower. Skips when ngspice isn't installed.
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession, pinLocation, type SessionClient, traceOfNet, voltageOf } from "@zhinu/core";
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

/** A new design of generic parts; `nets` puts a label named after the net on each pin (R1.1 → IN …). */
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
  const n = await c.call("sim.netlist", {});
  expect(n.missing).toEqual([]);
  return n.text;
}

describe.skipIf(!ngspice.available)("generic parts simulate in ngspice", () => {
  it("RC low-pass from generic R and C: −3 dB near 1/(2π·10k·100n) ≈ 159 Hz", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-rc", [{ cell: "R", value: "10k", at: [50.8, 50.8] }, { cell: "C", value: "100n", at: [76.2, 50.8] }], { IN: ["R1.1"], OUT: ["R1.2", "C1.1"], GND: ["C1.2"] });
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\nVIN /IN 0 DC 0 AC 1\n.ac dec 40 10 10k", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    const mag = traceOfNet(run.plots[0]!, "/OUT")!;
    const f = run.plots[0]!.x.values;
    const i = mag.y.findIndex((db) => db < -3);
    expect(f[i]!).toBeGreaterThan(140);
    expect(f[i]!).toBeLessThan(180);
    c.close();
  }, 30_000);

  it("common-emitter stage from a generic NPN: base about 0.65 V, collector in the active region", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-bjt", [
      { cell: "Q_NPN", at: [76.2, 50.8] }, { cell: "R", value: "1Meg", at: [50.8, 25.4] }, { cell: "R", value: "1k", at: [101.6, 25.4] },
    ], { VCC: ["R1.1", "R2.1"], B: ["R1.2", "Q1.1"], C: ["R2.2", "Q1.3"], GND: ["Q1.2"] });
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\nVCC /VCC 0 DC 5\n.op", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    const vb = voltageOf(run, "B")!.volts, vc = voltageOf(run, "C")!.volts;
    expect(vb).toBeGreaterThan(0.55);
    expect(vb).toBeLessThan(0.8);
    // Ib ≈ 4.3 µA, bf ≈ 400: Ic ≈ 1.7 mA, so the collector sits a few volts down from 5 V.
    expect(vc).toBeGreaterThan(1);
    expect(vc).toBeLessThan(4.5);
    c.close();
  }, 30_000);

  it("op-amp follower from the generic op-amp: OUT follows IN", async () => {
    const c = await connectSession(url, ben, WebSocket as never);
    await circuit(c, "gen-follower", [{ cell: "OpAmp", at: [76.2, 50.8] }, { cell: "R", value: "10k", at: [127, 50.8] }], {
      IN: ["U1.3"], OUT: ["U1.6", "U1.2", "R1.1"], VP: ["U1.7"], VN: ["U1.4"], GND: ["R1.2"],
    });
    const { run } = await c.call("sim.run", { text: "VGND /GND 0 DC 0\nVIN /IN 0 DC 1.25\nVP /VP 0 DC 5\nVN /VN 0 DC -5\n.op", record: false, facts: false, overlays: false });
    expect(run.error).toBeUndefined();
    expect(Math.abs(voltageOf(run, "OUT")!.volts - 1.25)).toBeLessThan(1e-3);
    c.close();
  }, 30_000);
});
