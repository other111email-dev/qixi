/**
 * Batch 43 n9 through the session's commands (Niulang 0240), as a person's window and an agent's tool send them: a pad to
 * the next face and up to a face by name, a tapered pocket, the whole body moved, scaled and mirrored, a mirrored copy that
 * follows its original, a pattern mirrored across a picked face, and a failed fillet that says its edge by name.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, rectangleSketch, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
const rect = (x0: number, y0: number, x1: number, y1: number, z = 0) => {
  const { id: _i, kind: _k, schemaVersion: _v, ...sk } = rectangleSketch({ id: "x", width: x1 - x0, height: y1 - y0, at: [x0, y0], plane: { origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 } });
  return sk;
};

describe("batch 43 n9: ends, tapers and whole bodies through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-ends-"));
    for (const [p, t] of Object.entries(newKbFiles("Ends test"))) {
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

  it("a pocket up to a face by name and a tapered pad, changed back to a length", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "ends", itemTitle: "Ends", feature: { feature: "pad", title: "Base", sketch: rect(0, 0, 40, 20), length: 10 } });
    await b.call("niulang.feature.add", { item: "ends", feature: { feature: "pad", title: "Boss", sketch: rect(0, 0, 20, 20, 10), length: 10, taper: 0 } });
    const cut = await b.call("niulang.feature.add", { item: "ends", feature: { feature: "pocket", title: "Down", sketch: rect(5, 5, 15, 15, 20), type: "up-to-face", upTo: "Base end face" } });
    expect(cut.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok"]);
    expect(cut.tree.result!.volume).toBeCloseTo(8000 + 4000 - 1000, 5);
    expect(cut.features[2]!.uses.map((u) => u.feature)).toContain("ends-pad-1");
    // The face moves, the pocket follows it.
    const taller = await b.call("niulang.feature.edit", { feature: "Base", set: { length: 12 } });
    expect(taller.features[2]!.status.delta).toBeCloseTo(-800, 5);
    await expect(b.call("niulang.feature.add", { item: "ends", feature: { feature: "pocket", sketch: rect(5, 5, 15, 15, 20), type: "up-to-face" } })).rejects.toThrow(/needs the face \(upTo/);
    await expect(b.call("niulang.feature.edit", { feature: "Down", set: { taper: 3 } })).rejects.toThrow(/can't be tapered yet/);
    await expect(b.call("niulang.feature.edit", { feature: "Down", set: { length: 3 } })).rejects.toThrow(/no length to set: give type "length"/);
    const back = await b.call("niulang.feature.edit", { feature: "Down", set: { type: "length", length: 4, taper: -5 } });
    expect(back.features[2]!.status.status).toBe("ok");
    expect(back.features[2]!.feature).toMatchObject({ type: "length", length: 4, taper: -5 });
    expect(back.features[2]!.feature).not.toHaveProperty("upTo");
    b.close();
  }, 180_000);

  it("moves, scales and mirrors a body in place; a mirrored copy is a body of its own and follows", async () => {
    const b = await join_(url, ben);
    const a = await b.call("niulang.feature.add", { item: "hand", itemTitle: "Left", feature: { feature: "pad", title: "Plate", sketch: rect(0, 0, 40, 20), length: 10 } });
    await b.call("niulang.feature.add", { item: "hand", feature: { feature: "pad", title: "Boss", sketch: rect(0, 0, 10, 10, 10), length: 5 } });
    const mv = await b.call("niulang.direct", { op: "move-body", item: "hand", move: [5, 0, 0], by: "Ben" } as never);
    expect(mv.features[2]!.feature.title).toBe("Move body");
    expect(mv.features[2]!.uses.map((u) => u.feature)).toEqual(["hand-pad-1"]);
    mv.tree.result!.bbox![0].forEach((x, i) => expect(x).toBeCloseTo([5, 0, 0][i]!, 5)); // the box has OCCT's 1e-7 margin
    const sc = await b.call("niulang.direct", { op: "scale-body", item: "hand", factor: 2, by: "Ben" } as never);
    expect(sc.tree.result!.volume).toBeCloseTo(8 * 8500, 4);
    await b.call("niulang.feature.delete", { feature: sc.changed[0]! });
    await expect(b.call("niulang.direct", { op: "scale-body", item: "hand", by: "Ben" } as never)).rejects.toThrow(/needs a factor/);

    const right = await b.call("niulang.direct", { op: "mirror-body", item: "hand", plane: { normal: [1, 0, 0] }, copy: true, title: "Other hand", by: "Ben" } as never);
    expect(right.body.id).not.toBe(a.body.id);
    expect(right.features.map((f) => [f.feature.title, f.status.status])).toEqual([[expect.stringMatching(/^Copy of /), "ok"], ["Other hand", "ok"]]);
    expect(right.tree.result!.volume).toBeCloseTo(8500, 5);
    expect(right.tree.result!.bbox![1][0]).toBeCloseTo(-5, 6);
    const first = await b.call("niulang.feature.edit", { feature: "hand-pad-2", set: { length: 10 } });
    expect(first.tree.result!.volume).toBeCloseTo(9000, 5);
    const after = await b.call("niulang.body.get", { body: right.body.id });
    expect(after.tree.result!.volume).toBeCloseTo(9000, 5);
    // Its faces have names, from the original's.
    const item = await b.call("niulang.item.get", { item: "hand" });
    const names = item.bodies.find((x) => x.body.id === right.body.id)!.refs.map((r) => r.name);
    expect(names).toContain(`Boss end face (${right.features[0]!.feature.title})`);
    expect(names.join()).not.toMatch(/undefined/);
    b.close();
  }, 240_000);

  it("mirrors the whole body across a face by name; agents get the same tools", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "half", itemTitle: "Half", feature: { feature: "pad", title: "Half", sketch: rect(0, 0, 40, 20), length: 10 } });
    const item = await b.call("niulang.item.get", { item: "half" });
    const face = item.bodies[0]!.refs.find((r) => r.geometry.type === "plane" && r.geometry.normal[0] === 1)!;
    const m = await b.call("niulang.feature.add", { item: "half", feature: { feature: "pattern", title: "Whole", pattern: "mirror", whole: true, planeRef: face.name } });
    expect(m.features[1]!.status.status).toBe("ok");
    expect(m.features[1]!.feature).toMatchObject({ whole: true, planeRef: face.id, features: [] });
    expect(m.tree.result!.volume).toBeCloseTo(16000, 5);
    const plane = await b.call("niulang.feature.edit", { feature: "Whole", set: { plane: { origin: [0, 0, 0], normal: [0, 1, 0] } } });
    expect(plane.features[1]!.feature).not.toHaveProperty("planeRef");
    plane.tree.result!.bbox!.forEach((p, i) => expect(p[1]).toBeCloseTo([-20, 20][i]!, 5));
    const said = await NIULANG_TOOLS.find((t) => t.name === "niulang_direct_edit")!.run({ op: "rotate-body", item: "half", axisEdge: { between: [face.name, "Half end face"] }, angle: 90, by: "Ben" }, ((method: string, p: object) => b.call(`niulang.${method}` as never, p as never)) as never);
    expect(said).toMatch(/Turn body/);
    b.close();
  }, 180_000);

  it("a failed fillet says which edge, by name, and what fits", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "round", itemTitle: "Round", feature: { feature: "pad", title: "Block", sketch: rect(0, 0, 40, 20), length: 10 } });
    const item = await b.call("niulang.item.get", { item: "round" });
    const side = item.bodies[0]!.refs.find((r) => r.role !== undefined && r.geometry.type === "plane" && r.geometry.normal[1] === -1)!;
    const end = item.bodies[0]!.refs.find((r) => r.name === "Block end face")!;
    const f = await b.call("niulang.feature.add", { item: "round", feature: { feature: "fillet", title: "Big", edges: [{ between: [side.id, end.id] }], radius: 24 } });
    expect(f.features[1]!.status.status).toBe("failed");
    expect(f.features[1]!.status.error).toMatch(/^Fillet operation failed: 24 mm doesn't fit on the edge between (Block end face and Block side \w+|Block side \w+ and Block end face), at \(20, 0, 10\)\. [\d.]+ mm works, [\d.]+ mm doesn't\.$/);
    expect(f.text).not.toMatch(/ref-round/);
    b.close();
  }, 180_000);
});
