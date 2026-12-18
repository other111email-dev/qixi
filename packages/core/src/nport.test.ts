/** The n-port block (D0206 rule 5, D0212): pins per side as parameters, symbol drawn from them, optional subcircuit. */
import { describe, expect, it } from "vitest";
import { buildSpice } from "./spice.ts";
import { Engine } from "./engine.ts";
import { genericLibrary, genericVariant, onGrid } from "./generic-library.ts";
import { LibraryCell, placeCell } from "./library.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import { pinLocation } from "./resolve.ts";
import { NPORT_MODEL_LIBRARY, nportCell, nportFromParameters, parsePorts, portsText } from "./nport.ts";

const sides = (c: LibraryCell) => {
  const out: Record<string, string[]> = { left: [], right: [], top: [], bottom: [] };
  for (const p of c.symbol.pins) out[p.angle === 0 ? "left" : p.angle === 180 ? "right" : p.angle === 270 ? "top" : "bottom"]!.push(p.name);
  return out;
};

describe("n-port block (D0212)", () => {
  it("reads port layouts: all left; 4 left + 4 right; 2 top, 4 left, 5 right; a bare count", () => {
    expect(parsePorts("left: A, B, C").map((p) => p.side)).toEqual(["left", "left", "left"]);
    const eight = nportFromParameters({ ports: "left: I1, I2, I3, I4; right: O1:output, O2:output, O3:output, O4:output" });
    expect(sides(eight)).toMatchObject({ left: ["I1", "I2", "I3", "I4"], right: ["O1", "O2", "O3", "O4"], top: [], bottom: [] });
    const eleven = nportFromParameters({ ports: "top: VIN, EN:input; left: A, B, C, D; right: Q1:output, Q2:output, Q3:output, Q4:output, Q5:output", value: "decoder" });
    expect(sides(eleven)).toMatchObject({ top: ["VIN", "EN"], left: ["A", "B", "C", "D"], right: ["Q1", "Q2", "Q3", "Q4", "Q5"] });
    // Numbered 1…n in the order written; types as given (power-looking names power_in).
    expect(eleven.symbol.pins.map((p) => `${p.number}=${p.name}:${p.type}`).slice(0, 3)).toEqual(["1=VIN:power_in", "2=EN:input", "3=A:passive"]);
    expect(sides(nportFromParameters({ ports: "6" }))).toMatchObject({ left: ["P1", "P2", "P3"], right: ["P4", "P5", "P6"] });
    expect(() => parsePorts("middle: X")).toThrow(/left:, right:, top: or bottom:/);
    expect(() => parsePorts("left: X:sideways")).toThrow(/isn't one of/);
    expect(() => nportCell(parsePorts("left: A, A"))).toThrow(/used twice/);
    // The layout round-trips as text (it's kept in the part's binding).
    expect(portsText(parsePorts(portsText(eleven.symbol.pins.map((p, i) => ({ name: p.name, type: p.type, side: (["top", "top", "left", "left", "left", "left"] as const)[i] ?? "right" })))))).toContain("top: VIN:power_in, EN:input");
  });

  it("draws a box sized to its pins, pins on the grid, outside the body, none on the same spot", () => {
    for (const layout of ["left: A", "left: IN1, IN2, IN3, IN4; right: OUT1, OUT2, OUT3, OUT4", "top: VCC, VDD; left: A, B, C, D; right: Q1, Q2, Q3, Q4, Q5; bottom: GND", "40"]) {
      const c = nportFromParameters({ ports: layout, value: "Some block" });
      expect(() => LibraryCell.parse(c)).not.toThrow();
      const body = c.symbol.graphics[0]!;
      if (body.kind !== "rect") throw new Error("no body");
      const [x0, x1] = [Math.min(body.a.x, body.b.x), Math.max(body.a.x, body.b.x)], [y0, y1] = [Math.min(body.a.y, body.b.y), Math.max(body.a.y, body.b.y)];
      const spots = new Set<string>();
      for (const p of c.symbol.pins) {
        expect(onGrid(p.at), `${layout}: ${p.name} on the 50 mil grid`).toBe(true);
        expect(p.at.x <= x0 || p.at.x >= x1 || p.at.y <= y0 || p.at.y >= y1, `${layout}: ${p.name} outside the body`).toBe(true);
        // The pin's line ends on the body's edge.
        const end = { x: p.at.x + Math.cos((p.angle * Math.PI) / 180) * p.length, y: p.at.y + Math.sin((p.angle * Math.PI) / 180) * p.length };
        expect(end.x >= x0 - 1e-6 && end.x <= x1 + 1e-6 && end.y >= y0 - 1e-6 && end.y <= y1 + 1e-6, `${layout}: ${p.name} reaches the body`).toBe(true);
        spots.add(`${p.at.x},${p.at.y}`);
      }
      expect(spots.size).toBe(c.symbol.pins.length);
    }
  });

  it("is in the generic library, one KiCad symbol per name and layout", () => {
    const g = genericLibrary().cells["NPort"]!;
    expect(g.kind).toBe("nport");
    expect(genericVariant(g, 7).symbol.pins).toHaveLength(7);
    const a = nportFromParameters({ ports: "left: A; right: B", value: "X" }), b = nportFromParameters({ ports: "left: A, C; right: B", value: "X" });
    expect(a.symbol.libId).toMatch(/^Zhinu_Generic:NPort_X_[0-9a-f]{6}$/);
    expect(a.symbol.libId).not.toBe(b.symbol.libId);
    expect(nportFromParameters({ ports: "left: A; right: B", value: "X" }).symbol.libId).toBe(a.symbol.libId);
  });

  it("carries an optional SPICE subcircuit, put inline in the deck", () => {
    const subckt = ".subckt halfdiv in out gnd\nR1 in out 1k\nR2 out gnd 1k\n.ends";
    expect(() => nportFromParameters({ ports: "left: IN; right: OUT", subckt })).toThrow(/3 ports but the block has 2 pins/);
    const params = { ports: "left: IN; right: OUT:output; bottom: GND", value: "divider", subckt };
    const cell = nportFromParameters(params);
    expect(cell.model?.fields).toEqual({ "Sim.Device": "SUBCKT", "Sim.Name": "halfdiv", "Sim.Library": NPORT_MODEL_LIBRARY, "Sim.Pins": "1=1 2=2 3=3" });
    // Placed and wired to a source and a load: the deck has the subcircuit inline, no .include.
    let n = 0;
    const e = new Engine({
      schemaVersion: SCHEMA_VERSION, name: "n", rootFile: "n.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
      sheets: { "n.kicad_sch": { file: "n.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
    } as Project, { now: () => "2026-11-24T10:00:00Z", newId: () => `id-${++n}` });
    const ben = { kind: "human" as const, id: "Ben" };
    const lib = genericLibrary();
    const put = (cellName: string, opts: Parameters<typeof placeCell>[2], x: number, y: number, c = lib.cells[cellName]!) => {
      const p = placeCell(lib, c, opts, genericVariant);
      e.dispatch(ben, { type: "libraries.place", args: { sheet: "n.kicad_sch", libSymbol: p.symbol, at: { x, y }, fields: p.fields, binding: p.binding } });
      return e.state.sheets["n.kicad_sch"]!.symbols.at(-1)!.annotations[0]?.reference ?? e.state.sheets["n.kicad_sch"]!.symbols.at(-1)!.fields["Reference"]!;
    };
    const u = put("NPort", { parameters: params }, 101.6, 50.8, cell);
    const r = put("R", { parameters: { value: "10k" } }, 152.4, 50.8);
    const wire = (a: [string, string], b: [string, string]) => {
      const p = pinLocation(e.state, a[0], a[1])!.at, q = pinLocation(e.state, b[0], b[1])!.at;
      e.dispatch(ben, [{ type: "wire.add", args: { sheet: "n.kicad_sch", a: p, b: { x: q.x, y: p.y } } }, { type: "wire.add", args: { sheet: "n.kicad_sch", a: { x: q.x, y: p.y }, b: q } }]);
    };
    wire([u, "2"], [r, "1"]);
    wire([u, "3"], [r, "2"]);
    const deck = buildSpice(e.state);
    const el = deck.elements.find((x) => x.ref === u)!;
    expect(el, JSON.stringify(deck.missing)).toBeTruthy();
    expect(el.model).toContain("SUBCKT halfdiv");
    expect(deck.text).toContain(".subckt halfdiv in out gnd");
    expect(deck.text).not.toContain(NPORT_MODEL_LIBRARY);
    expect(deck.includes).toEqual([]);
  });
});
