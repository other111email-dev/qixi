/** Whiteboards instead of typed sketches (D0142, format v16), through the command API. */
import { describe, expect, it } from "vitest";
import { rectPoints } from "./board-sketch.ts";
import { Engine, type Host } from "./engine.ts";
import { fileLineAt, fileLinesBox, FILE_LINE_PX, inkAnchor, inkSpaceKey } from "./ink-places.ts";
import { type Project, SCHEMA_VERSION } from "./model.ts";
import { placementProposal } from "./placement.ts";
import type { Actor } from "./provenance.ts";
import { boardWhiteboard, findWhiteboard, freeWhiteboardName, selectedPart, type SketchShape, whiteboardPaths } from "./sketch.ts";
import { type FileMap, loadProject, saveProjectV24 } from "./storage.ts";
import { mcuProject } from "../../../fixtures/layout/mcu.ts";

const ben: Actor = { kind: "human", id: "Ben" };
function host(): Host {
  let n = 0;
  return { now: () => "2026-11-21T08:00:00Z", newId: () => `id-${++n}` };
}
function project(): Project {
  return {
    schemaVersion: SCHEMA_VERSION, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: { "root.kicad_sch": { file: "root.kicad_sch", uuid: "root", libSymbols: {}, symbols: [], wires: [], junctions: [], noConnects: [], labels: [], sheets: [], buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } } },
  };
}
const typed = { strokes: [], source: "typed" as const };
const mixed: SketchShape[] = [
  { id: "b1", kind: "block", box: { x: 0, y: 0, w: 30, h: 15 }, label: "buck 12→5 V", role: "buck", ...typed },
  { id: "b2", kind: "block", box: { x: 60, y: 0, w: 30, h: 15 }, label: "MCU", role: "mcu", ...typed },
  { id: "l1", kind: "link", from: "b1", to: "b2", label: "5V", path: [], ...typed },
  { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 40, w: 60, h: 40 }), ...typed },
  { id: "r1", kind: "region", box: { x: 5, y: 45, w: 20, h: 20 }, ref: "U1", ...typed },
  { id: "s1", kind: "sticky", at: { x: 100, y: 0 }, text: "what about an LDO?", w: 40, h: 30, color: "yellow", ...typed },
  { id: "i1", kind: "image", box: { x: 100, y: 40, w: 40, h: 30 }, src: "data:image/png;base64,iVBORw0KGgo=", alt: "screenshot", ...typed },
  { id: "f1", kind: "ref", at: { x: 100, y: 80 }, to: { type: "file", path: "sims/tran.cir", line: 2 }, ...typed },
];

describe("whiteboards (D0142)", () => {
  it("are named, renamable (undoable), unique by name, and hold anything mixed; stored as whiteboards/<name>.json", () => {
    const e = new Engine(project(), host());
    const a = e.dispatch(ben, { type: "sketch.create", args: { name: "Power ideas" } }).created[0]!;
    const b = e.dispatch(ben, { type: "sketch.create", args: { name: "Front panel" } }).created[0]!;
    expect(() => e.dispatch(ben, { type: "sketch.create", args: { name: "power IDEAS" } })).toThrow(/already a whiteboard called/);
    expect(() => e.dispatch(ben, { type: "sketch.rename", args: { sketch: b, name: "Power ideas" } })).toThrow(/already a whiteboard called/);
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: a, shapes: mixed } });
    let files = saveProjectV24(e.state);
    expect(Object.keys(files).filter((p) => p.startsWith("whiteboards/")).sort()).toEqual(["whiteboards/Front panel.json", "whiteboards/Power ideas.json"]);
    expect(Object.keys(files).some((p) => p.startsWith("sketches/"))).toBe(false);
    e.dispatch(ben, { type: "sketch.rename", args: { sketch: a, name: "Supply options" } });
    files = saveProjectV24(e.state);
    expect(files["whiteboards/Supply options.json"]).toBeDefined();
    expect(files["whiteboards/Power ideas.json"]).toBeUndefined();
    const back = loadProject(files).project;
    expect(back.sketches[a]!.shapes.map((s) => s.kind)).toEqual(["block", "block", "link", "outline", "region", "sticky", "image", "ref"]);
    e.undo(ben);
    expect(e.state.sketches[a]!.name).toBe("Power ideas");
    expect(findWhiteboard(e.state.sketches, "power ideas")?.id).toBe(a);
    expect(freeWhiteboardName(e.state.sketches)).toBe("Idea 1");
    expect(freeWhiteboardName(e.state.sketches, "Front panel", false)).toBe("Front panel 2");
  });

  it("one whiteboard is the board's; the old kind \"board\" makes it so", () => {
    const e = new Engine(project(), host());
    const a = e.dispatch(ben, { type: "sketch.create", args: { name: "Board", kind: "board" } }).created[0]!;
    const b = e.dispatch(ben, { type: "sketch.create", args: { name: "Board B" } }).created[0]!;
    expect(boardWhiteboard(e.state.sketches)?.id).toBe(a);
    e.dispatch(ben, { type: "sketch.setBoard", args: { sketch: b } });
    expect(Object.values(e.state.sketches).filter((k) => k.board).map((k) => k.id)).toEqual([b]);
    e.dispatch(ben, { type: "sketch.setBoard", args: { sketch: b, board: false } });
    expect(boardWhiteboard(e.state.sketches)).toBeUndefined();
  });

  it("selected shapes: blocks with the links between them; regions with the board's edge", () => {
    const k = { id: "k", name: "k", strokes: [], shapes: mixed };
    expect(selectedPart(k, ["b1", "b2"]).shapes.map((s) => s.id)).toEqual(["b1", "b2", "l1"]);
    expect(selectedPart(k, ["b1"]).shapes.map((s) => s.id)).toEqual(["b1"]);
    expect(selectedPart(k, ["r1"]).shapes.map((s) => s.id)).toEqual(["o", "r1"]);
    expect(selectedPart(k, undefined)).toBe(k);
  });

  it("Place from sketch reads the regions selected on any whiteboard", () => {
    const e = new Engine(mcuProject(), host());
    const k = e.dispatch(ben, { type: "sketch.create", args: { name: "Ideas", mmPerUnit: 1 } }).created[0]!;
    e.dispatch(ben, { type: "sketch.shapes.put", args: { sketch: k, shapes: [
      { id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 60, h: 40 }), ...typed },
      { id: "r", kind: "region", box: { x: 15, y: 8, w: 25, h: 24 }, ref: "MCU", ...typed },
      { id: "n", kind: "sticky", at: { x: 80, y: 0 }, text: "not a board shape", w: 40, h: 30, color: "yellow", ...typed },
    ] } });
    const all = placementProposal(e.state, "Ideas");
    const picked = placementProposal(e.state, "Ideas", undefined, ["r"]);
    expect(picked.sketch.id).toBe(k);
    expect(picked.plan.parts.length).toBe(all.plan.parts.length);
    expect(() => placementProposal(e.state, "nope")).toThrow(/No whiteboard/);
  });

  it("migrates v15 sketches: each becomes a whiteboard named after it, ids kept, empty ones dropped", () => {
    const e = new Engine(project(), host());
    const files: FileMap = saveProjectV24(e.state);
    files["project.json"] = JSON.stringify({ ...JSON.parse(files["project.json"]!), schemaVersion: 15 });
    const by = { kind: "human" };
    // What Ben's `test` design had: a board sketch, an empty "Blocks on test" (187 B), scratch pages with and without ink.
    files["sketches/aaa.json"] = JSON.stringify({ id: "aaa", name: "Board", kind: "board", mmPerUnit: 1, strokes: [], shapes: [{ id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 50, h: 30 }), strokes: [], source: "drawn" }] });
    files["sketches/bbb.json"] = JSON.stringify({ id: "bbb", name: "Blocks on test", kind: "schematic", sheet: "/root", strokes: [], shapes: [] });
    files["sketches/ccc.json"] = JSON.stringify({ id: "ccc", name: "Idea 1", kind: "scratch", strokes: [], shapes: [] });
    files["sketches/ddd.json"] = JSON.stringify({ id: "ddd", name: "Idea 2", kind: "scratch", strokes: [], shapes: [] });
    files["sketches/eee.json"] = JSON.stringify({ id: "eee", name: "Board", kind: "board", strokes: [{ id: "s", points: [{ x: 0, y: 0 }], width: 0.3, color: "ink", tool: "pen", by }], shapes: [] });
    files["overlays.json"] = JSON.stringify({ ov: { uuid: "ov", kind: "ink", anchor: { type: "scratch", page: "ccc", at: { x: 0, y: 0 } }, lifetime: "persisted", ink: { space: { type: "scratch", page: "ccc", name: "Idea 1" }, strokes: [{ id: "s1", points: [{ x: 0, y: 0 }, { x: 5, y: 5 }], width: 0.35, color: "ink", tool: "pen", by }] } } });
    const back = loadProject(files).project;
    expect(back.schemaVersion).toBe(SCHEMA_VERSION);
    expect(Object.keys(back.sketches).sort()).toEqual(["aaa", "ccc", "eee"]);
    expect(back.sketches["aaa"]).toMatchObject({ name: "Board", board: true });
    expect(back.sketches["eee"]).toMatchObject({ name: "Board 2" });
    expect(back.sketches["eee"]!.board).toBeUndefined();
    expect(back.sketches["aaa"]).not.toHaveProperty("kind");
    expect([...whiteboardPaths(back.sketches).keys()].sort()).toEqual(["whiteboards/Board 2.json", "whiteboards/Board.json", "whiteboards/Idea 1.json"]);
    // The ink drawn on Idea 1 still finds its whiteboard by the old id.
    expect(Object.values(back.overlays)[0]!.ink!.space).toMatchObject({ type: "scratch", page: "ccc" });
  });
});

describe("ink on a text file's lines (D0142)", () => {
  it("is anchored by line, and boxes go round whole lines", () => {
    const space = { type: "file" as const, path: "disk:design:sims/x.cir", name: "sims/x.cir" };
    expect(inkSpaceKey(space)).toBe("file:disk:design:sims/x.cir");
    const box = fileLinesBox(2, 2, 20);
    expect(fileLineAt(box.y + 3)).toBe(2);
    expect(fileLineAt(box.y + box.h - 3)).toBe(2);
    expect(box.h).toBeGreaterThan(FILE_LINE_PX);
    expect(inkAnchor(space, { points: [{ x: 0, y: box.y + 2 }, { x: 10, y: box.y + box.h - 2 }] })).toMatchObject({ type: "file", line: 2 });
  });
});
