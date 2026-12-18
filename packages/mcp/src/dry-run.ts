/**
 * Dry run 2's driver (batch 19 item 6, docs/dry-run-2.md): an MCP client that starts Zhinü's MCP bridge
 * (packages/mcp/src/main.ts) against a throwaway server and calls its tools, as an agent does. Calls come as JSON
 * on stdin ([{ "tool": "...", "args": {...} }, ...]); each answer is printed, and appended to a transcript file.
 *
 *   node packages/mcp/src/dry-run.ts --url ws://localhost:5319/rpc --log fixtures/led/transcript.md < calls.json
 */
import { appendFileSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const { values } = parseArgs({ options: { url: { type: "string", default: "ws://localhost:5319/rpc" }, log: { type: "string" }, list: { type: "boolean" } } });
const repo = join(dirname(fileURLToPath(import.meta.url)), "../../..");
const transport = new StdioClientTransport({ command: "node", args: [join(repo, "packages/mcp/src/main.ts"), "--url", values.url!, "--model", "claude-opus-5-5", "--provider", "anthropic"], stderr: "ignore" });
const client = new Client({ name: "dry-run-2", version: "1" });
await client.connect(transport);
if (values.list) {
  const t = await client.listTools();
  console.log(t.tools.map((x) => x.name).join("\n"));
} else {
  const calls = JSON.parse(readFileSync(0, "utf8")) as { tool: string; args?: Record<string, unknown> }[];
  for (const c of calls) {
    const r = await client.callTool({ name: c.tool, arguments: c.args ?? {} });
    const text = (r.content as { type: string; text?: string }[]).filter((x) => x.type === "text").map((x) => x.text).join("\n");
    const out = `### ${c.tool}${r.isError ? " (error)" : ""}\n\n\`\`\`json\n${JSON.stringify(c.args ?? {})}\n\`\`\`\n\n${text}\n`;
    console.log(out);
    if (values.log) appendFileSync(values.log, `${out}\n`);
  }
}
await client.close();
process.exit(0);
