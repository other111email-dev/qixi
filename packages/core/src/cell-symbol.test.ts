/**
 * Batch 32 g3 (D0507): a symbol view on every cell. The pins a cell's schematic exposes and Make a symbol… (IN / OUT /
 * GND), pins edited as squares with sticks dragged out and back, Reference and Name placed, the kind guessed, the
 * Workspace's Symbol row, and library format v6 (field places) with its migration. The designs are TEST DATA.
 */
import { describe, expect, it } from "vitest";
import { cellSymbolFromSchematic, cellSymbolPins, matchCellPins } from "./cell-symbol.ts";
import { designItems } from "./design-items.ts";
import { LIBRARY_SCHEMA_VERSION, libraryFilesVersion, loadLibrary, migrateLibraryFiles, saveLibrary, type LibraryCell } from "./library.ts";
import type { LibPin, LibSymbol, Project, SheetDoc } from "./model.ts";
import { applySymbolEdit, defaultFieldAt, guessPinType, pinAngleAt, pinRoot, pinStickTo } from "./symbol-edit.ts";

const GND: LibSymbol = { libId: "power:GND", fields: { Reference: "#PWR", Value: "GND" }, power: "global", unitCount: 1, pins: [{ number: "1", name: "GND", type: "power_in", at: { x: 0, y: 0 }, angle: 90, length: 0, hidden: true, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 }], graphics: [], pinNames: { offset: 0, hidden: true }, pinNumbersHidden: true };
const R: LibSymbol = { libId: "Device:R", fields: { Reference: "R", Value: "R" }, power: "none", unitCount: 1, pins: [], graphics: [], pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false };

/** A divider (TEST DATA): labels IN and OUT, a GND symbol, two resistors. */
function divider(labels: SheetDoc["labels"]): Project {
  const doc = {
    file: "divider.kicad_sch", uuid: "root", libSymbols: { "power:GND": GND, "Device:R": R }, wires: [], junctions: [], noConnects: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 }, sheets: [], labels,
    symbols: [
      { uuid: "g1", libId: "power:GND", at: { x: 50, y: 80 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "#PWR01", Value: "GND" }, fieldStyles: {}, inBom: false, onBoard: false, dnp: false, fieldsAutoplaced: false, annotations: [] },
      { uuid: "r1", libId: "Device:R", at: { x: 50, y: 50 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1, fields: { Reference: "R1", Value: "10k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [] },
    ],
  } as unknown as SheetDoc;
  return { name: "divider", rootFile: "divider.kicad_sch", sheets: { "divider.kicad_sch": doc }, knowledge: {}, comments: {}, overlays: {}, sketches: {} } as unknown as Project;
}
const label = (text: string, kind: "local" | "global" | "hierarchical" = "local", shape?: string) => ({ uuid: text, kind, text, at: { x: 0, y: 0 }, angle: 0, size: 1.27, ...(shape ? { shape } : {}) });

describe("a cell's symbol from its schematic (D0507)", () => {
  it("Make a symbol… gives IN left, OUT right, GND at the bottom", () => {
    const p = divider([label("IN"), label("OUT")]);
    expect(cellSymbolPins(p).map((x) => `${x.name}:${x.type}:${x.from}`)).toEqual(["IN:input:local", "OUT:output:local", "GND:power_in:power"]);
    const sym = cellSymbolFromSchematic(p, "divider");
    const by = (n: string) => sym.pins.find((x) => x.name === n)!;
    expect(sym.pins.map((x) => x.name)).toEqual(["IN", "OUT", "GND"]);
    // Inputs left (pointing right, angle 0), outputs right (180), ground at the bottom (pointing up, 90).
    expect([by("IN").angle, by("OUT").angle, by("GND").angle]).toEqual([0, 180, 90]);
    expect(by("IN").at.x).toBeLessThan(by("OUT").at.x);
    expect(matchCellPins(sym, cellSymbolPins(p))).toEqual({ matched: ["IN", "OUT", "GND"], onlySymbol: [], onlySchematic: [] });
  });

  it("hierarchical labels are the interface when there are any; their shape is the kind", () => {
    const p = divider([label("A", "hierarchical", "output"), label("B", "hierarchical", "input"), label("local_only")]);
    expect(cellSymbolPins(p).map((x) => `${x.name}:${x.type}`)).toEqual(["B:input", "A:output", "GND:power_in"]);
  });

  it("a schematic with nothing to expose says so", () => {
    const p = divider([]);
    (p.sheets["divider.kicad_sch"] as SheetDoc).symbols = [];
    expect(() => cellSymbolFromSchematic(p, "x")).toThrow(/exposes no pins/);
  });

  it("compares the symbol's pins with the schematic's", () => {
    const sym = { pins: [{ name: "IN" }, { name: "VREF" }] } as unknown as LibSymbol;
    expect(matchCellPins(sym, [{ name: "IN" }, { name: "GND" }])).toEqual({ matched: ["IN"], onlySymbol: ["VREF"], onlySchematic: ["GND"] });
  });

  it("guesses a pin's kind from its name, the schematic's hint first", () => {
    expect(["VCC", "GND", "VREF", "IN", "EN", "OUT", "SDA", "NC", "C"].map((n) => guessPinType(n))).toEqual(["power_in", "power_in", "passive", "input", "input", "output", "bidirectional", "no_connect", "passive"]);
    expect(guessPinType("VREF", "input")).toBe("input");
  });
});

describe("pins as squares with sticks (D0507)", () => {
  const box: LibSymbol = { ...R, libId: "x:x", pins: [], graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 0, bodyStyle: 1, width: 0.254, fill: "background" }] };
  const pin = (at: { x: number; y: number }, angle = 0, length = 0): LibPin => ({ number: "1", name: "IN", type: "input", at, angle, length, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 1 });

  it("a square dropped on an edge or inside gets the angle that reads its name into the body", () => {
    expect(pinAngleAt(box, { x: -5.08, y: 0 })).toBe(0);
    expect(pinAngleAt(box, { x: 5.08, y: 0 })).toBe(180);
    expect(pinAngleAt(box, { x: 0, y: 5.08 })).toBe(270);
    expect(pinAngleAt(box, { x: 0, y: -5.08 })).toBe(90);
    expect(pinAngleAt(box, { x: 1.27, y: 1.27 })).toBe(0);
  });

  it("dragging out of a square draws a stick (snapped to four directions), and back into it removes it", () => {
    const p0 = pin({ x: -5.08, y: 0 });
    const out = pinStickTo(p0, { x: -7.62, y: 0.3 });
    // The body end stays at the edge; the square (where wires connect) moves out; the pin points at the body.
    expect(out).toEqual({ at: { x: -7.62, y: 0 }, angle: 0, length: 2.54 });
    expect(pinRoot(out)).toEqual({ x: -5.08, y: 0 });
    // Dragged further, and down instead: the root stays.
    expect(pinStickTo(out, { x: -5.08, y: -3.81 })).toEqual({ at: { x: -5.08, y: -3.81 }, angle: 90, length: 3.81 });
    // Back to the body end: length 0, the square at the edge.
    expect(pinStickTo(out, { x: -5.08, y: 0 })).toEqual({ at: { x: -5.08, y: 0 }, angle: 0, length: 0 });
    const sym = applySymbolEdit({ ...box, pins: [p0] }, { op: "stick", index: 0, to: { x: -7.62, y: 0 } });
    expect(sym.pins[0]).toMatchObject({ at: { x: -7.62, y: 0 }, length: 2.54, angle: 0 });
  });

  it("Reference moved is kept where it was put; the others keep their default places", () => {
    const sym = applySymbolEdit(box, { op: "placeField", name: "Reference", at: { x: -5.08, y: 7.62 } });
    expect(sym.fieldAt?.["Reference"]).toEqual({ at: { x: -5.08, y: 7.62 }, angle: 0, h: "left" });
    expect(sym.fieldAt?.["Value"]).toEqual(defaultFieldAt(box)["Value"]);
  });
});

describe("the Workspace's Symbol row (D0507)", () => {
  it("Symbol with its pins, or Make a symbol… from the schematic's pins, under Schematic", () => {
    const p = divider([label("IN"), label("OUT")]);
    const none = designItems(p, { id: "my/divider", label: "divider", symbol: null });
    expect(none.entries.map((e) => e.key).slice(0, 2)).toEqual(["schematic", "symbol"]);
    expect(none.entries[1]).toMatchObject({ icon: "🔣", label: "Make a symbol…", badge: "from 3 pins", open: { kind: "makeSymbol" } });
    const made = designItems(p, { id: "my/divider", label: "divider", symbol: { pins: 3 } });
    expect(made.entries[1]).toMatchObject({ label: "Symbol", badge: "3 pins", open: { kind: "symbol" } });
    // No folder known (offline): no row.
    expect(designItems(p, { id: "my/divider", label: "divider" }).entries.some((e) => e.key === "symbol")).toBe(false);
  });
});

describe("library format v6: field places (D0507)", () => {
  const cell = (fieldAt?: LibSymbol["fieldAt"]): LibraryCell => ({
    name: "TEST-AMP", kind: "opamp", role: "family", implements: [], description: "", keywords: [], parameters: {}, constraints: [], views: {}, revision: 1, revisions: [],
    symbol: { ...R, libId: "mine:TEST-AMP", fields: { Reference: "U", Value: "TEST-AMP", Footprint: "" }, ...(fieldAt ? { fieldAt } : {}) },
    provenance: { origin: "human", createdBy: { kind: "human", id: "Ben" }, createdAt: "2026-12-10T00:00:00Z", verification: { level: "unverified", stale: false, history: [] } },
  } as unknown as LibraryCell);

  it("v5 → v6 writes the places the writer always used; a second run changes nothing", () => {
    const v6 = saveLibrary({ name: "mine", title: "", description: "", cells: { "TEST-AMP": cell() } });
    const v5 = { ...v6, "README.md": v6["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 5") };
    expect(libraryFilesVersion(v5)).toBe(5);
    const m = migrateLibraryFiles(v5);
    expect(m).toMatchObject({ from: 5, to: LIBRARY_SCHEMA_VERSION });
    expect(LIBRARY_SCHEMA_VERSION).toBeGreaterThanOrEqual(6); // 7 since g8 (Q0020): 5 → 6 → 7
    const sym = JSON.parse(m.files["TEST-AMP/views/symbol/symbol.json"]!).symbol as LibSymbol;
    expect(sym.fieldAt).toEqual({ Reference: { at: { x: 3.81, y: 1.27 }, angle: 0, h: "left" }, Value: { at: { x: 3.81, y: -1.27 }, angle: 0, h: "left" }, Footprint: { at: { x: 0, y: 0 }, angle: 0, h: "center", hidden: true } });
    expect(migrateLibraryFiles(m.files)).toMatchObject({ from: LIBRARY_SCHEMA_VERSION, to: LIBRARY_SCHEMA_VERSION, files: m.files });
    expect(loadLibrary(m.files).cells["TEST-AMP"]!.symbol.fieldAt?.["Reference"]?.at).toEqual({ x: 3.81, y: 1.27 });
  });

  it("a moved field stays moved through the migration and a save", () => {
    const moved = { Reference: { at: { x: -2.54, y: 6.35 }, angle: 0, h: "left" as const } };
    const files = saveLibrary({ name: "mine", title: "", description: "", cells: { "TEST-AMP": cell(moved) } });
    const v5 = { ...files, "README.md": files["README.md"]!.replace(/schemaVersion: \d+/, "schemaVersion: 5") };
    const back = loadLibrary(migrateLibraryFiles(v5).files).cells["TEST-AMP"]!;
    expect(back.symbol.fieldAt).toEqual(moved);
  });
});
