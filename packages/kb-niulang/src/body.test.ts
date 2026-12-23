/**
 * Bodies with history through the session (Niulang D0031–D0034; one command API, Zhinü D0004): Ben builds
 * the bracket of batch 12 item 9's "Done" feature by feature, edits the first pad and the fillet's
 * references hold; rollback, suppress, reorder (refused when it breaks a dependency), delete (refused, then
 * with its dependents), a failed fillet keeping the last good shape; an agent's changes as proposals Ben
 * keeps or drops. The numbers equal the engine suite's (which FreeCAD checks: build.test.ts).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readStep as readOcct, stepFaces } from "@qixi/step";
import { type BodyAnswer, decodeMesh, FEATURE_SCHEMA_VERSION, type NiulangSessionMethods } from "@niulang/core";
import { BRACKET_SKETCHES, bracketSteps, CORNERS, serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { main } from "./cli.ts";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";
import { readNodeMap as readNodes, writeNodeMap } from "./view-store.ts";
// A view file's nodes, loosely typed for the assertions (as JSON.parse gave them before e18).
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const readNodeMap = (root: string, rel: string) => readNodes(root, rel) as Record<string, any>;
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const draft = (id: keyof typeof BRACKET_SKETCHES) => { const { id: _i, kind: _k, schemaVersion: _v, ...s } = BRACKET_SKETCHES[id]!; return s; };
const status = (a: BodyAnswer) => a.features.map((f) => `${f.feature.title}:${f.status.status}`);

describe("a body with history in the session", () => {
  let dir: string;
  let url: string;
  let http: Server;
  let expected: number;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-body-"));
    for (const [p, t] of Object.entries(newKbFiles("Body test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
    const r = await serverEngine().call("build", { steps: bracketSteps() });
    expected = r.props!.volume;
    await serverEngine().call("release", { shapes: [r.shape!] });
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("Ben builds the bracket: pad, pad (fused), pocket through all, fillet four edges, chamfer the hole", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "bracket", itemTitle: "Bracket", feature: { feature: "pad", title: "Plate", sketch: draft("base"), length: 6 } });
    await b.call("niulang.feature.add", { item: "bracket", feature: { feature: "pad", title: "Boss", sketch: draft("boss"), length: 10 } });
    await b.call("niulang.feature.add", { item: "bracket", feature: { feature: "pocket", title: "Mounting hole", sketch: draft("hole"), type: "through-all" } });
    await b.call("niulang.feature.add", { item: "bracket", feature: { feature: "fillet", title: "Corners", radius: 3, edges: CORNERS.map(([x, y]) => ({ between: [`ref-bracket-pad-1-side-${x}`, `ref-bracket-pad-1-side-${y}`] as [string, string] })) } });
    const a = await b.call("niulang.feature.add", { item: "bracket", feature: { feature: "chamfer", title: "Hole chamfer", size: 1, edges: [{ between: ["ref-bracket-pocket-1-side-c", "ref-bracket-pad-2-end"] }] } });
    expect(status(a)).toEqual(["Plate:ok", "Boss:ok", "Mounting hole:ok", "Corners:ok", "Hole chamfer:ok"]);
    expect(a.tree.result?.volume).toBeCloseTo(expected, 6);
    expect(a.tree.result?.unnamed).toBe(0);
    expect(a.body.id).toBe("bracket-body");
    expect(a.features.find((f) => f.feature.title === "Corners")!.uses).toEqual([{ feature: "bracket-pad-1", refs: CORNERS.flatMap(([x, y]) => [`ref-bracket-pad-1-side-${x}`, `ref-bracket-pad-1-side-${y}`]).filter((v, i, s) => s.indexOf(v) === i) }]);
    expect(a.features.find((f) => f.feature.title === "Mounting hole")!.usedBy.map((u) => u.feature)).toEqual(["bracket-chamfer-1"]);
    expect(a.text).toMatch(/^Body bracket-body \(brep, history on\), 5 features/);
    // What 3D shows: the body's STEP, with a ref per face (fillet faces included), all Ben's.
    const view = await b.call("niulang.item.get", { item: "bracket" });
    expect(view.bodies).toHaveLength(1);
    expect(view.bodies[0]!.refs.filter((r) => !r.lost)).toHaveLength(a.tree.result!.faces! + 0); // one face each here (nothing split)
    expect(view.bodies[0]!.refs.find((r) => r.id === "ref-bracket-fillet-1-e1")).toMatchObject({ name: "Corners face 1", provenance: { by: "Ben" } });
    // Refs nobody points at aren't "used" (Niulang D0079): the body's own tree doesn't make every face used.
    const used = Object.keys(view.bodies[0]!.refUsers ?? {});
    expect(used.length).toBeLessThan(view.bodies[0]!.refs.length);
  }, 180_000);

  it("edits the first pad's length: recomputed, and the fillet's references still hold", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.ref.rename", { ref: "ref-bracket-fillet-1-e1", name: "Front left round" });
    const a = await b.call("niulang.feature.edit", { feature: "bracket-pad-1", set: { length: 8 } });
    expect(status(a).every((s) => s.endsWith(":ok"))).toBe(true);
    expect(a.refChanges.filter((c) => c.change === "lost")).toEqual([]);
    const refs = (await b.call("niulang.item.get", { item: "bracket" })).bodies[0]!.refs;
    const round = refs.find((r) => r.id === "ref-bracket-fillet-1-e1")!;
    expect(round).toMatchObject({ name: "Front left round", aliases: ["Corners face 1"] });
    expect(round.faces[0]!.area).toBeCloseTo((Math.PI * 3 / 2) * 8, 4);
  }, 180_000);

  it("rolls back, suppresses and moves; refuses an order that breaks a dependency, in words", async () => {
    const b = await join_(url, ben);
    let a = await b.call("niulang.body.rollback", { body: "bracket-body", to: "bracket-pocket-1" });
    expect(status(a)).toEqual(["Plate:ok", "Boss:ok", "Mounting hole:ok", "Corners:rolled-back", "Hole chamfer:rolled-back"]);
    expect(a.text).toContain("── rollback mark");
    // A feature added now goes in after the mark, and the mark moves to it (FreeCAD's Tip).
    a = await b.call("niulang.feature.add", { item: "bracket", feature: { feature: "pocket", title: "Slot", sketch: { plane: { origin: [0, 0, 8], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [8, 8], radius: 2 }] }, length: 3 } });
    expect(a.tree.tip).toBe("bracket-pocket-2");
    expect(a.features.map((f) => f.feature.title)).toEqual(["Plate", "Boss", "Mounting hole", "Slot", "Corners", "Hole chamfer"]);
    a = await b.call("niulang.body.rollback", { body: "bracket-body" });
    expect(a.tree.tip).toBeUndefined();
    expect(status(a).every((s) => s.endsWith(":ok"))).toBe(true);

    a = await b.call("niulang.feature.suppress", { feature: "Mounting hole", suppressed: true });
    expect(status(a)).toEqual(["Plate:ok", "Boss:ok", "Mounting hole:suppressed", "Slot:ok", "Corners:ok", "Hole chamfer:failed"]);
    expect(a.features.at(-1)!.status.error).toBe("Invalid edge link: ref-bracket-pocket-1-side-c (no face of the body has that name now)");
    expect(a.refChanges.find((c) => c.ref === "ref-bracket-pocket-1-side-c")).toMatchObject({ change: "lost" });
    a = await b.call("niulang.feature.suppress", { feature: "Mounting hole", suppressed: false });
    expect(status(a).every((s) => s.endsWith(":ok"))).toBe(true);
    expect(a.refChanges.find((c) => c.ref === "ref-bracket-pocket-1-side-c")).toMatchObject({ change: "found" });

    await expect(b.call("niulang.feature.move", { feature: "bracket-chamfer-1", after: "bracket-pad-2" })).rejects.toThrow("Can't move Hole chamfer there: Hole chamfer (chamfer) uses a face made by Mounting hole (ref-bracket-pocket-1-side-c), so it must come after it.");
    a = await b.call("niulang.feature.move", { feature: "Corners", after: "bracket-pad-1" });
    expect(a.features.map((f) => f.feature.title)).toEqual(["Plate", "Corners", "Boss", "Mounting hole", "Slot", "Hole chamfer"]);
    expect(status(a).every((s) => s.endsWith(":ok"))).toBe(true);
  }, 240_000);

  it("a failed fillet keeps the last good shape; the features after it wait", async () => {
    const b = await join_(url, ben);
    const before = (await b.call("niulang.body.get", { body: "bracket-body" })).features.find((f) => f.feature.title === "Corners")!.status.volume!;
    const a = await b.call("niulang.feature.edit", { feature: "Corners", set: { radius: 30 } });
    const rows = a.features;
    const corners = rows.find((f) => f.feature.title === "Corners")!;
    expect(corners.status.status).toBe("failed");
    expect(corners.status.error).toMatch(/^Fillet operation failed|Resulting shape is invalid/);
    expect(rows.slice(rows.indexOf(corners) + 1).every((f) => f.status.status === "waiting" && f.status.error === "not built: waits for Corners, which failed")).toBe(true);
    expect(a.tree.result).toMatchObject({ status: "failed", failedEdges: { feature: "bracket-fillet-1" } });
    expect(a.tree.result!.volume).toBeCloseTo(before + 24 * (9 - (9 * Math.PI) / 4) * (8 / 6), 0); // the plate without its rounds
    const ok = await b.call("niulang.feature.edit", { feature: "Corners", set: { radius: 3 } });
    expect(ok.tree.result?.status).toBe("ok");
  }, 180_000);

  it("an agent's changes are proposals: in the body at once, Ben keeps or drops each", async () => {
    const g = await join_(url, agent);
    const b = await join_(url, ben);
    let a = await g.call("niulang.feature.add", { item: "bracket", feature: { feature: "fillet", title: "Boss base", radius: 1, edges: [{ between: ["ref-bracket-pad-2-side-left", "ref-bracket-pad-1-end"] }] }, reason: "soften the boss's base", inferred: ["radius"] });
    const prop = a.features.find((f) => f.feature.title === "Boss base")!;
    expect(prop.feature.proposal).toMatchObject({ action: "add", by: "qwen3-coder-30b", reason: "soften the boss's base", inferred: ["radius"] });
    expect(prop.status.status).toBe("ok");
    expect(a.pending).toEqual([prop.feature.id]);
    await expect(g.call("niulang.feature.decide", { feature: prop.feature.id, keep: true })).rejects.toThrow(/only a person keeps or drops/);
    a = await b.call("niulang.feature.decide", { feature: prop.feature.id, keep: false });
    expect(a.features.map((f) => f.feature.title)).not.toContain("Boss base");
    expect(a.pending).toEqual([]);

    a = await g.call("niulang.feature.edit", { feature: "Corners", set: { radius: 2 }, reason: "smaller rounds" });
    expect(a.features.find((f) => f.feature.title === "Corners")!.feature).toMatchObject({ radius: 2, proposal: { action: "edit", before: { radius: 3 } } });
    a = await b.call("niulang.feature.decide", { body: "bracket-body", keep: true });
    expect(a.features.find((f) => f.feature.title === "Corners")!.feature).toMatchObject({ radius: 2 });
    expect(a.features.find((f) => f.feature.title === "Corners")!.feature.proposal).toBeUndefined();

    a = await g.call("niulang.feature.delete", { feature: "Slot", reason: "not needed" });
    expect(a.features.find((f) => f.feature.title === "Slot")!.status.status).toBe("pending-delete");
    a = await b.call("niulang.feature.decide", { feature: "Slot", keep: false });
    expect(a.features.find((f) => f.feature.title === "Slot")!.status.status).toBe("ok");
  }, 240_000);

  it("delete is refused while others use the feature's faces, then takes them along; deleted features are kept in the file", async () => {
    const b = await join_(url, ben);
    await expect(b.call("niulang.feature.delete", { feature: "Mounting hole" })).rejects.toThrow("Can't delete Mounting hole: Hole chamfer uses its faces. Delete it too (withDependents), or change it to use other references first.");
    const a = await b.call("niulang.feature.delete", { feature: "Mounting hole", withDependents: true });
    expect(a.features.map((f) => f.feature.title)).toEqual(["Plate", "Corners", "Boss", "Slot"]);
    expect(a.changed).toEqual(["bracket-pocket-1", "bracket-chamfer-1"]);
    const file = readNodeMap(dir, "projects/bracket/bracket/views/3d/3d.jsonl");
    expect(file["bracket-pocket-1"]).toMatchObject({ deleted: { by: "Ben" } });
    expect(file["tree-bracket-body"]).toMatchObject({ kind: "body-tree", schemaVersion: FEATURE_SCHEMA_VERSION, bodyKind: "brep", history: true });
  }, 180_000);

  it("an agent tool and the CLI drive the same commands, answering in words", async () => {
    const g = await join_(url, agent);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    const text = await tool.run({ item: "bracket", feature: { feature: "chamfer", size: 0.5, edges: [{ of: "ref-bracket-pad-2-end" }] }, reason: "break the boss's top edges", inferred: ["size"] }, (m, p) => g.call(`niulang.${m}` as never, p as never) as never);
    expect(text).toMatch(/^Body bracket-body \(brep, history on\)/);
    expect(text).toContain("[proposed add by qwen3-coder-30b: break the boss's top edges]");
    expect(text).toContain("Waiting for the person to keep or drop: bracket-chamfer-2");
    const log: string[] = [];
    const orig = console.log;
    console.log = (x: unknown) => log.push(String(x));
    try {
      expect(await main(["feature", "drop", dir, "bracket-chamfer-2", "--by", "Ben"])).toBe(0);
      expect(await main(["body", dir, "bracket"])).toBe(0);
    } finally {
      console.log = orig;
    }
    expect(log.at(-1)).not.toContain("bracket-chamfer-2");
    expect(log.at(-1)).toMatch(/^Body bracket-body .*4 features/);
  }, 180_000);
  it("faster builds (D0113): timings in the answer, the view's mesh next to the STEP, renames without a build, the newest of quick edits wins", async () => {
    const b = await join_(url, ben);
    const a = await b.call("niulang.feature.edit", { feature: "Corners", set: { radius: 2.5 } });
    expect(a.timings?.text).toMatch(/^Built in \d+\.\d s/);
    expect(a.timings?.stages).toHaveProperty("engine");
    // The radius edit reused the plate (and what's before the fillet) from the engine's cache.
    const f = a.timings!.engine!.features;
    expect(f.find((x) => x.feature === "bracket-pad-1")?.cached).toBe(true);
    expect(f.find((x) => x.feature === "bracket-fillet-1")?.cached).toBeFalsy();
    const mesh = decodeMesh(new Uint8Array(readFileSync(join(dir, `${a.step}.mesh`))));
    expect(mesh.stepHash).toBe(a.body.stepHash);
    expect(mesh.faces).toHaveLength(a.tree.result!.faces!);
    expect(mesh.normal).toHaveLength(mesh.position.length);
    // The built body's mesh against occt-import-js's reading of its STEP, what the page drew without it (batch 41 m1): the
    // same B-rep faces in the same order, about the same triangles (the engine meshes with the reader's deflection).
    const occt = await readOcct(new Uint8Array(readFileSync(join(dir, a.step))));
    const occtFaces = stepFaces(occt);
    expect(mesh.faces).toHaveLength(occtFaces.length);
    const tri = (f: { first: number; last: number }) => f.last - f.first + 1;
    const total = (fs: { first: number; last: number }[]) => fs.reduce((n, f) => n + tri(f), 0);
    expect(Math.abs(total(mesh.faces) - total(occtFaces)) / total(occtFaces)).toBeLessThan(0.25);
    // A new title doesn't build again: the same build's timings come back, and the shape is the same.
    const r = await b.call("niulang.feature.rename", { feature: "Corners", title: "Rounded corners" });
    expect(r.timings).toEqual(a.timings);
    expect(r.features.find((x) => x.feature.id === "bracket-fillet-1")!.feature.title).toBe("Rounded corners");
    expect(r.tree.result?.volume).toBe(a.tree.result?.volume);
    // Three quick radius edits: each answer has every edit before it; the last two share one build.
    const [x, y, z] = await Promise.all([1.5, 2, 3].map((radius) => b.call("niulang.feature.edit", { feature: "bracket-fillet-1", set: { radius } })));
    const radius = (q: BodyAnswer) => (q.features.find((v) => v.feature.id === "bracket-fillet-1")!.feature as { radius: number }).radius;
    expect(radius(z!)).toBe(3);
    expect(radius(y!)).toBe(3); // built with the newest value: the 2 alone was never built
    expect(y!.tree.result).toEqual(z!.tree.result);
    expect(radius(x!)).toBeGreaterThanOrEqual(1.5);
  }, 180_000);
});
