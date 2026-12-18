// Batch 19 item 7 (Zhinü D0391): a model's own colours, per B-rep face, reach the views.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { colourRuns, materialOf, readStep } from "./index.ts";

const LED = "/usr/share/kicad/3dmodels/LED_SMD.3dshapes/LED_0603_1608Metric.step";

describe("colourRuns", () => {
  it("a mesh with no colours is one grey run (null: the view picks)", () => {
    const m = { name: "", attributes: { position: { array: [] } }, index: { array: new Array(12).fill(0) }, brep_faces: [{ first: 0, last: 1 }, { first: 2, last: 3 }] };
    expect(colourRuns(m)).toEqual([{ start: 0, count: 12, color: null }]);
  });
  it("faces of one colour join; a face without one takes the mesh's", () => {
    const red: [number, number, number] = [1, 0, 0], tin: [number, number, number] = [0.8, 0.8, 0.8];
    const m = { name: "", color: tin, attributes: { position: { array: [] } }, index: { array: new Array(18).fill(0) }, brep_faces: [{ first: 0, last: 0, color: red }, { first: 1, last: 1, color: red }, { first: 2, last: 3 }, { first: 4, last: 5, color: tin }] };
    expect(colourRuns(m)).toEqual([{ start: 0, count: 6, color: red }, { start: 6, count: 12, color: tin }]);
  });
  it("tin and gold shine, bodies are matte, no colour is matte grey", () => {
    expect(materialOf([0.8, 0.8, 0.8]).metalness).toBeGreaterThan(0.5);
    expect(materialOf([0.86, 0.74, 0.39]).metalness).toBeGreaterThan(0.5);
    expect(materialOf([0.1, 0.1, 0.1]).metalness).toBeLessThan(0.2);
    expect(materialOf([0.2, 0.8, 0.2]).metalness).toBeLessThan(0.2);
    expect(materialOf(null).metalness).toBeLessThan(0.2);
  });
  it.skipIf(!existsSync(LED))("KiCad's LED_0603_1608Metric.step: its colours come through, a green lens among them", async () => {
    const r = await readStep(new Uint8Array(readFileSync(LED)));
    const colours = r.meshes.flatMap((m) => colourRuns(m).map((x) => x.color)).filter((c): c is [number, number, number] => !!c);
    const distinct = new Set(colours.map((c) => c.map((v) => v.toFixed(2)).join(",")));
    expect(distinct.size).toBeGreaterThanOrEqual(2);
    expect(colours.some((c) => c[1] > c[0] * 1.3 && c[1] > c[2] * 1.3)).toBe(true); // green
  });
});
