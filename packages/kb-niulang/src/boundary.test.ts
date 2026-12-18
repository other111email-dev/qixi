/**
 * Batch 22 item K through the session's commands (Niulang D0203–D0205): a boundary surface starting a part and its
 * style edited; a fill tangent (G1) to a dome by the surface's title; a sheet trimmed by the body's own solid (inside,
 * then outside by an edit) and by another body's solid, which follows when that body changes; refusals in words; the
 * format read from v9; the agent tool's words.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, parseFeature, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const xy = (z: number) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const xz = { origin: [0, 0, 0] as Vec3, normal: [0, -1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };
type P = [number, number];
const loop = (title: string, z: number, pts: P[]) => ({ title, plane: xy(z), elements: pts.map((p, i) => ({ id: `l${i + 1}`, type: "line" as const, from: p, to: pts[(i + 1) % pts.length]! })) });
const square = (title: string, z: number, a: number, b: number) => loop(title, z, [[a, a], [b, a], [b, b], [a, b]]);
const surfaceArea = (r: { tree: { result?: { surfaces?: { feature: string; area: number }[] } } }, id: string) => r.tree.result?.surfaces?.find((x) => x.feature === id)?.area;

describe("batch 22 item K: boundary surfaces, G1 fills, trims by a solid through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-bnd-"));
    for (const [p, t] of Object.entries(newKbFiles("Boundary test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("a boundary surface starts a part from a sketch of four lines; its style edited; refusals", async () => {
    const b = await join_(url, ben);
    const a = await b.call("niulang.feature.add", { item: "patch", feature: { feature: "boundary", title: "Patch", curves: [{ sketch: loop("Quad", 0, [[0, 0], [20, 0], [20, 10], [0, 10]]) }] } });
    expect(a.features.map((f) => f.status.status)).toEqual(["ok"]);
    const id = a.features[0]!.feature.id;
    expect(surfaceArea(a, id)).toBeCloseTo(200, 6);
    expect(a.text).toMatch(/coons, between sketch/);
    const e = await b.call("niulang.feature.edit", { feature: "Patch", set: { style: "stretched" } });
    expect(e.features[0]!.feature).toMatchObject({ feature: "boundary", style: "stretched" });
    await expect(b.call("niulang.feature.add", { item: "patch", feature: { feature: "boundary", curves: [{ sketch: loop("Q2", 0, [[0, 0], [5, 0], [5, 5]]) }], style: "wavy" as never } })).rejects.toThrow(/coons, stretched or curved/);
    await expect(b.call("niulang.feature.add", { item: "patch", feature: { feature: "boundary", curves: [{ surface: "Patch", continuity: "G1" }] } })).rejects.toThrow(/continuity \(G1\) is for a fill's edges/);
    b.close();
  }, 180_000);

  it("a fill tangent (G1) to a dome by the surface's title rises above the flat lid", async () => {
    const b = await join_(url, ben);
    const h = 10 * Math.sin(Math.PI / 3);
    await b.call("niulang.feature.add", { item: "dome", feature: { feature: "surface-revolve", title: "Dome", sketch: { title: "Arc", plane: xz, elements: [{ id: "a", type: "arc", from: [10, 0], to: [5, h], center: [0, 0], ccw: true }] }, axis: { sketchAxis: "v" }, angle: 360 } });
    const top = await b.call("niulang.feature.add", { item: "dome", feature: { feature: "fill", title: "Top", edges: [{ surface: "Dome", near: [0, 0, h], continuity: "G1" }] } });
    expect(top.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    expect(top.text).toMatch(/tangent, G1/);
    const topId = top.features[1]!.feature.id;
    // The flat disc is π·5² = 78.54; tangent to the sphere it is the cap, 84.76 (FreeCAD's Filling: 84.7603).
    expect(surfaceArea(top, topId)).toBeCloseTo(84.7603, 3);
    b.close();
  }, 180_000);

  it("a sheet trimmed by the body's own solid: inside, then outside by an edit; by another body's solid, which follows it", async () => {
    const b = await join_(url, ben);
    const blk = await b.call("niulang.feature.add", { item: "kit", feature: { feature: "pad", title: "Block", sketch: square("Base", 0, 0, 20), length: 10 } });
    const body = blk.body.id;
    await b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "fill", title: "Sheet", edges: [{ sketch: square("S", 5, -10, 30) }] } });
    const t = await b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "trim", title: "Cut", surface: "Sheet", byBody: body, keep: "inside" } });
    expect(t.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok"]);
    const sheet = t.features[1]!.feature.id;
    expect(surfaceArea(t, sheet)).toBeCloseTo(400, 6);
    expect(t.text).toMatch(/by the solid of body .*the part inside it kept/);
    const out = await b.call("niulang.feature.edit", { feature: "Cut", set: { keep: "outside" } });
    expect(surfaceArea(out, sheet)).toBeCloseTo(1200, 6);
    // Another body of the same part: a sheet in its own body, trimmed by the block's solid.
    const other = await b.call("niulang.feature.add", { item: "kit", newBody: true, feature: { feature: "fill", title: "Loose sheet", edges: [{ sketch: square("S2", 5, -10, 30) }] } });
    const ob = other.body.id;
    expect(ob).not.toBe(body);
    const t2 = await b.call("niulang.feature.add", { item: "kit", body: ob, feature: { feature: "trim", title: "Cut 2", surface: "Loose sheet", byBody: body, at: [10, 10, 5] } });
    expect(surfaceArea(t2, other.features[0]!.feature.id)).toBeCloseTo(400, 6);
    // The block made lower (3 mm): the sheet at z = 5 no longer crosses it, and the trim in the other body says so.
    await b.call("niulang.feature.edit", { feature: "Block", set: { length: 3 } });
    const after = await b.call("niulang.body.get", { body: ob });
    expect(after.features.at(-1)!.status).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't cross/) });
    // Refusals.
    await expect(b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "trim", surface: "Sheet", byBody: "nope", keep: "inside" } })).rejects.toThrow(/no body "nope"/);
    await expect(b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "trim", surface: "Sheet", byBody: body } })).rejects.toThrow(/keep inside \/ outside/);
    await expect(b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "trim", surface: "Sheet", by: "Sheet", keep: "inside", at: [0, 0, 5] } })).rejects.toThrow(/keep inside \/ outside is for a trim by a body/);
    // Review b22: switching a trim by a solid to a trim by a surface drops keep (it is the solid's), not refuses.
    await b.call("niulang.feature.add", { item: "kit", body, feature: { feature: "fill", title: "Lid", edges: [{ sketch: square("S3", 5, -10, 30) }] } });
    await b.call("niulang.feature.edit", { feature: "Cut", set: { by: "Lid", at: [10, 10, 0] } });
    const cut = (await b.call("niulang.body.get", { body })).features.find((f) => f.feature.title === "Cut")!.feature as Record<string, unknown>;
    expect(cut).toMatchObject({ by: expect.any(String), at: [10, 10, 0] });
    expect(cut.keep).toBeUndefined();
    expect(cut.byBody).toBeUndefined();
    b.close();
  }, 240_000);

  it("format v10+ reads v9 features as they are; the agent tool says how to make boundary surfaces, G1 fills and trims by a body", () => {
    const v9 = { id: "f", kind: "feature", schemaVersion: 9, feature: "trim", title: "Trim", body: "b", surface: "s", by: "t", at: [0, 0, 0] };
    expect(FEATURE_SCHEMA_VERSION).toBeGreaterThanOrEqual(10);
    expect(parseFeature(v9)).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, by: "t", at: [0, 0, 0], remove: false });
    const add = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    for (const w of ["'boundary'", "'coons'", "continuity", "'G1'", "byBody", "'inside'"]) expect(add.description).toContain(w);
  });
});
