#!/usr/bin/env node
/**
 * setup-check.sh's probe of the packaged face: start `<program> <args…> --mcp` as an AI app would, list its tools and
 * call `status` (Qixi Q0049). Prints one line; exit 1 if the tools aren't exactly status, options, recommend, repo.
 *   node apps/setup/src/mcp-probe.ts <command> [args…]
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const [command, ...args] = process.argv.slice(2);
if (!command) throw new Error("usage: mcp-probe.ts <command> [args…]");
const client = new Client({ name: "setup-check", version: "1.0.0" });
const env = Object.fromEntries(Object.entries(process.env).filter((x): x is [string, string] => typeof x[1] === "string"));
// The server's own stderr, printed if it fails, so a run on another system shows why (batch 40 q6 round 2).
const transport = new StdioClientTransport({ command, args, env, stderr: "pipe" });
let errText = "";
transport.stderr?.on("data", (d: Buffer) => { errText = (errText + d.toString()).slice(-8000); });
let tools: string[];
let status: { carried?: { version?: string }; installed?: { version?: string } };
try {
  await client.connect(transport);
  tools = (await client.listTools()).tools.map((t) => t.name).sort();
  status = JSON.parse((await client.callTool({ name: "status", arguments: {} }) as { content: { text: string }[] }).content[0]!.text);
  await client.close();
} catch (e) {
  console.error(`mcp-probe: ${command} ${args.join(" ")} failed: ${(e as Error).message}`);
  console.error(`mcp-probe: its stderr:\n${errText || "(nothing)"}`);
  process.exit(1);
}
const ok = tools.join(",") === "options,recommend,repo,status";
console.log(`setup-check: --mcp ${ok ? "ok" : "WRONG TOOLS"}: tools=${tools.join(",")} carried=${status.carried?.version ?? "none"} installed=${status.installed?.version ?? "none"}`);
process.exit(ok ? 0 : 1);
