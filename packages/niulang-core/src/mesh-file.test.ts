import { describe, expect, it } from "vitest";
import { decodeMesh, encodeMesh } from "./mesh-file.ts";

describe("the view's mesh file (NLMESH1, Niulang D0113)", () => {
  it("round-trips a mesh with normals and faces, as float32", () => {
    const mesh = { position: [0, 0, 0, 1, 0, 0, 0, 1, 0.1], normal: [0, 0, 1, 0, 0, 1, 0, 0, 1], index: [0, 1, 2], faces: [{ first: 0, last: 0 }] };
    const back = decodeMesh(encodeMesh(mesh, "abc123"));
    expect(back.stepHash).toBe("abc123");
    expect([...back.index]).toEqual([0, 1, 2]);
    expect([...back.normal!]).toEqual(mesh.normal);
    expect([...back.position].map((x) => +x.toFixed(6))).toEqual(mesh.position);
    expect(back.faces).toEqual(mesh.faces);
  });
  it("without normals, and refuses what isn't one", () => {
    const back = decodeMesh(encodeMesh({ position: [0, 0, 0], index: [], faces: [] }, "h"));
    expect(back.normal).toBeUndefined();
    expect(() => decodeMesh(new Uint8Array(20))).toThrow(/NLMESH1/);
  });
});
