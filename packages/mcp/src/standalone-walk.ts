/**
 * The tester's first walk with KiCad, ngspice and FreeCAD hidden (batch 38 b1, Q0041): a throwaway Qixi server
 * in this process, the agent tools through the same link the MCP bridge uses, one step per thing a tester does
 * first. Each step prints whether it worked, said plainly what is missing, or broke. Run it hidden:
 *
 *   scripts/standalone-check.sh -- node packages/mcp/src/standalone-walk.ts [--md out.md]
 *
 * Nothing leaves this machine: the 3D model fetch is pointed at a closed local port, and no model is configured.
 * It writes only into its own temp folders (removed at the end).
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { parseArgs } from "node:util";

const { values } = parseArgs({ options: { md: { type: "string" } } });
const tmp = mkdtempSync(join(tmpdir(), "zhinu-standalone-walk-"));
process.env.ZHINU_KB = join(tmp, "kb");
process.env.ZHINU_CONFIG_DIR = join(tmp, "config");
process.env.ZHINU_AGENT_EDITS = "auto";
process.env.ZHINU_KICAD_MODELS_URL = "http://127.0.0.1:9/"; // no downloads tonight: a closed port
process.env.ZHINU_FEATURES ??= "all";
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "ZHINU_MODEL", "ZHINU_PROVIDER"]) delete process.env[k];

const REPO = join(import.meta.dirname, "../../..");
const { runTool, SessionLink } = await import("@zhinu/agent");
const { connectSession } = await import("@zhinu/core");
const { serve } = await import("@zhinu/server");

const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
const url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
const link = new SessionLink(() => connectSession(url, { kind: "agent", id: "walk", model: "standalone-walk", provider: "script (not an AI)", onBehalfOf: "Ben" }, WebSocket as never));

interface Row { step: string; tool: string; ok: boolean; text: string }
const rows: Row[] = [];
async function step(what: string, tool: string, args: unknown): Promise<string> {
  let text: string, ok: boolean;
  try {
    const r = await runTool(tool, args, link);
    text = r.text; ok = !r.isError;
  } catch (e) {
    text = `THREW: ${(e as Error).stack ?? e}`; ok = false;
  }
  rows.push({ step: what, tool, ok, text });
  console.log(`\n### ${ok ? "ok " : "ERR"} ${what} (${tool} ${JSON.stringify(args)})\n${text.slice(0, 1500)}`);
  return text;
}
async function call(what: string, method: string, args: unknown): Promise<unknown> {
  let text: string, ok = true, out: unknown;
  try {
    out = await link.call(method as never, args as never);
    text = JSON.stringify(out).slice(0, 1500);
  } catch (e) {
    text = `ERROR: ${(e as Error).message}`; ok = false;
  }
  rows.push({ step: what, tool: method, ok, text });
  console.log(`\n### ${ok ? "ok " : "ERR"} ${what} (${method})\n${text}`);
  return out;
}

try {
  await step("which add-ons are on", "list_features", {});
  await step("new cell", "create_cell", { name: "Walk LED" });
  await step("place a generic resistor", "place_library_part", { kind: "resistor", value: "330", package: "0603", at: { x: 50, y: 50 } });
  await step("place a generic LED", "place_library_part", { kind: "led", package: "0603", at: { x: 80, y: 50 } });
  await step("place a generic capacitor", "place_library_part", { kind: "capacitor", value: "100n", package: "0603", at: { x: 50, y: 80 } });
  await step("place a generic op-amp", "place_library_part", { kind: "opamp", at: { x: 120, y: 60 } });
  await step("place a part from KiCad's libraries", "place_part", { part: "Device:R", value: "1k", at: { x: 50, y: 110 } });
  await step("search KiCad's libraries", "find_library_part", { text: "LM358" });
  await step("search parts", "search_parts", { query: "LM358" });
  await step("R1's pins", "get_part", { ref: "R1" });
  await step("D1's pins", "get_part", { ref: "D1" });
  await step("wire R1 to D1", "connect", { from: "R1.2", to: "D1.1" });
  await step("supply on R1", "add_power", { pin: "R1.1", symbol: "+5V" });
  await step("ground on D1", "add_power", { pin: "D1.2", symbol: "GND" });
  await step("ERC / check", "check_cell", {});
  await step("export to KiCad", "export_kicad", {});
  await step("export a netlist", "export_netlist", { format: "pads" });
  await step("export SPICE", "export_spice", {});
  await step("export PDF", "export_pdf", {});
  await step("BOM", "get_bom", {});
  await step("search footprints", "search_footprints", { query: "0603" });
  await step("show R1's footprint", "show_footprint", { ref: "R1" });
  await step("start a layout", "layout_start", { from: "schematic", width: 40, height: 30 });
  await step("place parts by the schematic", "place_by_schematic", {});
  await step("layout info", "layout_info", {});
  await step("autoroute", "autoroute", {});
  await step("DRC", "run_drc", {});
  await step("fab files", "write_fab_files", { dir: join(tmp, "fab") });
  await step("fetch a KiCad 3D model", "fetch_kicad_model", { footprint: "Resistor_SMD:R_0603_1608Metric" });
  await step("simulation setup", "sim_setup", {});
  await step("simulate (operating point)", "simulate", { analysis: { kind: "op" } });
  await step("read a datasheet", "datasheet_read", { path: join(REPO, "fixtures/datasheets/ZL3301.pdf"), mpn: "ZL3301" });
  await step("datasheet records", "datasheet_records", { mpn: "ZL3301" });
  await step("write a signal chain", "chain_write", { from: "R1.1", to: "D1.2", kind: "power", title: "LED path", text: "supply through R1 to the LED", stages: [{ name: "current limit", from: "R1", to: "R1" }, { name: "LED", from: "D1", to: "D1" }] });
  await step("show the chain", "chain_show", { chain: "LED path" });
  await step("FMEA rows", "fmea_rows", { ref: "R1" });
  await step("write an FMEA row", "fmea_write", { row: "R1.open", ref: "R1", mode: "open", cause: "cracked solder joint", effectText: "LED off" });
  await step("technician answer", "technician_answer", { question: "Why is the LED off?" });
  await step("technician answer, translated", "technician_answer", { question: "Warum ist die LED aus?", lang: "de" });
  await step("add knowledge", "add_knowledge", { facts: [{ target: "R1", kind: "role", text: "R1 sets the LED current" }], why: "walk" });
  await step("verify with another model", "verify_with_model", { items: ["R1"] });
  await step("the session's tools map", "open_tab", { tab: "settings" });
  await step("open a fixture with a source", "open_cell", { id: "fixture/sim_rc" });
  await step("simulate the fixture (operating point)", "simulate", { analysis: { kind: "op" } });
  await step("simulate the fixture (transient)", "simulate", { analysis: { kind: "tran", stop: "1m" } });
  await step("open a KiCad-library fixture", "open_cell", { id: "fixture/rc_filter" });
  await step("check its footprints", "check_footprints", {});
  await step("export it to KiCad", "export_kicad", {});
} finally {
  link.close();
  http.close();
}

const md = ["| Step | Tool | Result | What it said |", "|---|---|---|---|",
  ...rows.map((r) => `| ${r.step} | \`${r.tool}\` | ${r.ok ? "ok" : "**error**"} | ${r.text.replace(/\s+/g, " ").replace(/\|/g, "\\|").slice(0, 400)} |`)].join("\n");
if (values.md) writeFileSync(values.md, `${md}\n`);
rmSync(tmp, { recursive: true, force: true });
console.log(`\nstandalone walk: ${rows.filter((r) => r.ok).length} ok, ${rows.filter((r) => !r.ok).length} errors of ${rows.length}`);
process.exit(0);
