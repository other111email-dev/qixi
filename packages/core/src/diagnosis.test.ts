import { describe, expect, it } from "vitest";
import { boardLibrary, bringupBoard, ROWS } from "../../../fixtures/faults/board.ts";
import { bringupPlan, checkSupplyRequest, judgeStep, nextStep, planChecks, powerTree, runObservations, supplyBlockers, voltageFromName } from "./bringup.ts";
import { learnedPriors, matchKey, rankCandidates, systemLibrary, UNKNOWN } from "./diagnosis.ts";
import type { Diagnosis, Observation } from "./faults.ts";
import { waveFeatures } from "./wave-features.ts";

const lib = boardLibrary();
const plan = bringupPlan(bringupBoard(), { at: "2026-11-19T00:00:00Z" });
const good = planChecks(plan);
const at = "2026-11-19T10:00:00Z";
const o = (observable: Observation["observable"], state: Observation["state"], value: number | string): Observation => ({ observable, state, value, by: "Ben", at });
// Ground as the reference is no ref (D0117), as the generator writes it.
const R3V3 = { type: "resistance" as const, at: { net: "+3V3" } };
const V3V3 = { type: "dc_voltage" as const, at: { net: "+3V3" } };
const dx = (observations: Observation[], extra: Partial<Diagnosis> = {}) => ({ context: "bringup" as const, ruledOut: [], observations, ...extra });
const rank = (observations: Observation[], extra: Partial<Diagnosis> = {}) => rankCandidates(lib, dx(observations, extra), { good });

describe("differential diagnosis (D0121)", () => {
  it("with no observations ranks by occurrence, keeps an unknown, and starts unpowered", () => {
    const r = rank([]);
    expect(r.candidates[0]!.row).toBe("U1.no_start"); // highest bring-up occurrence
    expect(r.candidates.some((c) => c.row === UNKNOWN)).toBe(true);
    expect(r.next).toBeDefined();
    expect(r.explanation).toContain("ranked by how often");
  });

  it("matches a ground reference written either way, and net names with or without the sheet slash", () => {
    expect(matchKey({ type: "resistance", at: { net: "/+3V3" }, ref: { net: "GND" } }, "unpowered")).toBe(matchKey(R3V3, "unpowered"));
    expect(matchKey({ type: "dc_voltage", at: { net: "+3V3" }, ref: { net: "/AGND" } }, "powered_idle")).toBe(matchKey(V3V3, "powered_idle"));
    expect(matchKey({ type: "dc_voltage", at: { net: "+3V3" }, ref: { net: "+5V" } }, "powered_idle")).not.toBe(matchKey(V3V3, "powered_idle"));
    // The checklist writes ground as no ref, so a measured step is not suggested again.
    expect(plan.steps.find((x) => x.id === "unpowered.+3V3")!.checks[0]!.observable).toEqual(R3V3);
    const r = rank([o({ type: "resistance", at: { net: "/+3V3" }, ref: { net: "GND" } }, "unpowered", 4700), o({ type: "dc_voltage", at: { net: "+3V3" }, ref: { net: "GND" } }, "powered_idle", 0)]);
    expect(r.next?.key).not.toBe(matchKey(R3V3, "unpowered"));
    expect(r.unmatched).toEqual([]);
  });

  it("a row with no opinion on a reading doesn't count as explaining it, nor beat 'unknown' there", () => {
    // Nobody predicts I2C_SCL and no good value is known: every row and the unknown are equally surprised.
    const lib2 = { ...lib, observables: [...lib.observables, { observable: { type: "dc_voltage" as const, at: { net: "I2C_SCL" } }, state: "powered_idle" as const }] };
    const r = rankCandidates(lib2, dx([o({ type: "dc_voltage", at: { net: "I2C_SCL" } }, "powered_idle", 0.1)]), { good: [] });
    const unknown = r.candidates.find((c) => c.row === UNKNOWN)!;
    expect(unknown.probability).toBeCloseTo(unknown.prior, 2);
    expect(r.fit).toBe(0);
  });

  it("a dead 3V3 rail is ambiguous; the next measurement is the cheap unpowered one that separates the short", () => {
    const r = rank([o({ type: "test", id: "rail.+3V3" }, "powered_idle", "fail"), o(V3V3, "powered_idle", 0.02)]);
    const top = r.candidates.slice(0, 4).map((c) => c.row);
    expect(top).toEqual(expect.arrayContaining(["U1.no_start", "C2.crack_short", "R5.open"]));
    // Y1 and R3 don't explain a dead rail.
    expect(r.candidates.find((c) => c.row === "Y1.no_osc")?.probability ?? 0).toBeLessThan(0.02);
    expect(r.next!.state).toBe("unpowered");
    expect(r.next!.observable).toEqual(R3V3);
    expect(r.next!.why).toMatch(/unpowered first/);
    const c2 = r.candidates.find((c) => c.row === "C2.crack_short")!;
    expect(c2.for.join()).toMatch(/predicts below 0\.3 V/);
    // The library's ambiguity group shows.
    expect(r.candidates.find((c) => c.row === "U1.no_start")!.ambiguousWith).toEqual(["U1.thermal_damage"]);
  });

  it("a short to ground settles it, and the others are ruled out by the evidence or ranked low", () => {
    const r = rank([o(V3V3, "powered_idle", 0.02), o(R3V3, "unpowered", 0.4)]);
    expect(r.candidates[0]!.row).toBe("C2.crack_short");
    // C2 alone, or C2 with the regulator it may have cooked: either way C2 is the root cause.
    const c2 = r.candidates.filter((c) => c.rows[0] === "C2.crack_short").reduce((s, c) => s + c.probability, 0);
    expect(c2).toBeGreaterThan(0.85);
    const u1 = r.candidates.find((c) => c.row === "U1.no_start") ?? r.ruledOut.find((x) => x.row === "U1.no_start");
    expect(u1).toBeDefined();
  });

  it("explains a hot regulator as damage from the short (secondary), not as its own cause", () => {
    const r = rank([o(V3V3, "powered_idle", 0.02), o({ type: "sense", kind: "hot", at: "U1" }, "powered_idle", "hot"), o(R3V3, "unpowered", 0.5)]);
    const pair = r.candidates.find((c) => c.kind === "pair" && c.rows.includes("C2.crack_short") && c.rows.includes("U1.thermal_damage"));
    expect(pair?.secondary).toMatch(/damage from C2\.crack_short/);
    const c2 = r.candidates.find((c) => c.row === "C2.crack_short")!;
    expect(c2.for.join()).toMatch(/explained as damage/);
    const u1 = r.candidates.find((c) => c.row === "U1.thermal_damage");
    if (u1) expect(u1.against.join()).toMatch(/may be an effect of C2\.crack_short/);
    expect(r.candidates[0]!.rows).toContain("C2.crack_short");
  });

  it("considers pairs when no single fault explains every abnormal reading", () => {
    // Rail fine, no clock, and I2C SDA stuck low: Y1 and R3 together.
    const r = rank([
      o(V3V3, "powered_idle", 3.3),
      o({ type: "waveform", at: { net: "XOUT" }, feature: "present" }, "running", "absent"),
      o({ type: "dc_voltage", at: { net: "I2C_SDA" } }, "powered_idle", 0.1),
    ]);
    expect(r.pairs).toBe("poor-fit");
    expect(r.candidates[0]!.row).toBe("Y1.no_osc+R3.missing");
    expect(r.explanation).toMatch(/pairs of faults were considered/);
  });

  it("puts 'none of the above' first when nothing in the library fits", () => {
    const r = rank([o(V3V3, "powered_idle", 1.2)]);
    expect(r.candidates[0]!.row).toBe(UNKNOWN);
    expect(r.candidates[0]!.for[0]).toMatch(/no single fault/);
  });

  it("keeps rows a person ruled out visible, with why", () => {
    const r = rank([o(V3V3, "powered_idle", 0)], { ruledOut: [{ row: "R5.open", by: "Ben", why: "EN measured 5 V on the scope" }] });
    expect(r.candidates.some((c) => c.row === "R5.open")).toBe(false);
    expect(r.ruledOut[0]).toMatchObject({ row: "R5.open", by: "Ben", how: "person" });
    expect(r.explanation).toContain("Ben: EN measured 5 V");
  });

  it("learns priors from confirmed root causes, per context", () => {
    const before = learnedPriors(ROWS, "bringup");
    const confirmed = Array.from({ length: 10 }, () => ({ row: "R5.open", context: "bringup" as const, repaired: true }));
    const after = learnedPriors(ROWS, "bringup", confirmed);
    expect(after.get("R5.open")!).toBeGreaterThan(before.get("R5.open")! * 3);
    // Field confirmations don't change bring-up priors.
    expect(learnedPriors(ROWS, "bringup", confirmed.map((c) => ({ ...c, context: "field" as const }))).get("R5.open")).toBeCloseTo(before.get("R5.open")!);
    const r = rankCandidates(lib, dx([o(V3V3, "powered_idle", 0)]), { good, confirmed });
    expect(r.candidates[0]!.row).toBe("R5.open");
  });

  it("at the system level, swapping a board is a measurement", () => {
    const sys = systemLibrary({ design: "robot", designHash: "s" }, [{ slot: "A1", library: lib }, { slot: "A2", library: { ...lib, design: "other" } }], at);
    expect(sys.rows.map((r) => r.id)).toContain("A2:no_3v3_out");
    const r = rankCandidates(sys, dx([o({ type: "dc_voltage", at: { pin: "A1/J2.1" } }, "powered_idle", 0)]));
    expect(r.next?.observable).toEqual({ type: "test", id: "swap.A1" });
    expect(r.next?.instrument).toMatch(/known-good/);
    const after = rankCandidates(sys, dx([o({ type: "dc_voltage", at: { pin: "A1/J2.1" } }, "powered_idle", 0), o({ type: "test", id: "swap.A1" }, "running", "follows")]));
    expect(after.candidates[0]!.row).toBe("A1:no_3v3_out");
  });
});

describe("bring-up checklist (D0121)", () => {
  it("reads voltages from rail names", () => {
    expect([voltageFromName("+3V3"), voltageFromName("1V8"), voltageFromName("+5V"), voltageFromName("+12V"), voltageFromName("VCC_3.3V"), voltageFromName("-5V"), voltageFromName("VIN")]).toEqual([3.3, 1.8, 5, 12, 3.3, -5, undefined]);
  });

  it("finds the power tree: VIN from the bench, +3V3 from U1 with its enable", () => {
    const t = powerTree(bringupBoard());
    expect(t.roots).toEqual(["VIN"]);
    const r = t.rails.find((x) => x.net === "+3V3")!;
    expect(r).toMatchObject({ parent: "VIN", regulator: "U1", enable: { pin: "U1.4", net: "EN" } });
    expect(r.expect).toMatchObject({ min: 3.235, max: 3.365, method: "calculated" });
  });

  it("orders inspect → unpowered → power → clocks → resets → interfaces, with ids the generator uses", () => {
    const ids = plan.steps.map((s) => s.id);
    expect(ids).toEqual(["inspect.visual", "unpowered.VIN", "unpowered.+3V3", "rail.VIN", "rail.+3V3", "clock.Y1", "reset.NRST", "iface.I2C", "iface.UART"]);
    const vin = plan.steps.find((s) => s.id === "rail.VIN")!;
    // 1.5 × the 20 mA in the knowledge.
    expect(vin.supply).toEqual({ rail: "VIN", volts: 5, currentLimit: 0.03 });
    expect(plan.steps.find((s) => s.id === "rail.+3V3")!.dependsOn).toEqual(["rail.VIN"]);
    const clk = plan.steps.find((s) => s.id === "clock.Y1")!;
    expect(clk.checks[1]!.expect).toMatchObject({ value: 8e6, unit: "Hz" });
    expect(clk.dependsOn).toEqual(["rail.+3V3"]);
    expect(plan.steps.find((s) => s.id === "unpowered.VIN")!.checks[0]!.expect.method).toBe("estimated");
    expect(plan.steps.find((s) => s.id === "reset.NRST")!.checks[0]!.expect).toMatchObject({ min: 2.31 });
  });

  it("judges steps, walks the order, and turns results into observations", () => {
    const rail = plan.steps.find((s) => s.id === "rail.+3V3")!;
    expect(judgeStep(rail, [{ check: 0, value: 3.3 }, { check: 1, value: 2.5 }])).toBe("pass");
    expect(judgeStep(rail, [{ check: 0, value: 0.01 }])).toBe("fail");
    const run = { plan, results: [
      { step: "inspect.visual", status: "pass" as const, values: [], by: "Ben", at },
      { step: "unpowered.VIN", status: "pass" as const, values: [], by: "Ben", at },
      { step: "unpowered.+3V3", status: "pass" as const, values: [], by: "Ben", at },
      { step: "rail.VIN", status: "pass" as const, values: [], by: "Ben", at },
      { step: "rail.+3V3", status: "fail" as const, values: [{ check: 0, value: 0.01, by: "Ben", at }], by: "Ben", at },
    ] };
    const n = nextStep(run);
    expect(n.step).toBeUndefined();
    expect(n.blocked.map((b) => b.step)).toContain("clock.Y1");
    const obs = runObservations(run);
    expect(obs.find((x) => x.observable.type === "dc_voltage")!.value).toBe(0.01);
    expect(obs.filter((x) => x.observable.type === "test").map((x) => `${(x.observable as { id: string }).id}=${x.value}`)).toContain("rail.+3V3=fail");
    // Straight into the diagnosis.
    const r = rankCandidates(lib, dx(obs), { good });
    expect(r.candidates.slice(0, 3).map((c) => c.row)).toContain("U1.no_start");
  });

  it("keeps an agent's supply request inside the plan's limits", () => {
    expect(checkSupplyRequest(plan, { rail: "VIN", volts: 5, currentLimit: 0.03 })).toBeUndefined();
    expect(checkSupplyRequest(plan, { rail: "VIN", volts: 12, currentLimit: 0.03 })).toMatch(/above the plan's 5 V/);
    expect(checkSupplyRequest(plan, { rail: "VIN", volts: 5, currentLimit: 1 })).toMatch(/limit/);
    expect(checkSupplyRequest(plan, { rail: "+3V3", volts: 3.3, currentLimit: 0.01 })).toMatch(/doesn't power/);
    // Not before the unpowered checks (and the inspection) passed; skipped doesn't count.
    expect(supplyBlockers(plan, new Map(), "VIN")).toEqual(["unpowered.VIN", "inspect.visual", "unpowered.+3V3"]);
    const res = new Map([["inspect.visual", { status: "pass" as const }], ["unpowered.VIN", { status: "pass" as const }], ["unpowered.+3V3", { status: "skipped" as const }]]);
    expect(supplyBlockers(plan, res, "VIN")).toEqual(["unpowered.+3V3"]);
    res.set("unpowered.+3V3", { status: "pass" });
    expect(supplyBlockers(plan, res, "VIN")).toEqual([]);
  });
});

describe("waveform features", () => {
  it("measures a square wave and a flat line", () => {
    const t = Array.from({ length: 5000 }, (_, i) => i * 1e-6);
    const sq = t.map((x) => ((x * 1e3) % 1 < 0.25 ? 3.3 : 0));
    const f = waveFeatures(t, sq);
    expect(f.present).toBe("present");
    expect(f.frequency!).toBeCloseTo(1000, -1);
    expect(f.duty!).toBeCloseTo(0.25, 1);
    expect(f.amplitude).toBeCloseTo(3.3);
    expect(waveFeatures(t, t.map(() => 1.65)).present).toBe("absent");
    // One step (a rail coming up) is one edge: not a waveform.
    expect(waveFeatures(t, t.map((x) => (x < 1e-3 ? 0 : 3.3))).present).toBe("absent");
  });
});
