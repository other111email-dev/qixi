/** Crystal/oscillator stand-ins and the model library's checks (D0122), without ngspice. */
import { describe, expect, it } from "vitest";
import type { RawPlot } from "./sim-raw.ts";
import {
  checkCommands, checkDeck, checksPass, docHash, evaluateCheck, isUsable, lintModel, modelForPart, modelPinMap, readModelDoc, openvafMessages, osdiWrapper, type SimCheck, SimModelDoc, unsafeModel, unsafeVerilogA,
} from "./sim-models.ts";
import { ldoTemplate } from "./model-fit.ts";
import { frequencyOf, siNumber, standInById, standInParams, standIns, suggestStandIns } from "./sim-standins.ts";

describe("crystal and oscillator stand-ins", () => {
  it("suggests the oscillator for Ben's Y1 Oscillator:XO32 1MHz, and nothing that doesn't fit", () => {
    expect(suggestStandIns("Y1", "Oscillator:XO32", "1MHz", 4)).toEqual(["oscillator"]);
    expect(suggestStandIns("X1", "Oscillator:ASE-xxxMHz", "ASE-16MHz", 4)[0]).toBe("oscillator");
    expect(suggestStandIns("Y2", "Device:Crystal", "16MHz", 2)).toEqual(["crystal"]);
    expect(suggestStandIns("Y3", "Device:Crystal_GND24", "8MHz", 4)[0]).toBe("crystal");
    // A part nothing names: prefix suggestions only (none for an unknown prefix).
    expect(suggestStandIns("Z9", "Mystery:Thing", "ABC123", 6)).toEqual([]);
  });

  it("reads the frequency from the value or a Frequency field", () => {
    expect(frequencyOf("1MHz")).toBe(1e6);
    expect(frequencyOf("XO32 1MHz")).toBe(1e6);
    expect(frequencyOf("32.768kHz")).toBeCloseTo(32768);
    expect(frequencyOf("16M")).toBe(16e6);
    expect(frequencyOf("XO32", { Frequency: "25 MHz" })).toBe(25e6);
    expect(frequencyOf("XO32")).toBeUndefined();
    expect(siNumber("16Meg")).toBe(16e6);
    expect(siNumber("10f")).toBeCloseTo(1e-14);
  });

  it("takes the oscillator's frequency from the part and drives its output from the supply pin", () => {
    const s = standInById("oscillator")!;
    const p = standInParams(s, "1MHz", {});
    expect(p["freq"]).toBe("1Meg");
    const { lines, models } = s.spice("XY1", ["clk", "0", "vcc", "vcc"], p);
    expect(lines[0]).toMatch(/^XY1 clk 0 vcc vcc zhinu_osc_XY1$/);
    expect(models[0]).toMatch(/PULSE\(0 1 0 5\.000e-9 5\.000e-9 4\.95\d*e-7 1\.000000e-6\)/);
    expect(models[0]).toMatch(/Bo oi com V = v\(clk\) \* v\(vcc,com\) \* u\(v\(en,com\)/);
    // Without a supply pin it swings to vhigh, and says so.
    const bare = s.spice("XY1", ["clk", "0", undefined, undefined], p);
    expect(bare.models[0]).toMatch(/V = v\(clk\) \* 3\.3$/m);
    expect(bare.notes[0]).toMatch(/supply pin not wired/);
    // A picked value wins over the part's.
    expect(standInParams(s, "1MHz", {}, { freq: "2Meg" })["freq"]).toBe("2Meg");
  });

  it("builds a Butterworth–Van Dyke crystal whose motional arm resonates at the frequency", () => {
    const s = standInById("crystal")!;
    const p = standInParams(s, "16MHz", {});
    const m = s.spice("XY2", ["a", "b"], p).models[0]!;
    const lm = Number(m.match(/^Lm m1 m2 (\S+)$/m)![1]);
    const cm = 10e-15;
    expect(1 / (2 * Math.PI * Math.sqrt(lm * cm))).toBeCloseTo(16e6, -1);
    expect(m).toMatch(/^C0 a b 3p$/m);
    // With a load capacitance, the series resonance sits a little below the labelled (load) frequency.
    const withCl = s.spice("XY2", ["a", "b"], { ...p, cl: "18p" }).models[0]!;
    const fs = 1 / (2 * Math.PI * Math.sqrt(Number(withCl.match(/^Lm m1 m2 (\S+)$/m)![1]) * cm));
    expect(fs).toBeLessThan(16e6);
    expect(fs * (1 + cm / (2 * (3e-12 + 18e-12)))).toBeCloseTo(16e6, -1);
    // Watch crystals get watch-crystal defaults (FITTED).
    expect(standInParams(s, "32.768kHz", {})).toMatchObject({ esr: "50k", cm: "3f" });
  });
});

const diode = `.subckt D1N4148Z a k
D1 a k dz
.model dz D(is=2.52n n=1.752 rs=0.568)
.ends`;

const vfCheck: SimCheck = {
  id: "vf", quantity: "forward voltage", unit: "V",
  bench: "I1 0 a DC 10m\nXDUT a 0 {model}", analysis: "dc I1 1m 100m 1m",
  measure: { kind: "at", vector: "v(a)" },
  points: [{ x: "10m", expect: 0.72, rel: 0.05, from: "datasheet", where: "Fig. 2 typ" }, { x: 0.1, expect: 1.0, rel: 0.1, from: "datasheet" }],
};

const doc = (over: Partial<SimModelDoc> = {}): SimModelDoc =>
  SimModelDoc.parse({
    id: "sim-model:1N4148", kind: "sim-model", title: "1N4148", simModelSchemaVersion: 1,
    part: { mpn: "1N4148", aliases: ["1N4148W"] }, form: "subckt", file: "1N4148.lib", name: "D1N4148Z", ports: ["a", "k"],
    datasheet: { source: "test" }, method: "test", checks: [vfCheck], ...over,
  });

/** A raw plot as ngspice would write it: scale first, then zm. */
const plot = (xs: number[], ys: number[], name = "zm", imag?: number[]): RawPlot => ({
  title: "", plotname: "", complex: !!imag, points: xs.length,
  vectors: [{ name: "x", type: "", real: xs }, { name, type: "", real: ys, ...(imag ? { imag } : {}) }],
});

describe("model checks against the datasheet", () => {
  it("builds the bench deck with the model in it and measures zm", () => {
    const d = doc();
    const deck = checkDeck({ doc: d, text: diode }, vfCheck);
    expect(deck).toContain(".subckt D1N4148Z a k");
    expect(deck).toMatch(/^XDUT a 0 D1N4148Z$/m);
    expect(deck.trimEnd().endsWith(".end")).toBe(true);
    expect(checkCommands(vfCheck)).toEqual(["dc I1 1m 100m 1m", "let zm = v(a)"]);
  });

  it("passes points within tolerance and fails the rest, with the error per point", () => {
    const xs = [0.001, 0.01, 0.05, 0.1];
    const ok = evaluateCheck(vfCheck, plot(xs, [0.6, 0.73, 0.88, 0.97]));
    expect(ok.pass).toBe(true);
    expect(ok.points[0]!.got).toBeCloseTo(0.73);
    expect(ok.points[0]!.relError).toBeCloseTo(0.0139, 3);
    const bad = evaluateCheck(vfCheck, plot(xs, [0.6, 0.9, 0.95, 0.97]));
    expect(bad.pass).toBe(false);
    expect(bad.points.map((p) => p.pass)).toEqual([false, true]);
    // Interpolated between grid points; ngspice's i(zm) name for a current-typed vector also counts.
    const mid = evaluateCheck({ ...vfCheck, points: [{ x: 0.0055, expect: 0.665, from: "datasheet" }] }, plot(xs, [0.6, 0.73, 0.88, 0.97], "i(zm)"));
    expect(mid.points[0]!.got).toBeCloseTo(0.665);
    // Datasheet limits: "VF max 1 V" passes anywhere below 1 V, fails above.
    const lim = { ...vfCheck, points: [{ x: 0.1, expect: 1.0, bound: "max" as const, from: "datasheet" as const }] };
    expect(evaluateCheck(lim, plot(xs, [0.6, 0.73, 0.88, 0.97])).pass).toBe(true);
    expect(evaluateCheck(lim, plot(xs, [0.6, 0.73, 0.88, 1.02])).pass).toBe(false);
    expect(evaluateCheck({ ...lim, points: [{ ...lim.points[0]!, bound: "min" as const, expect: 0.9 }] }, plot(xs, [0.6, 0.73, 0.88, 0.97])).pass).toBe(true);
    // Nothing measured: a failed check with the reason.
    expect(evaluateCheck(vfCheck, undefined, "singular matrix")).toMatchObject({ pass: false, error: "singular matrix" });
  });

  it("reads results in an older form: judged again from what was measured, never passed without it", () => {
    const xs = [0.001, 0.01, 0.05, 0.1], r = evaluateCheck(vfCheck, plot(xs, [0.6, 0.73, 0.88, 0.97])), d = doc();
    const whole = { ...d, validation: { at: "t", by: "x", simulator: "s", modelHash: docHash({ doc: d, text: diode }), pass: true, checks: [r] } };
    const read = (f: (q: Record<string, unknown>, i: number) => void, more: object = {}) => {
      const raw = JSON.parse(JSON.stringify({ ...whole, ...more }));
      raw.validation.checks[0].points.forEach(f);
      const got = readModelDoc(raw);
      return { v: got.validation, pass: checksPass({ doc: got, text: diode }) };
    };
    // Nothing missing: as it is. The margins and sources missing: worked out, the same as they were.
    expect(read(() => {}).v).toEqual(whole.validation);
    expect(read((q) => { for (const k of ["allowed", "from", "error", "relError"]) delete q[k]; })).toEqual({ v: whole.validation, pass: true });
    // No measured value: it says "passed", and it doesn't count.
    const none = read((q, i) => { if (i === 0) delete q["got"]; });
    expect([none.pass, none.v!.pass, none.v!.checks[0]!.pass]).toEqual([false, false, false]);
    expect(none.v!.checks[0]!.points[0]).toMatchObject({ got: null, error: null, relError: null, pass: false });
    // A measured value outside the tolerance, though the file says "passed"; and one the file says failed.
    expect(read((q) => { delete q["allowed"]; q["got"] = 5; }).pass).toBe(false);
    expect(read((q) => { delete q["allowed"]; q["pass"] = false; }).pass).toBe(false);
    // All there, and still not true: nothing measured, or a value outside the tolerance.
    expect(read((q, i) => { if (i === 0) q["got"] = null; }).pass).toBe(false);
    expect(read((q) => { q["got"] = 999; }).v).toMatchObject({ pass: false, checks: [{ pass: false }] });
    // Results of other checks: none at all.
    expect(read((q) => { delete q["allowed"]; q["expect"] = 9; })).toEqual({ v: undefined, pass: false });
  });

  it("finds peaks, minima and crossings (crystal fs and ESR, GBW)", () => {
    const f = Array.from({ length: 101 }, (_, i) => 15.99e6 + i * 200);
    const i = f.map((x) => 1 / Math.hypot(40, (x - 16.0003e6) / 50));
    const fs = evaluateCheck({ ...vfCheck, measure: { kind: "x_at_max", vector: "mag(i(vt))" }, points: [{ expect: 16.0003e6, rel: 1e-6, from: "datasheet" }] }, plot(f, i));
    expect(fs.pass).toBe(true);
    const esr = evaluateCheck({ ...vfCheck, measure: { kind: "min", vector: "1/mag(i(vt))" }, points: [{ expect: 40, abs: 1, from: "datasheet" }] }, plot(f, i.map((v) => 1 / v)));
    expect(esr.pass).toBe(true);
    const gbw = evaluateCheck({ ...vfCheck, measure: { kind: "x_at_level", vector: "db(v(out))", level: 0 }, points: [{ expect: 1e6, rel: 0.02, from: "datasheet" }] }, plot([1e5, 1e6, 1e7], [20, 0, -20]));
    expect(gbw.points[0]!.got).toBeCloseTo(1e6);
    // Complex values (AC) are compared by magnitude.
    expect(evaluateCheck({ ...vfCheck, measure: { kind: "max", vector: "v(out)" }, points: [{ expect: 5, from: "datasheet" }] }, plot([1, 2], [3, 0], "zm", [4, 1])).points[0]!.got).toBe(5);
  });

  it("refuses unsafe text and lints the ladder rules", () => {
    expect(unsafeModel(doc(), ".control\nshell rm -rf ~\n.endc")).toEqual(["model: no .control blocks (the harness runs the analysis)"]);
    expect(unsafeModel(doc(), '.include "/etc/passwd"')[0]).toMatch(/self-contained/);
    expect(unsafeModel(doc({ checks: [{ ...vfCheck, analysis: "op; shell ls" }] }), diode)[0]).toMatch(/analysis/);
    expect(unsafeModel(doc({ checks: [{ ...vfCheck, measure: { kind: "at", vector: "v(a); quit" } }] }), diode)[0]).toMatch(/vector/);
    expect(lintModel(doc(), diode)).toEqual([]);
    expect(lintModel(doc({ ports: ["k", "a"] }), diode)[0]).toMatch(/has ports "a k"/);
    const va = doc({ form: "verilog-a", name: "vres", ports: ["p", "n"], checks: [{ ...vfCheck, bench: "XDUT a 0 {model}" }] });
    expect(lintModel(va, "module vres(p, n); endmodule")).toEqual(["Verilog-A is the last rung of the ladder: say in whyThisForm why a subcircuit or behavioural model isn't enough"]);
    expect(unsafeModel(va, 'module vres(p,n); initial $fopen("x"); endmodule')[0]).toMatch(/file or system/);
    expect(osdiWrapper("vres", ["p", "n"], "r=1k")).toBe(".subckt vres p n\n* Zhinü: Verilog-A module vres (compiled to OSDI with OpenVAF, loaded with pre_osdi)\n.model vres_va vres r=1k\nN1 p n vres_va\n.ends");
  });

  it("Verilog-A may include only the standard headers and use no file or system tasks (D0132)", () => {
    expect(unsafeVerilogA('`include "disciplines.vams"\n`include "constants.vams"\nmodule m(a); endmodule')).toBeUndefined();
    expect(unsafeVerilogA('`include "/etc/passwd"\nmodule m(a); endmodule')).toMatch(/isn't allowed/);
    expect(unsafeVerilogA('`include "../../secret.va"')).toMatch(/isn't allowed/);
    expect(unsafeVerilogA("analog I(a) <+ $table_model(V(a), \"data.tbl\");")).toMatch(/file or system/);
    expect(unsafeVerilogA('analog begin $fstrobe(fd, "x"); end')).toMatch(/file or system/);
    expect(unsafeVerilogA("analog I(a) <+ V(a) / $vt;")).toBeUndefined();
  });

  it("OpenVAF's errors in plain lines, naming the model's file (D0132; FITTED to OpenVAF 23.5.0)", () => {
    const out = [
      "error: 'q' was not found in the current scope",
      "  --> /tmp/zhinu-openvaf-x1/model.va:4:26",
      "  |",
      "4 |   analog I(p, n) <+ V(p, q) / r;",
      "  |                          ^ not found",
      "",
      "\u001b[31merror\u001b[0m: could not compile `model.va` due to 1 previous error",
    ].join("\n");
    expect(openvafMessages(out, "common/sim-models/X/X.va")).toEqual(["common/sim-models/X/X.va line 4: 'q' was not found in the current scope (analog I(p, n) <+ V(p, q) / r;)"]);
    expect(openvafMessages("Segmentation fault\n")).toEqual(["Segmentation fault"]);
  });

  it("uses a model for a part only when it is the default and its checks passed for this exact text", () => {
    const d = doc();
    const e = { doc: d, text: diode };
    const passed = { ...e, doc: { ...d, default: true, validation: { at: "", by: "", simulator: "", modelHash: docHash(e), pass: true, checks: [] } } };
    expect(isUsable(e)).toBe(false);
    expect(checksPass(passed)).toBe(true);
    expect(isUsable(passed)).toBe(true);
    // Edit the model text: the old validation no longer counts.
    expect(isUsable({ ...passed, text: diode.replace("2.52n", "3n") })).toBe(false);
    // Matched by part number, alias or value.
    expect(modelForPart([passed], "Device:D", "1N4148", {})).toBe(passed);
    expect(modelForPart([passed], "Device:D", "D", { MPN: "1n4148w" })).toBe(passed);
    expect(modelForPart([passed], "Device:D", "BAT54", {})).toBeUndefined();
    // Pins: by name, else by position.
    expect(modelPinMap(d, [{ number: "1", name: "K" }, { number: "2", name: "A" }])).toEqual(["2", "1"]);
    expect(modelPinMap({ ports: ["a", "k"], pins: { "1": "k", "2": "a" } }, [{ number: "1", name: "~" }, { number: "2", name: "~" }])).toEqual(["2", "1"]);
  });
});

it("no model Qixi writes has a port called gnd: ngspice ties it to node 0, wrong with a lifted ground pin (batch 43 l3)", () => {
  const reg = standIns.find((x) => x.label.startsWith("Linear regulator"))!, osc = standIns.find((x) => x.id === "oscillator")!;
  const text = [reg.spice("XU1", ["i", "g", "o"], { vout: "5", dropout: "2" }), osc.spice("XY1", ["o", "g", "v", "e"], { freq: "1Meg", vhigh: "3.3", rise: "5n" })].flatMap((x) => x.models).join("\n");
  expect(text).toMatch(/\.subckt \S+ in com out/);
  expect(text).not.toMatch(/\bgnd\b/i);
  const ldo = ldoTemplate({ part: { mpn: "X1" }, pins: [], characteristics: [] } as never);
  expect(ldo.ports).toEqual(["vin", "vout", "com"]);
  expect(ldo.text).not.toMatch(/\bgnd\b/i);
});
