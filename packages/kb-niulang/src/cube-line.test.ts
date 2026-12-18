/**
 * Batch 17 item 12 (Niulang D0129): the 18:39 line on Ben's cube pyramid, replayed. Ben drew one straight stroke
 * between two vertices and asked the chat to measure "from vertex to vertex"; niulang_draw_read now reads it as
 * those two points, so niulang_measure measures between them (not between older circles). The STEP and the
 * stroke (camera, size, points) are Ben's, copied from his workspace on 2026-11-28 into
 * fixtures/niulang/cube-pyramid-line.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { type DrawBody, readDrawing, measureTwo } from "@niulang/core";
import { readStep } from "./step.ts";

const DIR = join(import.meta.dirname, "../../../fixtures/niulang/cube-pyramid-line");

describe("a line between two corners (Niulang D0129)", () => {
  it("reads Ben's 18:39 line on the cube pyramid as the two corners it joins", async () => {
    const st = await readStep(join(DIR, "cube-pyramid-body.step"));
    const body: DrawBody = { id: "cube-pyramid-body", meshes: st.meshes, faces: st.faces };
    const drawn = JSON.parse(readFileSync(join(DIR, "line-18-39.json"), "utf8")) as { camera: { position: number[]; target: number[]; up: number[]; fov: number }; size: [number, number]; strokes: { x: number; y: number }[][] };
    const a = readDrawing({ strokes: drawn.strokes, camera: drawn.camera, size: drawn.size }, [body]);
    // The corners it joins: the top of the cube's (10, −10, 90) and the step below it at (15, −15, 70).
    expect(a.between).toMatchObject({ from: { what: "corner", at: [10, -10, 90] }, to: { what: "corner", at: [15, -15, 70] } });
    expect(a.between!.length).toBeCloseTo(Math.hypot(5, 5, 20), 2);
    expect(a.text).toMatch(/^Line between points: a line from corner \(10, -10, 90\) to corner \(15, -15, 70\), 21\.21 mm apart/);
    expect(a.text).toContain("niulang_measure with a {point: [10, -10, 90]} and b {point: [15, -15, 70]}");
    // What the agent then measures: those two points.
    expect(measureTwo({ kind: "point", at: a.between!.from.at }, { kind: "point", at: a.between!.to.at }).value).toBeCloseTo(21.21, 2);
  });
  it("a line whose end lands on no corner, a curved stroke, or a short one is not read as a line between points", async () => {
    const st = await readStep(join(DIR, "cube-pyramid-body.step"));
    const body: DrawBody = { id: "cube-pyramid-body", meshes: st.meshes, faces: st.faces };
    const drawn = JSON.parse(readFileSync(join(DIR, "line-18-39.json"), "utf8")) as { camera: { position: number[]; target: number[]; up: number[]; fov: number }; size: [number, number]; strokes: { x: number; y: number }[][] };
    const s = drawn.strokes[0]!;
    const read = (st2: { x: number; y: number }[]) => readDrawing({ strokes: [st2], camera: drawn.camera, size: drawn.size }, [body]).between;
    // Stops 40 px short of the lower corner.
    const cut = s.filter((p) => p.y < 409 - 40);
    expect(read(cut)).toBeUndefined();
    // Bowed out far (a curve): 30% of the chord.
    const a0 = s[0]!, b0 = s.at(-1)!;
    const bow = Array.from({ length: 30 }, (_, i) => { const t = i / 29; return { x: a0.x + (b0.x - a0.x) * t + 80 * Math.sin(Math.PI * t), y: a0.y + (b0.y - a0.y) * t }; });
    expect(read(bow)).toBeUndefined();
    expect(read([a0, { x: a0.x + 5, y: a0.y + 5 }])).toBeUndefined();
  });
});
