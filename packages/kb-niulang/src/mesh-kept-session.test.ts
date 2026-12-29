/** What isn't recognised stays triangles (Niulang 0256), through the session: said before it is kept, named on the body after, still there after an edit and in an older format's reading. */
import { mkdtempSync, rmSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, parseFeature, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { stlBinary, type Tri } from "@qixi/step/testing/meshes";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
let dir: string, http: Server, s: Awaited<ReturnType<typeof connectSession<Methods & NiulangSessionMethods>>>, tris: Tri[];
beforeAll(async () => {
  process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
  dir = mkdtempSync(join(tmpdir(), "zhinu-mesh-kept-"));
  http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
  s = await connectSession<Methods & NiulangSessionMethods>(`ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`, ben, WebSocket as never);
  const req = createRequire(createRequire(import.meta.url).resolve("@niulang/engine"));
  const w = await ((await import(req.resolve("manifold-3d/manifold.js"))) as { default: () => Promise<any> }).default();
  w.setup();
  const m = w.Manifold.cube([60, 40, 10]).subtract(w.Manifold.cylinder(30, 4, 4, 64).translate([12, 12, -5])).add(w.Manifold.sphere(5, 24).scale([1.4, 1, 0.6]).translate([40, 20, 10])).getMesh();
  const p = (i: number): Vec3 => [0, 1, 2].map((k) => m.vertProperties[m.numProp * i + k]!) as Vec3;
  tris = Array.from({ length: m.triVerts.length / 3 }, (_, i): Tri => [p(m.triVerts[3 * i]!), p(m.triVerts[3 * i + 1]!), p(m.triVerts[3 * i + 2]!)]);
}, 90_000);
afterAll(() => {
  s?.close(); serverEngine().close(); http?.close();
  delete process.env.ZHINU_FEATURES;
  rmSync(dir, { recursive: true, force: true });
});

it("the share is said before it is kept, to a person and an agent; the body then has a name for those faces, also after an edit", async () => {
  const m = await s.call("niulang.step.import", { file: "Bump.stl", data: Buffer.from(stlBinary(tris)).toString("base64"), unit: "mm" });
  const t = await s.call("niulang.body.exact", { body: m.body, try: true });
  expect(t.ok, t.text).toBe(true);
  const bump = tris.filter((x) => x.reduce((q, p) => q + p[2], 0) / 3 > 10.0005).length;
  expect(t.kept).toMatchObject({ triangles: bump, areas: 1, joins: 0 });
  expect(t.faces).toEqual({ flat: 6, round: 1, cone: 0, ball: 0 }); // the kept ones aren't among them
  expect(t.text).toContain(`${Math.round(100 * t.kept!.share)} % of the surface stays as ${bump} flat triangles, in one area: it isn't recognised`);
  // The shape to look at: the faces the form colours are the bump's, all of them.
  expect(t.keptFaces!.length).toBe(bump);
  for (const k of t.keptFaces!) { const f = t.mesh!.faces[k]!; for (const i of t.mesh!.index.slice(3 * f.first, 3 * f.last + 3)) expect(t.mesh!.position[3 * i + 2]!).toBeGreaterThan(9.999); }
  expect(t.mesh!.faces.length).toBe(7 + bump);
  const tool = NIULANG_TOOLS.find((x) => x.name === "niulang_make_exact")!;
  const said = await tool.run({ body: m.body, try: true } as never, ((method: string, p: object) => s.call(`niulang.${method}` as never, p as never)) as never);
  expect(said).toContain("it isn't recognised");
  expect(said).toMatch(/Kept as triangles: face/);

  const r = await s.call("niulang.body.exact", { body: m.body }), x = r.made!.body.id, f = r.made!.features[0]!;
  expect(f.feature.feature === "imported" && f.feature.madeFrom!.kept).toEqual(t.kept);
  const refs = async () => (await s.call("niulang.item.get", { item: m.item })).bodies.find((b) => b.body.id === x)!.refs;
  const kept = (await refs()).find((q) => q.name === "Kept as triangles")!;
  expect(kept.lost).toBeFalsy();
  expect(kept.faces.length).toBeGreaterThan(0.9 * bump); // two in one plane are one face
  expect(kept.faces.length).toBeLessThanOrEqual(bump);
  for (const q of kept.faces) expect(q.centroid[2]).toBeGreaterThan(10);
  expect(f.refs).toContain(kept.id); // so the import lights them
  // A pocket elsewhere: they are still theirs.
  const { id: _i, ...rect } = rectangleSketch({ id: "x", width: 6, height: 6, at: [22, 30], plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] } });
  const v = r.made!.tree.result!.volume!, cut = await s.call("niulang.feature.add", { item: m.item, body: x, feature: { feature: "pocket", sketch: rect, length: 2 } as never });
  expect(cut.tree.result?.volume).toBeCloseTo(v - 72, 2);
  const after = (await refs()).find((q) => q.id === kept.id)!;
  expect(after.lost).toBeFalsy();
  expect(after.faces.length).toBe(kept.faces.length);
  // Undone, the pocket and then the exact body with its name are gone, the mesh is not.
  await s.call("niulang.undo", {} as never);
  await s.call("niulang.undo", {} as never);
  const left = (await s.call("niulang.item.get", { item: m.item })).bodies;
  expect(left.map((b) => b.body.id)).toEqual([m.body]);
  expect(left[0]!.refs.map((q) => q.id)).not.toContain(kept.id);
  // Read as it was written before there was such a thing.
  const { kept: _k, ...madeFrom } = (f.feature as { madeFrom: { kept?: unknown } }).madeFrom;
  expect(parseFeature({ ...f.feature, schemaVersion: 21, madeFrom })).toMatchObject({ schemaVersion: 22 });
}, 120_000);
