/** Sketches drawn on the schematic and board views (D0077), through the command API. */
import { describe, expect, it } from "vitest";
import { strokes as drawn } from "../../../fixtures/sketch/usb-buck-mcu-can.ts";
import { boardSketches, boardSketchMm, recognizeBoardStroke } from "./board-sketch.ts";
import { Engine, type Host } from "./engine.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { recognizeSketch } from "./sketch-recognize.ts";
import { sheetSketch } from "./sketch.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";

const ben: Actor = { kind: "human", id: "Ben" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-17T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

const sheet = (file: string, uuid: string, sheets: Project["sheets"][string]["sheets"] = []) => ({ file, uuid, libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } });

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": sheet("root.kicad_sch", "root"), "power.kicad_sch": sheet("power.kicad_sch", "pwr") },
  };
}

const pts = (list: [number, number][]) => list.map(([x, y]) => ({ x, y }));

describe("schematic sketches on a sheet (D0077)", () => {
  it("ties one sketch per sheet, in sheet mm; the first stroke and the sketch are one batch", () => {
    const e = new Engine(project(), host());
    // What the schematic view sends for the first stroke in ⬚ Blocks: create (with the drawer's id), the stroke, what it means.
    const k = { strokes: drawn, shapes: [] };
    const r = recognizeSketch(k);
    expect(r.shapes.filter((s) => s.kind === "block")).toHaveLength(4);
    e.dispatch(ben, [
      { type: "sketch.create", args: { id: "sk-root", name: "Blocks on the top sheet", kind: "schematic", sheet: "/root" } },
      { type: "sketch.strokes.add", args: { sketch: "sk-root", strokes: drawn } },
      { type: "sketch.shapes.put", args: { sketch: "sk-root", shapes: r.shapes } },
    ], { why: "drew blocks on the sheet" });
    const got = sheetSketch(e.state.sketches, "/root")!;
    expect(got).toMatchObject({ id: "sk-root", sheet: "/root" });
    expect(got).not.toHaveProperty("kind"); // whiteboards have no kind (D0142)
    expect(got.shapes.filter((s) => s.kind === "block")).toHaveLength(4);
    expect(got.shapes.filter((s) => s.kind === "link")).toHaveLength(3);
    // Coordinates are as drawn: sheet mm, no scale.
    expect(got.strokes[0]!.points[0]).toEqual(drawn[0]!.points[0]);
    expect(sheetSketch(e.state.sketches, "/root/other")).toBeUndefined();

    // One per sheet; ids are the drawer's but never reused; only schematic sketches go on a sheet.
    expect(() => e.dispatch(ben, { type: "sketch.create", args: { name: "again", kind: "schematic", sheet: "/root" } })).toThrow(/already has a sketch/);
    expect(() => e.dispatch(ben, { type: "sketch.create", args: { id: "sk-root", name: "dup", kind: "schematic" } })).toThrow(/already exists/);
    // Names are unique (they're the file names, D0142).
    expect(() => e.dispatch(ben, { type: "sketch.create", args: { name: "blocks on the TOP sheet" } })).toThrow(/already a whiteboard called/);
    e.dispatch(ben, { type: "sketch.create", args: { id: "sk-pwr", name: "power", kind: "schematic", sheet: "/root/pwr" } });
    expect(sheetSketch(e.state.sketches, "/root/pwr")?.id).toBe("sk-pwr");

    // Undo takes the whole first batch back: no sketch left on the sheet.
    e.undo(ben);
    e.undo(ben);
    expect(sheetSketch(e.state.sketches, "/root")).toBeUndefined();
    e.redo(ben);
    expect(sheetSketch(e.state.sketches, "/root")!.strokes).toHaveLength(drawn.length);

    // Saved and loaded with its sheet.
    const back = loadProject(saveProjectV24(e.state)).project;
    expect(back.sketches["sk-root"]!.sheet).toBe("/root");
  });

  it("loads a v4 save: sketches without a sheet stay as they were (empty ones are dropped at v16)", () => {
    const e = new Engine(project(), host());
    const block = { id: "b1", kind: "block" as const, box: { x: 0, y: 0, w: 10, h: 10 }, label: "MCU", strokes: [], source: "typed" as const };
    // What a v4 save looked like: sketches/<id>.json with a kind.
    const files = saveProjectV24(e.state);
    files["project.json"] = JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 4 });
    files["sketches/id-1.json"] = JSON.stringify({ id: "id-1", name: "old panel sketch", kind: "schematic", strokes: [], shapes: [block] });
    files["sketches/id-2.json"] = JSON.stringify({ id: "id-2", name: "empty one", kind: "schematic", strokes: [], shapes: [] });
    const back = loadProject(files).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
    expect(back.sketches["id-1"]).toEqual({ id: "id-1", name: "old panel sketch", strokes: [], shapes: [block] });
    expect(back.sketches["id-2"]).toBeUndefined();
  });
});

describe("the board sketch on the board view (D0077)", () => {
  it("starts at 1 mm per unit, so what's drawn on the mm grid is the board; a typed dimension still rescales", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "sketch.create", args: { id: "bs", name: "Board", kind: "board", mmPerUnit: 1 } });
    const stroke = (id: string, list: [number, number][]) => ({ id, points: pts(list), width: 0.3, color: "ink", tool: "pen" as const });
    // A closed box in board mm: 60 × 40 at (10, 20).
    const outline = stroke("o", [[10, 20], [40, 20], [70, 20], [70, 40], [70, 60], [40, 60], [10, 60], [10, 40], [10, 21]]);
    const put = (st: ReturnType<typeof stroke>) => {
      const k = e.state.sketches["bs"]!;
      const shapes = recognizeBoardStroke(k, st, () => `sh-${st.id}`);
      e.dispatch(ben, [{ type: "sketch.strokes.add", args: { sketch: "bs", strokes: [st] } }, ...(shapes.length ? [{ type: "sketch.shapes.put", args: { sketch: "bs", shapes } }] : [])]);
      return shapes;
    };
    expect(put(outline).map((s) => s.kind)).toEqual(["outline"]);
    // A short mark across the left edge: a connector there, facing out.
    expect(put(stroke("c", [[8, 38], [10, 40], [12, 42]]))[0]).toMatchObject({ kind: "connector", edge: "left" });
    // A small circle inside, ~3.2 mm across: an M3 hole, real size since the sketch is in mm.
    const circle = stroke("h", Array.from({ length: 25 }, (_, i) => [20 + 1.6 * Math.cos((i / 24) * 2 * Math.PI), 30 + 1.6 * Math.sin((i / 24) * 2 * Math.PI)] as [number, number]));
    expect(put(circle)[0]).toMatchObject({ kind: "hole", diameter: 3.2 });

    const k = boardSketches(e.state)[0]!;
    expect(boardSketchMm(k)).toMatchObject({ size: { w: 60, h: 40 }, connectors: [{ edge: "left", along: 20 }] });
    // "This edge is 120 mm": everything doubles.
    e.dispatch(ben, { type: "sketch.scale", args: { sketch: "bs", mmPerUnit: 2 } });
    expect(boardSketchMm(e.state.sketches["bs"]!)!.size).toEqual({ w: 120, h: 80 });
  });
});
