/**
 * Batch 20 item D through the session's commands (Niulang D0169–D0172): a rib, a face fillet, a thickened face, a
 * variable fillet and a pattern along a curve added with `niulang.feature.add` (sketches inline, faces by ref) and
 * edited; an assembly's exploded view made, read, stepped in words and removed with `niulang.explode`, and the
 * assembly answering with it.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { explodedTransforms, type NiulangSessionMethods, planeFrame, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
const xy = (z = 0) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title, plane: xy(z),
  elements: [
    { id: "a", type: "line" as const, from: [x0, y0] as P, to: [x1, y0] as P },
    { id: "b", type: "line" as const, from: [x1, y0] as P, to: [x1, y1] as P },
    { id: "c", type: "line" as const, from: [x1, y1] as P, to: [x0, y1] as P },
    { id: "d", type: "line" as const, from: [x0, y1] as P, to: [x0, y0] as P },
  ],
});
const xz10 = { origin: [0, 10, 0] as Vec3, normal: [0, 1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 };
const uv = (p: Vec3): P => {
  const f = planeFrame(xz10);
  const d = [p[0] - f.origin[0], p[1] - f.origin[1], p[2] - f.origin[2]];
  return [d[0]! * f.x[0] + d[1]! * f.x[1] + d[2]! * f.x[2], d[0]! * f.y[0] + d[1]! * f.y[1] + d[2]! * f.y[2]];
};
const K = 1 - Math.PI / 4;

describe("batch 20 item D through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-more-"));
    for (const [p, t] of Object.entries(newKbFiles("More features test"))) {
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

  it("an L bracket: a rib (inline open sketch), edited thicker; a face fillet by ref name; a thickened face", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "brk", itemTitle: "Bracket", feature: { feature: "pad", title: "Base", sketch: rect("Base", [0, 0], [40, 20]), length: 5 } });
    const wall = await b.call("niulang.feature.add", { item: "brk", feature: { feature: "pad", title: "Wall", sketch: rect("Wall", [0, 0], [5, 20]), length: 40 } });
    const lVol = 40 * 20 * 5 + 5 * 20 * 35;
    expect(wall.tree.result?.volume).toBeCloseTo(lVol, 3);
    const rib = await b.call("niulang.feature.add", { item: "brk", feature: { feature: "rib", title: "Gusset", sketch: { title: "Gusset line", plane: xz10, elements: [{ id: "l", type: "line", from: uv([10, 10, 20]), to: uv([20, 10, 10]) }] }, thickness: 2 } });
    expect(rib.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok"]);
    expect(rib.tree.result?.volume).toBeCloseTo(lVol + 400, 3);
    expect(rib.text).toMatch(/2 mm both sides/);
    const thicker = await b.call("niulang.feature.edit", { feature: "brk-rib-1", set: { thickness: 4 } });
    expect(thicker.tree.result?.volume).toBeCloseTo(lVol + 800, 3);
    // The outer corner (base's bottom and the wall's back) rounded, by ref ids; the base's top thickened 1 mm.
    const ff = await b.call("niulang.feature.add", { item: "brk", feature: { feature: "face-fillet", faces: ["ref-brk-pad-1-start", "ref-brk-pad-2-side-d"], radius: 3 } });
    expect(ff.tree.result?.volume).toBeCloseTo(lVol + 800 - K * 9 * 20, 3);
    const th = await b.call("niulang.feature.add", { item: "brk", feature: { feature: "thicken", faces: ["ref-brk-pad-1-end"], thickness: 1, side: "out" } });
    expect(th.features.at(-1)?.status.status).toBe("ok");
    expect(th.tree.result!.volume!).toBeGreaterThan(lVol + 800 - K * 9 * 20 + 30 * 20 * 1 - 30); // the top grows, less where the rib already stood
    b.close();
  }, 240_000);

  it("a variable-radius fillet and a pattern along an arc (inline path sketch), the agent tool's words", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "plt", itemTitle: "Plate", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [0, 0], [100, 100]), length: 5 } });
    await b.call("niulang.feature.add", { item: "plt", feature: { feature: "pocket", title: "Hole", sketch: { title: "Hole", plane: xy(5), elements: [{ id: "o", type: "circle", center: [10, 50], radius: 2 }] }, type: "through-all" } });
    const arc = { title: "Arc", plane: xy(0), elements: [{ id: "q", type: "arc" as const, from: [10, 50] as P, to: [50, 90] as P, center: [50, 50] as P, ccw: false }] };
    const pat = await b.call("niulang.feature.add", { item: "plt", feature: { feature: "pattern", pattern: "curve", features: ["plt-pocket-1"], path: arc, occurrences: 3 } });
    expect(pat.tree.result?.volume).toBeCloseTo(100 * 100 * 5 - 3 * Math.PI * 4 * 5, 2);
    expect(pat.text).toMatch(/along sketch sketch-plt-\d+ × 3/);
    const four = await b.call("niulang.feature.edit", { feature: "plt-pattern-1", set: { occurrences: 4 } });
    expect(four.tree.result?.volume).toBeCloseTo(100 * 100 * 5 - 4 * Math.PI * 4 * 5, 2);
    const vf = await b.call("niulang.feature.add", { item: "plt", feature: { feature: "fillet", edges: [{ between: ["ref-plt-pad-1-end", "ref-plt-pad-1-side-a"] }], radius: 1, radius2: 3, from: [0, 0, 5] } });
    expect(vf.features.at(-1)?.status.status).toBe("ok");
    expect(vf.text).toMatch(/1 → 3 mm \(variable\)/);
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    expect(tool.description).toMatch(/'rib'/);
    expect(tool.description).toMatch(/'face-fillet'/);
    expect(tool.description).toMatch(/'curve'\|'table'/);
    b.close();
  }, 240_000);

  it("an exploded view: made from the parts' places, read in words, set by steps, shown by the assembly, removed", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "lid", itemTitle: "Lid", feature: { feature: "pad", title: "Lid", sketch: rect("Lid", [0, 0], [20, 20]), length: 2 } });
    await b.call("niulang.feature.add", { item: "box", itemTitle: "Box", feature: { feature: "pad", title: "Box", sketch: rect("Box", [0, 0], [20, 20]), length: 10 } });
    await b.call("niulang.assembly.create", { title: "Boxed", parts: [{ item: "box" }, { item: "lid" }] });
    expect((await b.call("niulang.explode", { assembly: "boxed" })).text).toMatch(/no exploded view yet/);
    const auto = await b.call("niulang.explode", { assembly: "boxed", auto: 30 });
    expect(auto.view?.steps.length).toBe(1);
    expect(auto.text).toMatch(/^Made Exploded, 1 step: 1\. /);
    const set = await b.call("niulang.explode", { assembly: "boxed", title: "Lid off", steps: [{ instances: ["Lid"], direction: [0, 0, 1], distance: 25, title: "lid up" }, { instances: ["box"], direction: [0, 0, -2], distance: 5 }] });
    expect(set.text).toMatch(/Lid off, 2 steps: 1\. lid up: Lid 25 mm \+z; 2\. Box 5 mm −z/);
    const a = await b.call("niulang.assembly.get", { item: "boxed" });
    expect(a.exploded?.[0]?.steps.length).toBe(2);
    const lid = a.instances.find((i) => i.alias === "Lid")!;
    const moved = explodedTransforms(a.instances, a.exploded![0]!, 1);
    expect(moved[lid.id]!.translate[2]).toBeCloseTo(lid.transform.translate[2] + 25, 9);
    expect(Object.keys(moved)).toEqual([lid.id]);
    await expect(b.call("niulang.explode", { assembly: "boxed", addStep: { instances: ["nope"], direction: [1, 0, 0], distance: 5 } })).rejects.toThrow(/no instance "nope"/);
    const gone = await b.call("niulang.explode", { assembly: "boxed", remove: true });
    expect(gone.views).toEqual([]);
    expect((await b.call("niulang.assembly.get", { item: "boxed" })).exploded).toBeUndefined();
    b.close();
  }, 240_000);
});
