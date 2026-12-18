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
await client.connect(new StdioClientTransport({ command, args, env, stderr: "ignore" }));
const tools = (await client.listTools()).tools.map((t) => t.name).sort();
const status = JSON.parse((await client.callTool({ name: "status", arguments: {} }) as { content: { text: string }[] }).content[0]!.text);
await client.close();
const ok = tools.join(",") === "options,recommend,repo,status";
console.log(`setup-check: --mcp ${ok ? "ok" : "WRONG TOOLS"}: tools=${tools.join(",")} carried=${status.carried?.version ?? "none"} installed=${status.installed?.version ?? "none"}`);
process.exit(ok ? 0 : 1);
