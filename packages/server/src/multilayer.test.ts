/**
 * 4-layer boards through the live session (batch 14 item 18, D0321–D0323) on KiCad's ecc83 demo started as the
 * design's own board: an agent's change of technology is a proposal Ben keeps; the layout rules' layer count
 * follows; a GND plane on In1.Cu fills; going back to 2 layers is refused while it's there; the autorouter
 * keeps signals off the plane layer and its proposal carries the refill. Needs KiCad's demos (skips without).
 */
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { collectDrcItems, outlineBox, topCell } from "@zhinu/board";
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

describe.skipIf(!have)("4-layer boards in the session (D0321–D0323)", () => {
  it("agent proposes 4 layers, Ben keeps it, a GND plane, refused going down, autoroute stays off the plane and refills it", { timeout: 300_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    await c.call("layout.start", { from: "board", replace: true });
    const techs = (await c.call("layout.technologies", {})).technologies;
    expect(techs.map((t) => [t.id, t.copper])).toEqual(expect.arrayContaining([["jlc-4layer-1.6mm", 4], ["jlc-6layer-1.6mm", 6]]));

    // The agent's change of technology is a proposal; the board doesn't change until Ben keeps it.
    const a = await connect(agent);
    const pr = await a.call("layout.setTechnology", { layers: 4, why: "Ben asked for GND and VDD planes inside" });
    expect(pr.proposal).toBeDefined();
    expect((await c.call("layout.get", {})).layout!.technology.id).not.toBe("jlc-4layer-1.6mm");
    await c.call("layout.decide", { proposal: pr.proposal!, names: "all", decision: "accepted", quote: "yes, 4 layers" });
    const db = (await c.call("layout.get", {})).layout!;
    expect(db.technology.id).toBe("jlc-4layer-1.6mm");
    expect(db.technology.stackup?.name).toBe("JLC04161H-7628");
    // One source for the layer count: the design's layout rules followed.
    expect((await c.call("state.get", {}))?.project.layout?.settings?.layers).toBe(4);
    // In1/In2 are empty; through-hole pads reach them.
    expect(collectDrcItems(db).some((i) => i.kind === "pad" && i.layer === "In1.Cu")).toBe(true);

    // A GND plane on In1.Cu, filled.
    const b = outlineBox(db)!;
    const outline = [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
    await c.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["In1.Cu"], fills: [], plane: true, clearance: 300_000, outline } }] as never, why: "GND plane" });
    await c.call("layout.pour.fill", {});
    const plane = (await c.call("layout.pour.list", {})).zones.find((z) => z.net === "GND" && z.layers.includes("In1.Cu"));
    expect(plane?.area["In1.Cu"] ?? 0).toBeGreaterThan(100);

    // Back to 2 layers: refused, saying what's on In1.Cu.
    await expect(c.call("layout.setTechnology", { layers: 2 })).rejects.toThrow(/In1\.Cu: 1 zone \(GND\)/);

    // Autoroute two signal nets (not GND): nothing on the plane layer (In2.Cu has no plane here, so it's routable),
    // the plane's refill is in the proposal.
    const pads = collectDrcItems(db).filter((i) => i.kind === "pad" && i.net && i.net !== "GND");
    const count = new Map<string, number>();
    for (const p of pads) if (p.layer === "B.Cu") count.set(p.net!, (count.get(p.net!) ?? 0) + 1);
    const nets = [...count].filter(([, k]) => k >= 2).map(([n]) => n).slice(0, 2);
    const r = await c.call("layout.route.autoroute", { nets, unroute: true });
    expect(r.proposal, r.text).toBeDefined();
    expect(r.text).not.toMatch(/In1\.Cu/);
    const prop = (await c.call("layout.get", {})).proposals.find((p) => p.id === r.proposal)!;
    const ops = (prop.ops ?? []) as { op: string; shape?: { layer: string; purpose: string }; command?: { op: string } }[];
    expect(ops.filter((o) => o.op === "add_shape" && o.shape!.purpose === "track" && o.shape!.layer === "In1.Cu")).toEqual([]);
    expect(ops.some((o) => o.op === "command" && o.command!.op === "set_zone")).toBe(true);
    await c.call("layout.decide", { proposal: r.proposal!, names: "all", decision: "accepted" });
    const after = (await c.call("layout.get", {})).layout!;
    const zone = (topCell(after).zones ?? []).find((z) => z.net === "GND" && z.layers.includes("In1.Cu"))!;
    expect(zone.fills.length).toBeGreaterThan(0);
    a.close();
    c.close();
  });
});
