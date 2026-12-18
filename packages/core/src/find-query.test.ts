/** The one reader for typed part / pin / net / value names (D0339): every common pin form, exact names win, nets, values, 1000 parts. */
import { describe, expect, it } from "vitest";
import { computeNetlist } from "./connectivity.ts";
import { buildFindIndex, findMatches, findPin, netsNamed, pinSplits } from "./find-query.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION } from "./model.ts";
import { resolveTarget } from "./resolve.ts";

const pin = (number: string, name: string, y: number) => ({ number, name, type: "passive" as const, at: { x: 0, y }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: [string, string][]): LibSymbol => ({ libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, pins: pins.map(([n, name], i) => pin(n, name, i * 2.54)) });
const sym = (uuid: string, ref: string, libId: string, x: number, value = ref, footprint = "") => ({
  uuid, libId, at: { x, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value, ...(footprint ? { Footprint: footprint } : {}) }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});
function project(extra: ReturnType<typeof sym>[] = []): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root",
        libSymbols: {
          "Osc:XO": lib("Osc:XO", [["1", "OUT"], ["2", "GND"], ["3", "EN"], ["4", "V+"]]),
          "Device:R": lib("Device:R", [["1", "~"], ["2", "~"]]),
          "Device:C": lib("Device:C", [["1", "~"], ["2", "~"]]),
          "Block:B": lib("Block:B", [["J2.1", "A"], ["J2.2", "B"]]),
        },
        symbols: [
          sym("y1", "Y1", "Osc:XO", 0, "25MHz", "Oscillator:Oscillator_SMD_3225-4Pin"),
          sym("y11", "Y11", "Osc:XO", 20),
          sym("r1", "R1", "Device:R", 40, "10k", "Resistor_SMD:R_0603_1608Metric"),
          sym("r11", "R1-1", "Device:R", 60, "4k7"),
          sym("c1", "C1", "Device:C", 80, "100nF", "Capacitor_SMD:C_0402_1005Metric"),
          sym("c2", "C2", "Device:C", 100, "0.1u"),
          sym("c3", "C3", "Device:C", 120, "10uF"),
          sym("a1", "A1", "Block:B", 140),
          ...extra,
        ],
        labels: [], wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  };
}

/** Prints a timing for the record (portable package: no console types). */
const log = (s: string) => (globalThis as unknown as { console: { log(s: string): void } }).console.log(s);

describe("pin forms (D0339)", () => {
  const p = project();
  const idx = buildFindIndex(p);
  const forms = ["Y1.1", "Y1 pin 1", "Y1pin1", "Y1-1", "Y1:1", "Y1 1", "Y1/1", "Y1#1", "y1pin1", "y1 PIN 1", "Y1 pin1", "Y1 OUT", "Y1.OUT", "y1.out", "y1 - 1", "Y1 . 1"];
  it.each(forms)("%s → Y1 pin 1", (q) => {
    const fp = findPin(idx, q);
    expect(fp?.part.ref).toBe("Y1");
    expect(fp?.pins.map((x) => x.number)).toEqual(["1"]);
    expect(findMatches(idx, q)[0]?.target).toBe("Y1.1");
    expect(resolveTarget(p, q, [])).toMatchObject({ anchors: [{ type: "pin", id: "y1", pin: "1" }] });
  });
  it("pin names: V+, EN, GND", () => {
    for (const [q, n] of [["Y1 V+", "4"], ["Y1.EN", "3"], ["y1 gnd", "2"]] as const) expect(findMatches(idx, q)[0]?.target).toBe(`Y1.${n}`);
  });
  it("an exact part name wins: R1-1 is the part, R1-2 is pin 2 of R1", () => {
    expect(findPin(idx, "R1-1")).toBeUndefined();
    expect(findMatches(idx, "R1-1")[0]).toMatchObject({ kind: "part", target: "R1-1" });
    expect(resolveTarget(p, "R1-1", [])).toMatchObject({ anchors: [{ type: "symbol", id: "r11" }] });
    expect(resolveTarget(p, "R1-2", [])).toMatchObject({ anchors: [{ type: "pin", id: "r1", pin: "2" }] });
    expect(resolveTarget(p, "r1-1", [])).toMatchObject({ anchors: [{ type: "symbol", id: "r11" }] });
  });
  it("Y11 is a part, not Y1 pin 1; block pins keep their dots", () => {
    expect(findMatches(idx, "Y11")[0]).toMatchObject({ kind: "part", target: "Y11" });
    expect(findMatches(idx, "A1.J2.1")[0]?.target).toBe("A1.J2.1");
    expect(findMatches(idx, "A1 j2.2")[0]?.target).toBe("A1.J2.2");
    expect(pinSplits("A1.J2.1", (r) => r === "A1")).toEqual([{ ref: "A1", pin: "J2.1" }]);
  });
  it("a part and a separator lists its pins; the start of a pin narrows them", () => {
    expect(findMatches(idx, "Y1 ").map((m) => m.target)).toEqual(["Y1.1", "Y1.2", "Y1.3", "Y1.4"]);
    expect(findMatches(idx, "Y1 pin").map((m) => m.target)).toEqual(["Y1.1", "Y1.2", "Y1.3", "Y1.4"]);
    expect(findMatches(idx, "Y1 e").map((m) => m.target)).toEqual(["Y1.3"]);
  });
  it("the agent's exact forms still resolve as before", () => {
    expect(resolveTarget(p, "Y1.1", [])).toMatchObject({ anchors: [{ pin: "1" }] });
    expect(resolveTarget(p, "Y1", [])).toMatchObject({ anchors: [{ type: "symbol", id: "y1" }] });
    expect(() => resolveTarget(p, "Y1.9", [])).toThrow(/no pin "9"/);
  });
});

describe("nets, values, footprints (D0339)", () => {
  const p = project();
  const nets = ["GND", "/stage/OUT", "/VREF", "+3V3"];
  const idx = { ...buildFindIndex(p), nets };
  it("nets with or without their sheet path, any case", () => {
    expect(netsNamed(nets, "OUT")).toEqual(["/stage/OUT"]);
    expect(netsNamed(nets, "stage/out")).toEqual(["/stage/OUT"]);
    expect(netsNamed(nets, "vref")).toEqual(["/VREF"]);
    expect(netsNamed(nets, "net gnd")).toEqual(["GND"]);
    expect(resolveTarget(p, "OUT", nets)).toMatchObject({ anchors: [{ type: "net", name: "/stage/OUT" }] });
    expect(resolveTarget(p, "net:vref", nets)).toMatchObject({ anchors: [{ type: "net", name: "/VREF" }] });
    expect(findMatches(idx, "out")[0]).toMatchObject({ kind: "net", net: "/stage/OUT" });
  });
  it("values with unit variants: 100n = 100nF = 0.1u", () => {
    for (const q of ["100n", "100nF", "0.1u", "100 n".replace(" ", "")]) expect(findMatches(idx, q).filter((m) => m.kind === "part").map((m) => m.target)).toEqual(["C1", "C2"]);
    expect(findMatches(idx, "10u").filter((m) => m.kind === "part").map((m) => m.target)).toEqual(["C3"]);
    expect(findMatches(idx, "4k7")[0]?.target).toBe("R1-1");
  });
  it("footprints", () => {
    expect(findMatches(idx, "0603").map((m) => m.target)).toEqual(["R1"]);
    expect(findMatches(idx, "3225").map((m) => m.target)).toEqual(["Y1"]);
  });
});

describe("1000 parts stay responsive (D0339)", () => {
  const many = Array.from({ length: 1000 }, (_, i) => sym(`m${i}`, `R${100 + i}`, "Device:R", 200 + (i % 40) * 10, i % 3 ? "10k" : "100n", "Resistor_SMD:R_0603_1608Metric"));
  const p = project(many);
  it("indexes once, then every keystroke of a few queries is well under a frame", () => {
    const nl = computeNetlist(p);
    let t = Date.now();
    const idx = buildFindIndex(p, nl);
    const build = Date.now() - t;
    const typed = ["R", "R5", "R55", "R550", "R550 ", "R550 p", "R550 pin", "R550 pin 2", "y", "y1", "y1p", "y1pi", "y1pin", "y1pin1", "1", "10", "10k", "100n", "0603", "G", "GN", "GND"];
    t = Date.now();
    for (let i = 0; i < 20; i++) for (const q of typed) findMatches(idx, q);
    const per = (Date.now() - t) / (20 * typed.length);
    expect(findMatches(idx, "R550 pin 2")[0]?.target).toBe("R550.2");
    // Recorded in D0339. Generous bounds so a busy machine doesn't fail it: a frame is 16 ms.
    log(`find: index ${build.toFixed(1)} ms, ${per.toFixed(3)} ms per keystroke (1008 parts)`);
    expect(build).toBeLessThan(200);
    expect(per).toBeLessThan(8);
  });
});
