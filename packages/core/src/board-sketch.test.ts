/** Board sketch shapes from strokes, by plain code (D0085). */
import { describe, expect, it } from "vitest";
import { sketchParts, boardSketchMm, sketchConnectorParts, fitCircle, fitRectangle, holeDiameter, isClosed, nearestOnOutline, outlineSides, recognizeBoardStroke, rectPoints, roundedRect, scaleFor, snapToEdge } from "./board-sketch.ts";
import type { Project } from "./model.ts";
import type { Sketch } from "./sketch.ts";

type P = { x: number; y: number };
/** A wobbly hand-drawn path through these corners. */
function wobbly(corners: P[], close: boolean, steps = 12, wobble = 0.6): P[] {
  const pts: P[] = [];
  const seq = close ? [...corners, corners[0]!] : corners;
  let k = 0;
  for (let i = 0; i < seq.length - 1; i++) {
    const a = seq[i]!, b = seq[i + 1]!;
    for (let s = 0; s < steps; s++) {
      const t = s / steps;
      const w = Math.sin(++k * 1.7) * wobble;
      pts.push({ x: a.x + (b.x - a.x) * t + w, y: a.y + (b.y - a.y) * t - w });
    }
  }
  pts.push({ x: seq[seq.length - 1]!.x + 0.8, y: seq[seq.length - 1]!.y + 0.5 });
  return pts;
}
const circle = (c: P, r: number, n = 24): P[] => Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos((2 * Math.PI * i) / n) * (1 + 0.04 * Math.sin(i)), y: c.y + r * Math.sin((2 * Math.PI * i) / n) }));
let n = 0;
const id = () => `s${++n}`;
const sketch = (shapes: Sketch["shapes"] = [], mmPerUnit?: number): Sketch => ({ id: "k", name: "b", board: true, strokes: [], shapes, ...(mmPerUnit ? { mmPerUnit } : {}) });
const stroke = (points: P[]) => ({ id: id(), points });

describe("shapes from strokes (D0085)", () => {
  it("a closed wobbly box becomes a rectangle outline", () => {
    const pts = wobbly([{ x: 10, y: 10 }, { x: 110, y: 10 }, { x: 110, y: 70 }, { x: 10, y: 70 }], true);
    expect(isClosed(pts)).toBe(true);
    const r = fitRectangle(pts)!;
    expect(r.w).toBeGreaterThan(98);
    expect(r.h).toBeGreaterThan(58);
    const [o] = recognizeBoardStroke(sketch(), stroke(pts), id);
    expect(o?.kind).toBe("outline");
    expect(o?.kind === "outline" && o.points.length).toBe(4);
    expect(o?.source).toBe("recognized");
  });

  it("an L-shaped board stays a polygon", () => {
    const pts = wobbly([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 50, y: 40 }, { x: 50, y: 80 }, { x: 0, y: 80 }], true);
    expect(fitRectangle(pts)).toBeUndefined();
    const [o] = recognizeBoardStroke(sketch(), stroke(pts), id);
    expect(o?.kind === "outline" && o.points.length).toBe(6);
  });

  it("an open stroke is not an outline", () => {
    expect(recognizeBoardStroke(sketch(), stroke(wobbly([{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 50 }], false)), id)).toEqual([]);
  });

  const board = () => sketch([{ id: "o", kind: "outline", points: rectPoints({ x: 0, y: 0, w: 100, h: 60 }), strokes: [], source: "typed" }], 0.5);

  it("a small circle inside is a mounting hole, snapped to M3", () => {
    expect(fitCircle(circle({ x: 6, y: 6 }, 3))).toBeDefined();
    const [h] = recognizeBoardStroke(board(), stroke(circle({ x: 8, y: 8 }, 3.1)), id);
    expect(h?.kind).toBe("hole");
    // r 3.1 units × 0.5 mm → Ø3.1 mm → M3 clearance.
    expect(h?.kind === "hole" && h.diameter).toBe(3.2);
    expect(h?.kind === "hole" && Math.round(h.at.x)).toBe(8);
    expect(holeDiameter(5, undefined)).toBe(3.2);
    expect(holeDiameter(20, 0.5)).toBe(20);
  });

  it("a mark on an edge is a connector facing that edge", () => {
    const tick = (a: P, b: P) => stroke([a, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, b]);
    const [l] = recognizeBoardStroke(board(), tick({ x: -2, y: 30 }, { x: 3, y: 32 }), id);
    expect(l).toMatchObject({ kind: "connector", edge: "left", rotation: 90, at: { x: 0 } });
    const [t] = recognizeBoardStroke(board(), tick({ x: 40, y: -1 }, { x: 46, y: 2 }), id);
    expect(t).toMatchObject({ kind: "connector", edge: "top", rotation: 0, at: { y: 0 } });
    const [r] = recognizeBoardStroke(board(), tick({ x: 98, y: 10 }, { x: 102, y: 14 }), id);
    expect(r).toMatchObject({ kind: "connector", edge: "right", rotation: 270 });
    const [b] = recognizeBoardStroke(board(), tick({ x: 20, y: 61 }, { x: 26, y: 59 }), id);
    expect(b).toMatchObject({ kind: "connector", edge: "bottom", rotation: 180 });
  });

  it("hatching or a closed area inside is a keep-out", () => {
    const zig: P[] = [];
    for (let i = 0; i < 8; i++) zig.push({ x: 40 + i * 3, y: i % 2 ? 20 : 40 });
    const [k] = recognizeBoardStroke(board(), stroke(zig), id);
    expect(k?.kind).toBe("keepout");
    const [k2] = recognizeBoardStroke(board(), stroke(wobbly([{ x: 30, y: 15 }, { x: 70, y: 15 }, { x: 70, y: 45 }, { x: 30, y: 45 }], true, 12, 0.3)), id);
    expect(k2?.kind).toBe("keepout");
  });

  it("outline edges are named by their outward side, either drawing direction", () => {
    const cw = rectPoints({ x: 0, y: 0, w: 10, h: 5 });
    expect(outlineSides(cw).map((s) => s.edge)).toEqual(["top", "right", "bottom", "left"]);
    expect(outlineSides([...cw].reverse()).map((s) => s.edge)).toEqual(["bottom", "right", "top", "left"]);
    expect(nearestOnOutline(cw, { x: 5, y: 4.9 }).edge).toBe("bottom");
    expect(snapToEdge(cw, { x: 9.9, y: 2 })).toMatchObject({ edge: "right", at: { x: 10, y: 2 }, rotation: 270 });
  });

  it("rounded rectangles and scale", () => {
    const rr = roundedRect({ x: 0, y: 0, w: 50, h: 30 }, 3, 4);
    expect(rr.length).toBe(20);
    expect(Math.min(...rr.map((p) => p.x))).toBe(0);
    expect(Math.max(...rr.map((p) => p.y))).toBe(30);
    expect(scaleFor(100, 50)).toBe(0.5);
    expect(() => scaleFor(0, 50)).toThrow();
  });

  it("the sketch in mm, from the outline's corner", () => {
    const k = board();
    k.shapes.push({ id: "c", kind: "connector", at: { x: 0, y: 30 }, rotation: 90, edge: "left", label: "USB", ref: "J1", strokes: [], source: "typed" });
    k.shapes.push({ id: "r", kind: "region", box: { x: 50, y: 10, w: 20, h: 20 }, ref: "buck", strokes: [], source: "typed" });
    const mm = boardSketchMm(k)!;
    expect(mm.size).toEqual({ w: 50, h: 30 });
    expect(mm.connectors[0]).toMatchObject({ ref: "J1", edge: "left", at: { x: 0, y: 15 }, along: 15 });
    expect(mm.regions[0]!.box).toEqual({ x: 25, y: 5, w: 10, h: 10 });
    expect(boardSketchMm(sketch())).toBeUndefined();
  });
});

describe("parts for the board", () => {
  const sym = (uuid: string, ref: string, path: string, fp: string) => ({
    uuid, libId: ref.startsWith("J") ? "Connector:Conn_01x04" : "Device:R", at: { x: 0, y: 0 }, rotation: 0 as const, mirror: null, unit: 1, bodyStyle: 1,
    fields: { Reference: ref, Value: "v", Footprint: fp }, fieldStyles: {}, inBom: true, onBoard: true, dnp: false, fieldsAutoplaced: false, annotations: [{ path, reference: ref, unit: 1 }],
  });
  const sheet = (file: string, uuid: string, symbols: unknown[], sheets: unknown[] = []) => ({ file, uuid, libSymbols: {}, symbols, wires: [], junctions: [], noConnects: [], labels: [], sheets, buses: [], busEntries: [], busAliases: {}, notes: [], paper: { x: 297, y: 210 } });
  const project = {
    schemaVersion: 30, name: "t", rootFile: "root.kicad_sch", warnings: [], provenance: {}, overlays: {}, walkthroughs: {}, knowledge: {}, groups: {}, proposals: {}, comments: {}, sketches: {},
    sheets: {
      "root.kicad_sch": sheet("root.kicad_sch", "R00T", [sym("u-j1", "J1", "/R00T", "Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical"), sym("u-r1", "R1", "/R00T", "Resistor_SMD:R_0603_1608Metric")], [{ uuid: "SH1", name: "power", file: "power.kicad_sch", pins: [], at: { x: 0, y: 0 }, size: { x: 0, y: 0 } }]),
      "power.kicad_sch": sheet("power.kicad_sch", "PWR", [sym("u-p1", "P1", "/R00T/SH1", "")]),
    },
  } as unknown as Project;

  it("gives KiCad's footprint path (no root sheet) and finds the connectors", () => {
    const parts = sketchParts(project);
    expect(parts.map((p) => [p.ref, p.path, p.sheetName])).toEqual([["J1", "/u-j1", "/"], ["P1", "/SH1/u-p1", "/power/"], ["R1", "/u-r1", "/"]]);
    expect(sketchConnectorParts(project).map((p) => p.ref)).toEqual(["J1", "P1"]);
    expect(parts[1]!.footprint).toBeUndefined();
  });
});
