/**
 * Batch 20 item A (Niulang D0155, D0156) through the session's commands:
 *  - Split a body by a plane: one side kept, the cut face named; `otherSide` makes the other side a body of its own
 *    that follows the first when it changes.
 *  - A boolean rebuilds when the other body changes (a pin made shorter: the hole in the block gets shallower).
 *  - A fillet on a patterned copy's edge holds through a change of the pattern (its faces are named, D0146).
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
type V = [number, number, number];
const xy = (z: number) => ({ origin: [0, 0, z] as V, normal: [0, 0, 1] as V, xDir: [1, 0, 0] as V });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title,
  plane: xy(z),
  elements: [
    { id: "a", type: "line" as const, from: [x0, y0] as P, to: [x1, y0] as P },
    { id: "b", type: "line" as const, from: [x1, y0] as P, to: [x1, y1] as P },
    { id: "c", type: "line" as const, from: [x1, y1] as P, to: [x0, y1] as P },
    { id: "d", type: "line" as const, from: [x0, y1] as P, to: [x0, y0] as P },
  ],
});
const circ = (title: string, c: P, r: number, z: number) => ({ title, plane: xy(z), elements: [{ id: "o", type: "circle" as const, center: c, radius: r }] });

describe("split, booleans that follow, fillets on patterned copies", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-split-"));
    for (const [p, t] of Object.entries(newKbFiles("Split test"))) {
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

  it("split by a plane: one side kept, the cut face named, the other side its own body that follows", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "blk", itemTitle: "Block", feature: { feature: "pad", title: "Block", sketch: rect("Footprint", [-10, -10], [10, 10]), length: 10 } });
    const a = await b.call("niulang.feature.add", { item: "blk", feature: { feature: "split", title: "Halve", plane: { origin: [0, 0, 0], normal: [1, 0, 0] }, keep: "front", otherSide: true } });
    expect(a.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    expect(a.tree.result?.volume).toBeCloseTo(10 * 20 * 10, 3);
    expect(a.tree.result?.bbox?.[0][0]).toBeCloseTo(0, 6);
    expect(a.features[1]!.refs).toContain("ref-blk-split-1-cut");
    // The other side: a second body of the item, the x < 0 half.
    const other = await b.call("niulang.body.get", { body: "blk-body-2" });
    expect(other.features.map((f) => [f.feature.feature, f.status.status])).toEqual([["split", "ok"]]);
    expect(other.tree.result?.volume).toBeCloseTo(10 * 20 * 10, 3);
    expect(other.tree.result?.bbox?.[1][0]).toBeCloseTo(0, 6);
    expect(other.features[0]!.refs).toContain("ref-blk-split-2-cut");
    // The block made taller: both halves follow.
    const tall = await b.call("niulang.feature.edit", { feature: "blk-pad-1", set: { length: 12 } });
    expect(tall.tree.result?.volume).toBeCloseTo(10 * 20 * 12, 3);
    const other2 = await b.call("niulang.body.get", { body: "blk-body-2" });
    expect(other2.tree.result?.volume).toBeCloseTo(10 * 20 * 12, 3);
    // Keep the back instead, moved 4 mm along the normal: x < 4.
    const back = await b.call("niulang.feature.edit", { feature: "blk-split-1", set: { keep: "back", offset: 4 } });
    expect(back.tree.result?.volume).toBeCloseTo(14 * 20 * 12, 3);
    // A plane that misses the body says so in words.
    const miss = await b.call("niulang.feature.edit", { feature: "blk-split-1", set: { offset: 40 } });
    expect(miss.features[1]!.status).toMatchObject({ status: "failed", error: expect.stringMatching(/doesn't cut the body/) });
    b.close();
  }, 240_000);

  it("a boolean rebuilds when the other body changes: a shorter pin, a shallower hole", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "pin", itemTitle: "Pin", feature: { feature: "pad", title: "Pin", sketch: circ("Pin", [0, 0], 3, -10), length: 30 } });
    await b.call("niulang.feature.add", { item: "plate", itemTitle: "Plate", feature: { feature: "pad", title: "Plate", sketch: rect("Footprint", [-10, -10], [10, 10]), length: 10 } });
    const sub = await b.call("niulang.feature.add", { item: "plate", feature: { feature: "boolean", title: "Pin hole", operation: "subtract", bodies: ["pin-body"] } });
    expect(sub.tree.result?.volume).toBeCloseTo(4000 - Math.PI * 9 * 10, 2);
    // The pin now ends at z = 5: the plate follows without being touched.
    await b.call("niulang.feature.edit", { feature: "pin-pad-1", set: { length: 15 } });
    const plate = await b.call("niulang.body.get", { body: "plate-body" });
    expect(plate.tree.result?.volume).toBeCloseTo(4000 - Math.PI * 9 * 5, 2);
    b.close();
  }, 240_000);

  it("a fillet on a patterned copy's edge holds through a change of the pattern", async () => {
    const b = await join_(url, ben);
    await b.call("niulang.feature.add", { item: "row", itemTitle: "Row", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
    await b.call("niulang.feature.add", { item: "row", feature: { feature: "pocket", title: "Hole", sketch: circ("Hole", [-20, 0], 2, 5), type: "through-all" } });
    await b.call("niulang.feature.add", { item: "row", feature: { feature: "pattern", title: "Three holes", pattern: "linear", features: ["row-pocket-1"], occurrences: 3, direction: [1, 0, 0], length: 40 } });
    // The rim of the second copy, between its wall and the plate's top.
    const f = await b.call("niulang.feature.add", { item: "row", feature: { feature: "fillet", title: "Rim", radius: 0.5, edges: [{ between: ["ref-row-pattern-1-2-row-pocket-1-side-o", "ref-row-pad-1-end"] }] } });
    expect(f.features.map((x) => x.status.status)).toEqual(["ok", "ok", "ok", "ok"]);
    const v1 = f.tree.result!.volume!;
    expect(v1).toBeLessThan(60 * 40 * 5 - 3 * Math.PI * 4 * 5);
    // The copies closer together, then four of them: the fillet stays on copy 2, its volume unchanged.
    const closer = await b.call("niulang.feature.edit", { feature: "row-pattern-1", set: { length: 30 } });
    expect(closer.features.map((x) => x.status.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(closer.tree.result?.volume).toBeCloseTo(v1, 6);
    const four = await b.call("niulang.feature.edit", { feature: "row-pattern-1", set: { occurrences: 4 } });
    expect(four.features.map((x) => x.status.status)).toEqual(["ok", "ok", "ok", "ok"]);
    expect(four.tree.result?.volume).toBeCloseTo(v1 - Math.PI * 4 * 5, 6);
    b.close();
  }, 240_000);
});
