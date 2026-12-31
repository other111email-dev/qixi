/**
 * Teardrops and stitching vias through the live session (D0551), on ecc83's own board: a person's are done at once as one
 * undo step, with the pours filled again round them; an agent's wait as one proposal and are kept whole; they are there
 * again when the board is read back. Skips without KiCad's demos.
 */
import { existsSync, mkdtempSync, readdirSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { TOOLS } from "@zhinu/agent";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { serve } from "./index.ts";
import { readLayoutView } from "./layout-store.ts";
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
    expect(file.vias!.filter((v) => v.stitch?.set === "GND stitching 1")).toHaveLength(vias.length);
    a.close();
    c.close();
  });
});
