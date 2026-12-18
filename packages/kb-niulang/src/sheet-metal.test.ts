/**
 * Sheet metal through the session's commands (batch 21 item G, Niulang D0184–D0188): an L-bracket made with
 * `niulang.feature.add` (a base flange from an inline closed sketch, an edge flange by its edge's ref name), edited,
 * unfolded with `niulang.sheet.flat` (the DXF written into the knowledge base and read back); a U-channel from an open
 * sketch as a new part; the agent tools' words.
 */
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { bendAllowance, FEATURE_SCHEMA_VERSION, type NiulangSessionMethods, parseFeature, readDxf, type Vec3 } from "@niulang/core";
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
const xy = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
const rect = (title: string, [x0, y0]: P, [x1, y1]: P) => ({
  title, plane: xy,
  elements: [
    { id: "a", type: "line" as const, from: [x0, y0] as P, to: [x1, y0] as P },
    { id: "b", type: "line" as const, from: [x1, y0] as P, to: [x1, y1] as P },
    { id: "c", type: "line" as const, from: [x1, y1] as P, to: [x0, y1] as P },
    { id: "d", type: "line" as const, from: [x0, y1] as P, to: [x0, y0] as P },
  ],
});

describe("batch 21 item G: sheet metal through the session", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-sheet-"));
    for (const [p, t] of Object.entries(newKbFiles("Sheet metal test"))) {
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

  it("an L-bracket: base flange (plate), edge flange by ref name, edited; unfolded to a DXF", async () => {
    const b = await join_(url, ben);
    const T = 2, R = 2, K = 0.4;
    const base = await b.call("niulang.feature.add", { item: "lbr", itemTitle: "L bracket", feature: { feature: "base-flange", title: "Plate", sketch: rect("Plate", [0, 0], [50, 30]), thickness: T, radius: R, kFactor: K } });
    expect(base.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(base.tree.result?.volume).toBeCloseTo(50 * 30 * T, 6);
    expect(base.text).toMatch(/2 mm sheet, bends R2, K 0\.4/);
    // The plate's x = 50 side by its ref's readable name.
    const fl = await b.call("niulang.feature.add", { item: "lbr", feature: { feature: "edge-flange", title: "Leg", edge: "Plate side b", length: 20 } });
    expect(fl.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    const vol = (len: number, ang = 90) => 50 * 30 * T + (ang / 360) * Math.PI * ((R + T) ** 2 - R ** 2) * 30 + (len - (R + T) * Math.tan((ang * Math.PI) / 360)) * 30 * T;
    expect(fl.tree.result?.volume).toBeCloseTo(vol(20), 4);
    expect(fl.text).toMatch(/20 mm \(outer corner\) up 90°/);
    const flat = await b.call("niulang.sheet.flat", { item: "lbr" });
    const BA = bendAllowance(90, R, K, T);
    expect(flat.size[0]).toBeCloseTo(50 + BA + 16, 6);
    expect(flat.size[1]).toBeCloseTo(30, 6);
    expect(flat.bends).toHaveLength(1);
    expect(flat.text).toMatch(/^Flat pattern 70\.398 × 30 mm, 2 mm sheet/);
    expect(flat.file).toMatch(/exports\/lbr-flat\.dxf$/);
    expect(existsSync(join(dir, flat.file!))).toBe(true);
    const dxf = readDxf(readFileSync(join(dir, flat.file!), "utf8"));
    expect(dxf.layers).toEqual(expect.arrayContaining(["VISIBLE", "THIN", "TEXT"]));
    expect(flat.svg).toMatch(/^<svg /);
    // A longer, steeper flange: rebuilt and unfolded again.
    const ed = await b.call("niulang.feature.edit", { feature: "lbr-edge-flange-1", set: { length: 25, angle: 60 } });
    expect(ed.tree.result?.volume).toBeCloseTo(vol(25, 60), 4);
    const flat2 = await b.call("niulang.sheet.flat", { item: "lbr", write: false });
    expect(flat2.file).toBeUndefined();
    expect(flat2.size[0]).toBeCloseTo(50 + bendAllowance(60, R, K, T) + 25 - (R + T) * Math.tan(Math.PI / 6), 6);
    // A hole after the sheet features: built, and since batch 22 L (D0207) cut in the flat pattern too.
    await b.call("niulang.feature.add", { item: "lbr", feature: { feature: "pocket", title: "Slot", sketch: { title: "Slot", plane: { ...xy, origin: [0, 0, 2] as Vec3 }, elements: [{ id: "o", type: "circle", center: [20, 15], radius: 3 }] }, type: "through-all" } });
    const flat3 = await b.call("niulang.sheet.flat", { item: "lbr", write: false });
    expect(flat3.text).toMatch(/Cut-outs from Slot are in it/);
    expect(flat3.cutouts).toBe(true);
    expect(flat3.area).toBeCloseTo(flat2.area - Math.PI * 9, 3);
    b.close();
  }, 240_000);

  it("a U-channel as a new part from an open sketch; a flange on the cap says why not", async () => {
    const b = await join_(url, ben);
    const ch = await b.call("niulang.feature.add", { item: "chn", itemTitle: "Channel", feature: { feature: "base-flange", sketch: { title: "U", plane: xy, elements: [
      { id: "l1", type: "line", from: [0, 40], to: [0, 0] }, { id: "l2", type: "line", from: [0, 0], to: [60, 0] }, { id: "l3", type: "line", from: [60, 0], to: [60, 40] }] }, thickness: 2, radius: 1, length: 30 } });
    expect(ch.features.map((f) => f.status.status)).toEqual(["ok"]);
    const flat = await b.call("niulang.sheet.flat", { item: "chn", write: false });
    expect(flat.size[0]).toBeCloseTo(140 - 2 * (2 * 1 - bendAllowance(90, 1, 0.4, 2)), 6);
    const bad = await b.call("niulang.feature.add", { item: "chn", feature: { feature: "edge-flange", edge: "ref-chn-base-flange-1-side-cap1", length: 10 } });
    expect(bad.features.at(-1)?.status).toMatchObject({ status: "failed" });
    expect(bad.features.at(-1)?.status.error).toMatch(/runs across a bend/);
    b.close();
  }, 240_000);

  it("batch 22 L: set-in flanges, a hem, a jog and a mitred corner through feature.add; a K-factor table; v9 flanges don't mitre", async () => {
    const b = await join_(url, ben);
    const T = 2, R = 2, K = 0.4;
    await b.call("niulang.feature.add", { item: "box", itemTitle: "Tray", feature: { feature: "base-flange", title: "Floor", sketch: rect("Floor", [0, 0], [50, 30]), thickness: T, radius: R, kFactor: K } });
    const a = await b.call("niulang.feature.add", { item: "box", feature: { feature: "edge-flange", title: "Side", edge: "Floor side b", length: 20 } });
    expect(a.features.map((f) => f.status.status)).toEqual(["ok", "ok"]);
    const w = await b.call("niulang.feature.add", { item: "box", feature: { feature: "edge-flange", title: "Back", edge: "Floor side c", length: 20 } });
    expect(w.features.map((f) => f.status.status)).toEqual(["ok", "ok", "ok"]);
    // The two walls meet at the corner: mitred by default (into the open corner, up to the 45° plane less 0.1 mm each).
    const leg = 20 - (R + T), gy = 0.2 / Math.SQRT2;
    const sector = (Math.PI / 4) * ((R + T) ** 2 - R ** 2);
    const plain = 50 * 30 * T + sector * (30 + 50) + leg * (30 + 50) * T;
    expect(w.tree!.result!.volume).toBeCloseTo(plain + 2 * leg * (6 - 2 * gy), 3);
    // Material inside on the left: the flange's outside face on the floor's old edge, the floor cut back R + T.
    const l = await b.call("niulang.feature.add", { item: "box", feature: { feature: "edge-flange", title: "Left", edge: "Floor side d", length: 20, bendType: "inside" } });
    expect(l.features.at(-1)?.status.status).toBe("ok");
    expect(l.text).toMatch(/bend inside/);
    expect(l.tree!.result!.volume).toBeCloseTo(w.tree!.result!.volume! - (R + T) * 30 * T + sector * 30 + leg * 30 * T, 3);
    // Set in at the next corner too: it hangs from what the left flange's cut left of the edge (46 mm), the corner open.
    const fr = await b.call("niulang.feature.add", { item: "box", feature: { feature: "edge-flange", title: "Front", edge: "Floor side a", length: 20, bendType: "inside" } });
    expect(fr.features.at(-1)?.status.status).toBe("ok");
    expect(fr.tree!.result!.volume).toBeCloseTo(l.tree!.result!.volume! - (R + T) * 46 * T + sector * 46 + leg * 46 * T, 3);
    // A hem on the side's tip and a jog on the floor's front edge.
    const h = await b.call("niulang.feature.add", { item: "box", feature: { feature: "hem", title: "Hem", edge: "ref-box-edge-flange-1-side-tip", hemType: "open", width: 6 } });
    expect(h.features.at(-1)?.status.status).toBe("ok");
    const j = await b.call("niulang.feature.add", { item: "box", feature: { feature: "jog", title: "Step", edge: "ref-box-edge-flange-2-side-tip", offset: 8, length: 10 } });
    expect(j.features.at(-1)?.status.status).toBe("ok");
    expect(j.text).toMatch(/8 mm up at 90°, then 10 mm/);
    const flat = await b.call("niulang.sheet.flat", { item: "box", write: false });
    expect(flat.bends.map((x) => x.angle)).toEqual([90, 90, 90, 90, 180, 90, 90]);
    expect(flat.text).toMatch(/7 bends/);
    // A K-factor table on the base: bends without their own K take its row for R / T = 1.
    await b.call("niulang.feature.edit", { feature: "box-base-flange-1", set: { kFactorTable: { standard: "ansi", rows: [[1, 0.33], [3, 0.45]], name: "shop" } } });
    const flat2 = await b.call("niulang.sheet.flat", { item: "box", write: false });
    // The hem's R 0.5 / T 2 = 0.25 also takes the first row.
    expect(flat2.bends.map((x) => x.kFactor)).toEqual([0.33, 0.33, 0.33, 0.33, 0.33, 0.33, 0.33]);
    expect(flat2.size[0]).not.toBeCloseTo(flat.size[0], 3);
    b.close();
  }, 240_000);

  it("a v9 edge flange reads with mitre off (parts made before build as they did)", () => {
    const v9 = { id: "f", kind: "feature", schemaVersion: 9, feature: "edge-flange", title: "Leg", body: "b", edge: "ref-x-side-b", length: 10 };
    expect(parseFeature(v9)).toMatchObject({ schemaVersion: FEATURE_SCHEMA_VERSION, mitre: false, bendType: "outside" });
    expect(parseFeature({ ...v9, schemaVersion: FEATURE_SCHEMA_VERSION })).toMatchObject({ mitre: true });
  });

  it("the agent tools say how", () => {
    const add = NIULANG_TOOLS.find((t) => t.name === "niulang_feature_add")!;
    expect(add.description).toMatch(/'base-flange'/);
    expect(add.description).toMatch(/'edge-flange'/);
    expect(NIULANG_TOOLS.find((t) => t.name === "niulang_sheet_flat")?.description).toMatch(/bend allowance/);
    for (const w of ["'hem'", "'jog'", "bendType", "mitre", "kFactorTable", "cut-outs"]) expect(add.description).toContain(w);
  });
});
