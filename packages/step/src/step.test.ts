/** @qixi/step in Node (Zhinü D0222): read STEP files written by the test writer, faces and their triangles. */
import { describe, expect, it } from "vitest";
import { faceOfTriangle, readStep, stepFaces, stepParts } from "./index.ts";
import { writeStep } from "./testing/solids.ts";

const enc = (s: string) => new TextEncoder().encode(s);

describe("@qixi/step", () => {
  it("reads a box as one solid with six B-rep faces", async () => {
    const r = await readStep(enc(writeStep("box", [{ kind: "box", min: [0, 0, 0], max: [10, 20, 5] }])));
    const faces = stepFaces(r);
    expect(faces).toHaveLength(6);
    const parts = stepParts(r);
    expect(parts).toHaveLength(1);
    const box = parts[0]!.box;
    expect(box.min.map((x) => Math.round(x))).toEqual([0, 0, 0]);
    expect(box.max.map((x) => Math.round(x))).toEqual([10, 20, 5]);
    // Every triangle belongs to exactly one face.
    for (const f of faces) {
      expect(faceOfTriangle(faces, f.mesh, f.first)?.index).toBe(f.index);
      expect(faceOfTriangle(faces, f.mesh, f.last)?.index).toBe(f.index);
    }
  }, 60_000);

  it("reads a cylinder as three faces, the side curved and round", async () => {
    const r = await readStep(enc(writeStep("pin", [{ kind: "cylinder", center: [5, 5], radius: 2, z: [0, 6] }])));
    const faces = stepFaces(r);
    expect(faces).toHaveLength(3);
    const box = stepParts(r)[0]!.box;
    expect(box.min[0]).toBeCloseTo(3, 1);
    expect(box.max[1]).toBeCloseTo(7, 1);
    expect(box.max[2]).toBeCloseTo(6, 3);
    const tris = faces.map((f) => f.last - f.first + 1);
    expect(Math.max(...tris)).toBeGreaterThan(8); // the side is tessellated finely
  }, 60_000);

  it("keeps several solids of one file apart", async () => {
    const r = await readStep(enc(writeStep("two", [{ kind: "box", min: [0, 0, 0], max: [1, 1, 1] }, { kind: "cylinder", center: [5, 0], radius: 1, z: [0, 2] }])));
    expect(stepFaces(r)).toHaveLength(9);
  }, 60_000);
});
