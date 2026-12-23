#!/usr/bin/env node
/**
 * The packaged checks' probe of Qixi's own bridge (batch 40 c2, Q0049 point 11): run the `qixi` entry Setup wrote into
 * an AI app's settings file exactly as that app would (its command, args and env over this environment), list the
 * tools, and call one Zhinü tool (`list_cells`) and one Niulang tool (`niulang_cells`), then create a cell and place a
 * resistor in it (batch 40 q3: an agent acting for whoever is at a computer with no git user name). Prints one line;
 * exit 1 if a tool is missing or fails. The bridge's own words (stderr: where it found Qixi) go to <stderr file>.
 *   node apps/setup/src/bridge-probe.ts <settings file> <stderr file> [kicad]
 *     kicad: the app carries KiCad's libraries (Zhinü D0523), so a named chip must be found and placed with its footprint
 *
 * And the step before it, as Setup's Connect page does on a click ("Switch to Qixi's own bridge"): plan the change
 * for one AI app from the installed Qixi's install.json (this home), then apply that plan (backup first).
 *   node apps/setup/src/bridge-probe.ts connect <claude-desktop|claude-code|copilot-cli|vscode>
 */
import { createWriteStream, readFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ToolListChangedNotificationSchema } from "@modelcontextprotocol/sdk/types.js";
import { AI_APPS, applyConnect, planConnect } from "./core/connect.ts";
import { detect } from "./core/install.ts";
import { hostEnv } from "./core/platform.ts";

if (process.argv[2] === "connect") {
  const e = hostEnv();
  const id = process.argv[3] as (typeof AI_APPS)[number]["id"];
  const mcp = detect(e).record?.mcp;
  if (!mcp) {
    console.log("bridge-probe: FAILED: install.json has no bridge entry (mcp)");
    process.exit(1);
  }
  const plan = planConnect(e, id, mcp);
  const r = plan.action === "write" ? applyConnect(e, plan) : { ok: false, message: plan.reason ?? plan.action };
  console.log(`bridge-probe: connect ${id}: ${r.ok ? "ok" : "FAILED"}: ${r.message}`);
  process.exit(r.ok ? 0 : 1);
}

const [file, errFile, carried] = process.argv.slice(2);
if (!file || !errFile) throw new Error("usage: bridge-probe.ts <settings file> <stderr file>");
const entry = (JSON.parse(readFileSync(file, "utf8")) as { mcpServers?: Record<string, { command: string; args?: string[]; env?: Record<string, string> }> }).mcpServers?.["qixi"];
if (!entry) {
  console.log(`bridge-probe: FAILED: no "qixi" entry in ${file}`);
  process.exit(1);
}
const env = { ...Object.fromEntries(Object.entries(process.env).filter((x): x is [string, string] => typeof x[1] === "string")), ...(entry.env ?? {}) };
const client = new Client({ name: "bridge-probe", version: "1.0.0" });
const transport = new StdioClientTransport({ command: entry.command, args: entry.args ?? [], env, stderr: "pipe" });
const log = createWriteStream(errFile);
transport.stderr?.pipe(log);
const fail = (why: string): never => {
  console.log(`bridge-probe: FAILED: ${why}`);
  process.exit(1);
};
setTimeout(() => fail("timed out after 120 s"), 120_000).unref();

let changed = () => {};
client.setNotificationHandler(ToolListChangedNotificationSchema, async () => changed());
await client.connect(transport);
const names = async () => (await client.listTools()).tools.map((t) => t.name);
// The first call connects (starting Qixi when it isn't running); add-on tools (niulang_*) follow once the session says
// which add-ons are on (tools/list_changed).
const text = (r: unknown) => ((r as { content?: { type: string; text?: string }[] }).content ?? []).filter((c) => c.type === "text").map((c) => c.text).join(" ");
const cells = await client.callTool({ name: "list_cells", arguments: {} });
if ((cells as { isError?: boolean }).isError) fail(`list_cells: ${text(cells).slice(0, 300)}`);
let tools = await names();
for (const until = Date.now() + 30_000; !tools.includes("niulang_cells") && Date.now() < until; ) {
  await new Promise<void>((r) => {
    changed = r;
    setTimeout(r, 1_000);
  });
  tools = await names();
}
if (!tools.includes("niulang_cells")) fail(`no niulang_cells among ${tools.length} tools`);
const ncells = await client.callTool({ name: "niulang_cells", arguments: {} });
if ((ncells as { isError?: boolean }).isError) fail(`niulang_cells: ${text(ncells).slice(0, 300)}`);
// Batch 40 q3 (trial finding 1): the agent draws, on a home with no git user name (the check's fake home has none).
// A new cell, a resistor from the generic library (shipped, no KiCad needed), and KiCad's Device:R where KiCad's
// symbol libraries are on this computer; then the cell's summary must name what was placed.
const call = async (name: string, args: Record<string, unknown>) => {
  const r = await client.callTool({ name, arguments: args });
  return { ok: !(r as { isError?: boolean }).isError, text: text(r) };
};
const made = await call("create_cell", { name: "bridge-check", project: "bridge-check" });
if (!made.ok) fail(`create_cell: ${made.text.slice(0, 300)}`);
const r1 = await call("place_library_part", { library: "generic", cell: "R", at: { x: 50.8, y: 50.8 }, rotation: 0, reference: "R1", value: "10k" });
if (!r1.ok) fail(`place_library_part generic R: ${r1.text.slice(0, 300)}`);
const r2 = await call("place_part", { part: "Device:R", at: { x: 76.2, y: 50.8 }, rotation: 0, reference: "R2", value: "1k" });
if (carried === "kicad" && !r2.ok) fail(`place_part Device:R, with KiCad's libraries in the app: ${r2.text.slice(0, 300)}`);
let chip = "";
if (carried === "kicad") {
  const footprint = "Package_SO:SOIC-8_3.9x4.9mm_P1.27mm";
  for (const [tool, args, want] of [
    ["place_part", { part: "Timer:NE555D", at: { x: 101.6, y: 76.2 }, rotation: 0, reference: "U1" }, "U1"],
    ["get_part", { ref: "U1" }, footprint],
    ["search_footprints", { query: "SOIC-8 3.9x4.9" }, footprint],
  ] as const) {
    const r = await call(tool, args);
    if (!r.ok || !r.text.includes(want)) fail(`${tool} with KiCad's libraries in the app: ${r.text.slice(0, 300)}`);
  }
  chip = `, Timer:NE555D placed with ${footprint}`;
}
const kicad = r2.ok ? "placed" : /librar|not found|no symbol/i.test(r2.text) ? "skipped (no KiCad symbol libraries here)" : fail(`place_part Device:R: ${r2.text.slice(0, 300)}`);
const summary = await call("cell_summary", {});
if (!summary.ok || !/\bR1\b/.test(summary.text) || (r2.ok && !/\bR2\b/.test(summary.text))) fail(`the placed parts aren't in the cell: ${summary.text.slice(0, 300)}`);
await client.close();
console.log(`bridge-probe: ok: ${tools.length} tools; list_cells: ${text(cells).replace(/\s+/g, " ").slice(0, 80)}; niulang_cells: ${text(ncells).replace(/\s+/g, " ").slice(0, 80)}; placed R1 (generic), Device:R ${kicad}${chip}`);
process.exit(0);
