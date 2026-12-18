#!/usr/bin/env node
/**
 * The packaged checks' probe of Qixi's own bridge (batch 40 c2, Q0049 point 11): run the `qixi` entry Setup wrote into
 * an AI app's settings file exactly as that app would (its command, args and env over this environment), list the
 * tools, and call one Zhinü tool (`list_cells`) and one Niulang tool (`niulang_cells`). Prints one line; exit 1 if
 * either tool is missing or fails. The bridge's own words (stderr: where it found Qixi) go to <stderr file>.
 *   node apps/setup/src/bridge-probe.ts <settings file> <stderr file>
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

const [file, errFile] = process.argv.slice(2);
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
const fail = (why: string) => {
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
await client.close();
console.log(`bridge-probe: ok: ${tools.length} tools; list_cells: ${text(cells).replace(/\s+/g, " ").slice(0, 80)}; niulang_cells: ${text(ncells).replace(/\s+/g, " ").slice(0, 80)}`);
process.exit(0);
