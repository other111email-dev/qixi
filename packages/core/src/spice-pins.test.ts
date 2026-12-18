/**
 * g2 (batch 32): every run lists, per part, the model ports left with no pin,
 * the wired symbol pins no port uses, and the ports matched only by position.
 * The netlist stays KiCad's (a port with no pin gets NC-<ref>-n, ItemPins);
 * these are warnings, never errors. Through buildSpice, the same code a run uses.
 */
import { describe, expect, it } from "vitest";
import type { NetlistResult } from "./connectivity.ts";
import { Engine, type Host } from "./engine.ts";
import type { LibPin, LibSymbol, Project } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { docHash, SimModelDoc, type SimModelEntry } from "./sim-models.ts";
import { buildSpice, modelPinCheck, modelPinChecksFor, modelPinCheckText } from "./spice.ts";

const ben: Actor = { kind: "human", id: "Ben" };
function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-12-10T23:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}
const pin = (number: string, name: string, type: LibPin["type"] = "passive"): LibPin => ({ number, name, type, at: { x: -7.62, y: Number(number) * 2.54 }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const sym = (libId: string, ref: string, value: string, pins: LibPin[]): LibSymbol => ({
  libId, fields: { Reference: ref, Value: value }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false, pins, graphics: [],
});
/** A usable library model (default, its checks passed for this text). */
function model(mpn: string, name: string, ports: string[], pins: Record<string, string> = {}): SimModelEntry {
  const doc = SimModelDoc.parse({
    id: `sim-model:${mpn}`, kind: "sim-model", title: mpn, simModelSchemaVersion: 1, part: { mpn, aliases: [] }, form: "subckt", file: `${mpn}.lib`, name, ports, pins,
    datasheet: { source: "test" }, method: "test", checks: [],
  });
  const text = `.subckt ${name} ${ports.join(" ")}\nR1 ${ports[0]} ${ports[1]} 1k\n.ends`;
  const e = { doc, text, path: `common/sim-models/${mpn}/model.json`, file: `common/sim-models/${mpn}/${mpn}.lib` };
  return { ...e, doc: { ...doc, default: true, validation: { at: "", by: "", simulator: "", modelHash: docHash(e), pass: true, checks: [] } } };
}
/** A design with these parts placed, and nets given by hand (ref.pin lists). */
function design(parts: { lib: LibSymbol; ref: string }[], nets: Record<string, string[]>): { p: Project; n: NetlistResult } {
  const e = new Engine(project(), host());
  parts.forEach(({ lib, ref }, i) => e.dispatch(ben, { type: "symbol.place", args: { sheet: "root.kicad_sch", libSymbol: lib, at: { x: 50 + 25.4 * i, y: 50.8 }, reference: ref } }));
  const n = {
    nets: Object.entries(nets).map(([name, nodes]) => ({ name, power: name === "GND", nodes: nodes.map((x) => { const [ref, p] = x.split("."); return { ref: ref!, pin: p!, pinName: "", pinType: "passive" as const }; }) })),
    itemNets: new Map(), busNets: new Map(), warnings: [], ercPins: [], ercLabels: [], ercNoConnects: [], danglingSheetPins: [],
  } as unknown as NetlistResult;
  return { p: e.state, n };
}

const OPAMP = sym("Test:OPX", "U", "OPX1", [pin("1", "OUT", "output"), pin("2", "IN-", "input"), pin("3", "IN+", "input"), pin("4", "V-", "power_in"), pin("5", "V+", "power_in")]);
const opNets = { OUT: ["U1.1", "R1.1"], INN: ["U1.2", "R1.2"], INP: ["U1.3", "R2.1"], VEE: ["U1.4", "R2.2"], VCC: ["U1.5", "R3.1"], GND: ["R3.2", "R4.1"] };
const R = sym("Device:R", "R", "1k", [pin("1", "~"), pin("2", "~")]);

describe("per-part pin checks in a run (g2)", () => {
  it("a sidecar map that leaves out a port: the port floats (NC, as KiCad) and the run says so", () => {
    const m = model("OPX1", "OPX1", ["inp", "inn", "vcc", "vee", "out"], { "3": "inp", "2": "inn", "5": "vcc", "1": "out" });
    const { p, n } = design([{ lib: OPAMP, ref: "U1" }, { lib: R, ref: "R1" }, { lib: R, ref: "R2" }], opNets);
    const s = buildSpice(p, { libraryModels: [m], noTies: true }, n);
    const u1 = s.elements.find((e) => e.ref === "U1")!;
    // The netlist is unchanged: vee gets a node of its own.
    expect(u1.lines[0]).toBe("XU1 INP INN VCC NC-U1-0 OUT OPX1");
    const c = s.pinChecks.find((x) => x.ref === "U1")!;
    expect(c.unconnected).toEqual([{ port: "vee" }]);
    // Pin 4 (V-) is wired but no port uses it.
    expect(c.unused).toEqual([{ number: "4", name: "V-" }]);
    expect(c.guessed).toEqual([]);
    expect(c.text).toBe("U1: model port vee has no pin; pin 4 (V-) isn't in the model");
    expect(s.warnings).toContain(c.text);
    // The resistors with KiCad's "~" pin names are KiCad's convention, not a guess.
    expect(s.pinChecks.map((x) => x.ref)).toEqual(["U1"]);
  });

  it("a map that names a pin the symbol doesn't have says which", () => {
    const m = model("OPX1", "OPX1", ["inp", "inn", "vcc", "vee", "out"], { "3": "inp", "2": "inn", "5": "vcc", "9": "vee", "1": "out" });
    const { p, n } = design([{ lib: OPAMP, ref: "U1" }], opNets);
    const c = buildSpice(p, { libraryModels: [m], noTies: true }, n).pinChecks[0]!;
    expect(c.unconnected).toEqual([{ port: "vee", mapNamed: "9" }]);
    expect(c.text).toMatch(/model port vee has no pin \(its map names pin 9, which the symbol doesn't have\)/);
  });

  it("a model whose port order differs from the symbol's, matched only by position: each port is flagged as a guess", () => {
    const OP3 = sym("Test:OP3", "U", "OP3", [pin("1", "+IN"), pin("2", "-IN"), pin("3", "VO")]);
    const m = model("OP3", "OP3", ["out", "inp", "inn"]);
    const { p, n } = design([{ lib: OP3, ref: "U2" }], { A: ["U2.1", "X.1"], B: ["U2.2", "X.2"], C: ["U2.3", "X.3"] });
    const s = buildSpice(p, { libraryModels: [m], noTies: true }, n);
    // KiCad's netlist: port i on pin i, whatever the names (createPins).
    expect(s.elements[0]!.lines[0]).toBe("XU2 A B C OP3");
    const c = s.pinChecks[0]!;
    expect(c.guessed).toEqual([{ port: "out", pin: "1", name: "+IN" }, { port: "inp", pin: "2", name: "-IN" }, { port: "inn", pin: "3", name: "VO" }]);
    expect(c.text).toBe("U2: ports out → pin 1 (+IN), inp → pin 2 (-IN), inn → pin 3 (VO) only by position (a guess)");
    // Names that agree are no guess: the same model on a symbol whose pins are named like its ports.
    const OK = sym("Test:OP3", "U", "OP3", [pin("1", "out"), pin("2", "inp"), pin("3", "inn")]);
    const ok = design([{ lib: OK, ref: "U2" }], { A: ["U2.1", "X.1"], B: ["U2.2", "X.2"], C: ["U2.3", "X.3"] });
    expect(buildSpice(ok.p, { libraryModels: [m], noTies: true }, ok.n).pinChecks).toEqual([]);
  });

  it("an extra symbol pin that is wired is reported; one that isn't wired, or a no-connect pin, isn't", () => {
    const D = sym("Test:DT", "D", "DT1", [pin("1", "A"), pin("2", "K"), pin("3", "TAB"), pin("4", "NC1"), pin("5", "NC2", "no_connect")]);
    const m = model("DT1", "DT1", ["a", "k"]);
    const { p, n } = design([{ lib: D, ref: "D1" }], { A: ["D1.1", "X.1"], K: ["D1.2", "X.2"], T: ["D1.3", "X.3"], N: ["D1.5", "X.5"] });
    const s = buildSpice(p, { libraryModels: [m], noTies: true }, n);
    expect(s.elements[0]!.lines[0]).toBe("XD1 A K DT1");
    const c = s.pinChecks[0]!;
    expect(c.unused).toEqual([{ number: "3", name: "TAB" }]);
    expect(c.text).toBe("D1: pin 3 (TAB) isn't in the model");
  });

  it("two-pin parts by KiCad's convention: no guess, unless the pin names say otherwise", () => {
    const ports = ["+", "-"];
    const pins = [{ number: "1", name: "~" }, { number: "2", name: "~" }];
    expect(modelPinCheck("R1", ports, [{ pin: "1", how: "position" }, { pin: "2", how: "position" }], pins, () => true, true)).toBeUndefined();
    const swapped = [{ number: "1", name: "-" }, { number: "2", name: "+" }];
    expect(modelPinCheck("V1", ports, [{ pin: "1", how: "position" }, { pin: "2", how: "position" }], swapped, () => true, true)?.guessed.map((g) => g.port)).toEqual(["+", "-"]);
    // Without the convention (a diode's A K on Device:D's K A), position is a guess.
    expect(modelPinCheck("D1", ["A", "K"], [{ pin: "1", how: "position" }, { pin: "2", how: "position" }], [{ number: "1", name: "K" }, { number: "2", name: "A" }])?.text).toBe("D1: ports A → pin 1 (K), K → pin 2 (A) only by position (a guess)");
  });
});

describe("sim_model_write / sim_model_validate check a model against the parts that use it (g2)", () => {
  it("finds the parts by part number and reports each one", () => {
    const m = model("OPX1", "OPX1", ["inp", "inn", "vcc", "vee", "out"], { "3": "inp", "2": "inn", "5": "vcc", "1": "out" });
    const { p, n } = design([{ lib: OPAMP, ref: "U1" }, { lib: OPAMP, ref: "U3" }, { lib: R, ref: "R1" }], opNets);
    const r = modelPinChecksFor(p, m.doc, n);
    expect(r.refs).toEqual(["U1", "U3"]);
    // U3 isn't wired in this netlist: its unused pin isn't reported, its floating port is.
    expect(r.checks.map((c) => c.text)).toEqual(["U1: model port vee has no pin; pin 4 (V-) isn't in the model", "U3: model port vee has no pin"]);
    expect(modelPinCheckText(r)).toBe("Pins checked against the symbols of U1, U3 in the open cell. U1: model port vee has no pin; pin 4 (V-) isn't in the model U3: model port vee has no pin");
    const full = model("OPX1", "OPX1", ["inp", "inn", "vcc", "vee", "out"], { "3": "inp", "2": "inn", "5": "vcc", "4": "vee", "1": "out" });
    expect(modelPinCheckText(modelPinChecksFor(p, full.doc, n))).toBe("Pins checked against the symbols of U1, U3 in the open cell. Every port has its pin by name or map, and every wired pin is in the model.");
    expect(modelPinCheckText(modelPinChecksFor(p, model("LM358", "LM358", ["a", "b"]).doc, n))).toMatch(/no part in the open cell uses this model/);
  });
});
