/** Sketches and ink through the command API (D0073). */
import { describe, expect, it } from "vitest";
import { Engine, type Host } from "./engine.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import type { Actor } from "./provenance.ts";
import { loadProject, saveProjectV24 } from "./storage.ts";
import { strokesBox } from "./sketch.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

function host(): Host {
  let t = 0, n = 0;
  return { now: () => `2026-11-16T12:00:${String(t++).padStart(2, "0")}Z`, newId: () => `id-${++n}` };
}

function project(): Project {
  return {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}

const stroke = (id: string, pts: [number, number][]) => ({ id, points: pts.map(([x, y]) => ({ x, y })), width: 0.5, color: "ink", tool: "pen" as const });

describe("sketches (D0073)", () => {
  it("draws, recognises, erases and undoes, with provenance per shape", () => {
    const e = new Engine(project(), host());
    const created = e.dispatch(ben, { type: "sketch.create", args: { name: "power path", kind: "schematic" } }).created[0]!;
    e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: created, strokes: [stroke("s1", [[0, 0], [20, 0], [20, 10], [0, 10], [0, 0]]), stroke("s2", [[40, 0], [60, 0], [60, 10], [40, 10]]), stroke("s3", [[20, 5], [40, 5]])] } });
    // A model reads the ink: two blocks and a link (its provenance says AI).
    e.dispatch(agent, {
      type: "sketch.shapes.put",
      args: {
        sketch: created,
        shapes: [
          { id: "b1", kind: "block", box: { x: 0, y: 0, w: 20, h: 10 }, label: "USB-C", role: "usb-c", strokes: ["s1"], source: "recognized" },
          { id: "b2", kind: "block", box: { x: 40, y: 0, w: 20, h: 10 }, label: "buck 5→3.3 V", role: "buck", strokes: ["s2"], source: "recognized" },
          { id: "l1", kind: "link", from: "b1", to: "b2", label: "VBUS", strokes: ["s3"], source: "recognized" },
        ],
      },
    }, { why: "recognised the sketch" });
    let k = e.state.sketches[created]!;
    expect(k.shapes.map((s) => s.id)).toEqual(["b1", "b2", "l1"]);
    expect(e.state.provenance[created]?.createdBy).toEqual(ben);

    // Erasing the arrow's ink drops the link made only of it.
    e.dispatch(ben, { type: "sketch.strokes.remove", args: { sketch: created, ids: ["s3"] } });
    k = e.state.sketches[created]!;
    expect(k.strokes.map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(k.shapes.map((s) => s.id)).toEqual(["b1", "b2"]);
    e.undo(ben);
    expect(e.state.sketches[created]!.shapes.map((s) => s.id)).toEqual(["b1", "b2", "l1"]);

    // Removing a block takes its links with it; a link must point at shapes that exist.
    e.dispatch(ben, { type: "sketch.shapes.remove", args: { sketch: created, ids: ["b2"] } });
    expect(e.state.sketches[created]!.shapes.map((s) => s.id)).toEqual(["b1"]);
    expect(() => e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: created, shapes: [{ id: "l2", kind: "link", from: "b1", to: "nope" }] } })).toThrow(/no shape nope/);
    expect(() => e.dispatch(ben, { type: "sketch.strokes.add", args: { sketch: created, strokes: [stroke("s1", [[1, 1]])] } })).toThrow(/already in the sketch/);
  });

  it("gives board sketches a scale, and keeps them through save and load", () => {
    const e = new Engine(project(), host());
    const b = e.dispatch(ben, { type: "sketch.create", args: { name: "board", kind: "board" } }).created[0]!;
    e.dispatch(ben, {
      type: "sketch.shapes.put",
      args: {
        sketch: b,
        shapes: [
          { id: "o", kind: "outline", points: [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 60 }, { x: 0, y: 60 }], source: "drawn" },
          { id: "j1", kind: "connector", at: { x: 0, y: 30 }, edge: "left", label: "USB-C", ref: "J1" },
          { id: "h1", kind: "hole", at: { x: 5, y: 5 } },
        ],
      },
    });
    e.dispatch(ben, { type: "sketch.scale", args: { sketch: b, mmPerUnit: 0.5 } });
    const schem = e.dispatch(ben, { type: "sketch.create", args: { name: "s", kind: "schematic" } }).created[0]!;
    // Any whiteboard may hold board shapes, so any takes a scale (D0142).
    e.dispatch(ben, { type: "sketch.scale", args: { sketch: schem, mmPerUnit: 1 } });

    const files = saveProjectV24(e.state);
    // Stored by name (D0142); the legacy kind "board" made it the board's whiteboard.
    expect(Object.keys(files)).toContain("whiteboards/board.json");
    expect(e.state.sketches[b]!.board).toBe(true);
    const back = loadProject(files).project;
    expect(back.sketches[b]).toEqual(e.state.sketches[b]);
    expect(back.sketches[b]!.mmPerUnit).toBe(0.5);
    expect((back.sketches[b]!.shapes.find((s) => s.id === "h1") as { diameter: number }).diameter).toBe(3.2);
  });

  it("puts ink over a sheet as an overlay, and refuses ink without strokes", () => {
    const e = new Engine(project(), host());
    const strokes = [{ ...stroke("i1", [[10, 10], [30, 25]]), color: "ink", tool: "pen" as const }];
    const id = e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 10, y: 10 }, path: "/root" }, ink: { strokes, space: { type: "sheet", path: "/root" } }, lifetime: "persisted" } }).created[0]!;
    expect(e.state.overlays[id]!.ink!.strokes).toHaveLength(1);
    expect(() => e.dispatch(ben, { type: "overlay.add", args: { kind: "ink", anchor: { type: "point", at: { x: 0, y: 0 }, path: "/root" } } })).toThrow(/Ink overlays need/);
    expect(strokesBox(strokes)).toEqual({ x: 10, y: 10, w: 20, h: 15 });
    expect(loadProject(saveProjectV24(e.state)).project.overlays[id]!.ink).toEqual(e.state.overlays[id]!.ink);
  });

  it("loads a v3 save (no sketches) unchanged", () => {
    const files = saveProjectV24(project());
    const meta = JSON.parse(files["project.json"]!) as Record<string, unknown>;
    files["project.json"] = JSON.stringify({ ...meta, schemaVersion: 3 });
    const back = loadProject(files).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
    expect(back.sketches).toEqual({});
  });
  it("moves board shapes with their ink; connectors slide along the edge; undo puts them back (sketch.shapes.move)", () => {
    const e = new Engine(project(), host());
    e.dispatch(ben, { type: "sketch.create", args: { id: "b", name: "Board", kind: "board", mmPerUnit: 1 } });
    e.dispatch(ben, [
      { type: "sketch.strokes.add", args: { sketch: "b", strokes: [stroke("h", [[20, 20], [22, 20]]), stroke("c", [[0, 25], [1, 25]])] } },
      { type: "sketch.shapes.put", args: { sketch: "b", shapes: [
        { id: "o", kind: "outline", points: [{ x: 0, y: 0 }, { x: 60, y: 0 }, { x: 60, y: 40 }, { x: 0, y: 40 }], strokes: [] },
        { id: "j1", kind: "connector", at: { x: 0, y: 25 }, edge: "left", rotation: 90, label: "J1", strokes: ["c"] },
        { id: "h1", kind: "hole", at: { x: 21, y: 20 }, diameter: 3.2, strokes: ["h"] },
      ] } },
    ]);
    const k = () => e.state.sketches["b"]!;
    const shape = (id: string) => k().shapes.find((s) => s.id === id)!;
    // A hole goes where it's dragged, its ink with it.
    e.dispatch(ben, { type: "sketch.shapes.move", args: { sketch: "b", ids: ["h1"], dx: 10, dy: 5 } });
    expect(shape("h1")).toMatchObject({ at: { x: 31, y: 25 } });
    expect(k().strokes.find((s) => s.id === "h")!.points[0]).toMatchObject({ x: 30, y: 25 });
    // A connector dragged off the edge slides along it: down the left edge, and round the corner onto the bottom.
    e.dispatch(ben, { type: "sketch.shapes.move", args: { sketch: "b", ids: ["j1"], dx: 3, dy: 10 } });
    expect(shape("j1")).toMatchObject({ at: { x: 0, y: 35 }, edge: "left" });
    expect(k().strokes.find((s) => s.id === "c")!.points[0]).toMatchObject({ x: 0, y: 35 });
    e.dispatch(ben, { type: "sketch.shapes.move", args: { sketch: "b", ids: ["j1"], dx: 20, dy: 10 } });
    expect(shape("j1")).toMatchObject({ at: { x: 20, y: 40 }, edge: "bottom", rotation: 180 });
    // Moving the outline brings its connectors; the hole stays.
    e.dispatch(ben, { type: "sketch.shapes.move", args: { sketch: "b", ids: ["o"], dx: 5, dy: 0 } });
    expect(shape("o")).toMatchObject({ points: [{ x: 5, y: 0 }, { x: 65, y: 0 }, { x: 65, y: 40 }, { x: 5, y: 40 }] });
    expect(shape("j1")).toMatchObject({ at: { x: 25, y: 40 } });
    expect(shape("h1")).toMatchObject({ at: { x: 31, y: 25 } });
    expect(() => e.dispatch(ben, { type: "sketch.shapes.move", args: { sketch: "b", ids: ["nope"], dx: 1, dy: 1 } })).toThrow(/no shape nope/);
    // Each move is one undo step.
    for (let i = 0; i < 4; i++) e.undo(ben);
    expect(shape("h1")).toMatchObject({ at: { x: 21, y: 20 } });
    expect(shape("j1")).toMatchObject({ at: { x: 0, y: 25 }, edge: "left" });
    expect(k().strokes.find((s) => s.id === "c")!.points[0]).toMatchObject({ x: 0, y: 25 });
  });
});
