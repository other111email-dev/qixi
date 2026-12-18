/**
 * Bring-up runs and differential diagnosis through the session API (D0121):
 * a failed step opens a diagnosis on the unit, an agent's measurement waits
 * for a person's approval, only a person confirms the root cause, and the
 * confirmation feeds the priors of the next unit of the same design.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { type Actor, connectSession, knowledgeDirFor, type LabPending } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { unitHome } from "@zhinu/kb-host";
import { boardLibrary } from "../../../fixtures/faults/board.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests
const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "bringup,lab"; // the add-on(s) under test (D0127)
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));

const REPO = join(import.meta.dirname, "../../..");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "dx-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;

it("walks a bring-up into a diagnosis, measures through the approval queue, and learns from a confirmed cause", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await s.call("cell.importNetlist", {
    name: "regboard",
    text: part("J1", "Conn") + part("U1", "AMS1117-3.3") + part("C2", "10u") + part("Y1", "8MHz Crystal") + part("U2", "MCU") + part("R1", "10k")
      + net("+5V", "J1-1", "U1-3") + net("+3V3", "U1-2", "C2-1", "U2-1", "R1-1") + net("GND", "J1-2", "U1-1", "C2-2", "U2-2") + net("NRST", "R1-2", "U2-3") + net("XIN", "Y1-1", "U2-4") + net("XOUT", "Y1-2", "U2-5"),
  });
  const item = "projects/regboard/regboard/views/schematic"; // the design: the cell's schematic view (Qixi Q0008)
  await s.call("units.create", { type: "board", serial: "RB-1", item });
  await s.call("units.create", { type: "board", serial: "RB-2", item });

  const plan = await s.call("bringup.plan", { serial: "RB-1" });
  expect(plan.steps.map((x) => x.id)).toEqual(["inspect.visual", "unpowered.+5V", "unpowered.+3V3", "rail.+5V", "rail.+3V3", "clock.Y1", "reset.NRST"]);
  expect(plan.steps.find((x) => x.id === "rail.+5V")!.supply).toEqual({ rail: "+5V", volts: 5, currentLimit: 0.1 });
  expect(plan.text).toContain("guessed from the rail voltages");

  // No library yet: the run still records, and says why there's no diagnosis.
  const run0 = await s.call("bringup.run.start", { serial: "RB-2" });
  const noLib = await s.call("bringup.run.record", { serial: "RB-2", id: run0.run.id, step: "inspect.visual", status: "fail", note: "U1 rotated" });
  expect(noLib.status).toBe("fail");
  expect(noLib.diagnosis).toBeUndefined();
  expect(noLib.results["inspect.visual"]!.note).toMatch(/No diagnosis: No fault library/);

  // The (hand-written) library.
  const lib = boardLibrary("hand");
  lib.rows = lib.rows.map((r) => ({ ...r, predictions: r.predictions.map((p) => (p.observable.type === "supply_current" ? { ...p, observable: { type: "supply_current" as const, rail: "+5V" } } : p)) }));
  const putLibraryFile = () => {
    const kdir = knowledgeDirFor(item, (p) => existsSync(join(WS, p)));
    mkdirSync(join(WS, kdir, "faults"), { recursive: true });
    writeFileSync(join(WS, kdir, "faults", "library.json"), JSON.stringify(lib, null, 2));
  };

  // The library goes with the run (a file in the knowledge folder is pruned by the next save of the design, D0121).
  const run = await s.call("bringup.run.start", { serial: "RB-1", library: lib });
  expect(run.next!.id).toBe("inspect.visual");
  const id = run.run.id;
  await s.call("bringup.run.record", { serial: "RB-1", id, step: "inspect.visual", values: [{ check: 0, value: "ok" }] });
  await s.call("bringup.run.record", { serial: "RB-1", id, step: "unpowered.+5V", values: [{ check: 0, value: 12000 }] });
  // A reading that says short: an agent can't call it a pass; a person can, with why (recorded).
  await expect(bot.call("bringup.run.record", { serial: "RB-1", id, step: "unpowered.+3V3", values: [{ check: 0, value: 2 }], status: "pass" })).rejects.toThrow(/values say fail/);
  await expect(s.call("bringup.run.record", { serial: "RB-1", id, step: "unpowered.+3V3", values: [{ check: 0, value: 2 }], status: "pass" })).rejects.toThrow(/add a note/);
  // Not before the unpowered checks pass: refused for the agent, and for a person without a reason.
  await expect(bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu" })).rejects.toThrow(/unpowered\.\+3V3 must pass before \+5V/);
  await expect(bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu", override: "trust me" })).rejects.toThrow(/only a person/);
  await expect(s.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu" })).rejects.toThrow(/or override/);
  const over = await s.call("bringup.run.record", { serial: "RB-1", id, step: "unpowered.+3V3", values: [{ check: 0, value: 2 }], status: "pass", note: "meter leads were on the wrong rail" });
  expect(over.results["unpowered.+3V3"]!.override).toEqual({ judged: "fail", by: "Ben", note: "meter leads were on the wrong rail" });
  const u33 = await s.call("bringup.run.record", { serial: "RB-1", id, step: "unpowered.+3V3", values: [{ check: 0, value: 4700 }] });
  expect(u33.results["unpowered.+3V3"]!.override).toBeUndefined();
  expect(u33.status).toBe("pass");
  expect(u33.next!.id).toBe("rail.+5V");
  // One check of two: not judged yet.
  const partial = await s.call("bringup.run.record", { serial: "RB-1", id, step: "rail.+5V", values: [{ check: 0, value: 5.01 }] });
  expect(partial.status).toBeUndefined();
  await s.call("bringup.run.record", { serial: "RB-1", id, step: "rail.+5V", values: [{ check: 1, value: 0.004 }] });

  // An agent reads +3V3 from a simulated 34465A (dead rail: 0.02 V); a person approves it first.
  await s.call("lab.simulate", { model: "34465A", signals: { 1: { shape: "dc", offset: 0.02 } } });
  const seen = new Promise<LabPending[]>((resolve) => s.on("labPending", (l) => l.length && resolve(l)));
  const reading = bot.call("bringup.run.read", { serial: "RB-1", id, step: "rail.+3V3", check: 0, instrument: "sim-34465a" });
  const pending = await seen;
  expect(pending[0]!.action).toBe("measure");
  expect(pending[0]!.summary).toMatch(/read sim-34465a \(vdc\).*RB-1.*red on \+3V3, black on GND/);
  await s.call("lab.decide", { id: pending[0]!.id, approve: true });
  const failed = await reading;
  expect(failed.value).toBeCloseTo(0.02, 2);
  expect(failed.status).toBe("fail");
  const dx = failed.diagnosis!;
  expect(dx).toBeDefined();
  expect(dx.run).toBe(id);
  const top = dx.result.candidates.slice(0, 4).map((c) => c.row);
  expect(top).toEqual(expect.arrayContaining(["U1.no_start", "R5.open"]));
  expect(dx.result.candidates.some((c) => c.row === "unknown")).toBe(true);
  // The resistance was fine (4.7 kΩ), so the shorted capacitor fell behind the regulator.
  expect(dx.result.candidates[0]!.row).toBe("U1.no_start");
  expect(dx.result.candidates.find((c) => c.row === "C2.crack_short")?.probability ?? 0).toBeLessThan(0.05);
  expect(failed.blocked.map((b) => b.step)).toContain("clock.Y1");

  // The unit's log links the run, the diagnosis and the readings.
  const unit = await s.call("units.get", { serial: "RB-1" });
  expect(unit.timeline.filter((e) => e.kind === "link").map((e) => (e as { rel: string }).rel)).toEqual(["bringup", "diagnosis"]);
  expect(unit.timeline.some((e) => e.kind === "reading" && e.target === "+3V3" && e.instrument?.model === "34465A")).toBe(true);
  expect(unitHome(WS, "RB-1")).toBe("projects/regboard/regboard/production/units/RB-1"); // a unit lives with its cell (v6)
  const stored = JSON.parse(readFileSync(join(WS, unitHome(WS, "RB-1")!, "diagnoses", `${dx.diagnosis.id}.json`), "utf8"));
  expect(stored.kind).toBe("diagnosis");
  expect(stored.observations.find((o: { observable: { type: string } }) => o.observable.type === "dc_voltage").by).toBe("Ben");

  // Next measurement, shown as probes on the schematic.
  const next = await s.call("diagnosis.next", { serial: "RB-1", id: dx.diagnosis.id });
  expect(next.next).toBeDefined();
  expect(next.text).toMatch(/^Next:/);

  // An agent rules one out; only a person confirms.
  const ro = await bot.call("diagnosis.ruleOut", { serial: "RB-1", id: dx.diagnosis.id, row: "R5.open", why: "EN measured 5 V" });
  expect(ro.result.ruledOut[0]).toMatchObject({ row: "R5.open", by: "Ben", how: "person" });
  expect(ro.result.ruledOut[0]!.why).toContain("recorded by test-model");
  await expect(bot.call("diagnosis.confirm", { serial: "RB-1", id: dx.diagnosis.id, row: "U1.no_start", repaired: true })).rejects.toThrow(/Only a person/);
  const conf = await s.call("diagnosis.confirm", { serial: "RB-1", id: dx.diagnosis.id, row: "U1.no_start", repaired: true, note: "replaced U1" });
  expect(conf.diagnosis.confirmed).toMatchObject({ row: "U1.no_start", by: "Ben", repaired: true });
  expect(conf.diagnosis.closed).toBe(true);
  await expect(s.call("diagnosis.observe", { serial: "RB-1", id: dx.diagnosis.id, observations: [{ observable: { type: "sense", kind: "hot", at: "U1" }, state: "powered_idle", value: "hot" }] })).rejects.toThrow(/closed/);
  await expect(s.call("diagnosis.observeCapture", { serial: "RB-1", id: dx.diagnosis.id, path: "x.csv", net: "XOUT" })).rejects.toThrow(/closed/);
  const after = await s.call("units.get", { serial: "RB-1" });
  expect(after.timeline.some((e) => e.kind === "repair" && e.text.includes("U1.no_start"))).toBe(true);

  // The confirmation raises U1.no_start's prior on the next unit of the design.
  // From the design's library file this time.
  putLibraryFile();
  const d2 = await s.call("diagnosis.start", { serial: "RB-2", observations: [] });
  expect(d2.library.path).toMatch(/faults\/library\.json$/);
  const p2 = d2.result.candidates.find((c) => c.row === "U1.no_start")!.prior;
  const fresh = await s.call("diagnosis.start", { serial: "RB-2", observations: [], library: { ...lib, rows: lib.rows } });
  expect(p2).toBeCloseTo(fresh.result.candidates.find((c) => c.row === "U1.no_start")!.prior);
  const base = (lib.rows.find((r) => r.id === "U1.no_start")!.occurrence.bringup ?? 0) / lib.rows.reduce((t, r) => t + (r.occurrence.bringup ?? 0), 0) * 0.95;
  expect(p2).toBeGreaterThan(base);

  // Listing.
  const list = await s.call("diagnosis.list", { serial: "RB-1" });
  expect(list[0]).toMatchObject({ unit: "RB-1", closed: true });

  // The supply through D0118: limits from the plan first, then the supply's own checks; an agent's write is ONE approval.
  await expect(bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 12, currentLimit: 0.1, instrument: "psu" })).rejects.toThrow(/above the plan's 5 V/);
  await s.call("lab.simulate", { model: "SUPPLY", id: "psu", loads: { 1: { ohms: 100 } } });
  const card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === "psu")!;
  await expect(bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu" })).rejects.toThrow(/Which channel of psu powers \+5V/);
  await s.call("lab.instrument.save", { card: { ...card, supply: { limits: { "1": { maxVolts: 6, maxCurrent: 0.5, rail: "+5V" } } } } });
  const asked: LabPending[] = [];
  const onPending = (l: LabPending[]) => {
    for (const p of l) {
      if (asked.some((a) => a.id === p.id)) continue;
      asked.push(p);
      void s.call("lab.decide", { id: p.id, approve: true });
    }
  };
  s.on("labPending", onPending);
  const powered = await bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu" });
  expect(asked.length).toBe(1);
  expect(asked[0]).toMatchObject({ action: "supply", instrument: "psu", supply: { channel: 1, volts: 5, currentLimit: 0.1, output: true } });
  expect(powered.channel).toMatchObject({ channel: 1, output: true, mode: "CV" });
  expect(powered.channel!.measuredCurrent).toBeCloseTo(0.05, 2);
  // Off never waits.
  const off = await bot.call("bringup.supply", { serial: "RB-1", id, rail: "+5V", volts: 5, currentLimit: 0.1, instrument: "psu", output: false });
  expect(off.channel).toMatchObject({ output: false });
  expect(asked.length).toBe(1);
  s.close();
  bot.close();
}, 30000);

it("a library from faults.generate: a failed bring-up step is ranked against the generated rows (D0117 + D0121)", async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  await s.call("cell.importNetlist", {
    name: "genboard",
    text: part("J1", "Conn") + part("U1", "AMS1117-3.3") + part("C2", "10u") + part("Y1", "8MHz Crystal") + part("U2", "MCU") + part("R1", "10k")
      + net("+5V", "J1-1", "U1-3") + net("+3V3", "U1-2", "C2-1", "U2-1", "R1-1") + net("GND", "J1-2", "U1-1", "C2-2", "U2-2") + net("NRST", "R1-2", "U2-3") + net("XIN", "Y1-1", "U2-4") + net("XOUT", "Y1-2", "U2-5"),
  });
  const item = "projects/genboard/genboard/views/schematic";
  await s.call("units.create", { type: "board", serial: "GB-1", item });
  const gen = await s.call("faults.generate", { ngspice: false });
  expect(gen.rows).toBeGreaterThan(20);
  // The library is the design's stored one (no library passed).
  const run = await s.call("bringup.run.start", { serial: "GB-1" });
  const id = run.run.id;
  await s.call("bringup.run.record", { serial: "GB-1", id, step: "inspect.visual", values: [{ check: 0, value: "ok" }] });
  // Ground written as a ref here: the generated rows have none; they still meet.
  const r = await s.call("bringup.run.record", { serial: "GB-1", id, step: "unpowered.+3V3", values: [{ check: 0, value: 2 }] });
  expect(r.status).toBe("fail");
  const dx = r.diagnosis!;
  expect(dx.library.path).toMatch(/derived\/faults\/library\.json$/); // generated, so derived (e19, Qixi Q0012)
  const top = dx.result.candidates.slice(0, 5);
  expect(top[0]!.kind).not.toBe("unknown");
  // The top rows short +3V3 (C2 cracked or bridged, a bridge at U1 or U2), straight from the generator.
  expect(top.filter((c) => /^(C2|U1|U2|R1)\./.test(c.row ?? c.rows[0] ?? "")).length).toBeGreaterThanOrEqual(3);
  expect(dx.text).toMatch(/C2/);
  // Rows show whether a person checked them (D0117 verification): none has yet.
  expect(dx.text).toMatch(/unverified/);
  s.close();
}, 30000);
