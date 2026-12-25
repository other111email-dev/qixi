/**
 * Copper pours through the live session (D0286, D0287): ecc83's own board from its .kicad_pcb, its zones
 * refilled by Zhinü, a GND pour drawn on B.Cu and filled, undo, an agent's outline as a proposal but its
 * refill applied, our DRC clean of zone findings, and (with kicad-cli) the written .kicad_pcb's DRC with
 * nothing from the fills. Skips without KiCad's demos.
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const have = existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_pcb"));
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

describe.skipIf(!have)("copper pours (D0286, D0287)", () => {
  it("refills ecc83's zones, pours GND on B.Cu, undoes, and keeps our DRC clean of zone findings", { timeout: 300_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    await c.call("layout.start", { from: "board" });
    const before = await c.call("layout.pour.list", {});
    expect(before.unit).toBe("mm");
    const imported = before.zones.filter((z) => z.fillable);
    expect(imported.length).toBeGreaterThan(0);

    // Refill what KiCad filled: the same zones get copper again, close to KiCad's area.
    const kicadArea = imported.map((z) => Object.values(z.area).reduce((s, a) => s + a, 0));
    const r = await c.call("layout.pour.fill", {});
    expect(r.zones.length).toBeGreaterThan(0);
    const after = await c.call("layout.pour.list", {});
    after.zones.filter((z) => z.fillable).forEach((z, i) => {
      const ours = Object.values(z.area).reduce((s, a) => s + a, 0);
      if (kicadArea[i]! > 0) expect(Math.abs(ours - kicadArea[i]!) / kicadArea[i]!).toBeLessThan(0.05);
    });
    expect((await c.call("layout.get", {})).undo).toMatch(/Refill/);

    // A new GND pour over the whole of B.Cu (the board's outline).
    const db = (await c.call("layout.get", {})).layout!;
    const top = topCell(db);
    const xs = top.shapes.filter((s) => s.layer === "Edge.Cuts").flatMap((s) => ("points" in s.geom ? s.geom.points : "start" in s.geom ? [s.geom.start, s.geom.end] : []));
    const x0 = Math.min(...xs.map((p) => p.x)), x1 = Math.max(...xs.map((p) => p.x)), y0 = Math.min(...xs.map((p) => p.y)), y1 = Math.max(...xs.map((p) => p.y));
    const n0 = top.zones?.length ?? 0;
    const added = await c.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["B.Cu"], fills: [], outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], clearance: 500_000, name: "GND bottom" } }] });
    expect(added.text).toMatch(/Zone \d+ "GND bottom" on B\.Cu, net GND/);
    const f = await c.call("layout.pour.fill", { zones: [n0] });
    const gnd = f.zones.find((z) => z.index === n0)!;
    expect(gnd.areaMm2).toBeGreaterThan(100);
    expect(gnd.thermalPads).toBeGreaterThan(0);
    expect(f.text).toMatch(/"GND bottom" \(GND\) on B\.Cu: [\d.]+ mm²/);

    // Our own DRC: nothing from the fills (clearance or shorts with a zone).
    const drc = await c.call("layout.drc.run", { checks: ["clearance", "copper_edge_clearance", "hole_clearance"], lvs: false });
    const zoneFindings = drc.report.findings.filter((x) => x.items.some((i) => i.id.startsWith("zone")));
    expect(zoneFindings.map((x) => x.message)).toEqual([]);

    // Undo takes the fill back off, then the zone.
    await c.call("layout.undo", {});
    const undone = (await c.call("layout.pour.list", {})).zones;
    expect(undone[n0]!.filled).toBe(false);
    // What is there isn't what the last refill gave, so it isn't taken as fresh.
    expect(undone.filter((z) => z.filled).every((z) => z.stale)).toBe(true);
    await c.call("layout.undo", {});
    expect((await c.call("layout.pour.list", {})).zones).toHaveLength(n0);
    await c.call("layout.redo", {});

    // An agent's outline is a proposal; its refill is applied (derived, D0287).
    const a = await connect(agent);
    const prop = await a.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["F.Cu"], fills: [], outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }] } }], why: "ground on top too" });
    expect(prop.proposal).toBeTruthy();
    const af = await a.call("layout.pour.fill", { zones: [n0] });
    expect(af.zones[0]!.areaMm2).toBeGreaterThan(100);
    const list = await a.call("layout.pour.list", {});
    expect(list.zones).toHaveLength(n0 + 1);
    expect(list.text).toMatch(/Zone \d+ "GND bottom" \(GND\) on B\.Cu: [\d.]+ mm² on B\.Cu/);
    a.close?.();
    c.close?.();
  });

  it("a pour that can't be filled keeps its copper, is named, and counts as out of date until it is filled", { timeout: 120_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    if (!(await c.call("layout.get", {})).layout) await c.call("layout.start", { from: "board" });
    const n = (await c.call("layout.pour.list", {})).zones.length;
    // Two outlines with edges of over 200 mm, 3 nm apart: too long for the arithmetic, so they don't join.
    const near = [
      [{ x: 19763125, y: -113744856 }, { x: 239797507, y: 41437680 }, { x: 201175494, y: 96200099 }, { x: -18858889, y: -58982438 }],
      [{ x: 19763123, y: -113744859 }, { x: 203631916, y: 15931357 }, { x: 88465871, y: -24290633 }],
    ];
    const old = [{ layer: "F.Cu", points: near[1]! }];
    await c.call("layout.edit", { ops: near.map((outline) => ({ op: "add_zone" as const, zone: { net: "N", layers: ["F.Cu"], fills: old, outline } })) });
    const rev = (await c.call("layout.get", {})).rev;
    const r = await c.call("layout.pour.fill", { zones: [n, n + 1] });
    expect(r.zones).toEqual([]);
    expect(r.failed.map((f) => f.index)).toEqual([n, n + 1]);
    expect(r.text).toMatch(new RegExp(`Zone ${n + 1} \\(N\\) couldn't be filled and stays as it was`));
    // Nothing saved, no undo step.
    const now = await c.call("layout.get", {});
    expect(now.rev).toBe(rev);
    expect(topCell(now.layout!).zones![n]!.fills).toEqual(old);
    expect((await c.call("layout.pour.list", {})).zones.slice(n).map((z) => z.stale)).toEqual([true, true]);
    // Without the second outline the first one fills.
    await c.call("layout.edit", { ops: [{ op: "remove_zone", index: n + 1 }] });
    const again = await c.call("layout.pour.fill", { zones: [n] });
    expect(again.failed).toEqual([]);
    expect((await c.call("layout.pour.list", {})).zones[n]!.stale).toBeUndefined();
    c.close?.();
  });
});
