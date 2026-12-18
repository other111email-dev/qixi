/** Batch 14 items 19 and 20 (D0331–D0333): symbol styles, upright named rails, powered nets, power lints. */
import { describe, expect, it } from "vitest";
import { Engine, type Host } from "./engine.ts";
import { runErc } from "./erc.ts";
import { libSymbolBox } from "./bounds.ts";
import { genericLibrary } from "./generic-library.ts";
import { librariesOf, placeCell } from "./library.ts";
import { type LibSymbol, type Project, SCHEMA_VERSION, type SymbolInstance } from "./model.ts";
import { isPowerFlag, railPointsDown } from "./power-nets.ts";
import { powerLints, powerSpot } from "./power-place.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";
import { styleFor, styledSymbol } from "./symbol-style.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const SHEET = "root.kicad_sch";

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-27T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}
function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: SHEET, warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { [SHEET]: { file: SHEET, uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}
const cells = genericLibrary().cells;
const place = (e: Engine, cell: string, at: { x: number; y: number }, opts: Parameters<typeof placeCell>[2] = {}, rotation: 0 | 90 | 180 | 270 = 0) => {
  const p = placeCell(genericLibrary(), cells[cell]!, opts);
  return e.dispatch(ben, { type: "libraries.place", args: { sheet: SHEET, libSymbol: p.symbol, at, rotation, fields: p.fields, binding: p.binding } }).created[0]!;
};
const sym = (e: Engine, uuid: string) => e.state.sheets[SHEET]!.symbols.find((s) => s.uuid === uuid)!;
const libOf = (e: Engine, uuid: string) => e.state.sheets[SHEET]!.libSymbols[sym(e, uuid).libId]!;

/** A KiCad-like power symbol, drawn for rotation 0 (power.kicad_sym: +V arrows up, -V and GND down). */
const kicadPower = (name: string, type: "power_in" | "power_out" = "power_in"): LibSymbol => ({
  libId: `power:${name}`, fields: { Reference: name === "PWR_FLAG" ? "#FLG" : "#PWR", Value: name }, power: "global", unitCount: 1,
  pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true,
  pins: [{ number: "1", name, type, at: { x: 0, y: 0 }, angle: 90, length: 0, hidden: true, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }],
  graphics: [{ kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: 1.27 }], width: 0, fill: "none", unit: 0, bodyStyle: 0 }],
});
const kicadR: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [
    { number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "2", name: "~", type: "passive", at: { x: 0, y: -3.81 }, angle: 90, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
  graphics: [{ kind: "rect", a: { x: -1.016, y: -2.54 }, b: { x: 1.016, y: 2.54 }, width: 0.254, fill: "none", unit: 0, bodyStyle: 0 }],
};
/** A 3-pin part with a power input on pin 3 at its top (sheet y − 7.62). */
const ic: LibSymbol = {
  libId: "Test:IC", fields: { Reference: "U", Value: "IC" }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [
    { number: "1", name: "OUT", type: "output", at: { x: 7.62, y: 0 }, angle: 180, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "2", name: "GND", type: "power_in", at: { x: 0, y: -7.62 }, angle: 90, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
    { number: "3", name: "VDD", type: "power_in", at: { x: 0, y: 7.62 }, angle: 270, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
  graphics: [{ kind: "rect", a: { x: -5.08, y: -5.08 }, b: { x: 5.08, y: 5.08 }, width: 0.254, fill: "background", unit: 0, bodyStyle: 0 }],
};
const symbolPlace = (e: Engine, lib: LibSymbol, at: { x: number; y: number }, fields: Record<string, string> = {}, rotation: 0 | 180 = 0) =>
  e.dispatch(ben, { type: "symbol.place", args: { sheet: SHEET, libSymbol: lib, at, rotation, fields } }).created[0]!;

describe("symbol styles: one cell, ANSI and IEC drawings (item 19, D0331)", () => {
  it("the generic resistor, potentiometer and polarised capacitor have an IEC drawing with the same pins", () => {
    for (const n of ["R", "R_Pot", "C_Polarized"]) {
      const c = cells[n]!;
      const iec = styledSymbol(c, "iec");
      expect(iec.libId).toBe(`${c.symbol.libId}_IEC`);
      expect(iec.pins).toEqual(c.symbol.pins);
      expect(iec.graphics).not.toEqual(c.symbol.graphics);
    }
    // The resistor: a zigzag (ANSI) and a rectangle (IEC 60617).
    expect(cells["R"]!.symbol.graphics[0]!.kind).toBe("polyline");
    expect(styledSymbol(cells["R"]!, "iec").graphics[0]!.kind).toBe("rect");
  });

  it("the design's style wins over the person's; per-kind exceptions; rails have their own arrow / bar style", () => {
    const r = cells["R"]!;
    expect(styleFor(r)).toBe("ansi");
    expect(styleFor(r, undefined, { symbols: "iec" })).toBe("iec");
    expect(styleFor(r, { symbols: "ansi" }, { symbols: "iec" })).toBe("ansi");
    expect(styleFor(r, undefined, { symbols: "ansi", parts: { resistor: "iec" } })).toBe("iec");
    // A cell without that drawing keeps its own (the plain capacitor looks the same everywhere).
    expect(styleFor(cells["C"]!, undefined, { symbols: "iec" })).toBe("ansi");
    expect(styleFor(cells["VCC"]!, undefined, { symbols: "iec", rails: "bar" })).toBe("bar");
  });

  it("placing a cell in a style draws that style and binds the same cell", () => {
    const e = new Engine(project(), host());
    const u = place(e, "R", { x: 50.8, y: 50.8 }, { style: "iec" });
    expect(sym(e, u).libId).toBe("Zhinu_Generic:R_IEC");
    expect(librariesOf(e.state).bindings[u]).toMatchObject({ library: "generic", cell: "R" });
  });

  it("switching the design's style turns existing parts in one undoable step; wires stay on their pins", () => {
    const e = new Engine(project(), host());
    const a = place(e, "R", { x: 50.8, y: 50.8 });
    const b = place(e, "R", { x: 63.5, y: 50.8 });
    e.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a: { x: 50.8, y: 54.61 }, b: { x: 63.5, y: 54.61 } } });
    const before = JSON.stringify(e.state.sheets[SHEET]!.wires);
    e.dispatch(ben, { type: "libraries.setStyle", args: { style: { symbols: "iec" } } });
    expect([sym(e, a).libId, sym(e, b).libId]).toEqual(["Zhinu_Generic:R_IEC", "Zhinu_Generic:R_IEC"]);
    expect(librariesOf(e.state).style).toEqual({ symbols: "iec" });
    expect(JSON.stringify(e.state.sheets[SHEET]!.wires)).toBe(before);
    expect(runErc(e.state).filter((v) => v.rule === "pin_not_connected")).toHaveLength(2); // the two top pins, as before
    // The old ANSI symbol isn't kept around once nothing uses it.
    expect(e.state.sheets[SHEET]!.libSymbols["Zhinu_Generic:R"]).toBeUndefined();
    e.undo(ben);
    expect(sym(e, a).libId).toBe("Zhinu_Generic:R");
    expect(librariesOf(e.state).style).toBeUndefined();
  });

  it("adopt: KiCad's Device:R and power symbols become the generic cells (bound, inferred), rails upright and named", () => {
    const e = new Engine(project(), host());
    const r = symbolPlace(e, kicadR, { x: 50.8, y: 50.8 }, { Value: "6k8" });
    const neg = symbolPlace(e, kicadPower("-12V"), { x: 50.8, y: 54.61 }, {}, 180);
    const gnd = symbolPlace(e, kicadPower("GND"), { x: 50.8, y: 46.99 });
    e.dispatch(ben, { type: "libraries.setStyle", args: { style: { symbols: "ansi" }, adopt: true } });
    expect(sym(e, r).libId).toBe("Zhinu_Generic:R");
    expect(sym(e, r).fields["Value"]).toBe("6k8");
    expect(librariesOf(e.state).bindings[r]).toMatchObject({ library: "generic", cell: "R" });
    expect(librariesOf(e.state).bindings[r]!.why).toMatch(/^Inferred/);
    // -12V: the negative rail cell, pointing down, rotation 0, its name shown.
    expect(sym(e, neg).libId).toBe("Zhinu_Generic:VEE");
    expect(sym(e, neg).rotation).toBe(0);
    expect(sym(e, neg).fieldStyles["Value"]!.style.hidden).toBe(false);
    expect(sym(e, gnd).libId).toBe("Zhinu_Generic:GND");
    expect(powerLints(e.state).filter((l) => l.rule === "power_upside_down")).toEqual([]);
  });
});

describe("power symbols: named, upright, never on a part (items 19 and 20)", () => {
  it("a placed power symbol shows its net name (its value), not its #PWR reference", () => {
    const e = new Engine(project(), host());
    const u = place(e, "VCC", { x: 50.8, y: 50.8 }, { parameters: { value: "+5V" } });
    expect(sym(e, u).fields["Value"]).toBe("+5V");
    expect(sym(e, u).fieldStyles["Value"]!.style.hidden).toBe(false);
    expect(sym(e, u).fieldStyles["Reference"]!.style.hidden).toBe(true);
  });

  it("which way rails point: positive up, ground and negative down", () => {
    expect(["GND", "AGND", "Earth", "-12V", "−5V", "VEE", "VSS"].map(railPointsDown)).toEqual([true, true, true, true, true, true, true]);
    expect(["+5V", "+3V3", "VCC", "VDD", "+12V"].map(railPointsDown)).toEqual([false, false, false, false, false]);
  });

  it("powerSpot: on a stub (never straight on the pin, D0359), clear of the part", () => {
    const e = new Engine(project(), host());
    place(e, "R", { x: 50.8, y: 50.8 });
    const doc = e.state.sheets[SHEET]!;
    const gnd = styledSymbol(cells["GND"]!, "arrow"), vcc = cells["VCC"]!.symbol;
    // GND on the bottom pin (pointing down): one grid step out, on a wire (no spot without a wire).
    expect(powerSpot(doc, { x: 50.8, y: 54.61 }, 270, gnd, "GND")).toEqual({ at: { x: 50.8, y: 57.15 }, wires: [[{ x: 50.8, y: 54.61 }, { x: 50.8, y: 57.15 }]] });
    for (const [o, net] of [[270, "GND"], [90, "+5V"], [0, "+5V"], [180, "GND"]] as const) expect(powerSpot(doc, { x: 50.8, y: 54.61 }, o, net === "GND" ? gnd : vcc, net).wires.length).toBeGreaterThan(0);
    // +5V on the bottom pin: never inside the resistor; a stub down and a jog to the side.
    const s = powerSpot(doc, { x: 50.8, y: 54.61 }, 270, vcc, "+5V");
    expect(s.wires.length).toBe(2);
    expect(s.at.y).toBeGreaterThan(54.61);
    expect(Math.abs(s.at.x - 50.8)).toBeGreaterThanOrEqual(5);
  });

  it("powerSpot with the near spots taken (G45, D0409): further out, clear of every body, not the last spot tried", () => {
    const e = new Engine(project(), host());
    place(e, "R", { x: 50.8, y: 50.8 });
    // Resistors right below R1's bottom pin, filling the three straight stub spots.
    place(e, "R", { x: 50.8, y: 60.96 });
    const doc = e.state.sheets[SHEET]!;
    const gnd = styledSymbol(cells["GND"]!, "arrow");
    const s = powerSpot(doc, { x: 50.8, y: 54.61 }, 270, gnd, "GND");
    const box = libSymbolBox(gnd, s.at, 0, null);
    for (const x of doc.symbols) {
      const b = libSymbolBox(doc.libSymbols[x.libId]!, x.at, x.rotation, x.mirror, x.unit);
      expect(box.min.x >= b.max.x - 0.05 || box.max.x <= b.min.x + 0.05 || box.min.y >= b.max.y - 0.05 || box.max.y <= b.min.y + 0.05, `GND at ${JSON.stringify(s.at)} over ${x.fields.Reference}`).toBe(true);
    }
  });

  it("lints: a power symbol upside down, and one drawn on top of a part", () => {
    const e = new Engine(project(), host());
    place(e, "R", { x: 50.8, y: 50.8 });
    // +5V attached at the bottom pin pointing up, into R1's body (what the agent did on test clock amp).
    symbolPlace(e, kicadPower("+5V"), { x: 50.8, y: 54.61 });
    symbolPlace(e, kicadPower("+12V"), { x: 80, y: 80 }, {}, 180);
    const rules = runErc(e.state).filter((v) => v.rule.startsWith("power_")).map((v) => `${v.rule}: ${v.message}`);
    expect(rules).toEqual(expect.arrayContaining([expect.stringMatching(/power_overlaps_part: Power symbol \+5V is drawn on top of R1/), expect.stringMatching(/power_upside_down: Power symbol \+12V is upside down/)]));
  });
});

describe("powered nets instead of PWR_FLAG symbols (item 20, D0332)", () => {
  /** U1's VDD on +5V with nothing driving it. */
  function undriven() {
    const e = new Engine(project(), host());
    symbolPlace(e, ic, { x: 100, y: 100 });
    symbolPlace(e, kicadPower("+5V"), { x: 100, y: 92.38 });
    symbolPlace(e, kicadPower("GND"), { x: 100, y: 107.62 });
    return e;
  }
  const notDriven = (p: Project) => runErc(p).filter((v) => v.rule === "power_pin_not_driven");

  it("ERC offers the net, and marking it powered drives it; taking it off brings the finding back", () => {
    const e = undriven();
    const found = notDriven(e.state);
    expect(found.map((v) => v.net).sort()).toEqual(["+5V", "GND"]);
    e.dispatch(ben, { type: "net.setPowered", args: { net: "+5V", powered: true, source: "J1", why: "bench supply through J1" } });
    expect(e.state.nets?.["+5V"]?.powered).toMatchObject({ by: "Ben", source: "J1", why: "bench supply through J1" });
    expect(notDriven(e.state).map((v) => v.net)).toEqual(["GND"]);
    e.dispatch(ben, { type: "net.setPowered", args: { net: "+5V", powered: false } });
    expect(e.state.nets).toBeUndefined();
    expect(notDriven(e.state)).toHaveLength(2);
  });

  it("saved in nets.json and read back", () => {
    const e = undriven();
    e.dispatch(ben, { type: "net.setPowered", args: { net: "+5V", powered: true } });
    const files = saveProjectV24(e.state, []);
    expect(JSON.parse(files["nets.json"]!)).toMatchObject({ "+5V": { powered: { by: "Ben" } } });
    expect(loadProject(files).project.nets).toEqual(e.state.nets);
  });

  it("migration v20 → v21: a design's PWR_FLAG nets become powered (inferred); the flags stay but aren't drawn", () => {
    const e = undriven();
    const flag = symbolPlace(e, kicadPower("PWR_FLAG", "power_out"), { x: 100, y: 92.38 });
    expect(isPowerFlag(libOf(e, flag))).toBe(true);
    const files = saveProjectV24(e.state, []);
    files["project.json"] = JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 20 });
    const p = loadProject(files).project;
    expect(p.schemaVersion).toBe(SCHEMA_VERSION);
    expect(p.nets?.["+5V"]?.powered).toMatchObject({ inferred: true });
    expect(p.sheets[SHEET]!.symbols.some((s) => s.uuid === flag)).toBe(true);
    // Taking "powered" off removes the hidden flag too, so the net really is undriven again.
    const e2 = new Engine(p, host());
    e2.dispatch(ben, { type: "net.setPowered", args: { net: "+5V", powered: false } });
    expect(e2.state.sheets[SHEET]!.symbols.some((s) => s.uuid === flag)).toBe(false);
    expect(notDriven(e2.state).map((v) => v.net).sort()).toEqual(["+5V", "GND"]);
  });
});

describe("design review: a rail made by a resistor divider feeding active parts (item 20, D0333)", () => {
  it("flags +5V made from +12V by R1 / R2 and feeding U1; not once the rail is marked powered", () => {
    const e = new Engine(project(), host());
    symbolPlace(e, ic, { x: 100, y: 100 });
    symbolPlace(e, kicadPower("+5V"), { x: 100, y: 92.38 });
    // R1 from +12V to +5V, R2 from +5V to GND, joined at U1's VDD by wires.
    const r1 = place(e, "R", { x: 120, y: 80 }), r2 = place(e, "R", { x: 120, y: 100 });
    void r1, void r2;
    symbolPlace(e, kicadPower("+12V"), { x: 120, y: 76.19 });
    symbolPlace(e, kicadPower("GND"), { x: 120, y: 103.81 });
    symbolPlace(e, kicadPower("GND"), { x: 100, y: 107.62 });
    for (const [a, b] of [[{ x: 120, y: 83.81 }, { x: 120, y: 96.19 }], [{ x: 120, y: 90 }, { x: 100, y: 90 }], [{ x: 100, y: 90 }, { x: 100, y: 92.38 }]] as const)
      e.dispatch(ben, { type: "wire.add", args: { sheet: SHEET, a, b } });
    const div = runErc(e.state).filter((v) => v.rule === "divider_rail");
    expect(div.map((v) => v.message)).toEqual([expect.stringMatching(/^\+5V is made by a resistor divider \(R1, R2\) and feeds U1/)]);
    e.dispatch(ben, { type: "net.setPowered", args: { net: "+5V", powered: true } });
    expect(runErc(e.state).filter((v) => v.rule === "divider_rail")).toEqual([]);
  });
});

void ({} as SymbolInstance);
