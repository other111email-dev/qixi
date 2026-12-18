/**
 * The floss pick's three holes on one midline, through the session (Niulang D0093–D0095; one command API, Zhinü
 * D0004): a plate; a midline sketch; one holes sketch that uses the midline (external geometry) and is cut by
 * one pocket; the midline moves and the holes follow; a hole placed from a body edge follows the plate when it
 * grows; a v2 sketch on disk reads as v3.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, Sketch } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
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
const circles = (sk: Sketch) => sk.elements.flatMap((e) => (e.type === "circle" ? [e.center] : []));

describe("several holes, one pocket, one shared midline (D0093–D0095)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-ext-"));
    for (const [p, t] of Object.entries(newKbFiles("External test"))) {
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

  let padId = "";
  let holesPocket = "";
  it("a plate, a midline, three holes on it in one sketch, one pocket", async () => {
    const b = await join_(url, ben);
    // The plate: a 60 × 20 box from the origin, its width and height as dimensions.
    const plate = await b.call("niulang.sketch.edit", { sketch: "plate", item: "pick", itemTitle: "Floss pick", title: "Plate", ops: [
      { op: "box", from: [0, 0], to: [60, 20], id: "box" },
      { op: "constrain", constraint: { type: "coincident", refs: ["box-bottom.start", "origin"] } },
      { op: "constrain", constraint: { id: "w", type: "distance", refs: ["box-bottom"], value: 60, name: "Width" } },
      { op: "constrain", constraint: { id: "h", type: "distance", refs: ["box-left"], value: 20, name: "Height" } },
    ] });
    expect(plate.report.status).toBe("fully");
    const a = await b.call("niulang.feature.add", { item: "pick", itemTitle: "Floss pick", feature: { feature: "pad", title: "Plate", sketch: "plate", length: 4 } });
    padId = a.changed[0]!;

    const mid = await b.call("niulang.sketch.edit", { sketch: "midline", item: "pick", title: "Midline", ops: [
      { op: "add", element: { id: "m", type: "line", from: [0, 10], to: [60, 10], construction: true }, infer: false },
      { op: "constrain", constraint: { type: "horizontal", refs: ["m"] } },
      { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "m.start"], value: 0 } },
      { op: "constrain", constraint: { id: "off", type: "distanceY", refs: ["origin", "m.start"], value: 10, name: "Offset" } },
      { op: "constrain", constraint: { type: "distance", refs: ["m"], value: 60 } },
    ] });
    expect(mid.report.status).toBe("fully");

    // On the plate's top face (its plane's origin is the face's middle, 30, 10, 4): the midline is projected into it.
    const holes = await b.call("niulang.sketch.edit", { sketch: "holes", item: "pick", title: "Lightening holes", support: { kind: "face", ref: `ref-${padId}-end` }, ops: [
      { op: "external", source: { kind: "sketch", sketch: "midline", element: "m" } },
      ...[1, 2, 3].map((i) => ({ op: "add" as const, element: { id: `c${i}`, type: "circle" as const, center: [-15 + 15 * (i - 1), 1] as [number, number], radius: 2 }, infer: false })),
      ...[1, 2, 3].flatMap((i) => [
        { op: "constrain" as const, constraint: { type: "pointOn" as const, refs: [`c${i}.center`, "x1"] } },
        { op: "constrain" as const, constraint: { type: "diameter" as const, refs: [`c${i}`], value: 4 } },
        { op: "constrain" as const, constraint: { type: "distanceX" as const, refs: ["x1.start", `c${i}.center`], value: 15 * i } },
      ]),
    ] });
    expect(holes.report.status).toBe("fully");
    expect(holes.sketch.external).toEqual([{ id: "x1", type: "line", from: [-30, 0], to: [30, 0], source: { kind: "sketch", sketch: "midline", element: "m" } }]);
    expect(circles(holes.sketch)).toEqual([[-15, 0], [0, 0], [15, 0]].map(([x, y]) => [expect.closeTo(x!, 9), expect.closeTo(y!, 9)]));

    const p = await b.call("niulang.feature.add", { item: "pick", feature: { feature: "pocket", title: "Lightening holes", sketch: "holes", type: "through-all", length: 0 } });
    holesPocket = p.changed[0]!;
    const row = p.features.find((f) => f.feature.id === holesPocket)!;
    expect(row.status).toMatchObject({ status: "ok", delta: expect.closeTo(-3 * Math.PI * 16, 6) });
    expect(p.tree.result?.volume).toBeCloseTo(4800 - 3 * Math.PI * 16, 6);
  }, 180_000);

  it("move the midline: the holes sketch follows, and the pocket is rebuilt with it", async () => {
    const b = await join_(url, ben);
    const r = await b.call("niulang.sketch.edit", { sketch: "midline", ops: [{ op: "set", constraint: "off", value: 12.5 }] });
    expect(r.usedBy.map((u) => [u.feature, u.error])).toEqual([[holesPocket, undefined]]);
    const stored = readNodeMap(dir, "projects/pick/pick/views/3d/3d.jsonl").holes as unknown as Sketch;
    expect(stored.external[0]).toMatchObject({ from: [expect.closeTo(-30, 6), expect.closeTo(2.5, 6)], to: [expect.closeTo(30, 6), expect.closeTo(2.5, 6)] });
    expect(circles(stored).map((c) => c[1])).toEqual([2.5, 2.5, 2.5].map((y) => expect.closeTo(y, 6)));
    const refs = readNodeMap(dir, "projects/pick/pick/views/3d/3d.jsonl") as unknown as Record<string, { geometry: { origin: number[] } }>;
    expect(refs[`ref-${holesPocket}-side-c2`]!.geometry.origin[1]).toBeCloseTo(12.5, 6);
  }, 180_000);

  it("a hole placed from the plate's back edge (by the faces' names) follows the plate when it grows", async () => {
    const b = await join_(url, ben);
    const refs = readNodeMap(dir, "projects/pick/pick/views/3d/3d.jsonl") as unknown as Record<string, { name: string }>;
    const topName = refs[`ref-${padId}-end`]!.name, backName = refs[`ref-${padId}-side-box-top`]!.name;
    const s = await b.call("niulang.sketch.edit", { sketch: "tip", item: "pick", title: "Tip hole", support: { kind: "face", ref: `ref-${padId}-end` }, ops: [
      { op: "external", source: { kind: "edge", edge: { between: [topName, backName] } } },
      { op: "add", element: { id: "t", type: "circle", center: [25, 4], radius: 1 }, infer: false },
      { op: "constrain", constraint: { type: "distance", refs: ["t.center", "x1"], value: 3 } },
      { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "t.center"], value: 25 } },
      { op: "constrain", constraint: { type: "diameter", refs: ["t"], value: 2 } },
    ] });
    expect(s.report.status).toBe("fully");
    // Stored by id; the edge is the plate's back edge, at y = 20 in the world (the sketch's plane starts at the face's middle).
    expect(s.sketch.external[0]).toMatchObject({ type: "line", source: { kind: "edge", edge: { between: [`ref-${padId}-end`, `ref-${padId}-side-box-top`] } } });
    const oy = s.sketch.plane.origin[1]!;
    expect((s.sketch.external[0] as { from: number[] }).from[1]! + oy).toBeCloseTo(20, 9);
    expect(circles(s.sketch)[0]![1] + oy).toBeCloseTo(17, 9);
    const p = await b.call("niulang.feature.add", { item: "pick", feature: { feature: "pocket", title: "Tip hole", sketch: "tip", length: 1 } });
    const tip = p.changed[0]!;
    expect(p.features.find((f) => f.feature.id === tip)?.status.status).toBe("ok");

    // The plate grows to 30: its back edge moves to y = 30, the build projects it again and the hole follows.
    const g = await b.call("niulang.sketch.edit", { sketch: "plate", ops: [{ op: "set", constraint: "h", value: 30 }] });
    expect(g.usedBy.every((u) => !u.error)).toBe(true);
    const stored = readNodeMap(dir, "projects/pick/pick/views/3d/3d.jsonl").tip as unknown as Sketch;
    // Stored as built (the sketch keeps the plane it was attached on).
    expect((stored.external[0] as { from: number[] }).from[1]! + oy).toBeCloseTo(30, 9);
    expect(circles(stored)[0]![1] + oy).toBeCloseTo(27, 6);
    const r2 = readNodeMap(dir, "projects/pick/pick/views/3d/3d.jsonl") as unknown as Record<string, { geometry: { origin: number[] } }>;
    // In the world: 3 mm in front of the back edge at y = 30.
    expect(r2[`ref-${tip}-side-t`]!.geometry.origin[1]).toBeCloseTo(27, 6);
  }, 240_000);

  it("the agent tool takes an external source in its ops and describes external geometry in words", async () => {
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_sketch_edit")!;
    expect(tool.description).toMatch(/external/);
    const g = await join_(url, agent);
    const r = await g.call("niulang.sketch.get", { sketch: "holes" });
    expect(r.sketch.external).toHaveLength(1);
  }, 60_000);

  it("a v2 sketch on disk reads as v3", async () => {
    const file = "projects/pick/pick/views/3d/3d.jsonl";
    const all = readNodeMap(dir, file);
    all.old = { id: "old", kind: "sketch", schemaVersion: 2, title: "Old", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 5 }], constraints: [] };
    writeNodeMap(dir, file, all);
    const b = await join_(url, ben);
    const r = await b.call("niulang.sketch.get", { sketch: "old" });
    expect(r.sketch).toMatchObject({ schemaVersion: 6, external: [] });
  }, 60_000);
});
