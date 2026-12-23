/**
 * Triangle files as bodies (Niulang 0242): the three readers, what they refuse, and the flat and round faces found on
 * shapes whose planes and cylinders are known.
 */
import { crc32 as crc, deflateRawSync, inflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { decodeStepMesh, encodeStepMesh, stepFaces } from "./index.ts";
import { facesFound, MAX_FACES, MESH_LIMITS, type MeshFormat, meshBody, meshReader, type MeshUnit, rawBox, readMeshBody, readMeshFile, ROUNDING, weld } from "./mesh.ts";
import { ball, box, cone, cylinder, mesh3mf, model3mf, moved, noisy, obj, type P3, plateWithHole, RELS_3MF, stlBinary, stlText, type Tri, turnedShape } from "./testing/meshes.ts";

const inflate = (d: Uint8Array, max: number) => new Uint8Array(inflateRawSync(d, { maxOutputLength: max }));
const text = (s: string) => new TextEncoder().encode(s);

interface Entry { name: string; data: Uint8Array; store?: boolean; /** Lies about the size. */ size?: number }
/** A zip as slicers write them (deflated). */
function zip(entries: Entry[]): Uint8Array {
  const out: Uint8Array[] = [], dir: Uint8Array[] = [];
  let at = 0;
  for (const e of entries) {
    const name = text(e.name), data = e.store ? e.data : new Uint8Array(deflateRawSync(e.data)), size = e.size ?? e.data.length;
    const h = new DataView(new ArrayBuffer(30)), c = new DataView(new ArrayBuffer(46));
    h.setUint32(0, 0x04034b50, true); h.setUint16(8, e.store ? 0 : 8, true); h.setUint32(14, crc(e.data), true); h.setUint32(18, data.length, true); h.setUint32(22, size, true); h.setUint16(26, name.length, true);
    c.setUint32(0, 0x02014b50, true); c.setUint16(10, e.store ? 0 : 8, true); c.setUint32(16, crc(e.data), true); c.setUint32(20, data.length, true); c.setUint32(24, size, true); c.setUint16(28, name.length, true); c.setUint32(42, at, true);
    out.push(new Uint8Array(h.buffer), name, data);
    dir.push(new Uint8Array(c.buffer), name);
    at += 30 + name.length + data.length;
  }
  const end = new DataView(new ArrayBuffer(22)), dirLen = dir.reduce((s, x) => s + x.length, 0);
  end.setUint32(0, 0x06054b50, true); end.setUint16(8, entries.length, true); end.setUint16(10, entries.length, true); end.setUint32(12, dirLen, true); end.setUint32(16, at, true);
  return new Uint8Array(Buffer.concat([...out, ...dir, new Uint8Array(end.buffer)]));
}
const as3mf = (model: string, more: Entry[] = []) => zip([{ name: "_rels/.rels", data: text(RELS_3MF) }, { name: "3D/3dmodel.model", data: text(model) }, ...more]);
const read = (b: Uint8Array, f: MeshFormat, unit?: MeshUnit) => readMeshBody(b, { format: f, ...(unit ? { unit } : {}) }, inflate);
const one = (t: Tri[]) => read(stlBinary(t), "stl", "mm");
const size = (b: Uint8Array, f: MeshFormat, unit?: MeshUnit) => { const x = rawBox(readMeshFile(b, f, { inflate, ...(unit ? { unit } : {}) })); return x.max.map((v, k) => +(v - x.min[k]!).toFixed(4)); };
const objectOf = (id: number, inside: string, more = "") => `<object id="${id}" ${more}>${inside}</object>`;

describe("reading", () => {
  const part = box([0, 0, 0], [40, 20, 10]);
  it("binary and text STL, OBJ and 3MF give the same part", () => {
    for (const [b, f] of [[stlBinary(part), "stl"], [stlBinary(part, "solid made by a program that starts so"), "stl"], [stlText(part), "stl"], [obj(part), "obj"], [as3mf(model3mf(`<resources>${objectOf(1, mesh3mf(part))}</resources><build><item objectid="1"/></build>`)), "3mf"]] as [Uint8Array, MeshFormat][]) {
      const r = read(b, f);
      expect(r.about).toMatchObject({ triangles: 12, closed: true, openSides: 0, badSides: 0 });
      expect(r.about.volume).toBeCloseTo(8000, 6);
      expect(facesFound(r)).toEqual({ flat: 6, round: 0, other: 0 });
    }
  });
  it("an STL or OBJ in inches is 25.4 times as large, and its mesh is another one", () => {
    expect(size(stlBinary(part), "stl", "inch")).toEqual([1016, 508, 254]);
    expect(size(obj(part), "obj", "inch")).toEqual([1016, 508, 254]);
    expect(meshReader({ format: "stl", unit: "inch" })).not.toBe(meshReader({ format: "stl", unit: "mm" }));
  });
  it("a 3MF's own unit, its copies, nested parts and where they are placed", () => {
    const two = model3mf(`<resources>${objectOf(1, mesh3mf(part), 'name="Leg &amp; foot"')}${objectOf(2, `<components><component objectid="1"/><component objectid="1" transform="1 0 0 0 1 0 0 0 1 60 0 0"/></components>`)}</resources><build><item objectid="2" transform="0 1 0 -1 0 0 0 0 1 0 0 5"/></build>`, "centimeter");
    const r = readMeshFile(as3mf(two), "3mf", { inflate });
    expect(r.map((m) => m.name)).toEqual(["Leg & foot", "Leg & foot"]);
    // 100 × 20 × 10 cm, turned a quarter about z (row vectors: x → y), 5 cm up.
    const b = rawBox(r);
    expect(b.min.map((x) => +x.toFixed(6) + 0)).toEqual([-200, 0, 50]);
    expect(b.max.map((x) => +x.toFixed(6) + 0)).toEqual([0, 1000, 150]);
    expect(size(as3mf(model3mf(`<resources>${objectOf(1, mesh3mf(part))}</resources><build><item objectid="1"/></build>`, "inch")), "3mf")).toEqual([1016, 508, 254]);
  });
  it("a mirrored copy in a 3MF still faces out", () => {
    const r = read(as3mf(model3mf(`<resources>${objectOf(1, mesh3mf(part))}</resources><build><item objectid="1" transform="-1 0 0 0 1 0 0 0 1 0 0 0"/></build>`)), "3mf");
    expect(r.about.volume).toBeCloseTo(8000, 6);
  });
  it("an object in another part of the package (the production extension, as Bambu Studio and Orca write)", () => {
    const model = model3mf(`<resources>${objectOf(1, `<components><component p:path="/3D/Objects/a.model" objectid="7"/></components>`)}</resources><build><item objectid="1"/></build>`, "millimeter", 'xmlns:p="http://schemas.microsoft.com/3dmanufacturing/production/2015/06" requiredextensions="p"');
    expect(size(as3mf(model, [{ name: "3D/Objects/a.model", data: text(model3mf(`<resources>${objectOf(7, mesh3mf(part))}</resources><build/>`)) }]), "3mf")).toEqual([40, 20, 10]);
  });
  it("an OBJ's polygons, hollow ones too, and points counted from the end", () => {
    const l = "v 0 0 0\nv 4 0 0\nv 4 1 0\nv 1 1 0\nv 1 4 0\nv 0 4 0\nf -6 -5 -4 -3 -2 -1\n";
    const r = readMeshBody(text(l), { format: "obj" });
    expect(r.about.area).toBeCloseTo(7, 9);
    expect(facesFound(r).flat).toBe(1);
  });
  it("a part that is inside out is turned round", () => {
    const r = one(part.map(([a, b, c]) => [a, c, b] as Tri));
    expect(r.about.volume).toBeCloseTo(8000, 6);
    expect(flats(r).some((f) => f.fit.normal![2] > 0.999 && f.fit.centroid[2] > 9.9)).toBe(true);
  });
  it("says when it isn't closed", () => {
    const r = one(part.slice(1));
    expect(r.about).toMatchObject({ closed: false, openSides: 3 });
    expect(r.about.volume).toBeUndefined();
  });
});

describe("files that are broken or made to do harm are refused in words", () => {
  const part = box([0, 0, 0], [4, 2, 1]);
  const refuse = (b: Uint8Array, f: MeshFormat, why: RegExp) => { const t = Date.now(); expect(() => read(b, f)).toThrow(why); expect(Date.now() - t).toBeLessThan(5000); };
  it("an STL that counts more triangles than it has, is cut short, or is empty", () => {
    const b = stlBinary(part);
    const huge = b.slice(); new DataView(huge.buffer).setUint32(80, 0xffffffff, true);
    refuse(huge, "stl", /cut short.*4 294 967 295 triangles.*bytes for 12/s);
    refuse(b.slice(0, 200), "stl", /cut short/);
    refuse(new Uint8Array(0), "stl", /empty/);
    refuse(new Uint8Array(20), "stl", /isn't an STL/);
    refuse(stlBinary([]), "stl", /no triangles/);
    refuse(text("solid x\nfacet\nouter loop\nvertex 0 0 0\nvertex 1 0 0\n"), "stl", /inside triangle 1/);
  });
  it("more triangles than are taken, before they are read", () => {
    const n = MESH_LIMITS.triangles + 1, b = new Uint8Array(84 + 50 * n);
    new DataView(b.buffer).setUint32(80, n, true);
    refuse(b, "stl", /500 001 triangles; the most .* 500 000/);
  });
  it("numbers that aren't numbers, or are a kilometre off", () => {
    refuse(stlBinary([[[NaN, 0, 0], [1, 0, 0], [0, 1, 0]]]), "stl", /isn't a number/);
    refuse(stlBinary([[[Infinity, 0, 0], [1, 0, 0], [0, 1, 0]]]), "stl", /isn't a number/);
    refuse(stlBinary([[[1e30, 0, 0], [1, 0, 0], [0, 1, 0]]]), "stl", /from the origin/);
    refuse(text("v 0 0 nan\nv 1 0 0\nv 0 1 0\nf 1 2 3\n"), "obj", /Line 1 has a coordinate that isn't a number/);
  });
  it("an OBJ whose faces name points that aren't there, or have a million corners", () => {
    refuse(text("v 0 0 0\nv 1 0 0\nv 0 1 0\nf 1 2 4\n"), "obj", /Line 4.*isn't there/);
    refuse(text("v 0 0 0\nf 1 0 1\n"), "obj", /isn't there/);
    refuse(text(`v 0 0 0\nv 1 0 0\nv 0 1 0\nf ${"1 2 3 ".repeat(1000)}\n`), "obj", /3 000 corners/);
    refuse(stlBinary(part), "obj", /isn't text/);
  });
  it("a zip bomb: by the size it says, and by the size it hides", () => {
    const bomb = new Uint8Array(300 * 1024 * 1024);
    refuse(zip([{ name: "3D/3dmodel.model", data: bomb }]), "3mf", /unpacks to more than 256 MB/);
    refuse(zip([{ name: "3D/3dmodel.model", data: new Uint8Array(50 * 1024 * 1024), size: 1000 }]), "3mf", /damaged/);
  });
  it("names that lead out of the archive", () => {
    for (const name of ["../../../etc/passwd", "/etc/passwd", "C:\\x", "3D/../../x"]) refuse(zip([{ name, data: text("x") }]), "3mf", /leads out of the archive/);
  });
  it("parts that repeat each other without end", () => {
    const loop = model3mf(`<resources>${objectOf(1, `<components><component objectid="1"/></components>`)}</resources><build><item objectid="1"/></build>`);
    refuse(as3mf(loop), "3mf", /nested too deep/);
    // Each of 20 levels holds the one below ten times: 10^20 copies.
    const tower = Array.from({ length: 20 }, (_, i) => objectOf(i + 2, `<components>${`<component objectid="${i + 1}"/>`.repeat(10)}</components>`)).join("");
    refuse(as3mf(model3mf(`<resources>${objectOf(1, mesh3mf([]))}${tower}</resources><build><item objectid="21"/></build>`)), "3mf", /repeated too often/);
    refuse(as3mf(model3mf(`<resources>${objectOf(1, mesh3mf(box([0, 0, 0], [1, 1, 1], 40)))}${objectOf(2, `<components>${`<component objectid="1"/>`.repeat(30)}</components>`)}</resources><build><item objectid="2"/></build>`)), "3mf", /the most .* 500 000/);
  });
  it("more objects than anything has, and few triangles placed again and again with many points", () => {
    refuse(as3mf(model3mf(`<resources>${Array.from({ length: MESH_LIMITS.parts + 1 }, (_, i) => objectOf(i, "")).join("")}</resources><build/>`)), "3mf", /repeated too often/);
    const heavy = `<mesh><vertices>${'<vertex x="0" y="0" z="0"/>'.repeat(200_000)}</vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>`;
    refuse(as3mf(model3mf(`<resources>${objectOf(1, heavy)}</resources><build>${'<item objectid="1"/>'.repeat(5000)}</build>`)), "3mf", /more than 1 500 000 points/);
  });
  it("XML with a document type (entities that grow), wrong indices, a wrong unit, not a zip, a missing model", () => {
    refuse(as3mf(`<?xml version="1.0"?><!DOCTYPE x [<!ENTITY a "aaaa">]>${model3mf("").slice(39)}`), "3mf", /document type/);
    refuse(as3mf(model3mf(`<resources>${objectOf(1, `<mesh><vertices><vertex x="0" y="0" z="0"/></vertices><triangles><triangle v1="0" v2="1" v3="2"/></triangles></mesh>`)}</resources><build><item objectid="1"/></build>`)), "3mf", /names a point that isn't there/);
    refuse(as3mf(model3mf("", "constructor")), "3mf", /a unit 3MF doesn't have/);
    refuse(as3mf(model3mf("", "millimeter", 'requiredextensions="s" xmlns:s="http://schemas.microsoft.com/3dmanufacturing/slice/2015/07"')), "3mf", /doesn't read .*slice/);
    refuse(as3mf(model3mf(`<resources>${objectOf(1, mesh3mf(part))}</resources><build><item objectid="1" transform="1 0 0"/></build>`)), "3mf", /12 numbers/);
    refuse(text("hello"), "3mf", /isn't a 3MF/);
    refuse(as3mf(model3mf("")).slice(0, -30), "3mf", /damaged|cut short/);
    refuse(zip([{ name: "x", data: text("x") }]), "3mf", /no model part/);
  });
});

/** Turned about x and z and moved off the origin, so nothing lies along an axis. */
const tilt = ([x, y, z]: P3): P3 => { const a = 0.3, b = 0.7, y1 = y * Math.cos(a) - z * Math.sin(a), z1 = y * Math.sin(a) + z * Math.cos(a); return [x * Math.cos(b) - y1 * Math.sin(b) + 31, x * Math.sin(b) + y1 * Math.cos(b) - 12, z1 + 5]; };
const turn = (v: P3): P3 => { const a = tilt(v), o = tilt([0, 0, 0]); return [a[0] - o[0], a[1] - o[1], a[2] - o[2]]; };
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const rounds = (b: ReturnType<typeof one>) => b.meshes.flatMap((m) => m.brep_faces).filter((f) => f.fit.surface === "cylinder");
const flats = (b: ReturnType<typeof one>) => b.meshes.flatMap((m) => m.brep_faces).filter((f) => f.fit.surface === "plane");
/** Degrees between two lines. */
const off = (a: P3, b: P3) => (Math.acos(Math.min(1, Math.abs(dot(a, b)))) * 180) / Math.PI;

describe("drawn parts", () => {
  it("a plate with a hole: six flats and the hole, Ø8, on its axis, however it lies and however the file is written", () => {
    for (const [name, file] of [["float32", stlBinary], ["6 digits", (t: Tri[]) => stlText(t, (x) => String(+x.toPrecision(6)))]] as const) {
      const r = read(file(moved(plateWithHole(40, 6, 4, 48, [3, 2]), tilt)), "stl");
      expect(facesFound(r), name).toEqual({ flat: 6, round: 1, other: 0 });
      const h = rounds(r)[0]!.fit, axis = turn([0, 0, 1]), at = tilt([3, 2, 3]);
      // The points are rounded to the file's step on a part 40 mm from the origin; the fit is as good as they are.
      const step = ROUNDING * 60;
      expect(Math.abs(h.radius! - 4)).toBeLessThan(step);
      expect(off(h.axis!, axis)).toBeLessThan(0.02);
      const d: P3 = [h.axisPoint![0] - at[0], h.axisPoint![1] - at[1], h.axisPoint![2] - at[2]], along = dot(d, axis);
      expect(Math.sqrt(Math.max(0, dot(d, d) - along * along))).toBeLessThan(step);
      expect(h.span![1] - h.span![0]).toBeCloseTo(6, 2);
      expect(h.fit!.triangles).toBeGreaterThan(90);
      for (const f of flats(r)) expect(f.fit.fit!.max).toBeLessThan(2 * step);
      expect([...flats(r), ...rounds(r)].some((f) => f.fit.fit!.rough)).toBe(false);
    }
  });
  it("a hexagon and an octagon stay flat sides; nine sides or more are round", () => {
    expect([6, 8, 9, 12, 200].map((n) => { const f = facesFound(one(plateWithHole(40, 6, 4, n))); return [n, f.flat, f.round]; })).toEqual([[6, 12, 0], [8, 14, 0], [9, 6, 1], [12, 6, 1], [200, 6, 1]]);
  });
  it("a shaft with a land, a chamfer and a fillet: the land and the fillet's flats are found, the rest isn't called round", () => {
    expect(facesFound(one(cylinder(5, 20, 64)))).toEqual({ flat: 2, round: 1, other: 0 });
    expect(facesFound(one(cone(8, 4, 20, 64)))).toEqual({ flat: 2, round: 0, other: 1 });
    expect(facesFound(one(turnedShape([[8, 0], [10, 2], [10, 10], [8, 12]], 64)))).toEqual({ flat: 2, round: 1, other: 1 });
  });
  it("a rounded edge between two flats is a quarter round with its radius", () => {
    // An L-less block: a 20 × 20 square with one corner rounded R5 in 8 steps, 30 long.
    const pts: [number, number][] = [[0, 0], [20, 0], [20, 15], ...Array.from({ length: 7 }, (_, i): [number, number] => { const a = ((i + 1) * Math.PI) / 16; return [15 + 5 * Math.cos(a), 15 + 5 * Math.sin(a)]; }), [15, 20], [0, 20]];
    const t: Tri[] = [];
    pts.forEach((p, i) => { const q = pts[(i + 1) % pts.length]!; t.push([[...p, 0], [...q, 0], [...q, 30]], [[...p, 0], [...q, 30], [...p, 30]]); if (i > 0 && i + 1 < pts.length) t.push([[0, 0, 0], [...q, 0], [...p, 0]], [[0, 0, 30], [...p, 30], [...q, 30]]); });
    const r = one(t);
    expect(facesFound(r)).toEqual({ flat: 6, round: 1, other: 0 });
    expect(rounds(r)[0]!.fit.radius).toBeCloseTo(5, 4);
  });
  it("a ball isn't cut into rounds and flats", () => {
    for (const [n, rows] of [[48, 24], [48, 25], [60, 31], [200, 100]] as const) expect(facesFound(one(ball(10, n, rows))), `${n}`).toEqual({ flat: 0, round: 0, other: 1 });
  }, 30_000);
});

describe("scanned parts (made-up noise)", () => {
  it.each([0.005, 0.02, 0.05])("%s mm of noise: the box's six sides and the shaft, and the noise itself", (sd) => {
    const b = one(moved(noisy(box([0, 0, 0], [40, 30, 20], 40), sd), tilt));
    const big = flats(b).filter((f) => f.fit.area > 300);
    expect(big).toHaveLength(6);
    const normals = ([[1, 0, 0], [0, 1, 0], [0, 0, 1]] as P3[]).map(turn);
    for (const f of big) {
      expect(f.fit.fit!.rough).toBe(true);
      expect(Math.min(...normals.map((n) => off(n, f.fit.normal!)))).toBeLessThan(0.1);
      expect(f.fit.fit!.rms / sd).toBeGreaterThan(0.8);
      expect(f.fit.fit!.rms / sd).toBeLessThan(1.2);
    }
    expect(b.about.noise! / sd).toBeGreaterThan(0.8);
    expect(b.about.noise! / sd).toBeLessThan(1.2);
    const c = one(moved(noisy(turnedShape(Array.from({ length: 41 }, (_, i): [number, number] => [8, i / 2]), 100), sd), tilt));
    const main = rounds(c).reduce((x, y) => (y.fit.area > x.fit.area ? y : x)).fit;
    expect(main.area).toBeGreaterThan(900); // of 1005
    expect(Math.abs(main.radius! - 8)).toBeLessThan(sd / 5);
    expect(off(main.axis!, turn([0, 0, 1]))).toBeLessThan(0.1);
  });
  it("a noisy ball has no flat or round face", () => {
    expect(facesFound(one(noisy(ball(10, 96, 48), 0.02)))).toEqual({ flat: 0, round: 0, other: 1 });
  });
});

describe("the body", () => {
  const r = one(plateWithHole(40, 6, 4, 32));
  it("its faces' triangles are all of them, once, outlines first, and survive the mesh file", () => {
    const faces = r.meshes[0]!.brep_faces;
    expect(faces[0]!.first).toBe(0);
    faces.forEach((f, i) => { if (i) expect(f.first).toBe(faces[i - 1]!.last + 1); });
    expect(faces.at(-1)!.last + 1).toBe(r.about.triangles);
    const again = decodeStepMesh(encodeStepMesh(r, "0123456789abcdef", meshReader({ format: "stl", unit: "mm" })));
    expect(again.reader).toBe("qixi-mesh 3; stl; mm");
    expect(stepFaces(again.result).map((f) => [f.first, f.last, f.rim, f.fit])).toEqual(JSON.parse(JSON.stringify(faces.map((f) => [f.first, f.last, f.rim, f.fit]))));
    expect(Array.from(again.result.meshes[0]!.index.array)).toEqual(Array.from(r.meshes[0]!.index.array));
  });
  it("the same file gives the same faces in the same order", () => {
    const again = one(plateWithHole(40, 6, 4, 32));
    expect(again.meshes[0]!.brep_faces).toEqual(r.meshes[0]!.brep_faces);
  });
  it("points nearer than the file's rounding are one, others aren't", () => {
    const w = weld(Float64Array.from([0, 0, 0, 0.0009, 0, 0, 1, 0, 0, 0, 0, 0.0011, -0.0005, 0, 0]), 0.001);
    expect(Array.from(w.of)).toEqual([0, 0, 1, 2, 0]);
  });
  it("loose triangles, each its own flat: the largest are faces, the rest one", () => {
    const n = MAX_FACES + 500, t = Array.from({ length: n }, (_, i): Tri => { const x = 3 * (i % 200), y = 3 * Math.floor(i / 200), s = i < 500 ? 1 : 2; return [[x, y, i % 7], [x + s, y, (i % 7) + 0.5], [x, y + s, i % 7]]; });
    const b = one(t), faces = b.meshes[0]!.brep_faces;
    expect(faces).toHaveLength(MAX_FACES + 1);
    expect(b.about.triangles).toBe(n);
    const other = faces.at(-1)!;
    expect([other.fit!.surface, other.last - other.first + 1]).toEqual(["other", 500]);
    expect(other.fit!.area).toBeLessThan(500);
  });
  it("two objects stay two meshes", () => {
    expect(meshBody([...readMeshFile(stlBinary(box([0, 0, 0], [1, 1, 1])), "stl"), ...readMeshFile(stlBinary(box([5, 0, 0], [6, 1, 1])), "stl")]).meshes).toHaveLength(2);
  });
});

describe("what a review found (batch 43 rn8)", () => {
  const raw = (t: Tri[], extra: number[] = []) => [{ name: "", position: Float64Array.from([...t.flat(2), ...extra]), index: Uint32Array.from(t.flatMap((_, i) => [3 * i, 3 * i + 1, 3 * i + 2])) }];
  const flip = (t: Tri[]) => t.map(([a, b, c]): Tri => [a, c, b]);
  const plate = plateWithHole(40, 6, 4, 48), pin = moved(cylinder(3, 10, 32), (p) => [p[0] + 60, p[1], p[2]]);
  const faces = (b: ReturnType<typeof meshBody>) => b.meshes.flatMap((m) => m.brep_faces.map((f) => f.fit!));
  const hollows = (b: ReturnType<typeof meshBody>) => faces(b).filter((f) => f.surface === "cylinder").map((f) => f.hollow);
  it("a hole and a shaft are told apart, also when the file is inside out", () => {
    for (const t of [plate, flip(plate)]) expect(hollows(meshBody(raw(t)))).toEqual([true]);
    for (const t of [pin, flip(pin)]) expect(hollows(meshBody(raw(t)))).toEqual([false]);
  });
  it("one part of a file inside out is turned; a hollow inside a part stays a hollow", () => {
    const both = meshBody(raw([...plate, ...pin])).about.volume!;
    const b = meshBody(raw([...plate, ...flip(pin)]));
    expect(b.about.volume).toBeCloseTo(both, 6);
    expect(faces(b).filter((f) => f.normal && f.normal[2] > 0.99).map((f) => +f.centroid[2].toFixed(3)).sort()).toEqual([10, 6]);
    const shell = [...box([0, 0, 0], [10, 10, 10]), ...flip(box([2, 2, 2], [8, 8, 8]))];
    for (const t of [shell, flip(shell)]) expect(meshBody(raw(t)).about.volume).toBeCloseTo(1000 - 216, 6);
  });
  it("inside out with a triangle missing: its top still faces up; an open sheet stays as the file has it", () => {
    const b = meshBody(raw(flip(plate).slice(1)));
    expect(b.about.closed).toBe(false);
    expect(faces(b).find((f) => f.normal && Math.abs(f.normal[2]) > 0.99 && f.centroid[2] > 5)!.normal![2]).toBeCloseTo(1, 6);
    const sheet: Tri[] = [[[0, 0, 0], [0, 10, 0], [10, 0, 0]]];
    expect(faces(meshBody(raw(sheet)))[0]!.normal![2]).toBeCloseTo(-1, 6);
  });
  it("a point no triangle uses, far away, doesn't make the part coarser", () => {
    const b = meshBody(raw(plate, [1e5, 0, 0]));
    expect(b.about).toMatchObject({ dropped: 0, closed: true });
    expect(faces(b).find((f) => f.surface === "cylinder")!.radius).toBeCloseTo(4, 6);
  });
});

/** An upright prism on a convex outline. */
const prism = (o: [number, number][], h: number): Tri[] => o.flatMap(([x, y], i): Tri[] => {
  const [u, v] = o[(i + 1) % o.length]!;
  return [[[x, y, 0], [u, v, 0], [u, v, h]], [[x, y, 0], [u, v, h], [x, y, h]], ...(i > 0 && i < o.length - 1 ? [[[o[0]![0], o[0]![1], h], [x, y, h], [u, v, h]], [[o[0]![0], o[0]![1], 0], [u, v, 0], [x, y, 0]]] as Tri[] : [])];
});
it("a flat between two rounded corners is flat, long or as short as the corners' strips (batch 43 m2 and rm2)", () => {
  const around = (w: number, r: number, n: number) => [[w, 15], [0, 15], [0, 0], [w, 0]].flatMap(([x, y], q) => Array.from({ length: n + 1 }, (_, i): [number, number] => { const a = ((q + i / n) * Math.PI) / 2; return [x! + r * Math.cos(a), y! + r * Math.sin(a)]; }));
  for (const w of [0.7, 1, 2, 3, 6, 60]) for (const n of [4, 6, 8, 16]) {
    const f = one(prism(around(w, 5, n), 10)).meshes[0]!.brep_faces.map((x) => x.fit!);
    expect(f.filter((x) => x.surface === "cylinder").map((x) => +x.radius!.toFixed(3)), `${w} wide, ${n} strips a corner`).toEqual([5, 5, 5, 5]);
    expect(f.filter((x) => x.surface === "plane")).toHaveLength(6);
  }
});
