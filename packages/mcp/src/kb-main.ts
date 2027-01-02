#!/usr/bin/env node
/**
 * zhinu-kb-mcp: MCP server (stdio) for a knowledge base folder (D0108, D0109).
 * Works on the folder directly, with no Zhinü session running, so any agent
 * harness can use the engine. Reading works on any folder (the index goes to
 * _kb/index/ in a Zhinü knowledge base, a cache outside any other folder).
 *
 *   zhinu-kb-mcp --root <folder> [--model <id>] [--provider <name>] [--on-behalf-of <person>]
 *
 * Writes (kb_write, kb_fix_links) go only to a Zhinü knowledge base and are
 * recorded as this agent's (D0016), like the session bridge (main.ts).
 *
 * Example (Claude Code):
 *   claude mcp add zhinu-kb -- node /path/to/zhinu/packages/mcp/src/kb-main.ts --root ~/my-kb
 *
 * Without MCP, the same answers come from `zhinu kb …` (D0110).
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { agentModelFromEnv, MODEL_NOT_REPORTED } from "@zhinu/core";
import { KB_GUIDE, sortFindings, summarize, type Writer } from "@zhinu/kb";
import { drawingsLeftBehindFindings, fixLinks, formatAbout, formatCheck, modelNotReportedFindings, formatSearch, formatShow, writeMetrics, writeNode } from "@zhinu/kb-host";
import { openZhinuKb } from "@zhinu/kb-zhinu";
import { z } from "zod";
import { claudeCodeModel } from "./client-model.ts";
import { keepWasmCode } from "../../../apps/qixi/src/keep-wasm-code.ts";

keepWasmCode(); // before any thread starts

const { values } = parseArgs({
  options: {
    root: { type: "string", default: (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE) },
    model: { type: "string", default: agentModelFromEnv(process.env) },
    provider: { type: "string", default: process.env.ZHINU_AGENT_PROVIDER },
    "on-behalf-of": { type: "string", default: process.env.ZHINU_HUMAN },
  },
});
if (!values.root) {
  console.error("zhinu-kb-mcp: pass --root <knowledge base folder> or set ZHINU_KB");
  process.exit(1);
}
const root = values.root;

const server = new McpServer({ name: "zhinu-kb", version: "0.0.0" }, { instructions: KB_GUIDE });

const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
/** The index is rebuilt on every call; unchanged files come from the cache, so this is cheap. */
const index = async () => (await openZhinuKb(root)).index;
const REF = "A node id, a path relative to the knowledge base, a subject (net:…, part:…, unit:0042, instrument:A-0412, folder:production) or a name (VIN, A-0412).";

server.registerTool("kb_show", {
  description: "Show one node or subject in the knowledge base: what it is, what it is about, what it links to and mentions, everything about it grouped by kind, and what points at it (backlinks). Use this to follow the graph instead of searching folders.",
  inputSchema: { ref: z.string().describe(REF) },
}, async ({ ref }) => text(formatShow(await index(), ref)));

server.registerTool("kb_about", {
  description: "Everything that says it is about a subject (a part, a net, a unit, an instrument, a folder) or a node, grouped by kind: e.g. the facts, simulation results and measured captures for net VIN in one answer.",
  inputSchema: { ref: z.string().describe(REF) },
}, async ({ ref }) => text(formatAbout(await index(), ref)));

server.registerTool("kb_search", {
  description: "Find nodes and subjects whose id, title, alias or path contains the text (case-insensitive). Use it to find the right ref for kb_show.",
  inputSchema: { text: z.string() },
}, async ({ text: q }) => text(formatSearch(await index(), q)));

server.registerTool("kb_check", {
  description: "Health of the knowledge base: broken links, link paths that went out of date (with the fix), ambiguous names, duplicate ids, invalid files, how much is connected by real links vs mentions in prose, and (with all: true) folders without READMEs. Run it after changing files.",
  inputSchema: { all: z.boolean().optional().describe("Include notes (missing or stale READMEs, files too large to scan)."), json: z.boolean().optional().describe("Machine-readable summary and findings.") },
}, async ({ all, json }) => {
  const ix = await index();
  const models = [...modelNotReportedFindings(root), ...drawingsLeftBehindFindings(root)]; // batch 33 c8: library entries an agent wrote without its model id; batch 35 r1: drawings left by kb v15
  return text(json ? JSON.stringify({ summary: summarize(ix), findings: [...sortFindings(ix.findings), ...models] }, null, 2) : [formatCheck(ix, { all: !!all }), ...models.map((f) => `  warning ${f.code}  ${f.path}: ${f.message}`)].join("\n"));
});

function human(): string | undefined {
  if (values["on-behalf-of"]) return values["on-behalf-of"];
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

/**
 * This agent (D0016): the model if given; else, under Claude Code, the model that made this call from Claude Code's
 * session log (Q0046, client-model.ts), marked so; else the MCP client's name with the model marked as not reported.
 */
async function writer(meta: Record<string, unknown> | undefined): Promise<Writer> {
  const client = server.server.getClientVersion()?.name ?? "mcp-client";
  const person = human();
  // An empty --model (.mcp.json passes ZHINU_AGENT_MODEL through, empty when unset) is no model (batch 33 c8).
  const given = values.model?.trim();
  const logged = given ? undefined : await claudeCodeModel({ env: process.env, toolUseId: meta?.["claudecode/toolUseId"] });
  const model = given || logged;
  return {
    kind: "agent",
    id: model || `${client} (${MODEL_NOT_REPORTED})`,
    model: model || `${client}, ${MODEL_NOT_REPORTED}`,
    provider: logged ? `${values.provider ?? client} (model from the client's session log)` : values.provider ?? `${client}`,
    ...(person ? { onBehalfOf: person } : {}),
  };
}

server.registerTool("kb_write", {
  description: "Add or update one node, checked before it is written: where its kind lives (_kb/ownership.md), stale quotes, contradictions, broken links, duplicate ids. In warn mode it is written and problems come back with how to fix them; in block mode it is refused until fixed. Markdown files hold one node (fields become front matter, body is the text); JSON collection files and .jsonl logs hold many (log lines are append-only). Provenance is recorded for you. Prefer `about` to links, link instead of copying, and use `claims` for values.",
  inputSchema: {
    path: z.string().describe("File relative to the knowledge base, e.g. production/units/0042/record.md, projects/pb/pb.cell/knowledge/facts.json, production/units/0042/log.jsonl"),
    node: z.record(z.string(), z.unknown()).describe("The node's fields: id (required, stable), kind (required), title, about, is, links [{rel, to, hint}], claims {property: value}, quotes [{from}], aliases, and any of your own."),
    body: z.string().optional().describe("Markdown files only: the text below the front matter (kept as it is when omitted)."),
  },
}, async ({ path, node, body }, extra) => {
  const r = await writeNode(root, { path, node, ...(body !== undefined ? { body } : {}) }, await writer(extra._meta), { open: openZhinuKb });
  return { ...text(r.message), ...(r.written ? {} : { isError: true }) };
});

server.registerTool("kb_fix_links", {
  description: "Update link paths that went out of date after files moved (the ids still resolve). Without apply, only lists what would change.",
  inputSchema: { apply: z.boolean().optional() },
}, async ({ apply }) => text((await fixLinks(root, { apply: !!apply, open: openZhinuKb })).message));

server.registerTool("kb_metrics", {
  description: "What the write checks have found and cost so far (writes, problems by kind, retries, check time): the numbers for deciding between warn and block mode.",
  inputSchema: {},
}, async () => text(writeMetrics(root)));

await server.connect(new StdioServerTransport());
