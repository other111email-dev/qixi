/**
 * Pins as click targets, the pin card's data and the type markers (batch 18 item 10, D0385): a made-up 4-port block
 * U1 (P1 input, P2 output, P3 tri-state, P4 passive) whose P3 is wired to R1.1.
 */
import { computeNetlist, type LibPin, type LibSymbol, type Project, type SymbolInstance } from "@zhinu/core";
import { buildScene } from "@zhinu/render";
import { describe, expect, it } from "vitest";
import { datasheetRow, pinInfo, pinName, pinRef } from "./pin-card.ts";
import { ncCross, parsePinKey, pinAt, pinEnds, pinEndStates, pinKey, pinMarksAttr, sceneSheetPins, scenePins, TARGET_PIN_RADIUS } from "./pin-marks.ts";

const pin = (number: string, name: string, type: LibPin["type"], x: number, y: number, angle: number, length = 2.54): LibPin => ({ number, name, type, at: { x, y }, angle, length, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
const lib = (libId: string, pins: LibPin[], power: LibSymbol["power"] = "none"): LibSymbol => ({ libId, fields: {}, power, unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false, pins, graphics: [] });
const sym = (uuid: string, libId: string, ref: string, at: { x: number; y: number }, fields: Record<string, string> = {}): SymbolInstance => ({
  uuid, libId, at, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: ref, ...fields }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
  annotations: [{ path: "/root", reference: ref, unit: 1 }],
});

function design(): Project {
  const nport = lib("Test:NPORT", [pin("1", "P1", "input", -7.62, 2.54, 0), pin("2", "P2", "output", -7.62, -2.54, 0), pin("3", "P3", "tri_state", 7.62, 2.54, 180), pin("4", "P4", "passive", 7.62, -2.54, 180)]);
  const r = lib("Device:R", [pin("1", "~", "passive", 0, 3.81, 270, 1.27), pin("2", "~", "passive", 0, -3.81, 90, 1.27)]);
  const gnd = lib("power:GND", [pin("1", "GND", "power_in", 0, 0, 270, 0)], "global");
  return {
    schemaVersion: 32, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "r.kicad_sch": {
        file: "r.kicad_sch", uuid: "root", libSymbols: { [nport.libId]: nport, [r.libId]: r, [gnd.libId]: gnd },
        symbols: [sym("u1", nport.libId, "U1", { x: 100, y: 100 }, { Value: "NPORT", MPN: "XY123" }), sym("r1", r.libId, "R1", { x: 120, y: 101.27 }, { Value: "1k" }), sym("g1", gnd.libId, "#PWR01", { x: 140, y: 100 })],
        // U1.3's end (107.62, 97.46) to R1.1's end (120, 97.46).
        wires: [{ a: { x: 107.62, y: 97.46 }, b: { x: 120, y: 97.46 }, uuid: "w1" }],
        junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 },
      },
    },
  } as unknown as Project;
}

const p = design();
const scene = buildScene(p);
const pins = scenePins(scene, p);
const find = (ref: string, n: string) => pins.find((q) => q.ref === ref && q.pin === n)!;

describe("scenePins", () => {
  it("lists every drawn pin with its part, number, name and type; pins of length 0 aren't targets", () => {
    expect(pins.map((q) => `${q.ref}.${q.pin}:${q.type}`).sort()).toEqual(["R1.1:passive", "R1.2:passive", "U1.1:input", "U1.2:output", "U1.3:tri_state", "U1.4:passive"]);
    expect(find("U1", "3")).toMatchObject({ id: "u1", name: "P3", end: { x: 107.62, y: 97.46 } });
    // R1's pins are named "~" (no name): said as no name.
    expect(find("R1", "1").name).toBe("");
  });
});

describe("pinAt (KiCad 9.0.8 SCH_PIN::HitTest, line + end square)", () => {
  const p3 = find("U1", "3");
  it("picks the pin at its end square, within TARGET_PIN_RADIUS plus the slack", () => {
    expect(pinAt(pins, p3.end, 0.5)?.pin).toBe("3");
    expect(pinAt(pins, { x: p3.end.x + TARGET_PIN_RADIUS + 0.4, y: p3.end.y - TARGET_PIN_RADIUS }, 0.5)?.pin).toBe("3");
  });
  it("picks it along its line, but not away from it", () => {
    const mid = { x: (p3.end.x + p3.root.x) / 2, y: p3.end.y + 0.3 };
    expect(pinAt(pins, mid, 0.5)?.pin).toBe("3");
    expect(pinAt(pins, { x: mid.x, y: mid.y + 2 }, 0.5)).toBeUndefined();
    expect(pinAt(pins, { x: 100, y: 100 }, 0.5)).toBeUndefined(); // the body: the part, not a pin
  });
  it("the nearest end wins where two pins meet (R1.1 and the wire end at U1.3 are far apart; R1.1 at its own end)", () => {
    expect(pinAt(pins, find("R1", "1").end, 0.5)?.ref).toBe("R1");
  });
});

describe("pin keys", () => {
  it("round-trip the part's uuid and a pin number, even one with a colon", () => {
    expect(parsePinKey(pinKey("u1", "3"))).toEqual({ id: "u1", pin: "3" });
    expect(parsePinKey(pinKey("u1", "A:1"))).toEqual({ id: "u1", pin: "A:1" });
    expect(parsePinKey("u1")).toBeUndefined();
  });
});

describe("pin ends (D0390): KiCad's dangling circle, squares by setting, no type markers", () => {
  const doc = p.sheets["r.kicad_sch"]!;
  const st = pinEndStates(pins, doc);
  it("dangling: the ends nothing touches; U1.3 and R1.1 are wired", () => {
    expect([...st.dangling].sort()).toEqual([pinKey("r1", "2"), pinKey("u1", "1"), pinKey("u1", "2"), pinKey("u1", "4")]);
  });
  it("a no-connect flag on an end: flagged, not dangling (only the flag's × shows)", () => {
    const s2 = pinEndStates(pins, { ...doc, noConnects: [find("U1", "4").end] });
    expect(s2.flagged.has(pinKey("u1", "4"))).toBe(true);
    expect(s2.dangling.has(pinKey("u1", "4"))).toBe(false);
  });
  it("off (default): circles on dangling ends, nothing on connected ones; always: squares on them too", () => {
    const sel = new Set<string>();
    expect(pinMarksAttr(pins, { squares: () => false, ...st, selected: sel }).split(" ").sort()).toEqual(["R1.2:circle", "U1.1:circle", "U1.2:circle", "U1.4:circle"]);
    expect(pinMarksAttr(pins, { squares: () => true, ...st, selected: sel }).split(" ").sort()).toEqual(["R1.1:square", "R1.2:circle", "U1.1:circle", "U1.2:circle", "U1.3:square", "U1.4:circle"]);
    // A selected connected pin gets its square even when off.
    expect(pinMarksAttr(pins, { squares: () => false, ...st, selected: new Set([pinKey("r1", "1")]) })).toContain("R1.1:square");
  });
  it("the stored setting: D0385's \"selected\" reads as hover, nothing as off", () => {
    expect([pinEnds(undefined), pinEnds("selected"), pinEnds("hover"), pinEnds("always"), pinEnds("off")]).toEqual(["off", "hover", "hover", "always", "off"]);
  });
  it("KiCad's cross on a not-connected pin's end (SCH_PAINTER::draw(SCH_PIN), PT_NC)", () => {
    expect(ncCross({ x: 0, y: 0 })).toEqual([[{ x: -TARGET_PIN_RADIUS, y: -TARGET_PIN_RADIUS }, { x: TARGET_PIN_RADIUS, y: TARGET_PIN_RADIUS }], [{ x: TARGET_PIN_RADIUS, y: -TARGET_PIN_RADIUS }, { x: -TARGET_PIN_RADIUS, y: TARGET_PIN_RADIUS }]]);
  });
});

describe("short pins (D0390): a minimum hit length on screen", () => {
  it("R1's 1.27 mm pin is picked 2 mm in from its end only with minLen", () => {
    const r2 = find("R1", "2");
    const inside = { x: r2.end.x, y: r2.end.y + (r2.root.y > r2.end.y ? 2 : -2) };
    expect(pinAt(pins, inside, 0.1)).toBeUndefined();
    expect(pinAt(pins, inside, 0.1, { minLen: 2.5 })?.pin).toBe("2");
  });
});

describe("pinInfo (the pin card)", () => {
  const nl = computeNetlist(p);
  it("U1.3: tri-state, its net and the other pin on it", () => {
    const c = pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("u1", "3"))!;
    expect(c).toMatchObject({ ref: "U1", pin: "3", name: "P3", type: "tri_state", typeWords: "tri-state", mpn: "XY123", value: "NPORT" });
    expect(c.net).toBeTruthy();
    expect(c.others).toEqual([{ ref: "R1", pin: "1", name: "", type: "passive" }]);
    expect(pinName(c)).toBe("U1.3 (P3)");
  });
  it("R1.1: on the same net; an unwired pin has none", () => {
    const r = pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("r1", "1"))!;
    expect(r.net).toBe(pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("u1", "3"))!.net);
    expect(r.mpn).toBe(""); // no part number: a value isn't one
    expect(pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("u1", "4"))!.others).toEqual([]);
  });
  it("undefined for a pin or part that isn't there", () => {
    expect(pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("u1", "9"))).toBeUndefined();
    expect(pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("nope", "1"))).toBeUndefined();
  });
  it("its chat chip is the pin, with the same id and anchor as the right-click menu's", () => {
    const r = pinRef(pinInfo(p, nl, "r.kicad_sch", "/root", pinKey("u1", "3"))!);
    expect(r).toMatchObject({ id: "u1:3", kind: "pin", label: "U1.3", anchor: { type: "pin", id: "u1", pin: "3", path: "/root" } });
    expect(r.text).toContain("tri-state");
  });
});

describe("datasheetRow (D0135)", () => {
  const row = (id: string, name: string, numbers: Record<string, string>) => ({ id, name, numbers, type: "I/O", description: "", by: { kind: "extracted" as const, id: "pdf-text" } });
  const ds = { pins: [row("a", "VCC", { SOT23: "1" }), row("b", "OE", { SOT23: "3, 4", SC70: "5" }), row("c", "EN", {})] };
  it("matches by the pin's number in any package, then by name", () => {
    expect(datasheetRow(ds, "4", "")?.id).toBe("b");
    expect(datasheetRow(ds, "5", "")?.id).toBe("b");
    expect(datasheetRow(ds, "9", "en")?.id).toBe("c");
    expect(datasheetRow(ds, "9", "X")).toBeUndefined();
    expect(datasheetRow(undefined, "1", "")).toBeUndefined();
  });
});

describe("pinAt on a wire (endsOnly)", () => {
  it("picks the pin only at its end square, not along its line", () => {
    const p3 = find("U1", "3");
    expect(pinAt(pins, p3.end, 0.2, { endsOnly: true })?.pin).toBe("3");
    expect(pinAt(pins, { x: (p3.end.x + p3.root.x) / 2, y: p3.end.y }, 0.2, { endsOnly: true })).toBeUndefined();
  });
});

describe("pins on an instance (batch 25 c19, D0455)", () => {
  // A sub-sheet box Board_B at (50, 50) 20 × 20 with IN on its left edge (wired) and OUT on its right edge (not).
  const q = design();
  const root = q.sheets["r.kicad_sch"]!;
  root.sheets = [{ uuid: "bb", name: "Board_B", file: "b.kicad_sch", at: { x: 50, y: 50 }, size: { x: 20, y: 20 }, pins: [{ name: "IN", at: { x: 50, y: 60 }, angle: 180, shape: "input" }, { name: "OUT", at: { x: 70, y: 60 }, angle: 0, shape: "output" }] }];
  root.wires = [...root.wires, { a: { x: 40, y: 60 }, b: { x: 50, y: 60 }, uuid: "w2" }];
  q.sheets["b.kicad_sch"] = { ...root, file: "b.kicad_sch", uuid: "b", symbols: [], wires: [], sheets: [] };
  const sc = buildScene(q);
  const inst = sceneSheetPins(sc, q);
  it("finds each pin on the box, its end on the edge, named Board_B.IN", () => {
    expect(inst.map((x) => `${x.ref}.${x.pin}`)).toEqual(["Board_B.IN", "Board_B.OUT"]);
    expect(inst[0]!.end).toEqual({ x: 50, y: 60 });
    expect(inst[0]!.root.x).toBeGreaterThan(50);
  });
  it("the connected pin gets the square with the setting, the unconnected one KiCad's circle", () => {
    const all = [...scenePins(sc, q), ...inst];
    const st = pinEndStates(all, q.sheets["r.kicad_sch"]!);
    const always = { squares: () => true, ...st, selected: new Set<string>() };
    const attr = pinMarksAttr(all, always).split(" ");
    expect(attr).toContain("Board_B.IN:square");
    expect(attr).toContain("Board_B.OUT:circle");
    const off = { squares: () => false, ...st, selected: new Set<string>() };
    expect(pinMarksAttr(all, off).split(" ")).not.toContain("Board_B.IN:square");
    expect(pinMarksAttr(all, off).split(" ")).toContain("Board_B.OUT:circle");
  });
});
