import { describe, expect, it } from "vitest";
import type { FaceFingerprint, NamedRef } from "@niulang/core";
import { type FaceInfo, refFaces } from "./faces.ts";

// A name on a face fitted on a mesh finds its face again in the 3D view (Niulang 0242): a scan's plane isn't flat triangle by triangle.
const fp = (fit?: FaceFingerprint["fit"]) => ({ surface: "plane", centroid: [0, 0, 6], area: 1201, bbox: [[-20, -15, 6], [20, 15, 6]], ...(fit ? { fit } : {}) }) as unknown as FaceFingerprint;
const ref = (f: FaceFingerprint) => ({ id: "top", faces: [f] }) as unknown as NamedRef;
const face = (index: number, z: number, flat: boolean) => ({ index, area: 1200.6, centroid: [0, 0, z], normal: [0, 0, 1], flat }) as unknown as FaceInfo;

describe("a named reference's faces in the view", () => {
  it("a plane guessed on a scan is found by where it is and its area, though its triangles aren't flat", () => {
    expect(refFaces([ref(fp({ max: 0.069, rms: 0.019, triangles: 1800, rough: true } as never))], [face(0, 0, false), face(1, 6, false)]).get("top")).toEqual([1]);
  });
  it("on an exact body a plane still never matches a curved face", () => {
    expect(refFaces([ref(fp())], [face(0, 6, false), face(1, 6, true)]).get("top")).toEqual([1]);
  });
  it("two frame bars that meet face to face keep an end each: the one looking the ref's way", () => {
    const end = (id: string, n: number) => ({ id, faces: [{ ...fp(), normal: [0, 0, n] }] }) as unknown as NamedRef;
    const m = refFaces([end("rail", 1), end("other", -1)], [face(0, 6, true), { ...face(1, 6, true), normal: [0, 0, -1] }]);
    expect([m.get("rail"), m.get("other")]).toEqual([[0], [1]]);
  });
});
