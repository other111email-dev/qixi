/**
 * The mesh file (batch 41 m1, Niulang 0238): a STEP's reading kept as NLMESH2 reads back as the same reading (the same
 * meshes, faces, face ranges, colours and tree), so a view drawing the mesh draws what it drew from the STEP.
 */
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { decodeStepMesh, encodeStepMesh, MESH_READER, meshHeader, meshMagic, readStep, stepFaces, stepParts, type OcctResult } from "./index.ts";
import { writeStep } from "./testing/solids.ts";

const enc = (s: string) => new TextEncoder().encode(s);

/** The reading as plain numbers (float32, as the views keep positions) for comparing. */
function same(a: OcctResult, b: OcctResult) {
  expect(b.meshes.length).toBe(a.meshes.length);
  expect(stepFaces(b)).toEqual(stepFaces(a));
  expect(b.root).toEqual(a.root);
  a.meshes.forEach((m, i) => {
    const n = b.meshes[i]!;
    expect(n.name).toBe(m.name);
    expect(n.color ?? null).toEqual(m.color ?? null);
    expect(Array.from(n.index.array)).toEqual(Array.from(m.index.array));
    expect(Array.from(n.attributes.position.array)).toEqual(Array.from(Float32Array.from(m.attributes.position.array)));
    expect(!!n.attributes.normal).toBe(!!m.attributes.normal);
    expect((n.brep_faces ?? []).map((f) => [f.first, f.last, f.color ?? null])).toEqual((m.brep_faces ?? []).map((f) => [f.first, f.last, f.color ?? null]));
  });
}

describe("NLMESH2", () => {
  it("keeps a STEP's whole reading: meshes, face ranges, tree", async () => {
    const r = await readStep(enc(writeStep("two", [{ kind: "box", min: [0, 0, 0], max: [10, 20, 5] }, { kind: "cylinder", center: [5, 5], radius: 2, z: [5, 11] }])));
    const bytes = encodeStepMesh(r, "0123456789abcdef");
    expect(meshMagic(bytes)).toBe("NLMESH2\n");
    expect(meshHeader(bytes)).toMatchObject({ version: 2, stepHash: "0123456789abcdef", reader: MESH_READER });
    const back = decodeStepMesh(bytes);
    expect(back.stepHash).toBe("0123456789abcdef");
    same(r, back.result);
    expect(stepParts(back.result)).toEqual(stepParts(r));
  }, 60_000);

  it("keeps names outside ASCII and colours (a KiCad 3D model, when KiCad's models are installed)", async () => {
    const file = "/usr/share/kicad/3dmodels/Package_TO_SOT_SMD.3dshapes/SOT-23.step";
    const r: OcctResult = existsSync(file)
      ? await readStep(new Uint8Array(readFileSync(file)))
      : { success: true, root: { name: "x", meshes: [0], children: [] }, meshes: [{ name: "", color: [0.1, 0.2, 0.3], attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] } }, index: { array: [0, 1, 2] }, brep_faces: [{ first: 0, last: 0, color: [0.5, 0.5, 0.5] }] }] };
    r.root = { ...r.root, name: "电阻 Ω" };
    const back = decodeStepMesh(encodeStepMesh(r, "h"));
    same(r, back.result);
    expect(back.result.root.name).toBe("电阻 Ω");
    if (existsSync(file)) expect(r.meshes.some((m) => m.color || m.brep_faces?.some((f) => f.color))).toBe(true);
  }, 60_000);

  it("reads at any offset of its buffer, and refuses a cut file", () => {
    const r: OcctResult = { success: true, root: { name: "", meshes: [0], children: [] }, meshes: [{ name: "a", attributes: { position: { array: [0, 0, 0, 1, 0, 0, 0, 1, 0] }, normal: { array: [0, 0, 1, 0, 0, 1, 0, 0, 1] } }, index: { array: [0, 1, 2] }, brep_faces: [{ first: 0, last: 0 }] }] };
    const bytes = encodeStepMesh(r, "h");
    const shifted = new Uint8Array(bytes.length + 3);
    shifted.set(bytes, 3);
    same(r, decodeStepMesh(shifted.subarray(3)).result);
    expect(() => decodeStepMesh(bytes.subarray(0, bytes.length - 4))).toThrow(/cut short/);
    expect(() => decodeStepMesh(new Uint8Array(20))).toThrow(/NLMESH/);
  });
});

describe("NLMESH1 (the engine's, Niulang D0113)", () => {
  it("reads as a reading with one mesh", () => {
    // Written as @niulang/core mesh-file.ts encodeMesh writes it.
    const head = JSON.stringify({ stepHash: "abc", nodes: 3, triangles: 1, normals: false, faces: [[0, 0]] });
    const padded = head + " ".repeat((4 - (head.length % 4)) % 4);
    const bytes = new Uint8Array(12 + padded.length + 4 * 9 + 4 * 3);
    bytes.set(enc("NLMESH1\n"), 0);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(8, padded.length, true);
    bytes.set(enc(padded), 12);
    [0, 0, 0, 1, 0, 0, 0, 1, 0].forEach((x, i) => dv.setFloat32(12 + padded.length + 4 * i, x, true));
    [0, 1, 2].forEach((x, i) => dv.setUint32(12 + padded.length + 36 + 4 * i, x, true));
    const m = decodeStepMesh(bytes);
    expect(m).toMatchObject({ version: 1, stepHash: "abc", reader: "engine" });
    expect(stepFaces(m.result)).toEqual([{ index: 0, mesh: 0, local: 0, first: 0, last: 0 }]);
    expect(Array.from(m.result.meshes[0]!.index.array)).toEqual([0, 1, 2]);
  });
});
