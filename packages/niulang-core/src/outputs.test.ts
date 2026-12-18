/** STL, 3MF, zip, DXF and mass maths (Niulang D0166, D0167), without an engine: a unit cube's mesh, made by hand. */
import { describe, expect, it } from "vitest";
import type { Mesh } from "./engine.ts";
import { combineMass, crc32, eigenSym, flattenOutline, meshVolume, outlineArea, read3mf, readFaceDxf, readStl, unzipStore, utf8, fromUtf8, write3mf, writeFaceDxf, writeStl, zipStore } from "./outputs.ts";

/** An a × b × c box from the origin, outward triangles. */
function box(a: number, b: number, c: number): Mesh {
  const P = [[0, 0, 0], [a, 0, 0], [a, b, 0], [0, b, 0], [0, 0, c], [a, 0, c], [a, b, c], [0, b, c]].flat();
  const quads = [[0, 3, 2, 1], [4, 5, 6, 7], [0, 1, 5, 4], [1, 2, 6, 5], [2, 3, 7, 6], [3, 0, 4, 7]];
  const index = quads.flatMap(([p, q, r, s]) => [p!, q!, r!, p!, r!, s!]);
  return { position: P, index, faces: quads.map((_, i) => ({ first: 2 * i, last: 2 * i + 1 })) };
}

describe("meshes out", () => {
  it("binary STL round trip: triangles and the enclosed volume", () => {
    const bytes = writeStl([{ name: "b", mesh: box(2, 3, 4) }]);
    expect(bytes.length).toBe(84 + 50 * 12);
    const t = readStl(bytes);
    expect(t).toHaveLength(12);
    expect(meshVolume(t)).toBeCloseTo(24, 9);
  });

  it("a placed copy is moved and turned (quaternion [x, y, z, w], then the translation)", () => {
    const q90z = [0, 0, Math.SQRT1_2, Math.SQRT1_2] as [number, number, number, number];
    const t = readStl(writeStl([{ name: "b", mesh: box(1, 1, 1), transform: { translate: [10, 0, 0], rotate: q90z } }]));
    const xs = t.flat().map((p) => p[0]);
    expect(Math.min(...xs)).toBeCloseTo(9, 5);
    expect(Math.max(...xs)).toBeCloseTo(10, 5);
    expect(meshVolume(t)).toBeCloseTo(1, 5);
  });

  it("CRC-32 of the check string, and a stored zip read back", () => {
    expect(crc32(utf8("123456789"))).toBe(0xcbf43926);
    const z = zipStore([{ name: "a.txt", data: utf8("hello") }, { name: "dir/ü.txt", data: utf8("wörld") }]);
    const m = unzipStore(z);
    expect([...m.keys()]).toEqual(["a.txt", "dir/ü.txt"]);
    expect(fromUtf8(m.get("dir/ü.txt")!)).toBe("wörld");
  });

  it("3MF: one object, two placed items; the build's triangles hold both copies", () => {
    const bytes = write3mf([{ name: "Cube", mesh: box(1, 1, 1) }], [{ object: 0 }, { object: 0, transform: { translate: [5, 0, 0], rotate: [0, 0, 0, 1] } }], "Two cubes");
    const files = unzipStore(bytes);
    expect([...files.keys()]).toEqual(["[Content_Types].xml", "_rels/.rels", "3D/3dmodel.model"]);
    const r = read3mf(bytes);
    expect(r).toMatchObject({ objects: 1, items: 2, unit: "millimeter" });
    expect(meshVolume(r.triangles)).toBeCloseTo(2, 6);
    expect(Math.max(...r.triangles.flat().map((p) => p[0]))).toBeCloseTo(6, 6);
  });
});

describe("DXF of a flat face", () => {
  // A 40 × 30 face at z = 5, normal +z, with a Ø4 hole and a quarter-round corner.
  const outline = {
    plane: { origin: [20, 15, 5] as [number, number, number], normal: [0, 0, 1] as [number, number, number] },
    area: 0,
    wires: [
      [
        { type: "line" as const, from: [0, 0, 5] as [number, number, number], to: [40, 0, 5] as [number, number, number] },
        { type: "line" as const, from: [40, 0, 5] as [number, number, number], to: [40, 25, 5] as [number, number, number] },
        { type: "circle" as const, center: [35, 25, 5] as [number, number, number], normal: [0, 0, 1] as [number, number, number], radius: 5, from: [40, 25, 5] as [number, number, number], to: [35, 30, 5] as [number, number, number] },
        { type: "line" as const, from: [35, 30, 5] as [number, number, number], to: [0, 30, 5] as [number, number, number] },
        { type: "line" as const, from: [0, 30, 5] as [number, number, number], to: [0, 0, 5] as [number, number, number] },
      ],
      [{ type: "circle" as const, center: [10, 10, 5] as [number, number, number], normal: [0, 0, -1] as [number, number, number], radius: 2 }],
    ],
  };

  it("flattens onto the face (x along model x, seen from outside), writes R12, reads back the area", () => {
    const w = flattenOutline(outline);
    expect(w[0]!.map((e) => e.type)).toEqual(["line", "line", "arc", "line", "line"]);
    const arc = w[0]![2] as { start: number; end: number; radius: number };
    expect(arc.start).toBeCloseTo(0, 9);
    expect(arc.end).toBeCloseTo(90, 9);
    const text = writeFaceDxf(w);
    expect(text).toMatch(/\$ACADVER\n1\nAC1009/);
    expect(text).toMatch(/\$INSUNITS\n70\n4/);
    const back = readFaceDxf(text);
    expect(back.map((e) => e.type)).toEqual(["line", "line", "arc", "line", "line", "circle"]);
    const area = 40 * 30 - 25 + (Math.PI * 25) / 4 - Math.PI * 4;
    expect(outlineArea([back.slice(0, 5), back.slice(5)])).toBeCloseTo(area, 1);
  });

  it("an arc whose axis points into the face runs the other way round", () => {
    const flipped = { ...outline, wires: [[{ ...outline.wires[0]![2]!, normal: [0, 0, -1] as [number, number, number] }]] };
    const a = flattenOutline(flipped)[0]![0] as { start: number; end: number };
    expect([a.start, a.end].map((x) => Math.round(x))).toEqual([90, 0]);
  });
});

describe("mass", () => {
  // A box's per-volume properties: V, centre, I about the centre (Ixx = V(b² + c²)/12, …).
  const boxProps = (a: number, b: number, c: number, at: [number, number, number] = [0, 0, 0]) => {
    const V = a * b * c;
    return { volume: V, area: 2 * (a * b + b * c + a * c), centre: [at[0] + a / 2, at[1] + b / 2, at[2] + c / 2] as [number, number, number], inertia: [[(V * (b * b + c * c)) / 12, 0, 0], [0, (V * (a * a + c * c)) / 12, 0], [0, 0, (V * (a * a + b * b)) / 12]] as [[number, number, number], [number, number, number], [number, number, number]] };
  };

  it("two boxes side by side are one box (parallel axis), with a density", () => {
    const m = combineMass([{ name: "a", props: boxProps(1, 2, 3), density: 2 }, { name: "b", props: boxProps(1, 2, 3), density: 2, transform: { translate: [1, 0, 0], rotate: [0, 0, 0, 1] } }]);
    const whole = boxProps(2, 2, 3);
    expect(m.volume).toBe(12);
    expect(m.mass).toBeCloseTo(12 * 2e-3, 12);
    [1, 1, 1.5].forEach((c, i) => expect(m.centre[i]).toBeCloseTo(c, 12));
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(m.inertia[i]![j]!).toBeCloseTo(whole.inertia[i]![j]! * 2e-3, 12);
  });

  it("a turned part's inertia turns with it; products of inertia appear off its axes", () => {
    const q45z = [0, 0, Math.sin(Math.PI / 8), Math.cos(Math.PI / 8)] as [number, number, number, number];
    const m = combineMass([{ name: "a", props: boxProps(4, 1, 1, [-2, -0.5, -0.5]), transform: { translate: [0, 0, 0], rotate: q45z } }]);
    const I = boxProps(4, 1, 1).inertia;
    // R diag(Ixx, Iyy, Izz) Rᵀ for 45° about z: xx = yy = (Ixx + Iyy)/2, xy = (Ixx − Iyy)/2.
    expect(m.inertia[0]![0]!).toBeCloseTo((I[0][0] + I[1][1]) / 2, 9);
    expect(m.inertia[0]![1]!).toBeCloseTo((I[0][0] - I[1][1]) / 2, 9);
    expect(m.principal.map((x) => +x.toFixed(9))).toEqual([I[0][0], I[1][1], I[2][2]].map((x) => +x.toFixed(9)).sort((a, b) => a - b));
  });

  it("eigenvalues of a symmetric matrix", () => {
    expect(eigenSym([[2, 1, 0], [1, 2, 0], [0, 0, 5]]).map((x) => +x.toFixed(9))).toEqual([1, 3, 5]);
  });
});
