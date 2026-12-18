/**
 * The fault library generator (D0117): catalogue and part classes, rows for
 * the divider (simulated) and a small regulated board (rules: power tree,
 * clocks, resets, overvoltage), staleness by neighbourhood, reports and CSV.
 */
import { describe, expect, it } from "vitest";
import { dividerProject } from "../../../fixtures/debug/divider.ts";
import { classifyPart, FAULT_CATALOGUE, FAULT_RULES, faultRule, modesFor } from "./fault-catalogue.ts";
import { checkFaultDeck, FAULT_DECK_MARK, parseFaultDeck } from "./fault-circuits.ts";
import { analyzeDesign, boardModesOf, faultLibraryStale, generateFaultLibrary, pinNeighbours, railVoltsFromName, reasonedRow, resistorRating, rollUp } from "./fault-generate.ts";
import { type PadGeom, padNeighbours } from "./fault-neighbours.ts";
import { askAboutFmeaLine, coverageGaps, diagnosability, explainFmeaLine, faultReport, fmeaCsv, fmeaTable, methodLabel, occurrenceScore, pageTable, singlePointsOfFailure } from "./fault-report.ts";
import { FailureMode, FaultLibrary, levelAbove, PartClass } from "./faults.ts";
import type { LibSymbol, PinType, Project, SymbolInstance } from "./model.ts";

type PinSpec = [number: string, name: string, type: PinType, net: string];

/** A one-sheet project from parts and the net on each pin (labels at the pins), like fixtures/debug/divider.ts. */
function board(parts: [ref: string, libId: string, value: string, pins: PinSpec[], footprint?: string][]): Project {
  const libs: Record<string, LibSymbol> = {};
  const symbols: SymbolInstance[] = [];
  const labels: Project["sheets"][string]["labels"] = [];
  parts.forEach(([ref, libId, value, pins, footprint], i) => {
    // Parts sharing a library id (Device:R) have the same pins here.
    libs[libId] ??= {
      libId, fields: {}, power: "none", unitCount: 1, graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
      pins: pins.map(([n, name, type], k) => ({ number: n, name, type, at: { x: 0, y: k * 10 }, angle: 0, length: 0, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 })),
    };
    symbols.push({
      uuid: `u-${ref.toLowerCase()}`, libId, at: { x: i * 20, y: 0 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, Value: value, ...(footprint ? { Footprint: footprint } : {}) }, fieldStyles: {},
      inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path: "/root", reference: ref, unit: 1 }],
    });
    pins.forEach(([, , , net], k) => labels.push({ uuid: `l-${ref}-${k}`, kind: "local", text: net, at: { x: i * 20, y: -k * 10 }, angle: 0, size: 1.27 }));
  });
  return {
    schemaVersion: 30, name: "regboard", rootFile: "b.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "b.kicad_sch": { file: "b.kicad_sch", uuid: "root", libSymbols: libs, symbols, labels, wires: [], junctions: [], noConnects: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  } as Project;
}

const P = (n: string, name: string, net: string, type: PinType = "passive"): PinSpec => [n, name, type, net];

/** +5V in on J1 → U1 (LDO) → +3V3 → U2 (MCU) with crystal Y1, reset pull-up R1 on NRST, decoupling C1/C2, a LED with R2. */
function regBoard(values: { R2?: string } = {}): Project {
  return board([
    ["J1", "Connector:Conn_01x02", "5V in", [P("1", "", "+5V"), P("2", "", "GND")]],
    ["U1", "Regulator_Linear:AMS1117-3.3", "AMS1117-3.3", [P("1", "GND", "GND", "power_in"), P("2", "VO", "+3V3", "power_out"), P("3", "VI", "+5V", "power_in")]],
    ["C1", "Device:C", "10u", [P("1", "", "+5V"), P("2", "", "GND")]],
    ["C2", "Device:C", "100n", [P("1", "", "+3V3"), P("2", "", "GND")]],
    ["U2", "MCU_ST_STM32F0:STM32F030F4Px", "STM32F030F4P6", [P("1", "VDD", "+3V3", "power_in"), P("2", "VSS", "GND", "power_in"), P("3", "OSC_IN", "XIN", "input"), P("4", "OSC_OUT", "XOUT", "output"), P("5", "NRST", "NRST", "input"), P("6", "PA0", "LED_K", "output")]],
    ["Y1", "Device:Crystal", "8MHz", [P("1", "1", "XIN"), P("2", "2", "XOUT")]],
    ["R1", "Device:R", "10k", [P("1", "", "+3V3"), P("2", "", "NRST")], "Resistor_SMD:R_0402_1005Metric"],
    ["R2", "Device:R", values.R2 ?? "1k", [P("1", "", "+3V3"), P("2", "", "LED_A")], "Resistor_SMD:R_0603_1608Metric"],
    ["D1", "Device:LED", "red", [P("1", "K", "LED_K"), P("2", "A", "LED_A")]],
    ["TP1", "Connector:TestPoint", "TP", [P("1", "", "+3V3")]],
  ]);
}

const reg = (v?: { R2?: string }) => regBoard(v);
const rowOf = (lib: FaultLibrary, id: string) => {
  const r = lib.rows.find((x) => x.id === id);
  if (!r) throw new Error(`no row ${id}; rows: ${lib.rows.map((x) => x.id).join(", ")}`);
  return r;
};
const volts = (lib: FaultLibrary, id: string, net: string) => rowOf(lib, id).predictions.find((p) => p.observable.type === "dc_voltage" && "net" in p.observable.at && p.observable.at.net.replace(/^\//, "") === net)?.expect;

describe("catalogue", () => {
  it("has modes for every part class, unique ids, valid entries, and marks guesses as fitted", () => {
    for (const c of PartClass.options) expect(modesFor(c).length, c).toBeGreaterThan(0);
    expect(new Set(FAULT_CATALOGUE.map((m) => m.id)).size).toBe(FAULT_CATALOGUE.length);
    for (const m of FAULT_CATALOGUE) {
      FailureMode.parse(m);
      // Nothing comes from a checked source yet (D0117: handbook shares written from memory).
      expect(m.source.fitted, m.id).toBe(true);
    }
    // Assembly and design faults are there for passives and ICs.
    expect(modesFor("resistor").map((m) => m.mode)).toEqual(expect.arrayContaining(["missing", "tombstone", "solder_bridge", "cold_joint", "wrong_part", "wrong_bom_value"]));
    expect(modesFor("mcu").map((m) => m.mode)).toEqual(expect.arrayContaining(["rotated", "pinout_swapped", "solder_bridge"]));
    expect(modesFor("led").map((m) => m.mode)).toContain("reversed");
  });

  it("maps parts to classes by library, value, designator and knowledge", () => {
    const cases: [Parameters<typeof classifyPart>[0], PartClass][] = [
      [{ ref: "R1", libId: "Device:R" }, "resistor"],
      [{ ref: "C3", libId: "Device:C_Polarized", footprint: "Capacitor_Tantalum_SMD:CP_EIA-3216" }, "capacitor_tantalum"],
      [{ ref: "C4", libId: "Device:C_Polarized" }, "capacitor_electrolytic"],
      [{ ref: "C5", libId: "Device:C" }, "capacitor_ceramic"],
      [{ ref: "U1", libId: "Regulator_Linear:AMS1117-3.3" }, "regulator_linear"],
      [{ ref: "U8", libId: "Altium:U8", value: "MIC5353-3.3YMT-TR" }, "regulator_linear"],
      [{ ref: "U1", libId: "Altium:U1", value: "TPS54531" }, "regulator_switching"],
      [{ ref: "U2", libId: "MCU_ST_STM32F0:STM32F030F4Px" }, "mcu"],
      [{ ref: "U11", libId: "Altium:U11", value: "ATSAM3X8EA-AU" }, "mcu"],
      [{ ref: "Y1", libId: "Device:Crystal" }, "crystal"],
      [{ ref: "D1", libId: "Device:LED" }, "led"],
      [{ ref: "D2", libId: "Device:D_TVS" }, "tvs"],
      [{ ref: "D3", libId: "Device:D_Zener" }, "zener"],
      [{ ref: "D4", libId: "Device:D_Schottky" }, "diode"],
      [{ ref: "Q1", libId: "Transistor_FET:AO3400A" }, "mosfet"],
      [{ ref: "Q2", libId: "Transistor_BJT:BC847" }, "bjt"],
      [{ ref: "FB1", libId: "Device:FerriteBead" }, "ferrite"],
      [{ ref: "F1", libId: "Device:Fuse" }, "fuse"],
      [{ ref: "L1", libId: "Device:L" }, "inductor"],
      [{ ref: "J1", libId: "Connector:Conn_01x04" }, "connector"],
      [{ ref: "SW1", libId: "Switch:SW_Push" }, "switch"],
      [{ ref: "U5", libId: "Amplifier_Operational:LM358" }, "opamp"],
      [{ ref: "U6", libId: "Memory_EEPROM:24LC256" }, "memory"],
      [{ ref: "U7", libId: "74xx:74HC595" }, "ic_digital"],
      [{ ref: "U9", libId: "My:Thing", knowledge: "Buck converter for the 5 V rail" }, "regulator_switching"],
      [{ ref: "Z9", libId: "My:Odd" }, "other"],
    ];
    for (const [p, want] of cases) expect(classifyPart(p), `${p.ref} ${p.libId}`).toBe(want);
  });

  it("reads rail voltages from names and resistor ratings from footprints (FITTED)", () => {
    expect([railVoltsFromName("+3V3"), railVoltsFromName("3.3VCC"), railVoltsFromName("5V0_AUX"), railVoltsFromName("-12V"), railVoltsFromName("/+1V8"), railVoltsFromName("VBUS"), railVoltsFromName("VCC")]).toEqual([3.3, 3.3, 5, -12, 1.8, 5, undefined]);
    expect(resistorRating("Resistor_SMD:R_0402_1005Metric")).toBe(0.0625);
    expect(resistorRating("Resistor_SMD:R_1206_3216Metric")).toBe(0.25);
    expect(resistorRating("", "10k 1W")).toBe(1);
    expect(occurrenceScore(3)).toBe(10);
    expect(occurrenceScore(0.03)).toBe(5);
    expect(occurrenceScore(0)).toBe(1);
  });
});

describe("generator: the divider (simulated)", async () => {
  const { library, stats } = await generateFaultLibrary(dividerProject(), { now: "2026-11-19T00:00:00Z" });

  it("produces a valid library with simulated predictions for each part and mode", () => {
    FaultLibrary.parse(library);
    expect(stats.parts).toBe(4); // TP1 is a test point, not a part that fails
    expect(volts(library, "R1.open", "VREF")).toMatchObject({ value: 0, method: "simulated" });
    expect(volts(library, "R2.open", "VREF")).toMatchObject({ value: 12, method: "simulated" });
    expect(volts(library, "R1.wrong_part", "VREF")!.value).toBeCloseTo(12 * 10e3 / 110e3, 2);
    expect(rowOf(library, "R1.open").method).toBe("simulated");
    // A shorted C1 takes VREF to ground; R1 now loads +12V: 10 kΩ unpowered.
    const c1 = rowOf(library, "C1.crack_short");
    expect(volts(library, "C1.crack_short", "VREF")!.value).toBe(0);
    expect(c1.predictions.find((p) => p.observable.type === "resistance")?.expect.value).toBe(10000);
    // Capacitor opens have no DC effect: a coverage gap, said so.
    expect(rowOf(library, "C1.open").predictions).toEqual([]);
    expect(rowOf(library, "C1.open").detection).toEqual({ by: [], score: 10 });
  });

  it("keeps each neighbourhood's solved circuits as an ngspice deck that solves back to the row's values (D0182)", async () => {
    const { library: lib, circuits } = await generateFaultLibrary(dividerProject(), { now: "2026-11-19T00:00:00Z" });
    const r1 = rowOf(lib, "R1.open");
    expect(r1).toMatchObject({ method: "simulated", solver: "builtin", rules: ["dc_solve"] });
    expect(r1.circuit?.file).toMatch(/^sims\/faults\/[\w.-]+\.cir$/);
    // One file per neighbourhood: every simulated row of it links there, rules-only rows link nowhere.
    const files = new Set(lib.rows.filter((r) => r.method === "simulated").map((r) => r.circuit?.file));
    expect(files.has(undefined)).toBe(false);
    expect(circuits.map((c) => c.file).sort()).toEqual([...files].sort());
    expect(lib.rows.filter((r) => r.method !== "simulated").every((r) => !r.circuit && !r.solver)).toBe(true);
    const deck = circuits.find((c) => c.file === r1.circuit!.file)!;
    expect(deck.text.startsWith(FAULT_DECK_MARK)).toBe(true);
    expect(deck.basis).toBe(r1.basis);
    expect(deck.text).toMatch(/\.control\nop\nprint all\n\.endc\n\.end/);
    // The row's block starts on the line the row says, and names the injected change.
    const lines = deck.text.split("\n");
    expect(lines[r1.circuit!.line - 1]).toMatch(/^\* ==== row R1\.open: /);
    expect(lines.slice(r1.circuit!.line, r1.circuit!.line + 4).join("\n")).toMatch(/change: R1: 1\.?0?e?4? ?.*→ 1 TΩ \(open\)/);
    // Solved again from the file alone, every section gives the values written in it.
    const checks = await checkFaultDeck(deck.text);
    expect(checks.length).toBeGreaterThan(3);
    expect(checks.every((c) => c.matches && c.via === "builtin")).toBe(true);
    // VREF in R1.open's powered section is the row's prediction (0 V); its section's nodes are prefixed.
    const sec = parseFaultDeck(deck.text).filter((x) => x.row === "R1.open");
    expect(sec.length).toBeGreaterThan(0);
    expect(sec.every((x) => x.circuit.elements.every((e) => e.nodes.every((n) => n === "0" || n.startsWith(`${x.id}_`))))).toBe(true);
    // A broken value in the file is caught.
    const broken = deck.text.replace(/^(\* expect v\(s1_\S+\) = )\S+/m, "$19.999999e+00");
    expect((await checkFaultDeck(broken)).some((c) => !c.matches)).toBe(true);
  });

  it("names the rule behind every row: an id with a short tag and one line (D0184)", () => {
    expect(new Set(FAULT_RULES.map((r) => r.id)).size).toBe(FAULT_RULES.length);
    for (const r of FAULT_RULES) expect(r.tag.split(" ").length).toBeLessThanOrEqual(3);
    for (const r of library.rows) {
      expect(r.rules?.length).toBeGreaterThan(0);
      for (const id of r.rules!) expect(faultRule(id), `${r.id}: ${id}`).toBeDefined();
    }
    // An open capacitor is solved too: the solve finds no DC change (a coverage gap, but a checked one).
    expect(rowOf(library, "C1.open").rules).toEqual(["dc_solve"]);
  });

  it("uses rules for the connector: its only pin carrying +12V open kills the rail", () => {
    const r = rowOf(library, "J1.1.open");
    expect(r.method).toBe("rules");
    expect(r.detection.by).toContain("rail.+12V");
    expect(volts(library, "J1.1.open", "+12V")).toMatchObject({ value: 0, method: "calculated" });
    // Shorting J1's two pins shorts +12V to ground.
    expect(rowOf(library, "J1.1-J1.2.short").detection.by).toEqual(expect.arrayContaining(["unpowered.+12V", "current.+12V", "rail.+12V"]));
  });

  it("groups faults no observable tells apart, and rolls connector effects up into board modes", () => {
    expect(library.ambiguityGroups.some((g) => g.includes("R1.open") && g.includes("R1.cold_joint"))).toBe(true);
    const bm = library.boardModes.find((m) => m.causes.includes("J1.1.open"))!;
    expect(bm.predictions[0]!.observable).toMatchObject({ type: "dc_voltage", at: { pin: "J1.1" } });
    expect(bm.description).toContain("J1.1");
  });

  it("assembly faults visible on the board are caught by inspection", () => {
    expect(rowOf(library, "R1.missing").detection.by).toContain("inspect.visual");
    expect(rowOf(library, "R1.missing").origin).toBe("assembly");
    expect(rowOf(library, "R1.missing").occurrence.bringup!).toBeGreaterThan(rowOf(library, "R1.missing").occurrence.field!);
    expect(rowOf(library, "R1.open").occurrence.field!).toBeGreaterThan(rowOf(library, "R1.open").occurrence.bringup!);
  });
});

describe("generator: a regulated board (rules)", async () => {
  const project = reg();
  const { library } = await generateFaultLibrary(project, { now: "x" });

  it("finds the power tree, loads, clocks and resets", () => {
    const d = analyzeDesign(project);
    // Local labels: net names carry the sheet ("/+3V3").
    expect(d.feeds).toEqual([expect.objectContaining({ from: "/+5V", to: "/+3V3", ref: "U1", kind: "regulator" })]);
    expect(d.rails.get("/+3V3")).toBe(3.3);
    expect(d.loads.get("/+3V3")).toContain("U2");
    expect(d.clocks.get("Y1")).toEqual(["U2"]);
    expect([...d.resetNets]).toEqual(["/NRST"]);
    expect(d.byRef.get("TP1")).toBeUndefined();
  });

  it("a shorted decoupling capacitor shorts the rail: caught unpowered, and everything on it is dead", () => {
    const r = rowOf(library, "C2.crack_short");
    expect(r.detection.by).toEqual(expect.arrayContaining(["unpowered.+3V3", "current.+3V3", "rail.+3V3", "clock.Y1", "reset.NRST"]));
    expect(r.predictions.find((p) => p.observable.type === "resistance")?.expect.value).toBe(0);
    expect(r.severity).toBeGreaterThanOrEqual(8);
    expect(r.effects.board).toContain("+3V3 dead");
    expect(r.secondary.map((s) => s.ref)).toContain("U1");
    // A short on the input rail kills the output too (the regulator has nothing to regulate).
    expect(rowOf(library, "C1.crack_short").detection.by).toEqual(expect.arrayContaining(["rail.+5V", "rail.+3V3"]));
  });

  it("a regulator with no output, or shorted input to output, by rules", () => {
    expect(rowOf(library, "U1.no_output").detection.by).toEqual(expect.arrayContaining(["rail.+3V3", "clock.Y1"]));
    const s = rowOf(library, "U1.in_out_short");
    expect(volts(library, "U1.in_out_short", "+3V3")).toMatchObject({ value: 5 });
    expect(s.severity).toBe(9);
    expect(s.secondary.map((x) => x.ref)).toContain("U2");
    expect(rowOf(library, "Y1.open").detection.by).toEqual(["clock.Y1"]);
    expect(rowOf(library, "U2.dead").detection.by).toContain("clock.Y1");
  });

  it("bridges between neighbouring IC pins: supply to ground is a rail short", () => {
    const r = rowOf(library, "U2.1-U2.2.solder_bridge");
    expect(r.fault).toEqual({ kind: "solder_bridge", refs: ["U2.1", "U2.2"] });
    expect(r.detection.by).toEqual(expect.arrayContaining(["inspect.visual", "unpowered.+3V3"]));
    // NRST bridged to PA0 (LED_K): no observable, a gap except for inspection.
    expect(rowOf(library, "U2.5-U2.6.solder_bridge").detection.by).toEqual(["inspect.visual"]);
  });

  it("explains a row in plain words without a model, and prepares the chat's question (item 14)", () => {
    const lines = fmeaTable(library);
    const u1 = lines.find((l) => l.id === "U1.no_output")!;
    expect(u1).toMatchObject({ tag: "rule: no output", method: "rules" });
    const text = explainFmeaLine(u1).join("\n");
    expect(text).toMatch(/What fails: U1 \(regulator linear\)/);
    expect(text).toMatch(/RPN \d+ × \d+ × \d+ = \d+/);
    // It names the rule behind it, in the rule's own words.
    expect(text).toContain("A regulator or series part (ferrite, fuse, 0 Ω link) that passes nothing");
    expect(text).toMatch(/nobody has checked this row/);
    const q = askAboutFmeaLine(u1);
    expect(q).toMatch(/^Explain this row of the fault library \(FMEA\)/);
    expect(q).toContain("regulator_no_output");
    expect(q).toContain(`RPN ${u1.rpn}`);
    expect(methodLabel({ method: "simulated", solver: "builtin" })).toBe("simulated (DC, built-in solver)");
    expect(methodLabel({ method: "simulated", solver: "ngspice" })).toBe("simulated (DC, ngspice)");
    expect(methodLabel({ method: "rules" })).toBe("rules");
  });

  it("rule rows name their rules: a regulator without output kills the rail it makes", () => {
    expect(rowOf(library, "U1.no_output").rules?.slice(0, 2)).toEqual(["regulator_no_output", "dead_rail"]);
    expect(rowOf(library, "Y1.no_oscillation").rules?.[0]).toBe("clock_stop");
  });

  it("LED faults predict what a person sees (rules: the built-in solver can't do diodes)", () => {
    expect(rowOf(library, "D1.open").predictions).toEqual(expect.arrayContaining([expect.objectContaining({ observable: { type: "sense", kind: "led", at: "D1" }, expect: expect.objectContaining({ outcome: "off" }) })]));
  });

  it("predicts secondary damage from part power against its rating", async () => {
    // R2 (1 k, 0603) from +3V3 to LED_A; shorting the LED to ground through a bridge makes R2 carry 3.3 V²/R.
    const hot = board([
      ["J1", "Connector:Conn_01x02", "12V", [P("1", "", "+12V"), P("2", "", "GND")]],
      ["R5", "Device:R", "100", [P("1", "", "+12V"), P("2", "", "X")], "Resistor_SMD:R_0402_1005Metric"],
      ["C5", "Device:C", "1u", [P("1", "", "X"), P("2", "", "GND")]],
    ]);
    const lib = (await generateFaultLibrary(hot, { now: "x" })).library;
    const r = rowOf(lib, "C5.crack_short");
    expect(r.secondary).toEqual([expect.objectContaining({ ref: "R5", mode: "resistor.open", power: 1.44, rating: 0.0625 })]);
    expect(r.severity).toBe(8);
    expect(r.effects.board).toContain("damage: R5");
  });

  it("flags only damage the fault causes, not parts already over their rating on a good board", async () => {
    // R6 and R7 (10 Ω 0402) across 12 V: 3.6 W each on a good board, far over 1/16 W already.
    const over = board([
      ["J1", "Connector:Conn_01x02", "12V", [P("1", "", "+12V"), P("2", "", "GND")]],
      ["R6", "Device:R", "10", [P("1", "", "+12V"), P("2", "", "Y")], "Resistor_SMD:R_0402_1005Metric"],
      ["R7", "Device:R", "10", [P("1", "", "Y"), P("2", "", "GND")], "Resistor_SMD:R_0402_1005Metric"],
      ["C6", "Device:C", "1u", [P("1", "", "Y"), P("2", "", "GND")]],
    ]);
    const lib = (await generateFaultLibrary(over, { now: "x" })).library;
    expect(rowOf(lib, "C6.crack_short").secondary.filter((x) => x.ref === "R6")).toEqual([]);
  });
});

describe("staleness and incremental generation", async () => {
  const first = (await generateFaultLibrary(dividerProject(), { now: "x" })).library;

  it("nothing is stale on the same design; a changed value makes only its neighbourhood stale", () => {
    expect(faultLibraryStale(dividerProject(), first)).toMatchObject({ designChanged: false, changed: [], staleRows: [] });
    const s = faultLibraryStale(dividerProject({ R2: "4k7" }), first);
    expect(s.designChanged).toBe(true);
    expect(s.changed.length).toBeGreaterThan(0);
    expect(s.staleRows).toContain("R2.open");
  });

  it("regenerates only changed neighbourhoods and keeps the rest", async () => {
    const p = reg();
    const a = (await generateFaultLibrary(p, { now: "x" })).library;
    const same = await generateFaultLibrary(p, { now: "x", previous: a });
    expect(same.stats.regenerated).toBe(0);
    expect(same.library.rows.length).toBe(a.rows.length);
    // R2 sits on +3V3 with the LED; a new value changes the "+3V3" neighbourhood only.
    const b = await generateFaultLibrary(reg({ R2: "470" }), { now: "x", previous: a });
    const st = faultLibraryStale(reg({ R2: "470" }), a);
    // The +3V3 domain and the LED (on LED_A, which R2 feeds); not +5V, the crystal or the connector.
    expect(st.changed).toEqual(["/root#+3V3", "/root#signal"]);
    expect(st.staleRows).toContain("D1.open");
    expect(st.staleRows).not.toContain("C1.crack_short");
    expect(b.stats.regenerated).toBeGreaterThan(0);
    expect(b.stats.kept).toBeGreaterThan(0);
    expect(b.stats.regenerated).toBeLessThan(a.rows.length);
    expect(faultLibraryStale(reg({ R2: "470" }), b.library).staleRows).toEqual([]);
  });

  it("a value change on a net goes stale for every part on it, and regenerates to fresh numbers", async () => {
    // R1's rows depend on R2's value through VREF.
    const p2 = dividerProject({ R2: "1k" });
    expect(faultLibraryStale(p2, first).staleRows).toEqual(expect.arrayContaining(["R1.drift_high", "R1.open", "R2.open", "C1.crack_short"]));
    const b = (await generateFaultLibrary(p2, { now: "x", previous: first })).library;
    const fresh = (await generateFaultLibrary(p2, { now: "x" })).library;
    expect(rowOf(b, "R1.drift_high").predictions).toEqual(rowOf(fresh, "R1.drift_high").predictions);
    expect(volts(b, "R1.drift_high", "VREF")!.value).toBeCloseTo(0.5714, 3);
  });

  it("reasoned rows win over generated rows with the same id, through edits and full regeneration", async () => {
    const row = reasonedRow(dividerProject(), { id: "J1.missing", mode: "connector.missing", origin: "assembly", fault: { kind: "missing", refs: ["J1"] }, predictions: [], effects: { board: "agent says" }, secondary: [], evidence: "x" }, "claude-x");
    const lib = { ...first, rows: first.rows.map((r) => (r.id === "J1.missing" ? row : r)) };
    for (const opts of [{ previous: lib }, { previous: lib, full: true }]) {
      for (const p of [dividerProject(), dividerProject({ R1: "22k" })]) {
        const out = (await generateFaultLibrary(p, { now: "x", ...opts })).library;
        expect(out.rows.filter((r) => r.id === "J1.missing")).toEqual([row]);
      }
    }
    // Also from the knowledge base's log (`reasoned`), with no previous library at all.
    const fromLog = (await generateFaultLibrary(dividerProject(), { now: "x", reasoned: [row] })).library;
    expect(fromLog.rows.find((r) => r.id === "J1.missing")).toEqual(row);
  });

  it("a reasoned row about nets takes those nets as its basis", () => {
    const row = reasonedRow(dividerProject(), { id: "VREF-12V.short", mode: "pcb.short", origin: "assembly", fault: { kind: "short", refs: ["/VREF", "/+12V"] }, predictions: [], effects: {}, secondary: [], evidence: "solder splash" }, "claude-x");
    expect(row.basis).toMatch(/^nets:\/\+12V,\/VREF@[0-9a-f]{16}$/);
    const lib = { ...first, rows: [...first.rows, row] };
    expect(faultLibraryStale(dividerProject(), lib).staleRows).toEqual([]);
    expect(faultLibraryStale(dividerProject({ R2: "1k" }), lib).staleRows).toContain("VREF-12V.short");
  });

  it("board mode ids are a hash of what the connector pins show, stable when other groups change", async () => {
    const other = (await generateFaultLibrary(dividerProject({ R2: "1k" }), { now: "x" })).library;
    const id = (l: FaultLibrary) => l.boardModes.find((m) => m.causes.includes("J1.1.open"))!.id;
    expect(id(first)).toMatch(/^bm\.[0-9a-f]{12}$/);
    expect(id(other)).toBe(id(first));
  });

  it("reasoned rows are stamped, kept across regeneration, and go stale with their neighbourhood", async () => {
    const p = reg();
    const a = (await generateFaultLibrary(p, { now: "x" })).library;
    const row = reasonedRow(p, { id: "U2.pa0_stuck_high", mode: "mcu.pin_stuck", origin: "part", fault: { kind: "damaged", refs: ["U2.6"], detail: "PA0 stuck high" }, predictions: [{ observable: { type: "sense", kind: "led", at: "D1" }, state: "running", expect: { outcome: "off", method: "estimated" } }], effects: { board: "Status LED never lights" }, secondary: [], evidence: "PA0 sinks the LED; stuck high = LED off" }, "claude-opus-5-5");
    expect(row).toMatchObject({ method: "reasoned", by: "claude-opus-5-5", partClass: "mcu", severity: 5 });
    const b = await generateFaultLibrary(p, { now: "x", previous: { ...a, rows: [...a.rows, row] } });
    expect(b.library.rows.find((r) => r.id === "U2.pa0_stuck_high")).toEqual(row);
  });
});

describe("reports", async () => {
  const { library } = await generateFaultLibrary(reg(), { now: "2026-11-19T00:00:00Z", item: "products/reg/hardware" });

  it("writes the FMEA as CSV with the agreed columns, quoted where needed", () => {
    const csv = fmeaCsv(library);
    const lines = csv.trimEnd().split("\r\n");
    expect(lines[0]).toBe("item,function/ref,failure mode,origin,local effect,board effect,system effect,severity,occurrence,detection,RPN,detected by,method,source/fitted,verification");
    expect(lines.length).toBe(library.rows.length + 1);
    const c2 = lines.find((l) => l.includes("C2 (capacitor_ceramic)") && l.includes("crack_short"))!;
    expect(c2.startsWith("products/reg/hardware,C2 (capacitor_ceramic),crack_short: Flex crack or dielectric breakdown: shorted,part,")).toBe(true);
    // Effects with commas are quoted (RFC 4180): C1 shorted kills +5V and, through U1, +3V3.
    expect(lines.find((l) => l.includes(",crack_short:") && l.startsWith("products/reg/hardware,C1 "))).toMatch(/,"'\+5V, \+3V3 dead[^"]*",/);
    // A cell starting with + = - @ would be a formula in a spreadsheet: it gets a leading '.
    expect(csv).not.toMatch(/,[+=@-]/);
    expect(c2).toMatch(/,'\+3V3 dead/);
    expect(c2).toContain("(FITTED)");
  });

  it("lists single points of failure, coverage gaps, diagnosability and secondary damage", () => {
    expect(singlePointsOfFailure(library).map((s) => s.ref)).toEqual(expect.arrayContaining(["C2", "U1"]));
    const gaps = coverageGaps(library);
    expect(gaps.every((r) => !r.detection.by.length)).toBe(true);
    expect(gaps.map((r) => r.id)).toContain("C2.open");
    const d = diagnosability(library);
    expect(d.groups.length).toBe(library.ambiguityGroups.length);
    const rep = faultReport(library);
    expect(rep.summary.rows).toBe(library.rows.length);
    expect(rep.table.find((l) => l.id === "C2.crack_short")!.rpn).toBe(rep.table.find((l) => l.id === "C2.crack_short")!.severity * rep.table.find((l) => l.id === "C2.crack_short")!.occurrence * rep.table.find((l) => l.id === "C2.crack_short")!.detection);
    expect(rep.secondary.some((s) => s.ref === "U2" && s.row === "U1.in_out_short")).toBe(true);
  });

  it("suggests test points that split an ambiguity group", () => {
    // A shorted C2 and a dead U1 both leave +3V3 at 0 V; ohms on +3V3 (unpowered) tells them apart.
    const lib: FaultLibrary = { ...library, ambiguityGroups: [["C2.crack_short", "U1.no_output"]] };
    const g = diagnosability(lib).groups[0]!;
    expect(g.testPoints[0]).toEqual({ net: "/+3V3", measure: "resistance", splits: 2 });
  });
});

describe("levels, pin-pair groups, pad neighbours and the roll-up (D0198)", async () => {
  /** The regulated board plus U5, a 200-pin IC: supply on 1, ground on 2, the crystal's XIN on 100, the rest signals of their own. */
  const bigPins = (): PinSpec[] => Array.from({ length: 200 }, (_, i) => {
    const n = String(i + 1);
    if (n === "1") return P(n, "VDD", "+3V3", "power_in");
    if (n === "2") return P(n, "VSS", "GND", "power_in");
    if (n === "100") return P(n, "CLKIN", "XIN", "input");
    return P(n, `IO${n}`, `S${n}`, "bidirectional");
  });
  const big = board([
    ...[["J1", "Connector:Conn_01x02", "5V in", [P("1", "", "+5V"), P("2", "", "GND")]], ["U1", "Regulator_Linear:AMS1117-3.3", "AMS1117-3.3", [P("1", "GND", "GND", "power_in"), P("2", "VO", "+3V3", "power_out"), P("3", "VI", "+5V", "power_in")]], ["Y1", "Device:Crystal", "8MHz", [P("1", "1", "XIN"), P("2", "2", "XOUT")]]] as [string, string, string, PinSpec[]][],
    ["U5", "MCU_Test:BIG200", "BIG200", bigPins()],
  ]);
  const { library } = await generateFaultLibrary(big, { now: "x" });

  it("every row and catalogue mode is at the board level", () => {
    expect(FAULT_CATALOGUE.every((m) => m.level === "board")).toBe(true);
    expect(library.rows.every((r) => r.level === "board")).toBe(true);
    expect(library.faultsSchemaVersion).toBe(3);
    FaultLibrary.parse(JSON.parse(JSON.stringify(library)));
  });

  it("a part with hundreds of pins shows one grouped row: its pairs that matter stay, the rest fold until opened", () => {
    const g = library.pinPairGroups.find((x) => x.ref === "U5")!;
    expect(g).toMatchObject({ id: "U5.solder_bridge.pairs", mode: "mcu.solder_bridge", pairs: 199, neighbours: "numbers" });
    // Supply to ground (1-2), and the clock pin with both neighbours (99-100, 100-101).
    expect(g.matter).toEqual(["U5.1-U5.2.solder_bridge", "U5.99-U5.100.solder_bridge", "U5.100-U5.101.solder_bridge"]);
    // Every pair is still in the library (diagnosis uses them), marked with its group.
    const pairs = library.rows.filter((r) => r.group === g.id);
    expect(pairs).toHaveLength(199);
    expect(pairs.find((r) => r.id === "U5.50-U5.51.solder_bridge")!.rules).toEqual(expect.arrayContaining(["pin_bridge", "pins_consecutive"]));
    // Small parts aren't grouped.
    expect(library.pinPairGroups.map((x) => x.ref)).toEqual(["U5"]);

    const rep = faultReport(library);
    const u5 = (q: Parameters<typeof pageTable>[1]) => pageTable(rep, { limit: 100_000, ...q }).table.filter((l) => l.ref === "U5" && (l.pairs || l.group));
    const folded = u5({});
    expect(folded.filter((l) => l.pairs)).toHaveLength(1);
    expect(folded.filter((l) => !l.pairs).map((l) => l.id).sort()).toEqual([...g.matter].sort());
    const line = folded.find((l) => l.pairs)!;
    expect(line.board).toMatch(/^U5: 199 pin pairs, 3 matter; 196 folded/);
    expect(line.pairs).toMatchObject({ total: 199, matter: 3, folded: 196, open: false });
    // Opened: every pair, and the group line says it's open.
    const opened = u5({ open: [g.id] });
    expect(opened.filter((l) => !l.pairs)).toHaveLength(199);
    expect(opened.find((l) => l.pairs)!.pairs!.open).toBe(true);
    // A filter finds a folded pair without opening the group.
    expect(pageTable(rep, { filter: "U5.50-U5.51" }).table.map((l) => l.id)).toEqual(["U5.50-U5.51.solder_bridge"]);
    // The full table (CSV, CLI) still has every row.
    expect(fmeaTable(library).length).toBe(library.rows.length);
  });

  it("a migrated library is grouped on its next update, without changing the previous one", async () => {
    const v2 = JSON.parse(JSON.stringify({ ...library, faultsSchemaVersion: 2, pinPairGroups: undefined, rows: library.rows.map(({ level: _l, group: _g, matters: _m, ...r }) => r) }));
    const old = FaultLibrary.parse(v2);
    expect(old.pinPairGroups).toEqual([]);
    expect(old.rows.some((r) => r.group)).toBe(false);
    const again = await generateFaultLibrary(big, { now: "y", previous: old });
    expect(again.stats.regenerated).toBe(0);
    expect(again.library.pinPairGroups.map((x) => x.id)).toEqual(["U5.solder_bridge.pairs"]);
    expect(old.rows.some((r) => r.group)).toBe(false);
  });

  /** A 3×3 BGA (balls A1…C3, 0.8 mm pitch, 0.4 mm balls), every ball on a net of its own but B2 on ground. */
  const BALLS = ["A", "B", "C"].flatMap((row, r) => [1, 2, 3].map((c) => ({ number: `${row}${c}`, x: (c - 1) * 0.8, y: r * 0.8, w: 0.4, h: 0.4, round: true })));
  const bga = board([
    ["U7", "Memory_Test:BGA9", "BGA9", BALLS.map((b) => P(b.number, `P${b.number}`, b.number === "B2" ? "GND" : `N_${b.number}`, "bidirectional")), "Package_BGA:Test_BGA-9_3x3_0.8mm"],
  ]);
  const pads = (p: { ref: string; footprint: string }) => (p.ref === "U7" ? BALLS : undefined);

  it("a BGA's bridges are only between balls really next to each other (from the pads)", async () => {
    const { library: lib } = await generateFaultLibrary(bga, { now: "x", pads });
    const pairs = lib.rows.filter((r) => r.mode.endsWith(".solder_bridge") && r.fault.refs.length === 2).map((r) => r.fault.refs.map((x) => x.split(".")[1]).join("-")).sort();
    // The 12 grid neighbours (rows and columns), no diagonals, nothing across the end of a row.
    expect(pairs).toEqual(["A1-A2", "A1-B1", "A2-A3", "A2-B2", "A3-B3", "B1-B2", "B1-C1", "B2-B3", "B2-C2", "B3-C3", "C1-C2", "C2-C3"]);
    expect(lib.rows.find((r) => r.id === "U7.A1-U7.A2.solder_bridge")!.rules).toEqual(expect.arrayContaining(["pin_bridge", "pads_adjacent"]));
    // Without pads: consecutive numbers (FITTED), which bridges A3 to B1, two rows apart.
    const { library: byNumber } = await generateFaultLibrary(bga, { now: "x" });
    expect(byNumber.rows.some((r) => r.id === "U7.A3-U7.B1.solder_bridge")).toBe(true);
    expect(byNumber.rows.find((r) => r.id === "U7.A3-U7.B1.solder_bridge")!.rules).toContain("pins_consecutive");
  });

  it("the neighbour source is in the neighbourhood hash: attaching a board makes pin-pair rows stale (batch-6 C)", async () => {
    // Generated from pin numbers (no board, no library footprint): attaching a board brings pads.
    const { library: byNumber } = await generateFaultLibrary(bga, { now: "x" });
    expect(faultLibraryStale(bga, byNumber).staleRows).toEqual([]);
    expect(faultLibraryStale(bga, byNumber, () => undefined).staleRows).toEqual([]); // no pads known: the same hashes
    const st = faultLibraryStale(bga, byNumber, pads);
    expect(st.designChanged).toBe(false);
    expect(st.changed.length).toBeGreaterThan(0);
    expect(st.staleRows).toEqual(expect.arrayContaining(["U7.A3-U7.B1.solder_bridge", "U7.A1-U7.A2.solder_bridge"]));
    // Generated with the pads: fresh with them, stale without (the board removed), and stale when the pads move.
    const { library: byPads } = await generateFaultLibrary(bga, { now: "x", pads, previous: byNumber });
    expect(faultLibraryStale(bga, byPads, pads).staleRows).toEqual([]);
    expect(faultLibraryStale(bga, byPads).staleRows.length).toBeGreaterThan(0);
    const wide = BALLS.map((b) => (b.number.startsWith("C") ? { ...b, y: b.y + 5 } : b)); // row C far away: no B–C pairs
    expect(faultLibraryStale(bga, byPads, (p) => (p.ref === "U7" ? wide : undefined)).staleRows).toContain("U7.B1-U7.C1.solder_bridge");
    // A reasoned row takes the basis with the same pads, so it isn't stale the moment it's added.
    const row = reasonedRow(bga, { id: "U7.lifted", mode: "pcb.short", origin: "assembly", fault: { kind: "short", refs: ["U7.A1", "U7.A2"] }, predictions: [], effects: {}, secondary: [], evidence: "x" }, "claude-x", pads);
    expect(faultLibraryStale(bga, { ...byPads, rows: [...byPads.rows, row] }, pads).staleRows).toEqual([]);
  });

  it("pad neighbours: a QFN's exposed pad and side neighbours, a two-row header's pin beside and across", () => {
    // QFN-8-ish: 4 pins a side on two sides, 0.5 mm pitch, 0.25 × 0.7 pads, an exposed pad 0.3 mm in from the pins.
    const qfn: PadGeom[] = [
      ...[0, 1, 2, 3].map((i) => ({ number: String(i + 1), x: -1.5, y: -0.75 + i * 0.5, w: 0.7, h: 0.25 })),
      ...[0, 1, 2, 3].map((i) => ({ number: String(8 - i), x: 1.5, y: -0.75 + i * 0.5, w: 0.7, h: 0.25 })),
      { number: "9", x: 0, y: 0, w: 1.6, h: 1.9 },
    ];
    const n = padNeighbours(qfn).map((p) => p.join("-"));
    expect(n).toEqual(expect.arrayContaining(["1-2", "2-3", "3-4", "5-6", "6-7", "7-8", "1-9", "4-9", "5-9", "8-9"]));
    expect(n).not.toContain("1-8");
    expect(n).not.toContain("4-5");
    // 2×3 header, 2.54 mm pitch, round 1.7 mm pads: beside and across, not diagonal.
    const hdr: PadGeom[] = [1, 2, 3, 4, 5, 6].map((k) => ({ number: String(k), x: ((k - 1) % 2) * 2.54, y: Math.floor((k - 1) / 2) * 2.54, w: 1.7, h: 1.7, round: true }));
    expect(padNeighbours(hdr).map((p) => p.join("-"))).toEqual(["1-2", "1-3", "2-4", "3-4", "3-5", "4-6", "5-6"]);
    // Rotation: a pad turned 90° is measured as turned.
    expect(padNeighbours([{ number: "1", x: 0, y: 0, w: 2, h: 0.2, angle: 90 }, { number: "2", x: 0.4, y: 0, w: 2, h: 0.2, angle: 90 }, { number: "3", x: 3, y: 0, w: 2, h: 0.2, angle: 90 }]).map((p) => p.join("-"))).toEqual(["1-2"]);
  });

  it("pinNeighbours falls back to consecutive numbers when the lookup has no pads for the part", () => {
    const p = { ref: "U9", footprint: "", pins: [{ pin: "1", name: "", type: "passive", net: "A" }, { pin: "2", name: "", type: "passive", net: "B" }, { pin: "3", name: "", type: "passive", net: "B" }] };
    expect(pinNeighbours(p, () => undefined)).toMatchObject({ source: "numbers", pairs: [[{ pin: "1" }, { pin: "2" }]] });
  });

  it("the roll-up is one step for any block: rows reaching its ports become its modes one level up", async () => {
    const { library: lib } = await generateFaultLibrary(regBoard(), { now: "x" });
    // A board's roll-up (its ports: connector pins) is unchanged, and says whose modes they are.
    expect(lib.boardModes.length).toBeGreaterThan(0);
    expect(lib.boardModes.every((m) => m.block === "regboard" && m.level === "board")).toBe(true);
    expect(boardModesOf(lib.rows, analyzeDesign(regBoard()))).toEqual(lib.boardModes);
    // Any block: here U2's pins as its ports.
    const net = (pin: string) => analyzeDesign(regBoard()).byRef.get("U2")!.pins.find((x) => x.pin === pin)!.net;
    const u2 = rollUp(lib.rows, new Map([[net("1"), ["U2.1"]], [net("5"), ["U2.5"]]]), { id: "U2", level: "block" });
    expect(u2.length).toBeGreaterThan(0);
    expect(u2.every((m) => m.block === "U2" && m.level === "block" && m.predictions.every((p) => "at" in p.observable && typeof p.observable.at === "object" && "pin" in p.observable.at && /^U2\./.test(p.observable.at.pin)))).toBe(true);
    expect(levelAbove("board")).toBe("system");
    expect(levelAbove("system")).toBeUndefined();
  });
});
