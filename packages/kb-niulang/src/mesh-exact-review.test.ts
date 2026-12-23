/** Shapes of the reviewer's own (Niulang 0248): made right, or refused; the distance and the words honest. */
import { appendFileSync } from "node:fs";
import { createRequire } from "node:module";
import type { Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { readMeshSource } from "@zhinu/server/mesh-source";
import { stlBinary, type Tri, turnedShape } from "@qixi/step/testing/meshes";
import { afterAll, expect, it } from "vitest";
import { type ExactResult, exactWords, makeExact } from "./mesh-exact.ts";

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
async function run(name: string, tris: Tri[]): Promise<ExactResult | string> {
  const t0 = Date.now();
  const r = await makeExact(readMeshSource(stlBinary(tris), { format: "stl", unit: "mm" }) as never, e, { by: "test" }).catch((x: Error) => x.message);
  const n = `${name} [${tris.length} triangles, ${Date.now() - t0} ms]: `;
  log(typeof r === "string" ? `${n}REFUSED ${r}` : `${n}made ${JSON.stringify(r.faces)} max ${r.max.toPrecision(3)} points ${r.points.toPrecision(2)} coarse ${r.coarse.toPrecision(2)} within ${r.within.toPrecision(2)} dV against mesh ${((r.volume - r.meshVolume) / r.meshVolume).toPrecision(2)} | ${exactWords(r)}`);
  return r;
}
const made = async (name: string, tris: Tri[]): Promise<ExactResult> => { const r = await run(name, tris); if (typeof r === "string") throw new Error(`${name}: ${r}`); return r; };
const radii = (r: ExactResult) => [...r.step.matchAll(/CYLINDRICAL_SURFACE\('',#\d+,([^)]*)\)/g)].map((m) => +Number(m[1]).toFixed(3)).sort((a, b) => a - b);

it("a round with few flat sides is made, and said plainly: it may be a bar with that many", async () => {
  const { Manifold: M } = await manifold();
  for (const n of [12, 16, 24]) {
    const r = await made(`${n} sides`, soup(M.cylinder(100, 10, 10, n)));
    expect(r.faces.round).toBe(1);
    expect(exactWords(r)).toContain(`only ${n} flat sides a turn. If they are meant to be flat, don't keep this`);
  }
  expect((await made("64 sides", soup(M.cylinder(100, 10, 10, 64)))).careful).toBeUndefined();
  expect((await made("ball", turnedShape(Array.from({ length: 25 }, (_, i): [number, number] => [i === 0 || i === 24 ? 0 : 10 * Math.sin((i * Math.PI) / 24), -10 * Math.cos((i * Math.PI) / 24)]), 48))).careful).toBeUndefined();
}, 240_000);
it("small things beside large ones are there: a 0.3 mm step, a 0.05 mm pocket, two rounds 0.02 mm apart, a flat as short as its corners' strips", async () => {
  const { Manifold: M } = await manifold(), plate = M.cube([200, 200, 10]);
  const step = await made("step", soup(plate.add(M.cube([80, 200, 1]).translate([0, 0, 9.3]))));
  expect(step.faces.flat).toBe(8);
  expect(step.volume).toBeCloseTo(400_000 + 80 * 200 * 0.3, 1);
  const pocket = await made("pocket", soup(plate.subtract(M.cube([20, 20, 1]).translate([90, 90, 9.95]))));
  expect(pocket.faces.flat).toBe(11);
  expect(pocket.within).toBeLessThan(0.01); // all flat: nothing of the mesh's coarseness to allow for
  expect(radii(await made("two rounds", soup(M.cylinder(20, 10, 10, 64).add(M.cylinder(20, 10.02, 10.02, 64).translate([0, 0, 20])))))).toEqual([10, 10.02]);
  const c = (x: number, y: number) => M.cylinder(10, 5, 5, 32).translate([x, y, 0]);
  const short = await made("short flats", soup(M.hull([c(0, 0), c(2, 0), c(0, 15), c(2, 15)])));
  expect(short.faces).toEqual({ flat: 6, round: 4, cone: 0, ball: 0 });
  expect(radii(short)).toEqual([5, 5, 5, 5]);
}, 240_000);
it("a round grazing another: the engine's volume is said to be a little off; two that only just touch, a ring and a thread are refused", async () => {
  const w = await manifold(), M = w.Manifold, across = (x: number) => M.cylinder(60, 4, 4, 64).translate([0, 0, -30]).rotate([90, 0, 0]).translate([x, 0, 20]);
  expect(exactWords(await made("grazing", soup(M.cylinder(40, 12, 12, 96).subtract(across(9)))))).toMatch(/mass, can be about 0\.02 % off/);
  for (const [n, s] of [["inside, touching", M.cylinder(10, 10, 10, 64).add(M.cylinder(20, 6, 6, 64).translate([4, 0, 0]))], ["ring", M.revolve(w.CrossSection.circle(4, 32).translate([12, 0]), 64)], ["thread", M.extrude(w.CrossSection.circle(5, 40).translate([0.4, 0]), 20, 200, 360 * 12)]] as [string, any][])
    expect(typeof (await run(n, soup(s))), n).toBe("string");
}, 240_000);
it("holds", async () => {
  const { monitorEventLoopDelay } = await import("node:perf_hooks");
  const { box } = await import("@qixi/step/testing/meshes");
  const w = await manifold();
  for (const [name, tris] of [["box in 180k", box([0, 0, 0], [100, 100, 100], 122)], ["plate of 200 holes", soup((() => { const h: any[] = []; for (let i = 0; i < 200; i++) h.push(w.Manifold.cylinder(20, 3, 3, 64).translate([10 + 10 * (i % 20), 10 + 10 * Math.floor(i / 20), -5])); return w.Manifold.cube([220, 120, 10]).subtract(w.Manifold.union(h)); })())]] as [string, Tri[]][]) {
    const b = readMeshSource(stlBinary(tris), { format: "stl", unit: "mm" });
    const m = monitorEventLoopDelay({ resolution: 5 });
    m.enable();
    const t0 = Date.now(), r = await makeExact(b as never, e, { by: "test" }).catch((x: Error) => x.message);
    m.disable();
    log(`HOLD ${name} ${tris.length}: main thread held at most ${(m.max / 1e6).toFixed(0)} ms, ${Date.now() - t0} ms in all, ${typeof r === "string" ? r : exactWords(r)}`);
    if (typeof r !== "string") { const t1 = performance.now(), n = JSON.stringify(r.mesh).length; log(`  its drawing: ${r.mesh.index.length / 3} triangles, ${(n / 1e6).toFixed(1)} MB as JSON in ${(performance.now() - t1).toFixed(0)} ms`); }
  }
}, 900_000);
