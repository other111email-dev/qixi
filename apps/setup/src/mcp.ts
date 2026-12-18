/**
 * Setup's MCP face (Qixi Q0049; the installer plan, point 4): `Qixi Setup --mcp` is a stdio MCP server with four small
 * tools. Ben, 2026-12-16: "want to keep the mcp small and light" and "their agent goes and search up and come to their
 * own conclusions".
 *
 *   status     what's installed, the versions installed and carried
 *   options    install folder, extras and AI apps, and their state
 *   recommend  pre-select choices in the window, marked "suggested by your AI"
 *   repo       the repository and release-page links
 *
 * **No tool installs, upgrades, downgrades or uninstalls, and none changes another app's config:** those are always
 * the person's click in the window (the test checks the tool list).
 */
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import type { Transport } from "@modelcontextprotocol/sdk/shared/transport.js";
import { z } from "zod";
import { AI_APPS } from "./core/connect.ts";
import { options, recommend, repo, type SetupContext, status } from "./core/state.ts";

export const MCP_TOOLS = ["status", "options", "recommend", "repo"] as const;

const INSTRUCTIONS = `Qixi Setup installs Qixi (a schematic editor and mechanical CAD tool on one knowledge base) for the person you're helping.
You can look (status, options, repo) and suggest (recommend); you can't install, upgrade, downgrade or uninstall anything, or change any app's settings: the person does each of those with a click in Setup's window, which shows your suggestions marked "suggested by your AI".
Answer questions like "do I need Python?" in your own words; Qixi's repository (repo) has its README and docs.`;

const json = (v: unknown) => ({ content: [{ type: "text" as const, text: JSON.stringify(v, null, 2) }] });

export function makeMcpServer(ctx: SetupContext): McpServer {
  const server = new McpServer({ name: "qixi-setup", version: ctx.setupVersion }, { instructions: INSTRUCTIONS });
  server.registerTool("status", {
    description: "What Qixi Setup sees on this computer: the Qixi installed (version, folder, knowledge-base format) and the Qixi this Setup carries, and where the person's designs are.",
    inputSchema: {},
  }, async () => json(status(ctx)));
  server.registerTool("options", {
    description: "The choices in Setup's window: the install folder, the extras (Python 3, numpy and scipy) with whether each is installed and the exact command Setup would show and run on the person's click, and the AI apps it can connect with their state.",
    inputSchema: {},
  }, async () => json(await options(ctx)));
  server.registerTool("recommend", {
    description: "Pre-select choices in Setup's window, marked \"suggested by your AI\". Nothing is installed or changed: the person reviews and clicks. A new suggestion replaces the last one.",
    inputSchema: {
      install: z.boolean().optional().describe("Suggest installing (or upgrading to) the Qixi Setup carries"),
      extras: z.array(z.enum(["python", "numpy-scipy"])).optional().describe("Extras to suggest"),
      connect: z.array(z.enum(AI_APPS.map((a) => a.id) as [string, ...string[]])).optional().describe("AI apps to suggest connecting"),
      note: z.string().max(600).optional().describe("A short reason, shown with the suggestion"),
    },
  }, async (args) => {
    const client = server.server.getClientVersion();
    const r = recommend(ctx.e, args, client ? `${client.name}${client.version ? ` ${client.version}` : ""}` : undefined);
    return json({ shownInWindow: r.saved, ...(r.ignored.length ? { ignored: r.ignored } : {}), next: "The person sees this in Setup's window and decides; ask them to open Setup if it isn't open." });
  });
  server.registerTool("repo", {
    description: "Qixi's repository and release-page links, for reading its README and docs.",
    inputSchema: {},
  }, async () => json(repo(ctx)));
  return server;
}

export async function runMcp(ctx: SetupContext, transport: Transport = new StdioServerTransport()): Promise<McpServer> {
  const server = makeMcpServer(ctx);
  await server.connect(transport);
  return server;
}
