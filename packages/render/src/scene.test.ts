import type { LibSymbol, Project, SymbolInstance } from "@zhinu/core";
import { describe, expect, it } from "vitest";
import { buildScene, type Prim } from "./scene.ts";

const style = { size: 1.27, angle: 0, h: "center", v: "center", hidden: false, bold: false, italic: false } as const;

function project(lib: LibSymbol, sym: Partial<SymbolInstance>): Project {
  const s: SymbolInstance = {
    uuid: "s1", libId: lib.libId, at: { x: 100, y: 100 }, rotation: 0, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: "R1", Value: "1k" }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false,
    annotations: [{ path: "/root", reference: "R1", unit: 1 }], ...sym,
  };
  return {
    schemaVersion: 30, name: "t", rootFile: "r.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "r.kicad_sch": { file: "r.kicad_sch", uuid: "root", libSymbols: { [lib.libId]: lib }, symbols: [s], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

const resistor: LibSymbol = {
  libId: "Device:R", fields: { Reference: "R" }, power: "none", unitCount: 1,
  pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false,
  pins: [
    { number: "1", name: "~", type: "passive", at: { x: 0, y: 3.81 }, angle: 270, length: 1.27, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 },
  ],
  graphics: [],
};

const texts = (prims: Prim[]) => prims.filter((p): p is Extract<Prim, { t: "text" }> => p.t === "text");

describe("buildScene (layout rules from KiCad 9.0.8)", () => {
  it("draws an arc through its middle point (KiCad start/mid/end arcs)", () => {
    // Upper half circle: start (−1,0) → mid (0,1) → end (1,0) in library coords (y up) = top of the circle on screen.
    const lib: LibSymbol = { ...resistor, pins: [], graphics: [{ kind: "arc", start: { x: -1, y: 0 }, mid: { x: 0, y: 1 }, end: { x: 1, y: 0 }, unit: 0, bodyStyle: 0, width: 0, fill: "none" }] };
    const arc = buildScene(project(lib, {})).prims.find((p) => p.t === "arc")!;
    if (arc.t !== "arc") throw new Error();
    // Walk from a0 in the drawing direction by a quarter turn: must land on the mid point (100, 99), i.e. above the centre.
    const a = arc.a0 + (arc.ccw ? -1 : 1) * (Math.PI / 2);
    expect(arc.c.y + arc.r * Math.sin(a)).toBeCloseTo(99);
  });

  it("places a field at its stored (displayed) position even when the part is rotated", () => {
    const p = project(resistor, {
      rotation: 180,
      fieldStyles: { Reference: { at: { x: 97.46, y: 100 }, style }, Value: { at: { x: 100, y: 100 }, style: { ...style, angle: 90 } } },
    });
    const t = texts(buildScene(p).prims);
    const ref = t.find((x) => x.role === "reference")!;
    expect(ref.at.x).toBeCloseTo(97.46); // left of the part, as in KiCad (ecc83 R1)
    expect(t.find((x) => x.role === "value")!.angle).toBe(90);
  });

  it("puts a pin number beside a vertical pin, reading upward", () => {
    // Pin pointing down from (0, 3.81): on screen it runs downward from (100, 96.19).
    const t = texts(buildScene(project({ ...resistor, pinNames: { offset: 0, hidden: true } }, {})).prims);
    const num = t.find((x) => x.role === "pinNumber")!;
    expect(num.text).toBe("1");
    expect(num.angle).toBe(90);
    expect(num.at.y).toBeGreaterThan(96.19); // alongside the pin line, not above the connection point
  });

  it("adds the unit letter to the reference of multi-unit parts", () => {
    const p = project({ ...resistor, unitCount: 2 }, { fieldStyles: { Reference: { at: { x: 100, y: 95 }, style } } });
    expect(texts(buildScene(p).prims).find((x) => x.role === "reference")!.text).toBe("R1A");
  });
});
