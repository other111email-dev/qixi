/**
 * Batch 21 item F through the session's commands (Niulang D0179–D0181): a can made of surfaces with
 * `niulang.feature.add` (an open sketch revolved as a surface, both ends filled from its open edges by title, knitted),
 * the open surfaces said in the body's words before the knit, a surface edited and the rest following, refs named,
 * the format read from v7, and the agent tool's words.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, parseBodyTree, parseFeature, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
/** The plane y = 0, u = x, v = z. */
const xz = { origin: [0, 0, 0] as Vec3, normal: [0, -1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };

describe("batch 21 item F: surfaces through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-surf-"));
    for (const [p, t] of Object.entries(newKbFiles("Surfaces test"))) {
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

  it("a can: a revolved surface starts a part, two fills by the surface's title, knitted into a solid; edited taller", async () => {
    const b = await join_(url, ben);
    const side = await b.call("niulang.feature.add", { item: "can", itemTitle: "Can", feature: { feature: "surface-revolve", title: "Side", sketch: { title: "Generator", plane: xz, elements: [{ id: "l", type: "line", from: [10, 0], to: [10, 30] }] }, axis: { sketchAxis: "v" }, angle: 360 } });
    expect(side.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(side.tree.result?.surfaces).toEqual([{ feature: side.features[0]!.feature.id, faces: 1, area: expect.closeTo(2 * Math.PI * 300, 3) }]);
    expect(side.text).toMatch(/Open surfaces \(not knitted into the solid yet\): Side/);
    await b.call("niulang.feature.add", { item: "can", feature: { feature: "fill", title: "Bottom", edges: [{ surface: "Side", near: [0, 0, 0] }] } });
    await b.call("niulang.feature.add", { item: "can", feature: { feature: "fill", title: "Top", edges: [{ surface: "Side", near: [0, 0, 30] }] } });
    const can = await b.call("niulang.feature.add", { item: "can", feature: { feature: "knit", title: "Can", surfaces: ["Side", "Bottom", "Top"] } });
    expect(can.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(can.tree.result?.volume).toBeCloseTo(Math.PI * 100 * 30, 3);
    expect(can.tree.result?.surfaces).toBeUndefined();
    expect(can.text).toMatch(/knit\) .*into a solid, joined to the body/);
    // Named faces: the side by its sketch element, the fills' faces.
    const refs = await b.call("niulang.body.get", { body: can.body.id });
    expect(refs.features.flatMap((f) => f.refs)).toEqual(expect.arrayContaining([`ref-${side.features[0]!.feature.id}-side-l`, "ref-can-fill-1-face", "ref-can-fill-2-face"]));
    // The generator line edited: 40 mm tall. The top is filled near z = 30, still nearest the top loop.
    const sk = side.features[0]!.feature as { sketch: string };
    const taller = await b.call("niulang.feature.edit", { feature: "Side", set: { sketch: { title: "Generator", plane: xz, elements: [{ id: "l", type: "line", from: [10, 0], to: [10, 40] }] } } });
    expect(taller.tree.result?.volume).toBeCloseTo(Math.PI * 100 * 40, 3);
    expect(typeof sk.sketch).toBe("string");
    b.close();
  }, 180_000);

  it("refuses in words: a trim of something that isn't a surface; a knit that doesn't close fails and says so", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "blk", feature: { feature: "pad", title: "Block", sketch: { title: "Sq", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "line", from: [0, 0], to: [10, 0] }, { id: "b", type: "line", from: [10, 0], to: [10, 10] }, { id: "c", type: "line", from: [10, 10], to: [0, 10] }, { id: "d", type: "line", from: [0, 10], to: [0, 0] }] }, length: 5 } });
    await expect(b.call("niulang.feature.add", { item: "blk", feature: { feature: "knit", surfaces: ["Block"] } })).rejects.toThrow(/Block is a pad, not a surface/);
    await b.call("niulang.feature.add", { item: "blk", feature: { feature: "surface-extrude", title: "Wall", sketch: { title: "Line", plane: { origin: [0, 0, 5], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "l", type: "line", from: [0, 0], to: [10, 0] }] }, length: 10 } });
    const k = await b.call("niulang.feature.add", { item: "blk", feature: { feature: "knit", surfaces: ["Wall"] } });
    expect(k.features.at(-1)!.status).toMatchObject({ status: "failed", error: expect.stringMatching(/don't close: 4 open edges/) });
    expect(k.tree.result?.failedEdges?.lines.length).toBe(4);
    b.close();
  }, 180_000);

  it("format v8 reads v7 features and trees as they are; the agent tool says how to make surfaces", () => {
    const v7 = { id: "f", kind: "feature", schemaVersion: 7, feature: "pad", title: "Pad", body: "b", sketch: "s", length: 5 };
    expect(FEATURE_SCHEMA_VERSION).toBe(22); // v21 (batch 44 n4): frames, 0254; v20 (batch 44 n3): snap fits, 0252; v19 (batch 43 m2): made exact from a mesh, 0248; v18 (batch 43 m1b): more on meshes, 0249; v17 (batch 43 m1): meshes, 0247; v16 (batch 43 n10): 0241; v15 (batch 43 n4): tolerances; v14 (batch 43 n9): 0240; v13 (batch 28 e13): colours
    expect(parseFeature(v7).schemaVersion).toBe(FEATURE_SCHEMA_VERSION);
    for (const v of [5, 6, 7, 8, 9, 10]) expect(parseBodyTree({ id: "tree-b", kind: "body-tree", schemaVersion: v, body: "b", features: ["f"] }).schemaVersion).toBe(FEATURE_SCHEMA_VERSION);
    const add = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    for (const w of ["surface-extrude", "surface-revolve", "'fill'", "'ruled'", "'trim'", "'knit'", "near"]) expect(add.description).toContain(w);
  });
});
