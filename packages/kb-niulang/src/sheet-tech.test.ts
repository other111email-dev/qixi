/**
 * A sheet metal part in a technology, through the session's commands (batch 27 e14, Qixi Q0010, Niulang D0225): a 1.5 mm
 * aluminium base flange named in `jlccnc-sheet-metal` gets its bend radius from the shop's table (inner 1.25 mm), its
 * own radius overrides it, the tree and the flat pattern say what the DFM check found (small holes, holes too close, a
 * part too long), a knowledge base's own copy in `technologies/<id>/` is read before the shipped one, and a part that
 * names no technology is as before.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { Server } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { JLCCNC_SHEET_METAL, type NiulangSessionMethods, type Vec3 } from "@niulang/core";
import { serverEngine } from "@niulang/engine";
import { type Actor, connectSession, type Methods } from "@zhinu/core";
import { newKbFiles } from "@zhinu/kb";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { NIULANG_ADDON_ID, niulangAddon } from "./session-addon.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const join_ = (url: string, a: Actor) => connectSession<Methods & NiulangSessionMethods>(url, a, WebSocket as never);
type P = [number, number];
const xy = { origin: [0, 0, 0] as Vec3, normal: [0, 0, 1] as Vec3, xDir: [1, 0, 0] as Vec3 };
const plate = (title: string, w: number, h: number, holes: { c: P; r: number }[] = []) => ({
  title, plane: xy,
  elements: [
    { id: "a", type: "line" as const, from: [0, 0] as P, to: [w, 0] as P },
    { id: "b", type: "line" as const, from: [w, 0] as P, to: [w, h] as P },
    { id: "c", type: "line" as const, from: [w, h] as P, to: [0, h] as P },
    { id: "d", type: "line" as const, from: [0, h] as P, to: [0, 0] as P },
    ...holes.map((x, i) => ({ id: `h${i}`, type: "circle" as const, center: x.c, radius: x.r })),
  ],
});

describe("batch 27 e14: a base flange reads its sheet metal technology", () => {
  let dir: string, url: string, http: Server;
  beforeAll(async () => {
    process.env.ZHINU_FEATURES = NIULANG_ADDON_ID;
    process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "niulang-cfg-"));
    dir = mkdtempSync(join(tmpdir(), "niulang-smtech-"));
    for (const [p, t] of Object.entries(newKbFiles("Sheet metal technology test"))) {
      mkdirSync(join(dir, p, ".."), { recursive: true });
      writeFileSync(join(dir, p), t);
    }
    // The knowledge base's own shop: 2 mm sheet bends at outer R 5 (inner 3).
    const own = { ...JLCCNC_SHEET_METAL, id: "my-shop", name: "My shop", sheetMetal: { ...JLCCNC_SHEET_METAL.sheetMetal, bendRadius: { measured: "outer", rows: [[2, 5]], cite: { source: "A" } } } };
    mkdirSync(join(dir, "technologies/my-shop"), { recursive: true });
    writeFileSync(join(dir, "technologies/my-shop/technology.json"), JSON.stringify(own, null, 2));
    http = await serve(0, {}, { workspace: dir, addons: [niulangAddon()] });
    url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  }, 60_000);
  afterAll(() => {
    serverEngine().close();
    http?.close();
    delete process.env.ZHINU_FEATURES;
    rmSync(dir, { recursive: true, force: true });
  });

  it("1.5 mm aluminium: inner radius 1.25 mm from the table; its own radius overrides; no technology is as before", async () => {
    const b = await join_(url, ben);
    const base = await b.call("niulang.feature.add", { item: "al", itemTitle: "Al bracket", feature: { feature: "base-flange", title: "Plate", sketch: plate("Plate", 50, 30), thickness: 1.5, technology: "jlccnc-sheet-metal", material: "aluminium-5052" } });
    expect(base.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(base.text).toMatch(/1\.5 mm aluminium-5052 sheet \(jlccnc-sheet-metal\), bends R from the technology/);
    expect(base.text).toMatch(/jlccnc-sheet-metal: R1\.25 from jlccnc-sheet-metal: C §2\.4 Bending Outer R Corner Radius \(outer 2\.75 mm − 1\.5 mm sheet\); jlccnc-sheet-metal gives no K-factor: Niulang's own is used; DFM: no findings/);
    await b.call("niulang.feature.add", { item: "al", feature: { feature: "edge-flange", title: "Leg", edge: "Plate side b", length: 20 } });
    const flat = await b.call("niulang.sheet.flat", { item: "al", write: false });
    expect(flat.bends[0]!.radius).toBeCloseTo(1.25, 9);
    expect(flat.technology).toBe("jlccnc-sheet-metal");
    expect(flat.dfm).toEqual([]);
    expect(flat.text).toMatch(/DFM against jlccnc-sheet-metal: no findings\./);
    // Its own radius: kept, said so.
    const own = await b.call("niulang.feature.edit", { feature: "al-base-flange-1", set: { radius: 2 } });
    expect(own.text).toMatch(/bends R2 \(own, overrides the technology\)/);
    expect((await b.call("niulang.sheet.flat", { item: "al", write: false })).bends[0]!.radius).toBe(2);
    // No technology: R1 as before, no DFM.
    const plain = await b.call("niulang.feature.add", { item: "pl", itemTitle: "Plain", feature: { feature: "base-flange", sketch: plate("P", 40, 20), thickness: 1.5 } });
    expect(plain.text).toMatch(/1\.5 mm sheet, bends R1, K 0\.4/);
    expect(plain.text).not.toMatch(/DFM/);
    const pf = await b.call("niulang.sheet.flat", { item: "pl", write: false });
    expect(pf.dfm).toBeUndefined();
    b.close();
  }, 240_000);

  it("DFM: a 0.6 mm hole in 2 mm sheet, two holes 0.5 mm apart, a 900 mm part", async () => {
    const b = await join_(url, ben);
    const p = await b.call("niulang.feature.add", { item: "hp", itemTitle: "Holey", feature: { feature: "base-flange", sketch: plate("Holey", 900, 40, [{ c: [10, 10], r: 0.3 }, { c: [30, 20], r: 1.5 }, { c: [33.5, 20], r: 1.5 }]), thickness: 2, technology: "jlccnc-sheet-metal" } });
    expect(p.features.map((f) => f.status.status)).toEqual(["ok"]);
    expect(p.text).toMatch(/hole-min-diameter: a 0\.6 mm hole is smaller than 1 mm/);
    expect(p.text).toMatch(/hole-spacing: two holes 0\.5 mm apart \(edge to edge\), under 1 mm/);
    expect(p.text).toMatch(/max-length: the part is 900 mm long \(flat\), over 800 mm/);
    const flat = await b.call("niulang.sheet.flat", { item: "hp", write: false });
    expect(flat.dfm!.map((f) => f.rule).sort()).toEqual(["hole-min-diameter", "hole-spacing", "max-length"]);
    b.close();
  }, 240_000);

  it("a knowledge base's own technology (technologies/<id>/) is read; an unknown one or material is refused", async () => {
    const b = await join_(url, ben);
    const p = await b.call("niulang.feature.add", { item: "my", itemTitle: "Mine", feature: { feature: "base-flange", sketch: plate("M", 40, 20), thickness: 2, technology: "my-shop" } });
    expect(p.text).toMatch(/my-shop: R3 from my-shop/);
    await expect(b.call("niulang.feature.add", { item: "no", itemTitle: "No", feature: { feature: "base-flange", sketch: plate("N", 40, 20), thickness: 2, technology: "nowhere" } })).rejects.toThrow(/no sheet metal technology "nowhere"/);
    await expect(b.call("niulang.feature.add", { item: "no", itemTitle: "No", feature: { feature: "base-flange", sketch: plate("N", 40, 20), thickness: 2, technology: "jlccnc-sheet-metal", material: "copper" } })).rejects.toThrow(/offers no material "copper"/);
    b.close();
  }, 240_000);
});
