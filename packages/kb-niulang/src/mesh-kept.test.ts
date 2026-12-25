/**
 * Areas that aren't recognised stay as flat triangles (Niulang 0256): still one closed, valid solid, its volume the mesh's,
 * and what was kept said honestly. Shapes: a free bump on flats, one across a round, rims that run smoothly into rounds.
 */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { readMeshSource } from "@zhinu/server/mesh-source";
import { moved, stlBinary, type Tri, turnedShape } from "@qixi/step/testing/meshes";
import { afterAll, expect, it } from "vitest";
import { CantMakeExact, type ExactResult, keptWords, makeExact } from "./mesh-exact.ts";

const e = serverEngine();
afterAll(() => e.close());
const log = (l: string) => { if (process.env.M2_LOG) appendFileSync(process.env.M2_LOG, l + "\n"); };
async function manifold() {
  const req = createRequire(createRequire(import.meta.url).resolve("@niulang/engine"));
  const w = await ((await import(req.resolve("manifold-3d/manifold.js"))) as { default: () => Promise<any> }).default();
  w.setup();
  return w;
}
const soup = (s: any): Tri[] => {
  const m = s.getMesh(), p = (i: number): Vec3 => [0, 1, 2].map((k) => m.vertProperties[m.numProp * i + k]!) as Vec3, out: Tri[] = [];
  for (let i = 0; i < m.triVerts.length; i += 3) out.push([p(m.triVerts[i]!), p(m.triVerts[i + 1]!), p(m.triVerts[i + 2]!)]);
  return out;
};
const ASKEW = ([x, y, z]: Vec3): Vec3 => { const c = Math.cos(0.7), s = Math.sin(0.7), [a, b] = [x * c - y * s, x * s + y * c]; return [a + 31.7, b * c - z * s - 12.9, b * s + z * c + 5.3]; };
const make = (tris: Tri[]) => makeExact(readMeshSource(stlBinary(tris), { format: "stl", unit: "mm" }) as never, e, { by: "test" });
/** `merged`: how many kept triangles the engine makes one face with a neighbour in the same plane. */
async function made(name: string, tris: Tri[], merged = 0): Promise<ExactResult> {
  const t0 = Date.now();
  const r = await make(tris).catch((x: Error) => x);
  log(`${name} [${tris.length} triangles, ${Date.now() - t0} ms]: ${r instanceof Error ? r.message : `${JSON.stringify(r.faces)} ${JSON.stringify(r.kept)} max ${r.max.toPrecision(2)} coarse ${r.coarse.toPrecision(2)} within ${r.within.toPrecision(2)} dV ${((r.volume - r.meshVolume) / r.meshVolume).toPrecision(2)}`}`);
  if (r instanceof Error) throw r;
  // One face of the STEP for each thing counted, and the names in the file say the same.
  const named = (n: string) => r.step.split(`ADVANCED_FACE('${n}'`).length - 1;
  expect(named("kept from the mesh")).toBe(r.kept?.triangles ?? 0);
  expect(named("joins a kept triangle")).toBe(r.kept?.joins ?? 0);
  expect(r.keptFaces?.length ?? 0).toBe((r.kept?.triangles ?? 0) - merged); // each found again on the shape shown
  expect(named("")).toBe(r.faces.flat + r.faces.round + r.faces.cone + r.faces.ball);
  return r;
}
const areaOf = (ts: Tri[]) => ts.reduce((s, [a, b, c]) => { const u = b.map((x, k) => x - a[k]!), v = c.map((x, k) => x - a[k]!); return s + Math.hypot(u[1]! * v[2]! - u[2]! * v[1]!, u[2]! * v[0]! - u[0]! * v[2]!, u[0]! * v[1]! - u[1]! * v[0]!) / 2; }, 0);

/** An egg-shaped bump: none of the four kinds. */
const egg = (w: any, r: number, n = 24) => w.Manifold.sphere(r, n).scale([1.4, 1, 0.6]);
const plate = (w: any) => w.Manifold.cube([60, 40, 10]).subtract(w.Manifold.cylinder(30, 4, 4, 64).translate([12, 12, -5]));

it("a bump on a plate: kept as its own triangles, all else as without it, the volume the mesh's", async () => {
  const w = await manifold(), part = soup(plate(w).add(egg(w, 5).translate([40, 20, 10])));
  for (const askew of [false, true]) {
    const r = await made(`bump${askew ? " askew" : ""}`, askew ? moved(part, ASKEW) : part);
    expect(r.faces).toEqual({ flat: 6, round: 1, cone: 0, ball: 0 });
    // The share by hand: every triangle whose middle is above the plate's top.
    const bump = part.filter((t) => t.reduce((s, p) => s + p[2], 0) / 3 > 10.0005);
    expect(r.kept).toMatchObject({ areas: 1, joins: 0, triangles: bump.length });
    expect(r.kept!.beside).toBeUndefined();
    expect(r.kept!.share).toBeCloseTo(areaOf(bump) / areaOf(part), 5);
    // The mesh, but for its 64-sided hole made round.
    const hole = 10 * (Math.PI * 16 - 32 * 16 * Math.sin(Math.PI / 32));
    expect(r.volume).toBeCloseTo(r.meshVolume - hole, 1);
    expect(keptWords(r.kept)).toMatch(new RegExp(`stays as ${bump.length} flat triangles, in one area: it isn't recognised\\.`));
  }
}, 120_000);

it("a bump across a round shaft: its triangles run into the round, which stays one round face", async () => {
  const w = await manifold(), shaft = w.Manifold.cylinder(40, 10, 10, 64);
  for (const [name, s] of [["bump on a shaft", shaft.add(egg(w, 4).rotate([0, 90, 0]).translate([10, 0, 20]))], ["dent in a shaft", shaft.subtract(egg(w, 4).rotate([0, 90, 0]).translate([10.5, 0, 20]))]] as [string, any][]) {
    const r = await made(name, soup(s));
    expect(r.faces).toEqual({ flat: 2, round: 1, cone: 0, ball: 0 });
    expect(r.kept!.beside).toBeUndefined();
    expect(Math.abs(r.volume - r.meshVolume) / r.meshVolume).toBeLessThan(2 * (1 - Math.sin(Math.PI / 32) / (Math.PI / 32))); // what 64 flat sides leave out of a round, and as much again for the bump's
  }
}, 120_000);

it("a triangle with no height among the kept ones, as programs write where one side meets two: made all the same", async () => {
  const w = await manifold(), part = soup(plate(w).add(egg(w, 5).translate([40, 20, 10])));
  // A side of the bump, halved on one of its two triangles only; the gap filled by a triangle of three points in a line.
  const key = (p: Vec3) => p.join(), i = part.findIndex((t) => t.every((p) => p[2] > 11)), [a, b, c] = part[i]!, m = a.map((x, k) => Math.fround((x + b[k]!) / 2)) as Vec3;
  expect(part.some((t) => t.some((p, k) => key(p) === key(b) && key(t[(k + 1) % 3]!) === key(a)))).toBe(true);
  const with0 = [...part.slice(0, i), ...part.slice(i + 1), [a, m, c], [m, b, c], [a, b, m]] as Tri[];
  const plain = await made("bump, as it was", part), r = await made("bump with a triangle of no height", with0, 2); // the halves of the two triangles beside it lie in one plane
  expect(r.faces).toEqual(plain.faces);
  expect(r.kept!.triangles).toBe(plain.kept!.triangles + 2);
  expect(r.volume).toBeCloseTo(plain.volume, 3);
}, 120_000);

const rim = (r: number, R: number, h: number, n: number, out: boolean): [number, number][] => Array.from({ length: n + 1 }, (_, i): [number, number] => { const a = (i * Math.PI) / 2 / n; return out ? [r - R + R * Math.cos(a), h - R + R * Math.sin(a)] : [r + R - R * Math.cos(a), h - R + R * Math.sin(a)]; });
it("rims that run smoothly into rounds, outside and in a bore: the rounds stay exact, thin faces join them", async () => {
  const w = await manifold();
  const outside = turnedShape([[10, 0], ...rim(10, 1.5, 20, 6, true), [0, 20]], 64);
  // A bore of 5 with a rounded mouth: what is taken away is wider at the top.
  const mouth = [...rim(5, 1.5, 20, 6, false)], tool = w.Manifold.revolve(new w.CrossSection([[[0, -1], [5, -1], ...mouth, [6.5, 21], [0, 21]]]), 64);
  const bore = soup(w.Manifold.cube([30, 30, 20], false).translate([-15, -15, 0]).subtract(tool));
  for (const [name, t, faces] of [["rounded shaft", outside, { flat: 2, round: 1 }], ["rounded bore", bore, { flat: 6, round: 1 }]] as [string, Tri[], object][]) for (const askew of [false, true]) {
    const r = await made(`${name}${askew ? " askew" : ""}`, askew ? moved(t, ASKEW) : t);
    expect(r.faces).toMatchObject(faces);
    expect(r.kept!.joins).toBeGreaterThan(0);
    expect(r.kept!.areas).toBe(1);
    expect(Math.abs(r.volume - r.meshVolume) / r.meshVolume).toBeLessThan(2 * (1 - Math.sin(Math.PI / 32) / (Math.PI / 32)));
  }
}, 120_000);

it("mostly unrecognised: refused, with the share and where; nothing unrecognised: as before, with nothing said of it", async () => {
  const w = await manifold(), x = await make(soup(egg(w, 10).add(w.Manifold.cube([6, 6, 6], true).translate([0, 0, -5])))).catch((q: Error) => q);
  expect(x).toBeInstanceOf(CantMakeExact);
  expect((x as Error).message).toMatch(/% of the surface\): over 50 % would stay the mesh's triangles/);
  expect((x as CantMakeExact).areas!.share).toBeGreaterThan(0.5);
  const r = await made("plate", soup(plate(w)));
  expect(r.kept).toBeUndefined();
  expect(keptWords(r.kept)).toBe("");
}, 120_000);
