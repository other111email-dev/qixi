/**
 * Three Verilog-A models as an agent writes them with `sim_model_write`
 * (D0122, D0132): the arguments of the tool call, with the module text from
 * the .va files beside this one. Used by the real-OpenVAF tests
 * (packages/server/src/veriloga.test.ts) and the demo
 * (scripts/veriloga-demo.ts) on fixtures/kicad/sim_veriloga.
 *
 * Written by claude-opus-5-5 for Ben, 2026-11-20. Unverified: no person has
 * checked these numbers against the datasheets. The datasheet values are from
 * the agent's knowledge of these well-known parts, not read from a PDF in the
 * session; anything not a datasheet number is marked FITTED.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

const va = (file: string) => readFileSync(join(import.meta.dirname, file), "utf8");

/** Arguments of the agent tool sim_model_write (snake_case why_this_form, as the tool takes it). */
export interface ToolWrite {
  part: { mpn: string; manufacturer?: string; aliases: string[] };
  form: "verilog-a";
  text: string;
  name: string;
  ports: string[];
  pins?: Record<string, string>;
  vaParams?: string;
  datasheet: { source: string; revision?: string; pages?: string };
  method: string;
  why_this_form: string;
  numbers: { name: string; value: string; unit?: string; from: "datasheet" | "FITTED"; where?: string }[];
  checks: unknown[];
  limits?: string;
}

/** The sanity model: a diode (a SPICE .model would do; this checks the OSDI path on a part everyone knows). */
export const diode: ToolWrite = {
  part: { mpn: "1N4148", manufacturer: "onsemi", aliases: ["1N4148W", "1N914"] },
  form: "verilog-a",
  text: va("1N4148.va"),
  name: "d1n4148_va",
  ports: ["a", "k"],
  pins: { A: "a", K: "k" },
  vaParams: "cjo=2p",
  datasheet: { source: "1N4148 / 1N914 small signal fast switching diode (onsemi, Vishay): electrical characteristics table" },
  method: "Shockley junction with series resistance (internal node), transit time and junction capacitance. is, n, rs fitted to a typical forward curve; cjo below the datasheet's 4 pF maximum.",
  why_this_form: "Sanity check of the Verilog-A path on a part with a well-known model: a SPICE D model would do the same.",
  numbers: [
    { name: "is", value: "2.52n", unit: "A", from: "FITTED", where: "typical forward curve" },
    { name: "n", value: "1.752", from: "FITTED", where: "typical forward curve" },
    { name: "rs", value: "0.568", unit: "Ω", from: "FITTED", where: "typical forward curve" },
    { name: "cjo", value: "2p", unit: "F", from: "FITTED", where: "below CD max 4 pF" },
    { name: "tt", value: "4n", unit: "s", from: "datasheet", where: "trr max 4 ns" },
    { name: "VF max", value: "1", unit: "V", from: "datasheet", where: "VF at IF 10 mA" },
    { name: "IR max", value: "25n", unit: "A", from: "datasheet", where: "IR at VR 20 V" },
  ],
  checks: [
    { id: "vf", quantity: "forward voltage", unit: "V", bench: "I1 0 a DC 10m\nXDUT a 0 {model}", analysis: "dc I1 1m 100m 1m", measure: { kind: "at", vector: "v(a)" }, points: [
      { x: "10m", expect: 1.0, bound: "max", from: "datasheet", where: "VF max 1 V at IF 10 mA" },
      { x: "10m", expect: 0.7, rel: 0.05, from: "FITTED", where: "typical forward curve, about 0.7 V at 10 mA" },
    ] },
    { id: "ir", quantity: "reverse current at 20 V", unit: "A", bench: "V1 k 0 DC 20\nXDUT 0 k {model}", analysis: "op", measure: { kind: "at", vector: "abs(i(v1))" }, points: [
      { expect: 25e-9, bound: "max", from: "datasheet", where: "IR max 25 nA at VR 20 V, 25 °C" },
    ] },
    { id: "cd", quantity: "capacitance at 0 V, 1 MHz", unit: "F", bench: "V1 a 0 DC 0 AC 1\nXDUT a 0 {model}", analysis: "ac lin 1 1Meg 1Meg", measure: { kind: "at", vector: "mag(i(v1))/(2*pi*frequency)" }, points: [
      { expect: 4e-12, bound: "max", from: "datasheet", where: "CD max 4 pF at VR 0, f 1 MHz" },
    ] },
  ],
  limits: "No reverse breakdown (100 V), no temperature dependence beyond $vt, no reverse-recovery shape beyond the transit time.",
};

/** Ben's case: a crystal (no SPICE model from the maker; the op-amp stand-in was being offered for Y1). */
export const crystal: ToolWrite = {
  part: { mpn: "ABM8-16.000MHZ-B2-T", manufacturer: "Abracon", aliases: ["ABM8-16.000MHZ"] },
  form: "verilog-a",
  text: va("ABM8-16.000MHZ-B2-T.va"),
  name: "xtal_bvd",
  ports: ["a", "b"],
  pins: { "1": "a", "2": "b" },
  vaParams: "fl=16e6 cl=18e-12 esr=40 cm=6e-15 c0=2.5e-12",
  datasheet: { source: "Abracon ABM8 series 3.2 × 2.5 mm SMD crystal: 16.000 MHz, B2 = 18 pF load" },
  method: "Butterworth-Van Dyke: motional Rm, Lm, Cm in parallel with C0. Lm is worked out from the labelled frequency and the load capacitance, so fs = fL / (1 + Cm / (2 (C0 + CL))).",
  why_this_form: "Ben's case of a part with no SPICE model. A BVD subcircuit (Zhinü's crystal stand-in is one) would also work; this one is written in Verilog-A to show the path, with Lm derived from fL and CL inside the module.",
  numbers: [
    { name: "fL", value: "16", unit: "MHz", from: "datasheet", where: "part number: 16.000 MHz" },
    { name: "CL", value: "18", unit: "pF", from: "datasheet", where: "B2 suffix: 18 pF load" },
    { name: "ESR", value: "40", unit: "Ω", from: "FITTED", where: "typical for 16 MHz 3.2 × 2.5 mm crystals; check the datasheet's maximum" },
    { name: "Cm", value: "6", unit: "fF", from: "FITTED", where: "typical motional capacitance" },
    { name: "C0", value: "2.5", unit: "pF", from: "FITTED", where: "typical shunt capacitance" },
  ],
  checks: [
    { id: "fl", quantity: "frequency with its 18 pF load", unit: "Hz", bench: "V1 in 0 AC 1\nVT in a 0\nCL a b 18p\nXDUT b 0 {model}", analysis: "ac lin 4001 15.995Meg 16.005Meg", measure: { kind: "x_at_max", vector: "mag(i(vt))" }, points: [
      { expect: 16e6, rel: 30e-6, from: "datasheet", where: "16.000 MHz at CL 18 pF (30 ppm allowed: FITTED, not the datasheet's tolerance)" },
    ] },
    { id: "fs", quantity: "series resonance", unit: "Hz", bench: "V1 in 0 AC 1\nVT in a 0\nXDUT a 0 {model}", analysis: "ac lin 4001 15.993Meg 16.003Meg", measure: { kind: "x_at_max", vector: "mag(i(vt))" }, points: [
      { expect: 15997660, rel: 5e-6, from: "FITTED", where: "fL / (1 + Cm / (2 (C0 + CL))) with the FITTED Cm and C0" },
    ] },
    { id: "esr", quantity: "impedance at series resonance", unit: "Ω", bench: "V1 in 0 AC 1\nVT in a 0\nXDUT a 0 {model}", analysis: "ac lin 4001 15.993Meg 16.003Meg", measure: { kind: "min", vector: "1/mag(i(vt))" }, points: [
      { expect: 40, rel: 0.05, from: "FITTED", where: "the FITTED ESR" },
    ] },
  ],
  limits: "One mode (no overtones or spurious modes), no drive-level dependence, no temperature drift, no ageing.",
};

/** A behavioural part: a regulator with dropout, current limit and ground-pin current. */
export const regulator: ToolWrite = {
  part: { mpn: "AMS1117-3.3", manufacturer: "Advanced Monolithic Systems", aliases: ["AMS1117-3.3V", "LM1117-3.3"] },
  form: "verilog-a",
  text: va("AMS1117-3.3.va"),
  name: "ams1117",
  ports: ["vin", "vout", "gnd"],
  pins: { VI: "vin", VO: "vout", GND: "gnd" },
  datasheet: { source: "AMS1117 1 A low dropout voltage regulator (Advanced Monolithic Systems): electrical characteristics, fixed 3.3 V" },
  method: "Behavioural: a high-gain error amplifier drives a pass device limited to the current limit; the pass current is also limited by the headroom (dropout = vd0 + rdo · Iout, soft-plus); a soft minimum joins the two. Ground-pin current from VI to GND.",
  why_this_form: "A B-source subcircuit could do this too; written in Verilog-A to show a behavioural part with smooth limits (tanh, soft-plus, soft minimum) in one readable module.",
  numbers: [
    { name: "Vout", value: "3.3", unit: "V", from: "datasheet", where: "output voltage 3.267 / 3.300 / 3.333 V at 10 mA, 25 °C" },
    { name: "dropout", value: "1.1", unit: "V", from: "datasheet", where: "dropout typ 1.1 V at 800 mA (max 1.3 V)" },
    { name: "current limit", value: "0.9", unit: "A", from: "datasheet", where: "current limit min 900 mA" },
    { name: "ilim", value: "1.1", unit: "A", from: "FITTED", where: "between the datasheet minimum and maximum" },
    { name: "vd0", value: "1.0", unit: "V", from: "FITTED", where: "dropout at light load" },
    { name: "rdo", value: "0.125", unit: "Ω", from: "FITTED", where: "so the dropout is 1.1 V at 800 mA" },
    { name: "Iq", value: "5", unit: "mA", from: "datasheet", where: "quiescent current typ 5 mA" },
  ],
  checks: [
    { id: "vout", quantity: "output voltage at 10 mA", unit: "V", bench: "V1 in 0 5\nXDUT in out 0 {model}\nI1 out 0 10m", analysis: "op", measure: { kind: "at", vector: "v(out)" }, points: [
      { expect: 3.3, rel: 0.01, from: "datasheet", where: "3.267 … 3.333 V at IOUT 10 mA, VIN 5 V" },
    ] },
    { id: "dropout", quantity: "VIN where VOUT has fallen 1 % at 800 mA (3.267 V + dropout)", unit: "V", bench: "V1 in 0 5\nXDUT in out 0 {model}\nI1 out 0 800m", analysis: "dc V1 6 3 -0.005", measure: { kind: "x_at_level", vector: "v(out)", level: 3.267 }, points: [
      { expect: 4.367, rel: 0.02, from: "datasheet", where: "dropout typ 1.1 V at 800 mA" },
      { expect: 4.567, bound: "max", from: "datasheet", where: "dropout max 1.3 V at 800 mA" },
    ] },
    { id: "ilim", quantity: "current limit, output held at 1 V", unit: "A", bench: "V1 in 0 5\nXDUT in out 0 {model}\nVO out 0 1", analysis: "op", measure: { kind: "at", vector: "i(vo)" }, points: [
      { expect: 0.9, bound: "min", from: "datasheet", where: "current limit min 900 mA" },
    ] },
    { id: "iq", quantity: "ground-pin current, no load", unit: "A", bench: "V1 in 0 5\nXDUT in out 0 {model}", analysis: "op", measure: { kind: "at", vector: "-i(v1)" }, points: [
      { expect: 5e-3, rel: 0.1, from: "datasheet", where: "quiescent current typ 5 mA" },
    ] },
  ],
  limits: "No thermal shutdown or temperature drift, no line/load transient response (no internal poles), no reverse current protection, no noise or PSRR.",
};

export const all = [diode, crystal, regulator];
