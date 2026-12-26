import { describe, expect, it } from "vitest";
import { validateLayout } from "./commands.ts";
import { LAYOUT_SCHEMA_VERSION, type Layout, topCell } from "./model.ts";
import { flipLayer } from "./flip.ts";
import { applyCommands, applyPlaceOps, boxGeom, describePlacementDb, instanceBox, instancesAt, instancesIn, normalize180, shapesAt } from "./placement.ts";
import { gf180DemoLayout } from "./sample-cells.ts";
import { JLC_2LAYER } from "./tech.ts";

const prov = { by: "Ben", origin: "human" as const, at: "2026-11-26T00:00:00Z" };
const mm = (v: number) => Math.round(v * 1e6);

/** A tiny board: an 0603 resistor cell placed three times, one rotated. */
function board(): Layout {
  const pad = (n: string, x: number) => ({ number: n, kind: "smd" as const, shape: "roundrect" as const, at: { x: mm(x), y: 0 }, rotation: 0, size: { w: mm(0.8), h: mm(0.95) }, layers: ["F.Cu", "F.Paste", "F.Mask"] });
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    top: "board",
    cells: [
      {
        name: "board",
        shapes: [{ id: "s1", layer: "Edge.Cuts", purpose: "outline", geom: { ...boxGeom({ x: 0, y: 0 }, { x: mm(50), y: mm(30) }), filled: false } }],
        instances: ["R1", "R2", "R3"].map((name, k) => ({
          name, cell: "R_0603", at: { x: mm(10 + 10 * k), y: mm(10 + k) }, rotation: k === 2 ? 90 : 0, mirror: false, mag: 1,
          pcb: { side: "top" as const, value: "10k", nets: ["A", k === 1 ? "GND" : "B"], labels: [{ layer: "F.SilkS", purpose: "label" as const, geom: { type: "text" as const, at: { x: mm(10 + 10 * k), y: mm(8.5 + k) }, text: name, size: mm(1), rotation: 0, mirrored: false } }], models: [], dnp: false, testPoint: false },
        })),
      },
      {
        name: "R_0603",
        libId: "Resistor_SMD:R_0603_1608Metric",
        shapes: [
          { layer: "F.CrtYd", purpose: "drawing", geom: { type: "polygon", points: [{ x: mm(-1.48), y: mm(-0.73) }, { x: mm(1.48), y: mm(-0.73) }, { x: mm(1.48), y: mm(0.73) }, { x: mm(-1.48), y: mm(0.73) }], width: mm(0.05), filled: false } },
          { layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: mm(-0.24), y: mm(-0.5) }, { x: mm(0.24), y: mm(-0.5) }], width: mm(0.12), ends: "round" } },
        ],
        instances: [],
        pads: [pad("1", -0.825), pad("2", 0.825)],
      },
    ],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

const inst = (db: Layout, n: string) => topCell(db).instances.find((i) => i.name === n)!;

describe("placement ops (D0260)", () => {
  it("moves, and one inverse batch undoes everything", () => {
    const db = board();
    const r = applyPlaceOps(db, [{ op: "move", names: ["R1", "R2"], by: { x: mm(1), y: mm(-2) } }, { op: "move_to", name: "R3", at: { x: mm(40), y: mm(20) }, rotation: 270 }], prov);
    expect(inst(r.db, "R1").at).toEqual({ x: mm(11), y: mm(8) });
    expect(inst(r.db, "R3")).toMatchObject({ at: { x: mm(40), y: mm(20) }, rotation: -90 });
    expect(r.text[0]).toMatch(/Moved R1, R2 by \(1, -2\) mm/);
    expect(applyCommands(r.db, r.inverse, prov).db).toEqual(db);
    // Redo = the commands again.
    expect(applyCommands(db, r.commands, prov).db).toEqual(r.db);
  });

  it("rotates one part about its anchor and several about their centre", () => {
    const one = applyPlaceOps(board(), [{ op: "rotate", names: ["R1"], by: 90 }], prov).db;
    expect(inst(one, "R1")).toMatchObject({ at: { x: mm(10), y: mm(10) }, rotation: 90 });
    const two = applyPlaceOps(board(), [{ op: "rotate", names: ["R1", "R2"], by: 180 }], prov).db;
    // Courtyard boxes span x 8.52..21.48, y 9.27..11.73: centre (15, 10.5); 180° swaps the two.
    expect(inst(two, "R1").at).toEqual({ x: mm(20), y: mm(11) });
    expect(inst(two, "R2").at).toEqual({ x: mm(10), y: mm(10) });
    expect(inst(two, "R1").rotation).toBe(180);
    expect(normalize180(450)).toBe(90);
    expect(normalize180(-180)).toBe(180);
  });

  it("flips like KiCad's FOOTPRINT::Flip (TOP_BOTTOM): y mirrored, layers paired, −θ, and back to the same cell", () => {
    const db = board();
    const r = applyPlaceOps(db, [{ op: "flip", names: ["R3"] }], prov);
    const i = inst(r.db, "R3");
    expect(i.cell).toBe("R_0603~flip");
    expect(i.pcb!.side).toBe("bottom");
    expect(i.rotation).toBe(-90);
    expect(i.at).toEqual(inst(db, "R3").at);
    const cell = r.db.cells.find((c) => c.name === "R_0603~flip")!;
    expect(cell.pads!.map((p) => p.layers)).toEqual([["B.Cu", "B.Paste", "B.Mask"], ["B.Cu", "B.Paste", "B.Mask"]]);
    expect(cell.shapes.map((s) => s.layer)).toEqual(["B.CrtYd", "B.SilkS"]);
    // The silk line at y = −0.5 is now at +0.5.
    expect(cell.shapes[1]!.geom).toMatchObject({ points: [{ y: mm(0.5) }, { y: mm(0.5) }] });
    // The reference text: on B.SilkS, mirrored about the anchor's y, reflected.
    expect(i.pcb!.labels[0]).toMatchObject({ layer: "B.SilkS", geom: { at: { x: mm(30), y: mm(13.5) }, mirrored: true } });
    expect(validateLayout(r.db)).toEqual([]);
    // Flipping another part reuses the flipped cell; flipping back finds the original.
    const r2 = applyPlaceOps(r.db, [{ op: "flip", names: ["R1"] }, { op: "flip", names: ["R3"] }], prov);
    expect(r2.db.cells.filter((c) => c.name.startsWith("R_0603")).map((c) => c.name)).toEqual(["R_0603", "R_0603~flip"]);
    expect(inst(r2.db, "R3")).toEqual(inst(db, "R3"));
    expect(applyCommands(r2.db, r2.inverse, prov).db).toEqual(r.db);
  });

  it("flips several parts about their common centre", () => {
    const r = applyPlaceOps(board(), [{ op: "flip", names: ["R1", "R2"] }], prov);
    // Centre y 10.5: R1 (y 10) → 11, R2 (y 11) → 10.
    expect(inst(r.db, "R1").at.y).toBe(mm(11));
    expect(inst(r.db, "R2").at.y).toBe(mm(10));
  });

  it("pairs layers as LSET::FlipStandardLayers", () => {
    const four = { ...JLC_2LAYER, layers: [...JLC_2LAYER.layers, { id: "In1.Cu", name: "In1.Cu", role: "conductor" as const, order: 5 }, { id: "In2.Cu", name: "In2.Cu", role: "conductor" as const, order: 5 }] };
    expect(flipLayer(four, "In1.Cu")).toBe("In2.Cu");
    expect(flipLayer(four, "F.Fab")).toBe("B.Fab");
    expect(flipLayer(four, "Edge.Cuts")).toBe("Edge.Cuts");
    expect(flipLayer(four, "Dwgs.User")).toBe("Dwgs.User");
  });

  it("refuses to move a locked part, and unlocks", () => {
    const locked = applyPlaceOps(board(), [{ op: "lock", names: ["R2"], locked: true }], prov).db;
    expect(inst(locked, "R2").locked).toBe(true);
    expect(() => applyPlaceOps(locked, [{ op: "move", names: ["R1", "R2"], by: { x: 1, y: 0 } }], prov)).toThrow(/R2 is locked/);
    expect(() => applyPlaceOps(locked, [{ op: "flip", names: ["R2"] }], prov)).toThrow(/locked/);
    const free = applyPlaceOps(locked, [{ op: "lock", names: ["R2"], locked: false }, { op: "move", names: ["R2"], by: { x: 1, y: 0 } }], prov).db;
    expect(inst(free, "R2").locked).toBeUndefined();
  });

  it("says which part it doesn't know", () => {
    expect(() => applyPlaceOps(board(), [{ op: "move", names: ["r1"], by: { x: 1, y: 0 } }], prov)).toThrow(/No part "r1".*did you mean R1/);
  });

  it("aligns and distributes by bounding boxes", () => {
    const a = applyPlaceOps(board(), [{ op: "align", names: ["R1", "R2"], to: "top" }], prov).db;
    expect(inst(a, "R2").at.y).toBe(mm(10));
    const moved = applyPlaceOps(board(), [{ op: "move", names: ["R2"], by: { x: mm(-7), y: 0 } }, { op: "distribute", names: ["R1", "R2", "R3"], axis: "x" }], prov).db;
    const bx = ["R1", "R2", "R3"].map((n) => instanceBox(moved, inst(moved, n))!);
    expect(Math.abs(bx[1]!.x0 - bx[0]!.x1 - (bx[2]!.x0 - bx[1]!.x1))).toBeLessThanOrEqual(1);
  });

  it("draws general shapes and vias on a layer, and hit-tests them", () => {
    const r = applyPlaceOps(board(), [
      { op: "add_shape", shape: { layer: "F.Cu", purpose: "drawing", geom: boxGeom({ x: mm(30), y: mm(20) }, { x: mm(35), y: mm(25) }) } },
      { op: "add_via", via: { at: { x: mm(5), y: mm(5) }, net: "GND", diameter: mm(0.6), drill: mm(0.3), from: "F.Cu", to: "B.Cu", tented: [] } },
    ], prov);
    expect(r.shapeIds).toEqual(["s2"]);
    expect(r.text[0]).toMatch(/Added a box on F\.Cu \(s2\)/);
    expect(topCell(r.db).vias).toHaveLength(1);
    expect(shapesAt(r.db, { x: mm(32), y: mm(22) }, { layers: (l) => l === "F.Cu" })).toEqual(["s2"]);
    expect(shapesAt(r.db, { x: mm(32), y: mm(22) }, { layers: (l) => l === "B.Cu" })).toEqual([]);
    const m = applyPlaceOps(r.db, [{ op: "move_shape", ids: ["s2"], by: { x: mm(1), y: 0 } }, { op: "remove_via", index: 0 }], prov);
    expect(shapesAt(m.db, { x: mm(35.5), y: mm(22) })).toEqual(["s2"]);
    expect(applyCommands(m.db, m.inverse, prov).db).toEqual(r.db);
  });

  it("picks instances at a point and in a box, honouring what's pickable", () => {
    const db = board();
    expect(instancesAt(db, { x: mm(10.5), y: mm(10) })).toEqual(["R1"]);
    expect(instancesAt(db, { x: mm(10.5), y: mm(10) }, { pickable: (i) => i.name !== "R1" })).toEqual([]);
    expect(instancesIn(db, { x0: 0, y0: 0, x1: mm(25), y1: mm(30) })).toEqual(["R1", "R2"]);
  });

  it("works on an IC cell's instances; flip says it's PCB only", () => {
    const db = gf180DemoLayout();
    const name = topCell(db).instances[0]!.name;
    const r = applyPlaceOps(db, [{ op: "rotate", names: [name], by: 90 }, { op: "mirror", names: [name] }, { op: "move", names: [name], by: { x: 500, y: 0 } }], prov);
    expect(inst(r.db, name)).toMatchObject({ rotation: 90, mirror: true });
    expect(() => applyPlaceOps(db, [{ op: "flip", names: [name] }], prov)).toThrow(/PCB only/);
    expect(describePlacementDb(r.db)).toMatch(/GF180MCU.*IC/);
  });
});

describe("where the sender picked parts up (D0524)", () => {
  const at = (db: Layout, n: string) => topCell(db).instances.find((i) => i.name === n)!.at;
  it.each(["move", "drag"] as const)("%s: what someone else moved meanwhile goes back first, so the later one wins; undo gives theirs back", (op) => {
    const start = board(), from = { R1: at(start, "R1"), R2: at(start, "R2") };
    const theirs = applyPlaceOps(start, [{ op, names: ["R1"], by: { x: mm(3), y: 0 } }], prov).db;
    const r = applyPlaceOps(theirs, [{ op, names: ["R1", "R2"], by: { x: 0, y: mm(4) }, from }], prov);
    expect([at(r.db, "R1"), at(r.db, "R2")]).toEqual([{ x: from.R1.x, y: from.R1.y + mm(4) }, { x: from.R2.x, y: from.R2.y + mm(4) }]);
    expect(applyCommands(r.db, r.inverse, prov).db.cells).toEqual(theirs.cells);
  });
  it("nobody moved them: the same as without it", () => {
    const start = board(), names = ["R1", "R2"], by = { x: mm(1), y: mm(1) };
    const from = Object.fromEntries(names.map((n) => [n, at(start, n)]));
    expect(applyPlaceOps(start, [{ op: "drag", names, by, from }], prov)).toEqual(applyPlaceOps(start, [{ op: "drag", names, by }], prov));
  });
});
