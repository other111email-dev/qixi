/**
 * Teardrops and stitching vias through the live session (D0551), on ecc83's own board: a person's are done at once as one
 * undo step, with the pours filled again round them; an agent's wait as one proposal and are kept whole; they are there
 * again when the board is read back. Skips without KiCad's demos.
 */
import { existsSync, mkdtempSync, readdirSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fillZones, JLC_2LAYER, LAYOUT_SCHEMA_VERSION, type Layout, poly, resolveRules, topCell, zoneFill } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { TOOLS } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { readLayoutView } from "./layout-store.ts";
import { planTouchup } from "./touchup-worker.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // Manual mode (D0041)

const WS = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_KB = WS;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { demos: DEMOS });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe.skipIf(!existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_pcb")))("board touch-ups in the session (D0551)", () => {
  it("a person's at once, an agent's as a proposal; both undone as one, and kept in the file", { timeout: 600_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    await c.call("layout.start", { from: "board" });
    const board = async () => topCell((await c.call("layout.get", {})).layout!);
    const drops = async () => ((await board()).zones ?? []).filter((z) => z.teardrop).length;

    // The whole board.
    const add = await c.call("layout.teardrops", { action: "add" });
    expect(add.made).toBeGreaterThan(10);
    expect(add.text).toContain("One undo step.");
    expect(add.errors!.after).toBeLessThanOrEqual(add.errors!.before);
    expect(await drops()).toBe(add.made);
    // Not among the pours, and the pour round them is up to date.
    const pours = await c.call("layout.pour.list", {});
    expect(pours.zones).toHaveLength(1);
    expect(pours.zones[0]!.stale).toBeUndefined();
    expect(pours.text).toContain(`And ${add.made} teardrops`);
    // One part's off, then back in one step.
    const off = await c.call("layout.teardrops", { action: "remove", parts: ["R1"] });
    expect(off.removed).toBeGreaterThan(0);
    await c.call("layout.undo", {});
    expect(await drops()).toBe(add.made);
    // A part moved away: its teardrops go in the same step.
    const moved = await c.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: { x: 0, y: -60_000_000 } }] });
    expect(moved.text).toMatch(/Teardrops: \d+ taken off/);
    await c.call("layout.undo", {});
    expect(await drops()).toBe(add.made);

    // Stitching needs copper on both sides: it says so, then goes in as an agent's proposal.
    await expect(c.call("layout.stitch", { action: "add" })).rejects.toThrow(/No net has pours on two copper layers/);
    const xs = (await board()).shapes.filter((s) => s.layer === "Edge.Cuts").flatMap((s) => ("points" in s.geom ? s.geom.points : "start" in s.geom ? [s.geom.start, s.geom.end] : []));
    const x0 = Math.min(...xs.map((p) => p.x)), x1 = Math.max(...xs.map((p) => p.x)), y0 = Math.min(...xs.map((p) => p.y)), y1 = Math.max(...xs.map((p) => p.y));
    await c.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["F.Cu"], fills: [], outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], clearance: 500_000, name: "GND top" } }] });
    await c.call("layout.pour.fill", {});
    const a = await connect(agent);
    await a.call("cell.open", { id: "demo/ecc83" });
    const n = (await board()).vias?.length ?? 0;
    const tool = TOOLS.find((t) => t.name === "stitching_vias")!;
    const said = await tool.run({ action: "add", pitch: 6 } as never, a as never);
    expect(said).toMatch(/GND vias .* on a 6 mm grid, as the set "GND stitching 1"/);
    expect(said).toContain("Proposed as one change");
    expect(said).toContain("finds nothing new");
    expect((await board()).vias?.length ?? 0).toBe(n);
    const st = await c.call("layout.get", {});
    expect(st.proposals).toHaveLength(1);
    const kept = await c.call("layout.decide", { names: "all", decision: "accepted" });
    expect(kept.rev).toBeGreaterThan(st.rev);
    const vias = (await board()).vias!.filter((v) => v.stitch);
    expect(vias.length).toBeGreaterThan(5);
    const list = await c.call("layout.stitch", { action: "list" });
    expect(list.sets).toMatchObject([{ set: "GND stitching 1", net: "GND", kind: "grid", vias: vias.length, pitch: 6 }]);
    // Off again, as one.
    expect((await c.call("layout.stitch", { action: "remove", set: "GND stitching 1" })).removed).toBe(vias.length);
    await c.call("layout.undo", {});

    // Read back from its file: teardrops with their settings, the vias with their set.
    const view = join(WS, readdirSync(WS, { recursive: true, encoding: "utf8" }).find((f) => f.endsWith("views/layout/layout.jsonl"))!, "..");
    const file = topCell(readLayoutView(view, { refill: false }).db!);
    expect(file.zones!.filter((z) => z.teardrop && z.teardropShape)).toHaveLength(await drops());
    expect(file.vias!.filter((v) => v.stitch === "GND stitching 1")).toHaveLength(vias.length);
    a.close();
    c.close();
  });

  /** Open a cell, start its layout if it has none, and save it until it was saved `rev` times. */
  const opened = async (c: Awaited<ReturnType<typeof connect>>, id: string, from: "board" | "blank", rev = 0) => {
    await c.call("cell.open", { id });
    let l = await c.call("layout.get", {});
    if (!l.layout) await c.call("layout.start", from === "board" ? { from } : { from, size: { w: 50, h: 50 } });
    while ((l = await c.call("layout.get", {})).rev < rev) await c.call("layout.edit", { ops: [{ op: "add_shape", shape: { layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [{ x: 0, y: l.rev * 1000 }, { x: 1000, y: l.rev * 1000 }], width: 100_000, ends: "round" } } }] });
    return l;
  };

  it("a result never lands in another cell opened meanwhile, though both were saved as often", { timeout: 300_000 }, async () => {
    const c = await connect(ben);
    for (const work of [() => c.call("layout.teardrops", { action: "add" }), () => c.call("layout.pour.fill", {})]) {
      const most = Math.max((await opened(c, "demo/ecc83", "board")).rev, (await opened(c, "demo/pic_programmer", "blank")).rev);
      const before = await opened(c, "demo/pic_programmer", "blank", most);
      expect((await opened(c, "demo/ecc83", "board", most)).rev).toBe(before.rev);
      const done = expect(work()).rejects.toThrow(/Another cell is open now: nothing was .* in the cell it was for/);
      await c.call("cell.open", { id: "demo/pic_programmer" });
      await done;
      const after = await c.call("layout.get", {});
      expect([after.rev, after.layout]).toEqual([before.rev, before.layout]);
    }
    c.close();
  });

  it("teardrops made again after an edit keep the clearance the design check asks for", { timeout: 300_000 }, async () => {
    const c = await connect(ben);
    await opened(c, "demo/pic_programmer", "blank");
    const nm = (v: number) => Math.round(v * 1e6), track = (id: string, net: string, x0: number, y0: number, x1: number, y1: number, w = 0.25) => ({ op: "add_shape" as const, shape: { id, layer: "F.Cu", net, purpose: "track" as const, geom: { type: "path" as const, points: [{ x: nm(x0), y: nm(y0) }, { x: nm(x1), y: nm(y1) }], width: nm(w), ends: "round" as const } } });
    await c.call("layout.edit", { ops: [
      { op: "add_via", via: { at: { x: nm(20), y: nm(20) }, net: "A", diameter: nm(1.6), drill: nm(0.8), from: "F.Cu", to: "B.Cu", tented: [] } },
      track("a", "A", 20, 20, 30, 20), track("b", "B", 21.2, 15, 21.2, 19.1),
    ] });
    const view = join(WS, readdirSync(WS, { recursive: true, encoding: "utf8" }).find((f) => /pic_programmer.*views\/layout\/layout\.jsonl$/.test(f))!, "..");
    writeFileSync(join(view, "layout.kicad_pro"), JSON.stringify({ board: { design_settings: { rules: { min_clearance: 0.6 } } }, net_settings: { classes: [{ name: "Default", clearance: 0.6, track_width: 0.25, via_diameter: 0.8, via_drill: 0.4 }] } }));
    /** From B's track to the nearest teardrop's copper. */
    const apart = async () => {
      const top = topCell((await c.call("layout.get", {})).layout!), b = top.shapes.find((s) => s.id === "b")!.geom as { points: { x: number; y: number }[] };
      const drops = top.zones!.filter((z) => z.teardrop);
      expect(drops.length).toBeGreaterThan(0);
      return Math.min(...drops.map((z) => poly.featureDistance({ rings: zoneFill(z, "F.Cu"), r: 0 }, { segs: [[b.points[0]!, b.points[1]!]], r: nm(0.125) }, nm(5)).d)) / 1e6;
    };
    expect((await c.call("layout.teardrops", { action: "add", trackEnds: true })).made).toBeGreaterThan(0);
    expect(await apart()).toBeGreaterThanOrEqual(0.599);
    // A little along: the teardrop is made again, by the same rules.
    const moved = await c.call("layout.edit", { ops: [{ op: "command", command: { op: "set_shape", cell: "board", id: "b", geom: track("b", "B", 21.3, 15, 21.3, 19.15).shape.geom } }] });
    expect(moved.rev).toBeGreaterThan(0);
    expect(await apart()).toBeGreaterThanOrEqual(0.599);
    const again = await c.call("layout.edit", { ops: [{ op: "command", command: { op: "set_shape", cell: "board", id: "a", geom: track("a", "A", 20, 20, 30, 20, 0.3).shape.geom } }] });
    expect(again.text).toMatch(/Teardrops: \d+ made again/);
    expect(await apart()).toBeGreaterThanOrEqual(0.599);
    // Lists no board needs are refused before anything starts.
    await expect(c.call("layout.stitch", { action: "add", area: Array.from({ length: 201 }, (_, k) => ({ x: k, y: k * k })) })).rejects.toThrow(/The area has 201 corners: 200 at most/);
    await expect(c.call("layout.teardrops", { action: "add", pads: Array.from({ length: 1001 }, (_, k) => `R${k}.1`) })).rejects.toThrow(/1001 pads: 1000 at most/);
    c.close();
  });
});

describe("the touch-up worker's plan (D0551)", () => {
  const nm = (v: number) => Math.round(v * 1e6), rect = (x0: number, y0: number, x1: number, y1: number) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]].map(([x, y]) => ({ x: nm(x!), y: nm(y!) }));
  it("only pours that were filled for the result count as up to date; one without a net is left alone by vias", { timeout: 120_000 }, () => {
    const pour = (id: string, net: string | null, layer: string, r: ReturnType<typeof rect>, priority = 0) => ({ id, net, layers: [layer], fills: [], outline: r, clearance: nm(0.3), priority });
    const db: Layout = {
      layoutSchemaVersion: LAYOUT_SCHEMA_VERSION, technology: JLC_2LAYER, top: "board", source: { format: "zhinu", files: [] }, warnings: [],
      cells: [{
        name: "board", instances: [], vias: [], shapes: [{ id: "e", layer: "Edge.Cuts", purpose: "outline", geom: { type: "polygon", points: rect(0, 0, 40, 30), width: nm(0.1), filled: false } }],
        zones: [pour("f", "GND", "F.Cu", rect(0.5, 0.5, 39.5, 29.5)), pour("b", "GND", "B.Cu", rect(0.5, 0.5, 39.5, 29.5)), pour("bare", null, "B.Cu", rect(20, 2, 38, 28), 1), pour("v", "VCC", "F.Cu", rect(2, 2, 8, 8), 2)],
      }],
    };
    const rules = resolveRules(db), full = fillZones(db, rules).db;
    // Not known to be up to date: all with a net are filled first, the bare one isn't, so it isn't said to be.
    const old = planTouchup(full, rules, { what: "stitch", options: { pitch: nm(4) } });
    expect(old.made).toBeGreaterThan(5);
    expect(old.errors.after).toBeLessThanOrEqual(old.errors.before);
    expect(old.current.sort()).toEqual(["b", "f", "v"]);
    // Up to date before: still so, all of them, since the vias stay off the bare one.
    const fresh = planTouchup(full, rules, { what: "stitch", options: { pitch: nm(4) } }, true);
    expect(fresh.current.sort()).toEqual(["b", "bare", "f", "v"]);
    expect(fresh.ops.flatMap((o) => (o.op === "command" && o.command.op === "add_vias" ? o.command.vias : [])).some((v) => v.at.x > nm(20) && v.at.x < nm(38) && v.at.y > nm(2) && v.at.y < nm(28))).toBe(false);
  });
});
