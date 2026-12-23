import { describe, expect, it } from "vitest";
import { colourRuns, faceOfTriangle, stepFaces, type OcctMesh } from "@qixi/step";
import { colourVertices, type Look } from "./colour-vertices.ts";
import { camTick } from "./view-stores.ts";

// Two quads (faces) side by side, sharing the middle edge's two vertices; face 0 red, face 1 grey (a metal look).
//   0---1---4
//   | A | B |
//   3---2---5
const position = new Float32Array([0, 0, 0, 1, 0, 0, 1, -1, 0, 0, -1, 0, 2, 0, 0, 2, -1, 0]);
const normal = new Float32Array(Array.from({ length: 6 }, () => [0, 0, 1]).flat());
const index = [0, 1, 2, 0, 2, 3, 1, 4, 5, 1, 5, 2];
const red: [number, number, number] = [0.8, 0.1, 0.1], grey: [number, number, number] = [0.7, 0.7, 0.7];
const mesh = (colors: ([number, number, number] | undefined)[]): OcctMesh =>
  ({ attributes: { position: { array: position }, normal: { array: normal } }, index: { array: index }, brep_faces: colors.map((c, i) => ({ first: i * 2, last: i * 2 + 1, ...(c ? { color: c } : {}) })) }) as unknown as OcctMesh;
const lookOf = (r: { color: [number, number, number] | null }): Look => ({ color: r.color ?? [0.5, 0.4, 0.3], ...(r.color === grey ? { metalness: 0.75, roughness: 0.35 } : { metalness: 0.05, roughness: 0.7 }) });

describe("colourVertices (batch 41 r1: one draw per mesh)", () => {
  it("gives each triangle its face's colour and look, copying a vertex shared by two colours", () => {
    const m = mesh([red, grey]);
    const runs = colourRuns(m);
    expect(runs).toHaveLength(2);
    const cv = colourVertices(position, normal, index, runs, (r) => lookOf({ color: r.color === null ? null : r.color[0] === 0.7 ? grey : red }));
    // Vertices 1 and 2 lie on both faces: each gets a copy for the second colour.
    expect(cv.copied).toBe(2);
    expect(cv.position.length / 3).toBe(8);
    expect(cv.normal!.length).toBe(cv.position.length);
    expect(cv.index.length).toBe(index.length);
    const colourOf = (v: number) => [...cv.color.slice(v * 3, v * 3 + 3)].map((x) => +x.toFixed(3));
    const lookAt = (v: number) => [...cv.look.slice(v * 2, v * 2 + 2)].map((x) => +x.toFixed(3));
    for (let t = 0; t < index.length / 3; t++) {
      for (let k = 0; k < 3; k++) {
        const v = cv.index[t * 3 + k]!;
        // The same point as before (a copy is the same position).
        expect([...cv.position.slice(v * 3, v * 3 + 3)]).toEqual([...position.slice(index[t * 3 + k]! * 3, index[t * 3 + k]! * 3 + 3)]);
        expect(colourOf(v)).toEqual(t < 2 ? red : grey);
        expect(lookAt(v)).toEqual(t < 2 ? [0.05, 0.7] : [0.75, 0.35]);
      }
    }
    expect(cv.oneLook).toBeUndefined();
  });

  it("keeps the triangles' order, so a pick's triangle is still its B-rep face", () => {
    const m = mesh([red, grey]);
    const cv = colourVertices(position, normal, index, colourRuns(m), (r) => lookOf({ color: r.color === null ? null : r.color[0] === 0.7 ? grey : red }));
    const faces = stepFaces({ meshes: [m] } as never);
    for (let t = 0; t < 4; t++) expect(faceOfTriangle(faces, 0, t)?.index).toBe(t < 2 ? 0 : 1);
    expect(cv.index.length).toBe(12);
  });

  it("copies nothing when every face has one colour, and says one look", () => {
    const m = mesh([red, red]);
    const runs = [{ start: 0, count: 6, color: red }, { start: 6, count: 6, color: red }];
    const cv = colourVertices(position, normal, index, runs, () => ({ color: red, metalness: 0.05, roughness: 0.7 }));
    expect(cv.copied).toBe(0);
    expect(cv.position).toBe(position);
    expect(cv.oneLook).toEqual({ metalness: 0.05, roughness: 0.7 });
    expect(colourRuns(m)).toHaveLength(1);
  });

  it("gives a face with no colour the caller's fallback", () => {
    const m = mesh([red, undefined]);
    const cv = colourVertices(position, normal, index, colourRuns(m), (r) => lookOf({ color: r.color === null ? null : red }));
    const v = cv.index[6]!;
    expect([...cv.color.slice(v * 3, v * 3 + 3)].map((x) => +x.toFixed(3))).toEqual([0.5, 0.4, 0.3]);
  });
});

describe("camTick (batch 41 r1: only what follows the camera re-renders)", () => {
  it("counts moves and tells its subscribers, and stops telling one that left", () => {
    const t = camTick();
    let a = 0, b = 0;
    const offA = t.subscribe(() => a++);
    t.subscribe(() => b++);
    t.bump();
    t.bump();
    offA();
    t.bump();
    expect(t.get()).toBe(3);
    expect([a, b]).toEqual([2, 3]);
  });
});
