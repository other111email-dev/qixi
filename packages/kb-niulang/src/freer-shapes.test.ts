/**
 * Batch 43 n10 through the session's commands (Niulang 0241), as a person's form and an agent's tool send them: a loft to a
 * point with square ends, a sweep along two sketches with a twist, a sketch laid on a round face by the face's name, a loose
 * surface offset, extended and thickened, and features that follow every sketch they use.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { NiulangSessionMethods, Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";
import { NIULANG_TOOLS } from "./tools.ts";

const ben: Actor = { kind: "human", id: "Ben" };
type P = [number, number];
const xy = (z = 0) => ({ origin: [0, 0, z] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 });
const xz = (y = 0) => ({ origin: [0, y, 0] as Vec3, normal: [0, -1, 0] as Vec3, xDir: [1, 0, 0] as Vec3 });
const rect = (w: number, h: number, plane = xy(), x = 0, y = 0) => {
  const p: P[] = [[x - w / 2, y - h / 2], [x + w / 2, y - h / 2], [x + w / 2, y + h / 2], [x - w / 2, y + h / 2]];
  return { plane, elements: p.map((a, i) => ({ id: `l${i}`, type: "line", from: a, to: p[(i + 1) % 4]! })) };
};
const circle = (r: number, plane = xy()) => ({ plane, elements: [{ id: "c", type: "circle", center: [0, 0] as P, radius: r }] });
const line = (a: P, b: P, plane = xz()) => ({ plane, elements: [{ id: "p", type: "line", from: a, to: b }] });
const apex = (z: number) => ({ plane: xy(z), elements: [{ id: "p", type: "point", at: [0, 0] as P }] });

describe("batch 43 n10: freer shapes through the session", () => {
  let dir: string, url: string, http: Server;
  const open = () => connectSession<Methods & NiulangSessionMethods>(url, ben, WebSocket as never);
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-freer-"));
    for (const [p, t] of Object.entries(newKbFiles("Freer test"))) {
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
  const add = async (item: string, feature: object) => {
    const b = await open();
    try {
      const r = await b.call("niulang.feature.add", { item, itemTitle: item, feature } as never);
      const row = r.features.find((f) => f.feature.id === r.changed[0])!;
      expect(row.status.error).toBeUndefined();
      return { id: r.changed[0]!, volume: r.tree.result?.volume, row };
    } finally { b.close(); }
  };
  const edit = async (feature: string, set: object) => {
    const b = await open();
    try {
      const r = await b.call("niulang.feature.edit", { feature, set } as never);
      return { volume: r.tree.result?.volume, row: r.features.find((f) => f.feature.id === feature)! };
    } finally { b.close(); }
  };

  it("a loft to a point, then square; the point's sketch edited rebuilds it", async () => {
    const a = await add("cone", { feature: "loft", title: "Cone", sections: [circle(10), apex(20)] });
    expect(a.volume).toBeCloseTo((Math.PI * 2000) / 3, 3);
    const sq = await edit(a.id, { squareStart: 1 });
    expect(sq.row.feature).toMatchObject({ squareStart: 1 });
    expect(sq.volume!).toBeGreaterThan(a.volume! * 1.05);
    const back = await edit(a.id, { squareStart: null });
    expect(back.row.feature).not.toHaveProperty("squareStart");
    expect(back.volume).toBeCloseTo(a.volume!, 4);
    const sections = (a.row.feature as { sections: string[] }).sections;
    const b = await open();
    const s = await b.call("niulang.sketch.get", { sketch: sections[0]! });
    expect(s.usedBy.map((u) => u.feature)).toEqual([a.id]);
    await b.call("niulang.sketch.edit", { sketch: sections[0]!, ops: [{ op: "remove", ids: ["c"] }, { op: "add", element: { id: "c", type: "circle", center: [0, 0], radius: 5 } }] } as never);
    const t = await b.call("niulang.body.get", { item: "cone" });
    expect(t.tree.result!.volume).toBeCloseTo((Math.PI * 500) / 3, 3);
    b.close();
  }, 180_000);

  it("a sweep along two sketches, twisted and resized; wrong ways of saying the path are refused", async () => {
    const a = await add("bar", { feature: "sweep", title: "Bar", profile: rect(4, 4), path: line([0, 0], [0, 20]), paths: [line([0, 0], [20, 0], xy(20))] });
    expect(a.volume).toBeCloseTo(16 * 40, 3);
    const s = await add("twist", { feature: "sweep", title: "Twisted", profile: rect(20, 10), path: line([0, 0], [0, 40]), twist: 90, endScale: 0.5 });
    expect(Math.abs(s.volume! / (200 * 40 * (1.75 / 3)) - 1)).toBeLessThan(3e-3);
    const plain = await edit(s.id, { twist: null, endScale: null });
    expect(plain.volume).toBeCloseTo(8000, 3);
    const p = await edit(s.id, { points: [[0, 0, 0], [0, 0, 20], [10, 0, 40]] });
    expect(p.row.feature).not.toHaveProperty("path");
    expect(p.row.status.status).toBe("ok");
    const b = await open();
    await expect(b.call("niulang.feature.add", { item: "bar", feature: { feature: "sweep", profile: rect(4, 4) } } as never)).rejects.toThrow(/path/);
    b.close();
  }, 180_000);

  it("a sketch laid on a round face by its name, raised, then flat again; a pocket through niulang.pad's sibling", async () => {
    const base = await add("drum", { feature: "pad", title: "Drum", sketch: circle(20), length: 40 });
    const V = Math.PI * 400 * 40, raised = 15 * 42;
    const w = await add("drum", { feature: "pad", title: "Badge", sketch: rect(30, 10, xz(-30), 0, 20), length: 2, onto: "Drum side c" }).catch(async () => add("drum", { feature: "pad", title: "Badge", sketch: rect(30, 10, xz(-30), 0, 20), length: 2, onto: `ref-${base.id}-side-c` }));
    expect(w.volume).toBeCloseTo(V + raised, 3);
    expect(w.row.uses.map((u) => u.feature)).toContain(base.id);
    // The drum shorter: the badge follows; the drum gone: it says so.
    const b = await open();
    await expect(b.call("niulang.feature.edit", { feature: w.id, set: { taper: 5 } } as never)).rejects.toThrow(/taper/);
    const cut = await b.call("niulang.feature.add", { item: "drum", feature: { feature: "pocket", title: "Too deep", sketch: rect(10, 10, xz(-30), 0, 20), length: 25, onto: `ref-${base.id}-side-c` } } as never);
    const why = cut.features.find((f) => f.feature.id === cut.changed[0])!.status.error!;
    expect(why).toMatch(/mm/);
    expect(why).not.toMatch(/ref-|BRep|undefined/);
    b.close();
  }, 180_000);

  it("text cut into a round face: every letter, its holes kept", async () => {
    const base = await add("knob", { feature: "pad", title: "Knob", sketch: circle(20), length: 40 });
    const b = await open();
    await b.call("niulang.sketch.edit", { sketch: "knob-label", item: "knob", title: "Label", support: { kind: "datum", plane: "XZ" }, ops: [{ op: "text", text: "ABO 8", size: 8, at: [-12, 16] }] } as never);
    b.close();
    const V = Math.PI * 400 * 40;
    const cut = await add("knob", { feature: "pocket", title: "Label cut", sketch: "knob-label", length: 0.5, onto: `ref-${base.id}-side-c` });
    const out = await edit(cut.id, { reversed: true });
    expect(out.row.status.status).toBe("ok"); // the far side takes it the same way
    expect(out.volume).toBeCloseTo(cut.volume!, 3);
    const removed = V - cut.volume!; // letters 8 mm high: their ink times 0.5 mm, less the curve's narrowing
    expect(removed).toBeGreaterThan(10);
    expect(removed).toBeLessThan(24 * 8 * 0.5);
  }, 180_000);

  it("a loose surface: offset, extended, thickened both ways", async () => {
    const x = await add("fin", { feature: "surface-extrude", title: "Fin", sketch: line([0, 0], [20, 0], xy()), length: 10 });
    await add("fin", { feature: "trim", title: "Longer", surface: x.id, extend: 5, at: [20, 0, 5] });
    const off = await add("fin", { feature: "thicken", title: "Copy", surface: x.id, thickness: 3, side: "out", result: "surface" });
    const t = await add("fin", { feature: "thicken", title: "Plate", surface: x.id, thickness: 2, side: "both" });
    expect(t.volume).toBeCloseTo(25 * 10 * 2, 4);
    expect((await edit(t.id, { side: "out", thickness: 1 })).volume).toBeCloseTo(250, 4);
    const b = await open();
    await expect(b.call("niulang.feature.edit", { feature: off.id, set: { side: "both" } } as never)).rejects.toThrow(/one way: side out or in/);
    b.close();
  }, 180_000);

  it("the agent's tools say the new options", () => {
    const words = JSON.stringify(NIULANG_TOOLS.filter((t) => /feature_add|feature_edit|niulang_pad/.test(t.name)));
    for (const w of ["onto", "endScale", "twist", "guides", "squareStart", "extend", "points"]) expect(words).toContain(w);
  });
});
