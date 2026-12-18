/**
 * Cells ready for chiplets (D0274): a cell made in one technology (a GF180 die) placed inside a cell of
 * another (a PCB, or a package substrate), joined through named pins. Tonight the database only has to
 * hold it: per-cell technology, a cross-technology instance with a pin map, written and read back.
 */
import { describe, expect, it } from "vitest";
import { validateLayout } from "./commands.ts";
import { boardFromLayout } from "./board-view.ts";
import { writeGds } from "./gds.ts";
import { type Cell, cellTechnology, type Layout, LAYOUT_SCHEMA_VERSION, migrateLayout } from "./model.ts";
import { gf180DemoLayout } from "./sample-cells.ts";
import { GF180MCU, JLC_2LAYER } from "./tech.ts";

const um = (v: number) => Math.round(v * 1000);
const mm = (v: number) => Math.round(v * 1e6);

/** The GF180 demo die (its three cells) with two pad openings named as bumps, on a JLC 2-layer board with two landing pads. */
function dieOnBoard(): Layout {
  const die = gf180DemoLayout();
  const dieCells: Cell[] = die.cells.map((c) => ({ ...c, technology: GF180MCU.id }));
  const top = dieCells.find((c) => c.name === "gf180_demo")!;
  top.pins = [
    { name: "VSS", at: { x: um(1), y: um(-2.5) }, layer: "Pad", geom: { type: "circle", center: { x: um(1), y: um(-2.5) }, radius: um(20), width: 0, filled: true }, net: "VSS" },
    { name: "D", at: { x: um(10), y: um(-3) }, layer: "Pad", net: "D" },
  ];
  const board: Cell = {
    name: "board",
    shapes: [{ layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: [{ x: 0, y: 0 }, { x: mm(20), y: 0 }, { x: mm(20), y: mm(20) }, { x: 0, y: mm(20) }], width: mm(0.1), filled: false } }],
    pins: [
      { name: "LP1", at: { x: mm(10), y: mm(10) }, layer: "F.Cu", net: "GND" },
      { name: "LP2", at: { x: mm(10.01), y: mm(10) }, layer: "F.Cu", net: "DRAIN" },
    ],
    instances: [{
      name: "U1", cell: "gf180_demo", at: { x: mm(10), y: mm(10) }, rotation: 0, mirror: false, mag: 1,
      join: { pins: [{ child: "VSS", parent: "LP1", net: "GND" }, { child: "D", parent: "LP2", net: "DRAIN" }] },
    }],
  };
  return {
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: JLC_2LAYER,
    technologies: [GF180MCU],
    top: "board",
    cells: [board, ...dieCells],
    source: { format: "zhinu", files: [] },
    warnings: [],
  };
}

describe("chiplet-ready cells (D0274)", () => {
  it("holds a GF180 die on a PCB-technology cell: each cell checked against its own technology", () => {
    const db = dieOnBoard();
    expect(validateLayout(db)).toEqual([]);
    expect(cellTechnology(db, db.cells.find((c) => c.name === "board")!).kind).toBe("pcb");
    expect(cellTechnology(db, db.cells.find((c) => c.name === "nmos_demo")!).id).toBe(GF180MCU.id);
  });

  it("writes and reads back: the same database, pins and pin map included", () => {
    const db = dieOnBoard();
    const back = migrateLayout(JSON.parse(JSON.stringify(db)));
    expect(back).toEqual(db);
    expect(back.cells[0]!.instances[0]!.join!.pins.map((p) => `${p.child}→${p.parent}`)).toEqual(["VSS→LP1", "D→LP2"]);
  });

  it("says what doesn't fit, never guessing", () => {
    const db = dieOnBoard();
    // A GF180 layer on the board cell, a PCB layer on the die, a pin map naming pins that don't exist, a missing technology.
    db.cells[0]!.shapes.push({ layer: "Metal1", purpose: "drawing", geom: { type: "circle", center: { x: 0, y: 0 }, radius: 10, width: 0, filled: true } });
    db.cells[1]!.shapes.push({ layer: "F.Cu", purpose: "drawing", geom: { type: "circle", center: { x: 0, y: 0 }, radius: 10, width: 0, filled: true } });
    db.cells[0]!.instances[0]!.join!.pins.push({ child: "VDD", parent: "LP9" });
    const problems = validateLayout(db);
    expect(problems).toContain(`Cell "board": shape on layer "Metal1", which the technology doesn't have`);
    expect(problems).toContain(`Cell "gf180_demo": shape on layer "F.Cu", which the technology doesn't have`);
    expect(problems).toContain(`Instance "U1": joins pin "VDD", which cell "gf180_demo" doesn't have`);
    expect(problems).toContain(`Instance "U1": joins to "LP9", which isn't a pin or pad of "board"`);
    const lost = { ...dieOnBoard(), technologies: [] };
    expect(validateLayout(lost)).toContain(`Cell "gf180_demo" names technology "${GF180MCU.id}", which the layout doesn't have`);
  });

  it("the die alone still writes GDS; the board view draws it as graphics", () => {
    const db = dieOnBoard();
    const die: Layout = { ...db, technology: GF180MCU, technologies: [], top: "gf180_demo", cells: db.cells.slice(1) };
    expect(writeGds(die).bytes.length).toBeGreaterThan(100);
    const board = boardFromLayout(db);
    expect(board.footprints).toEqual([]);
    expect(board.graphics.length).toBeGreaterThan(0);
  });
});
