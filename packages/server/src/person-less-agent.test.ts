/**
 * Batch 40 q3 (trial finding 1): an agent acting for no person (a bridge on a computer with no git user name, given no
 * --on-behalf-of) places parts and draws: reading preferences gives it the defaults. Writing a person's preferences
 * still needs a person (D0016, Q0040).
 */
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Actor, connectSession } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";
import { afterAll, beforeAll, expect, it } from "vitest";
import { serve } from "./index.ts";
import { SymbolLibraries } from "./library.ts";
const KICAD_SYMBOLS = new SymbolLibraries().available;

process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-kb-"));
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
process.env.ZHINU_FEATURES = "core";
process.env.ZHINU_AGENT_EDITS = "direct";

const nobody: Actor = { kind: "agent", id: "claude-code-q3", model: "claude-opus-5-5", provider: "vitest (not an AI)" };
let url = "";
let close: () => void;
beforeAll(async () => {
  const http = await serve(0, {});
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  close = () => http.close();
});
afterAll(() => close());

it("an agent acting for no person places and draws, reads the default preferences, and can't write any", { timeout: 60_000 }, async () => {
  const c = await connectSession(url, nobody, WebSocket as never);
  const ctx: ToolContext = { call: (m, p) => c.call(m, p), project: async () => (await c.call("state.get", {}))?.project };
  const ok = async (tool: string, args: unknown) => {
    const r = await runTool(tool, args, ctx);
    if (r.isError) throw new Error(`${tool}: ${r.text}`);
    return r.text;
  };
  await ok("create_cell", { name: "q3-nobody", project: "q3" });
  await ok("place_library_part", { library: "generic", cell: "Battery", at: { x: 50.8, y: 76.2 }, rotation: 0, reference: "BT1", value: "3V" });
  if (KICAD_SYMBOLS) await ok("place_part", { part: "Device:R", at: { x: 76.2, y: 76.2 }, rotation: 0, reference: "R1", value: "10k" });
  await ok("draw_wire", { points: [{ x: 50.8, y: 63.5 }, { x: 63.5, y: 63.5 }] });
  const p = (await ctx.project())!;
  const refs = p.sheets[p.rootFile]!.symbols.map((s) => s.annotations[0]?.reference ?? s.fields["Reference"]);
  expect(refs).toContain("BT1");
  if (KICAD_SYMBOLS) expect(refs).toContain("R1");

  // The defaults, nobody's choice.
  const prefs = await c.call("prefs.get", {});
  expect(prefs.symbolStyle).toBeUndefined();
  expect(prefs.agentEdits).toBeDefined();
  // Writing preferences is a person's: refused.
  await expect(c.call("prefs.set", { prefs: { toolbar: true } })).rejects.toThrow(/doesn't act for a person/);
  c.close();
});
