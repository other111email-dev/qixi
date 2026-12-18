/**
 * Zhinü's own board through the live session (D0260, D0261): place KiCad's ecc83 demo by schematic, edit it
 * (move, rotate, flip, lock, a shape), undo / redo, an agent's placement as a proposal a person keeps, and the
 * `.kicad_pcb` written from it passing `kicad-cli pcb drc` with nothing from the placement itself.
 * Needs KiCad's demos and footprint library (skips without); the DRC part needs kicad-cli.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { kicadFootprintDir } from "./export.ts";
import { serve } from "./index.ts";
process.env.ZHINU_AGENT_EDITS = "propose"; // written for Manual mode (D0041); Auto, the default since D0380, has its own tests

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "layout";

const DEMOS = process.env.KICAD_DEMOS_DIR ?? "/usr/share/kicad/demos";
const have = existsSync(join(DEMOS, "ecc83/ecc83-pp.kicad_sch")) && !!kicadFootprintDir();
const kicadCli = (() => {
  try {
    execFileSync("kicad-cli", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "chat-1", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, { demos: DEMOS });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());
const connect = (a: Actor) => connectSession(url, a, WebSocket as never);

describe.skipIf(!have)("the design's own board (D0260)", () => {
  it("places ecc83 by schematic, edits it with undo, and keeps an agent's proposal only when a person says so", { timeout: 120_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    expect((await c.call("layout.get", {})).layout).toBeNull();
    await expect(c.call("layout.edit", { ops: [] })).rejects.toThrow(/no layout of its own/);

    // Place by schematic: every part with a footprint, beside the outline, nets from the schematic.
    const started = await c.call("layout.start", { from: "schematic", size: { w: 80, h: 60 } });
    expect(started.text).toMatch(/Started the cell's own layout from the schematic/);
    expect(started.text).toMatch(/Placed \d+ parts? beside the outline/);
    let s = await c.call("layout.get", {});
    const db = s.layout!;
    const top = topCell(db);
    const names = top.instances.map((i) => i.name);
    expect(names).toEqual(expect.arrayContaining(["U1", "R1", "C1", "P1"]));
    expect(top.instances.every((i) => i.at.x > mm(80))).toBe(true); // beside the 80 mm outline
    expect(top.instances.some((i) => i.pcb!.nets.some((n) => n))).toBe(true);
    await expect(c.call("layout.start", { from: "schematic" })).rejects.toThrow(/has its own board already/);
    // board.get serves the projection.
    const b = await c.call("layout.file", {});
    expect(b).toMatchObject({ from: "layout" });
    expect(b!.board.footprints.length).toBe(top.instances.length);

    // Edits: one undo step per call.
    const r1 = top.instances.find((i) => i.name === "R1")!;
    const e = await c.call("layout.edit", { ops: [{ op: "move_to", name: "R1", at: { x: mm(20), y: mm(20) } }, { op: "rotate", names: ["R1"], by: 90 }], why: "test" });
    expect(e.text).toMatch(/R1 at \(20, 20\) mm[\s\S]*Turned R1 by 90°/);
    s = await c.call("layout.get", {});
    expect(topCell(s.layout!).instances.find((i) => i.name === "R1")).toMatchObject({ at: { x: mm(20), y: mm(20) }, rotation: 90 });
    expect(s.undo).toMatch(/R1 at/);
    await c.call("layout.undo", {});
    expect(topCell((await c.call("layout.get", {})).layout!).instances.find((i) => i.name === "R1")!.at).toEqual(r1.at);
    await c.call("layout.redo", {});
    // Flip, lock (a locked part refuses to move), a box on F.Cu.
    await c.call("layout.edit", { ops: [{ op: "flip", names: ["R1"] }, { op: "lock", names: ["R1"], locked: true }, { op: "add_shape", shape: { layer: "F.SilkS", purpose: "drawing", geom: { type: "polygon", points: [{ x: mm(2), y: mm(2) }, { x: mm(10), y: mm(2) }, { x: mm(10), y: mm(5) }, { x: mm(2), y: mm(5) }], width: 0, filled: true } } }] });
    s = await c.call("layout.get", {});
    const flipped = topCell(s.layout!).instances.find((i) => i.name === "R1")!;
    expect(flipped).toMatchObject({ locked: true, rotation: -90, pcb: { side: "bottom" } });
    expect(flipped.cell).toMatch(/~flip$/);
    await expect(c.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: { x: 1, y: 0 } }] })).rejects.toThrow(/R1 is locked/);

    // An agent's edit is a proposal; it can't keep it; the person can.
    const bot = await connect(agent);
    await bot.call("cell.open", { id: "demo/ecc83" });
    const p = await bot.call("layout.edit", { ops: [{ op: "move_to", name: "C1", at: { x: mm(30), y: mm(30) } }], why: "near U1" });
    expect(p.proposal).toBeTruthy();
    expect(topCell((await c.call("layout.get", {})).layout!).instances.find((i) => i.name === "C1")!.at.x).not.toBe(mm(30));
    const auto = await bot.call("layout.autoplace", {});
    expect(auto.text).toMatch(/Placement proposal: \d+ parts/);
    expect(auto.text).toMatch(/\[edge\]/); // connectors to the edge
    s = await c.call("layout.get", {});
    const pending = s.proposals.flatMap((x) => x.parts.filter((y) => y.status === "pending"));
    expect(pending.length).toBeGreaterThan(5);
    expect(pending.some((x) => x.name === "R1")).toBe(false); // locked
    await expect(bot.call("layout.decide", { names: "all", decision: "accepted" })).rejects.toThrow(/Agents don't decide/);
    const kept = await c.call("layout.decide", { names: "all", decision: "accepted" });
    expect(kept.text).toMatch(/Kept .* \(claude-opus-5-5's proposal, kept by Ben\)/);
    s = await c.call("layout.get", {});
    expect(s.proposals).toEqual([]);
    const placed = topCell(s.layout!).instances;
    for (const x of pending) expect(placed.find((i) => i.name === x.name)!.at).toEqual(x.at);

    // The board as .kicad_pcb, through KiCad's own DRC: nothing but unrouted connections (and courtyards, if the rule set crowded them).
    if (kicadCli) {
      const x = await c.call("layout.exportKicad", { drc: true });
      expect(x.drc?.ran).toBe(true);
      console.info(`ecc83 placed in Zhinü, ${x.drc!.text}`);
      const bad = Object.entries(x.drc!.byType).filter(([k]) => k.startsWith("error") && !/courtyards_overlap|unconnected/.test(k));
      expect(bad, x.drc!.text).toEqual([]);
      expect(x.drc!.unconnected).toBeGreaterThan(0);
    }
    bot.close();
    c.close();
  });

  it("starts from the KiCad board as it is", { timeout: 120_000 }, async () => {
    const c = await connect(ben);
    await c.call("cell.open", { id: "demo/ecc83" });
    const r = await c.call("layout.start", { from: "board", replace: true });
    expect(r.text).toMatch(/from its board file/);
    const s = await c.call("layout.get", {});
    expect(topCell(s.layout!).instances.length).toBe(15);
    expect(topCell(s.layout!).shapes.some((x) => x.purpose === "track")).toBe(true);
    c.close();
  });
});
