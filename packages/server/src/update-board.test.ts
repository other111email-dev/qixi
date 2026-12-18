/**
 * Batch 22 item F (D0420–D0422): update_layout_nets beyond nets: value, footprint, added and removed parts, in Auto and Manual (D0380).
 * On a copy of dry run 2's USB LED (fixtures/led): an agent's autoroute in Auto (the default) is kept
 * as made (no proposal, tracks on the board, the agent's and AI-made in the layout history, layout_undo takes it
 * back); its placement (layout.propose, autoplace) likewise; in Manual the same calls are proposals again.
 */
import { cpSync, mkdtempSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { outlineBox, topCell } from "@zhinu/board";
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


it("update_layout_nets carries value, footprint, added and removed parts", { timeout: 120_000 }, async () => {
  const s = await connectSession(url, ben, WebSocket as never);
  const bot = await connectSession(url, agent, WebSocket as never);
  await bot.call("cell.open", { id: "my/usb-led" });
  await s.call("cell.open", { id: "my/usb-led" });
  const { runTool } = await import("@zhinu/agent");
  const ctx = { call: ((m: never, p: never) => bot.call(m, p)) as never, project: async () => (await bot.call("state.get", {}))?.project };
  const top = async () => topCell((await bot.call("layout.get", {})).layout!);
  const lay = async () => (await bot.call("layout.get", {})).layout!;
  const inst = async (n: string) => (await top()).instances.find((i) => i.name === n);
  expect((await runTool("update_layout_nets", {}, ctx)).text).toMatch(/already matches the schematic/);

  // Value.
  const r1 = (await inst("R1"))!;
  expect((await runTool("set_field", { ref: "R1", field: "Value", value: "22k" }, ctx)).isError).toBe(false);
  const v = await runTool("update_layout_nets", {}, ctx);
  expect(v.text).toMatch(/R1: value .* → 22k/);
  expect((await inst("R1"))!.pcb!.value).toBe("22k");

  // Footprint: same place and turn, the new footprint's cell, a word about the 3D model.
  const fp0 = (await lay()).cells.find((c) => c.name === r1.cell)!.libId!;
  const fp1 = fp0.includes("0805") ? "Resistor_SMD:R_0603_1608Metric" : "Resistor_SMD:R_0805_2012Metric";
  expect((await runTool("set_field", { ref: "R1", field: "Footprint", value: fp1 }, ctx)).isError).toBe(false);
  const f = await runTool("update_layout_nets", {}, ctx);
  expect(f.text).toMatch(new RegExp(`R1: footprint .* → ${fp1}`));
  expect(f.text).toMatch(/3D model/);
  const r1b = (await inst("R1"))!;
  expect(r1b.at).toEqual(r1.at);
  expect((await lay()).cells.find((c) => c.name === r1b.cell)!.libId).toBe(fp1);
  expect(r1b.pcb!.nets.every((n) => n)).toBe(true);
  // Review (b22-review-zhinu): its texts (reference, value) come with it, not left where the new footprint was built.
  const near = (i: { at: { x: number; y: number }; pcb?: { labels: { geom: { type: string; at?: { x: number; y: number } } }[] } }) =>
    i.pcb!.labels.filter((l) => l.geom.type === "text").every((l) => Math.hypot(l.geom.at!.x - i.at.x, l.geom.at!.y - i.at.y) < 5_000_000);
  expect(r1b.pcb!.labels.length).toBeGreaterThan(0);
  expect(near(r1b)).toBe(true);

  // A part added: below the board, off the edge, with its nets.
  const placed = await runTool("place_part", { part: "Device:R", value: "1k", reference: "R90" }, ctx);
  expect(placed.isError).toBe(false);
  expect((await runTool("set_field", { ref: "R90", field: "Footprint", value: "Resistor_SMD:R_0603_1608Metric" }, ctx)).isError).toBe(false);
  const a = await runTool("update_layout_nets", {}, ctx);
  expect(a.text).toMatch(/R90: added/);
  const r90 = (await inst("R90"))!;
  expect(r90.pcb!.value).toBe("1k");
  const ob = outlineBox(await lay())!;
  expect(r90.at.y).toBeGreaterThan(ob.y1);
  expect(near(r90)).toBe(true);

  // Review (b22-review-zhinu): a board-only footprint (mounting hole: KiCad's FP_BOARD_ONLY) isn't in the schematic
  // and is never removed (board_netlist_updater.cpp, DeleteUnusedFootprints skips it).
  const L0 = await lay();
  const rc = L0.cells.find((c) => c.name === r90.cell)!;
  const hole = { ...rc, name: "MountingHole_review", libId: "MountingHole:MountingHole_3.2mm_M3", fp: { ...(rc.fp ?? {}), boardOnly: true } };
  const h1 = { ...r90, name: "H1", cell: hole.name, at: { x: ob.x0 + 3_000_000, y: ob.y0 + 3_000_000 }, pcb: { ...r90.pcb!, value: "MountingHole", nets: r90.pcb!.nets.map(() => null), labels: [] } };
  await bot.call("layout.edit", { ops: [{ op: "command", command: { op: "add_cell", cell: hole } }, { op: "command", command: { op: "place_instance", cell: L0.top, instance: h1 } }] as never, why: "test: a mounting hole" });
  expect(await inst("H1")).toBeTruthy();

  // A part removed: said in words with its tracks (the dry run's board is routed).
  const tracksBefore = (await top()).shapes.filter((x) => x.purpose === "track").length;
  const del = await runTool("delete_part", { ref: "D1", why: "test: not needed" }, ctx);
  expect(del.isError).toBe(false);
  const d = await runTool("update_layout_nets", {}, ctx);
  expect(d.text).toMatch(/D1: removed/);
  expect(d.text).toMatch(/keep their \d+ tracks?/);
  expect(await inst("D1")).toBeUndefined();
  expect(await inst("H1")).toBeTruthy();
  expect((await top()).shapes.filter((x) => x.purpose === "track").length).toBe(tracksBefore);
  // Auto: AI, one undo step each.
  expect((await bot.call("layout.history", {})).at(-1)!).toMatchObject({ actor: { kind: "agent" } });
  await bot.call("layout.undo", {});
  expect(await inst("D1")).toBeTruthy();

  // Manual: a proposal, the board waits.
  await s.call("prefs.set", { prefs: { agentEdits: "propose" } });
  expect((await runTool("set_field", { ref: "R1", field: "Value", value: "33k" }, ctx)).isError).toBe(false);
  const m = await runTool("update_layout_nets", {}, ctx);
  expect(m.text).toMatch(/^Proposed the board from the schematic/);
  expect((await inst("R1"))!.pcb!.value).toBe("22k");
  s.close?.();
  bot.close?.();
});
