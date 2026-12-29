#!/usr/bin/env node
/**
 * niulang-mcp: MCP server (stdio) with Niulang's command API (Niulang D0008),
 * the same handlers as `pnpm niulang …` and the HTTP server, so an agent can
 * answer "does the board fit, and what's on the other side of P5?" in words.
 * Works on the knowledge base folder directly; no Niulang server needed.
 *
 *   niulang-mcp --root <kb> [--model <id>] [--provider <name>] [--on-behalf-of <person>]
 *
 * The knowledge base is only the one asked for (`--root` or NIULANG_KB): never the repo's fixture by default
 * (batch 17 item 17: `.mcp.json`'s `niulang` entry wrote Claude Code's parts into fixtures/niulang/ecc83-kb).
 * Claude Code in this repo reaches Niulang through the zhinu bridge's niulang_* tools, on the live session.
 *
 * Writes are recorded as this agent's, on behalf of its person (Zhinü D0016); kept at once, or proposals with
 * ZHINU_AGENT_EDITS=propose (Zhinü D0380).
 * Tools of an add-on that is off (NIULANG_FEATURES, D0006) aren't listed.
 */
import { execFileSync } from "node:child_process";
import { parseArgs } from "node:util";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { type Method, methodOn } from "@niulang/core";
import { niulangFeaturesFor } from "./features.ts";
import { formatCheck, formatSearch, refuseNewerKb } from "@zhinu/kb-host";
import { agentModelFromEnv, aliasToolCalls } from "@zhinu/core";
import { z } from "zod";
import { makeHandlers } from "./handlers.ts";
import { openNiulangKb } from "./kb.ts";
import { NIULANG_INSTRUCTIONS, NIULANG_TOOLS } from "./tools.ts";
import { keepWasmCode } from "../../../apps/qixi/src/keep-wasm-code.ts";

keepWasmCode(); // before any thread starts

const { values } = parseArgs({
  options: {
    root: { type: "string", default: process.env.NIULANG_KB },
    model: { type: "string", default: agentModelFromEnv(process.env) },
    provider: { type: "string", default: process.env.ZHINU_AGENT_PROVIDER },
    "on-behalf-of": { type: "string", default: process.env.ZHINU_HUMAN },
  },
});
if (!values.root) {
  process.stderr.write("niulang-mcp: say which knowledge base (--root <dir> or NIULANG_KB). For the one Niulang's app shows, use the zhinu bridge's niulang_* tools instead (packages/mcp/src/main.ts, on the live session).\n");
  process.exit(2);
}
const root = values.root;

function human(): string | undefined {
  if (values["on-behalf-of"]) return values["on-behalf-of"];
  try {
    return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
  } catch {
    return undefined;
  }
}

const server = new McpServer({ name: "niulang", version: "0.0.0" }, {
  instructions: NIULANG_INSTRUCTIONS,
});
const on = niulangFeaturesFor(root).on;
// Never "unknown" (rule 6, batch 17 item 17): the client's name and version when the model isn't given.
const agent = () => values.model?.trim() || (() => { const c = server.server.getClientVersion(); return `${c?.name ?? "mcp-client"}${c?.version ? ` ${c.version}` : ""}, model not reported`; })();
// Who runs the model (Zhinü D0016 AgentActor.provider): --provider, else the client's name, as the zhinu bridge does.
const provider = () => values.provider?.trim() || server.server.getClientVersion()?.name?.trim() || "mcp-client";
const h = () => (refuseNewerKb(root), makeHandlers)(root, { writerKind: "agent", provider: provider(), ...(human() ? { onBehalfOf: human()! } : {}) });
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
const err = (e: unknown) => ({ content: [{ type: "text" as const, text: (e as Error).message }], isError: true });
const tool = (name: string, method: Method | undefined, def: { description: string; inputSchema: Record<string, z.ZodType> }, run: (a: Record<string, unknown>) => Promise<string>) => {
  if (method && !methodOn(method, on)) return;
  server.registerTool(name, def, async (a: Record<string, unknown>) => {
    try {
      return text(await run(a));
    } catch (e) {
      return err(e);
    }
  });
};
// The command tools are shared with the add-on in Zhinü's session (tools.ts, Niulang D0017); `by` is this agent.
for (const t of NIULANG_TOOLS) {
  tool(t.name, t.method, { description: t.description, inputSchema: t.input }, (a) => t.run(a, (m, p) => h()[m]({ ...p, by: agent() } as never) as never));
}
tool("niulang_kb_check", undefined, { description: "The knowledge base engine's check, with Zhinü's and Niulang's plugins.", inputSchema: { all: z.boolean().optional() } }, async ({ all }) => formatCheck((await openNiulangKb(root)).kb.index, { all: !!all }));
tool("niulang_kb_search", undefined, { description: "Find nodes and subjects (items, bodies, refs like 'Standoff 2', footprints like P5, interfaces) by id, title or alias.", inputSchema: { text: z.string() } }, async ({ text: q }) => formatSearch((await openNiulangKb(root)).kb.index, String(q)));

// Old tool and argument names (niulang_cells, item: …) still answer, unlisted, with a note (Zhinü D0472).
await server.connect(aliasToolCalls(new StdioServerTransport()));
