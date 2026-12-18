/**
 * Batch 21 item H (D0407): the board follows the person's Agent changes mode like the schematic does (D0380).
 * On a copy of dry run 2's USB LED (fixtures/led): an agent's autoroute in Auto (the default) is kept
 * as made (no proposal, tracks on the board, the agent's and AI-made in the layout history, layout_undo takes it
 * back); its placement (layout.propose, autoplace) likewise; in Manual the same calls are proposals again.
 */
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { topCell, unrouteOps } from "@zhinu/board";
import { type Actor, connectSession } from "@zhinu/core";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
delete process.env.ZHINU_AGENT_EDITS; // the real default: Auto

const REPO = join(import.meta.dirname, "../../..");
const ws = mkdtempSync(join(tmpdir(), "zhinu-ws-"));
cpSync(join(REPO, "fixtures/led/workspace"), ws, { recursive: true });
const LAYOUT = join(ws, "projects/usb-led/usb-led/hardware/layout");
writeFileSync(join(LAYOUT, "proposals.json"), "[]"); // start without dry run 2's pending route
process.env.ZHINU_KB = ws;
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_CACHE_DIR = mkdtempSync(join(tmpdir(), "zhinu-cache-"));
process.env.ZHINU_FEATURES = "layout";

const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "route-agent", model: "test-model", provider: "vitest (not an AI)", onBehalfOf: "Ben" };

let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close?.());

it("an agent's autoroute and placement are kept in Auto, proposals in Manual", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await bot.call("cell.open", { id: "my/usb-led" });
  const tracks = async () => topCell((await bot.call("layout.get", {})).layout!).shapes.filter((x) => x.purpose === "track").length;
  const pending = async () => (await bot.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending" || p.parts.some((x) => x.status === "pending")).length;
  // The fixture is dry run 2's finished board: Ben takes its route off first.
  await s.call("cell.open", { id: "my/usb-led" });
  await s.call("layout.edit", { ops: unrouteOps((await s.call("layout.get", {})).layout!), why: "start the test unrouted" });
  expect(await tracks()).toBe(0);

  // Auto: kept as made.
  const r = await bot.call("layout.route.autoroute", {});
  expect(r.kept).toBe(true);
  expect(r.proposal).toBeUndefined();
  expect(r.text).toMatch(/Kept as made/);
  expect(await tracks()).toBe(r.tracks);
  expect(await pending()).toBe(0);
  // The agent's, AI-made (kept ≠ verified, D0016).
  const last = (await bot.call("layout.history", {})).at(-1)!;
  expect(last).toMatchObject({ kind: "edit", actor: { kind: "agent", model: "test-model" } });
  expect(last.why).toMatch(/autorouter/);
  // Undoable as one step.
  await bot.call("layout.undo", {});
  expect(await tracks()).toBe(0);

  // Placement by the agent: kept too.
  const before = topCell((await bot.call("layout.get", {})).layout!).instances.find((i) => i.name === "R1")!.at;
  const p = await bot.call("layout.propose", { parts: [{ name: "R1", at: { x: 7, y: 5 }, why: "closer to J1's VBUS pad" }], why: "test placement" });
  expect(p.kept).toBe(true);
  expect(p.proposal).toBeUndefined();
  const after = topCell((await bot.call("layout.get", {})).layout!).instances.find((i) => i.name === "R1")!.at;
  expect(after).toEqual({ x: 7_000_000, y: 5_000_000 });
  expect(after).not.toEqual(before);

  // Manual: the same calls wait as proposals.
  await s.call("prefs.set", { prefs: { agentEdits: "propose" } });
  const q = await bot.call("layout.route.autoroute", {});
  expect(q.kept).toBeUndefined();
  expect(q.proposal).toBeTruthy();
  expect(q.text).toMatch(/Proposed as one change/);
  expect(await tracks()).toBe(0);
  const q2 = await bot.call("layout.propose", { parts: [{ name: "R1", at: { x: 8, y: 4 }, why: "back" }], why: "test placement" });
  expect(q2.proposal).toBeTruthy();
  expect(await pending()).toBe(2);
  // A person's autoroute stays a proposal to look at, whatever their setting (D0282).
  const h = await s.call("layout.route.autoroute", {});
  expect(h.proposal).toBeTruthy();
  // Back to Auto: the agent's kept route replaces the pending route proposal of the same nets (D0318).
  await s.call("prefs.set", { prefs: { agentEdits: "direct" } });
  const k = await bot.call("layout.route.autoroute", {});
  expect(k.kept).toBe(true);
  expect(k.text).toMatch(/replaces the pending route proposal/);
  expect((await bot.call("layout.get", {})).proposals.filter((p) => p.opsStatus === "pending")).toEqual([]);
  expect(await tracks()).toBe(k.tracks);

  // G47 / update_layout_nets: the fixture's schematic ties J1's shield to GND (dry run 2), and the board has it.
  const { runTool } = await import("@zhinu/agent");
  const { pinLocation } = await import("@zhinu/core");
  const ctx = { call: ((m: never, p: never) => bot.call(m, p)) as never, project: async () => (await bot.call("state.get", {}))?.project };
  expect((await runTool("update_layout_nets", {}, ctx)).text).toMatch(/already matches the schematic/);
  const gndPads = async () => topCell((await bot.call("layout.get", {})).layout!).instances.find((i) => i.name === "J1")!.pcb!.nets.filter((n) => n === "GND").length;
  expect(await gndPads()).toBe(6); // A12, B12 and the four shield pads
  // Untie it in the schematic (its GND symbol off, a no-connect flag on), and the board follows.
  const proj = (await bot.call("state.get", {}))!.project;
  const at = pinLocation(proj, "J1", "S1")!.at;
  const doc = Object.values(proj.sheets)[0]!;
  const gnd = doc.symbols.filter((x) => x.fields.Value === "GND").sort((a, b) => Math.hypot(a.at.x - at.x, a.at.y - at.y) - Math.hypot(b.at.x - at.x, b.at.y - at.y))[0]!;
  expect((await runTool("delete_part", { ref: gnd.fields.Reference, why: "test: shield floats again" }, ctx)).isError).toBe(false);
  expect((await runTool("no_connect", { pins: ["J1.S1"] }, ctx)).isError).toBe(false);
  const sync = await runTool("update_layout_nets", { why: "shield floats" }, ctx);
  expect(sync.text).toMatch(/Updated the board from the schematic:\nNets:\nJ1 pad S1: GND → unconnected-\(J1-SHIELD-PadS1\) \(4 pads\)/);
  expect(await gndPads()).toBe(2);
  s.close?.();
  bot.close?.();
});
