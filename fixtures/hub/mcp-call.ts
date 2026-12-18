/**
 * A tiny MCP client for the USB hub dry run (docs/dry-run-1.md): starts Zhinü's MCP bridge
 * (packages/mcp/src/main.ts) against a dev server and calls its tools the way an agent's MCP
 * client would. Written by claude-opus-5-5 for batch 12 item 5; not product code.
 *
 *   node fixtures/hub/mcp-call.ts --url ws://localhost:5265/rpc [--design <id>] list
 *   node fixtures/hub/mcp-call.ts --url … --design <id> steps.json   # [{ "tool": "…", "args": {…} }, …]
 *   node fixtures/hub/mcp-call.ts --url … --design <id> call <tool> '<json args>'
 *
 * Every call and its answer is appended to --log (default: none), so the report can quote them.
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/index.js";
import { StdioClientTransport } from "../../packages/mcp/node_modules/@modelcontextprotocol/sdk/dist/esm/client/stdio.js";

const here = dirname(fileURLToPath(import.meta.url));
const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    url: { type: "string", default: "ws://localhost:5265/rpc" },
    design: { type: "string" },
    log: { type: "string" },
  },
});

const bridgeArgs = [join(here, "../../packages/mcp/src/main.ts"), "--url", values.url!, "--model", "claude-opus-5-5", "--provider", "anthropic (cloud)", "--on-behalf-of", "Ben"];
if (values.design) bridgeArgs.push("--design", values.design);
const transport = new StdioClientTransport({ command: process.execPath, args: bridgeArgs, stderr: "inherit" });
const client = new Client({ name: "hub-dry-run", version: "0.0.0" });
await client.connect(transport);
// The bridge enables add-on tools only once it has asked the session which add-ons are on (main.ts
// `bridge.refresh()`); a call made at once gets "Tool … disabled". Wait for that (dry-run-1.md, gap).
await new Promise((r) => setTimeout(r, 2000));

function log(s: string): void {
  if (values.log) appendFileSync(values.log, s + "\n");
}

async function call(tool: string, args: Record<string, unknown>): Promise<string> {
  const r = await client.callTool({ name: tool, arguments: args }, undefined, { timeout: 600_000 });
  const text = (r.content as { type: string; text?: string }[]).map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  const out = `${r.isError ? "ERROR " : ""}${text}`;
  log(`\n### ${tool} ${JSON.stringify(args)}\n${out}`);
  return out;
}

const [cmd, ...rest] = positionals;
if (cmd === "list") {
  const { tools } = await client.listTools();
  for (const t of tools) console.log(`## ${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema.properties ?? {})}\n`);
} else if (cmd === "call") {
  console.log(await call(rest[0]!, rest[1] ? JSON.parse(rest[1]) : {}));
} else if (cmd) {
  const steps = JSON.parse(readFileSync(cmd, "utf8")) as { tool: string; args?: Record<string, unknown> }[];
  for (const s of steps) {
    const out = await call(s.tool, s.args ?? {});
    console.log(`### ${s.tool}\n${out}\n`);
  }
}
await client.close();
