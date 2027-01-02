/**
 * Batch 20 item B through the session (Niulang D0159–D0162; one command API, Zhinü D0004): text engraved into a plate
 * (its volume against the text's own area), an elliptical boss, a filleted and trimmed plate re-padded, and the agent
 * tool writing text and naming what the tools did, in words.
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type NiulangSessionMethods, profileOf, type Sketch } from "@niulang/core";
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

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);

describe("sketch tools and text in the session (D0159–D0162)", () => {
  let dir: string;
  let url: string;
  let http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-text-"));
    for (const [p, t] of Object.entries(newKbFiles("Text test"))) {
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
  it("a plate with a rounded corner and a trimmed notch is padded; the fillet's radius changes the part", async () => {
    const b = await join_(url, ben);
    const plate = await b.call("niulang.sketch.edit", { sketch: "plate", item: "tag", itemTitle: "Name tag", title: "Plate", ops: [
      { op: "box", from: [0, 0], to: [60, 20], id: "box" },
      { op: "constrain", constraint: { type: "coincident", refs: ["box-bottom.start", "origin"] } },
      { op: "constrain", constraint: { id: "w", type: "distance", refs: ["box-bottom"], value: 60, name: "Width" } },
      { op: "constrain", constraint: { id: "h", type: "distance", refs: ["box-left"], value: 20, name: "Height" } },
      { op: "fillet", corner: "box-right.end", radius: 4 },
    ] });
    expect(plate.report.status).toBe("fully");
    expect(plate.did?.[0]).toMatch(/rounded box-right.end with arc a1 \(radius 4 mm\)/);
    const a = await b.call("niulang.feature.add", { item: "tag", itemTitle: "Name tag", feature: { feature: "pad", title: "Plate", sketch: "plate", length: 3 } });
    padId = a.changed[0]!;
    const corner = 16 - 4 * Math.PI;
    expect(a.tree.result?.volume).toBeCloseTo((1200 - corner) * 3, 4);
    // The rounded corner's face is named after the arc (D0030), so a fillet or mate on it holds.
    const refs = readNodeMap(dir, "projects/tag.cell/views/3d/3d.jsonl") as Record<string, unknown>;
    expect(Object.keys(refs)).toContain(`ref-${padId}-side-a1`);
    const k = plate.sketch.constraints.find((c) => c.type === "radius")!;
    const bigger = await b.call("niulang.sketch.edit", { sketch: "plate", ops: [{ op: "set", constraint: k.id, value: 6 }] });
    expect(bigger.report.status).toBe("fully");
    expect(bigger.usedBy.every((u) => !u.error)).toBe(true);
  }, 180_000);

  it("text engraved 1 mm into the top face: the pocket takes the text's area × 1 mm", async () => {
    const b = await join_(url, ben);
    const t = await b.call("niulang.sketch.edit", { sketch: "label", item: "tag", title: "Label", support: { kind: "face", ref: `ref-${padId}-end` }, ops: [
      { op: "text", text: "Niulang", size: 8, at: [-25, -4] },
      { op: "constrain", constraint: { type: "distanceX", refs: ["origin", "t1"], value: -25 } },
      { op: "constrain", constraint: { type: "distanceY", refs: ["origin", "t1"], value: -4 } },
    ] });
    expect(t.report.status).toBe("fully");
    expect(t.did?.[0]).toMatch(/wrote text t1: "Niulang", 8 mm Liberation Sans/);
    const stored = readNodeMap(dir, "projects/tag.cell/views/3d/3d.jsonl").label as unknown as Sketch;
    expect(stored.schemaVersion).toBe(6);
    expect(stored.texts).toEqual([expect.objectContaining({ id: "t1", text: "Niulang", size: 8, font: "Liberation Sans" })]);
    const area = profileOf(stored).area;
    expect(profileOf(stored).regions).toHaveLength(8); // N, i (stem and dot), u, l, a, n, g
    const before = (await b.call("niulang.body.get", { item: "tag" })).tree.result!.volume!;
    const p = await b.call("niulang.feature.add", { item: "tag", feature: { feature: "pocket", title: "Engraving", sketch: "label", length: 1 } });
    expect(p.features.find((f) => f.feature.id === p.changed[0])?.status.status).toBe("ok");
    // The profile's area samples the curves; OCCT's volume is exact: within 0.1 %.
    expect(before - p.tree.result!.volume!).toBeCloseTo(area, -1);
    expect(Math.abs(before - p.tree.result!.volume! - area) / area).toBeLessThan(1e-3);
    // Move the text: its outline follows its anchor and the pocket is rebuilt.
    const moved = await b.call("niulang.sketch.edit", { sketch: "label", ops: [{ op: "set", constraint: t.sketch.constraints[0]!.id, value: -20 }] });
    expect(moved.sketch.texts[0]!.at.map((v) => +v.toFixed(9))).toEqual([-20, -4]);
    expect(moved.usedBy.every((u) => !u.error)).toBe(true);
    // Changing the words rewrites the outline.
    const changed = await b.call("niulang.sketch.edit", { sketch: "label", ops: [{ op: "text", id: "t1", text: "牛 Ben" }] });
    expect(changed.sketch.texts[0]).toMatchObject({ text: "牛 Ben" });
    expect(changed.sketch.texts[0]!.at[0]).toBeCloseTo(-20, 9);
    // 牛 isn't in Liberation Sans: it comes from the bundled CJK font (Niulang D0200), and engraves like the rest.
    expect(changed.did?.[0]).toMatch(/牛 from Droid Sans Fallback/);
    expect(changed.did?.[0]).not.toMatch(/left as space/);
    expect(profileOf(changed.sketch).regions.length).toBeGreaterThan(3); // 牛 (one region), B, e (two), n
  }, 180_000);

  it("an elliptical boss on the plate", async () => {
    const b = await join_(url, ben);
    const e = await b.call("niulang.sketch.edit", { sketch: "boss", item: "tag", title: "Boss", support: { kind: "face", ref: `ref-${padId}-start` }, ops: [
      { op: "add", element: { id: "e1", type: "ellipse", center: [0, 0], major: 8, minor: 5, angle: 0 }, infer: false },
      { op: "constrain", constraint: { type: "coincident", refs: ["e1.center", "origin"] } },
      { op: "constrain", constraint: { type: "radius", refs: ["e1.major"], value: 8 } },
      { op: "constrain", constraint: { type: "radius", refs: ["e1.minor"], value: 5 } },
      { op: "constrain", constraint: { type: "horizontal", refs: ["e1"] } },
    ] });
    expect(e.report.status).toBe("fully");
    const before = (await b.call("niulang.body.get", { item: "tag" })).tree.result!.volume!;
    const p = await b.call("niulang.feature.add", { item: "tag", feature: { feature: "pad", title: "Boss", sketch: "boss", length: 2 } });
    expect(JSON.stringify(p.features.find((f) => f.feature.id === p.changed[0])?.status)).toMatch(/"status":"ok"/);
    expect(p.tree.result!.volume! - before).toBeCloseTo(Math.PI * 40 * 2, 6);
  }, 180_000);

  it("the agent writes text and trims through the tool, and is told in words what happened", async () => {
    const g = await join_(url, agent);
    const call = (m: string, p: unknown) => g.call(`niulang.${m}` as never, p as never) as never;
    const tool = NIULANG_TOOLS.find((t) => t.name === "niulang_sketch_edit")!;
    expect(tool.description).toMatch(/op:'trim'/);
    expect(tool.description).toMatch(/op:'text'/);
    const out = await tool.run({ sketch: "sign", item: "tag", title: "Sign", ops: [
      { op: "text", text: "Hi", size: 5, at: [2, 2] },
      { op: "add", element: { id: "l1", type: "line", from: [0, 0], to: [20, 0] } },
      { op: "add", element: { id: "l2", type: "line", from: [10, -5], to: [10, 5] } },
      { op: "trim", element: "l1", at: [15, 0] },
    ] }, call);
    expect(out).toMatch(/t1 text "Hi" 5 mm Liberation Sans at \(2, 2\)/);
    expect(out).toMatch(/Did: wrote text t1/);
    expect(out).toMatch(/Did: trimmed l1's end back to l2/);
    expect(out).not.toMatch(/t1-1 line/); // the outline pieces are summed up, not listed
  }, 120_000);
});
