#!/usr/bin/env node
/**
 * zhinu-mcp: MCP server (stdio) connecting an AI agent to a live Zhinü session.
 *
 *   zhinu-mcp [--url ws://localhost:5173/rpc] [--model <id>] [--provider <name>] [--on-behalf-of <person>]
 *             [--follow <connection> | --cell <id>]
 *
 * Which Qixi (Q0051, find-qixi.ts): --url, else ZHINU_URL, else the running Qixi's server.json, else (when this bridge
 * runs on the installed Qixi's own Electron, Setup's "Qixi's own bridge") that Qixi started in the background, else
 * ws://localhost:5173/rpc.
 *
 * Which cell (D0189): by default the agent works on its person's Zhinü window used last, and follows it
 * when that window switches cell. --follow: the window with this connection id (the built-in chat
 * starts its Claude Code this way). --cell: this cell, on its own, whatever the windows show
 * (--design / ZHINU_DESIGN: its old name, still accepted, D0472).
 *
 * Example (Claude Code):
 *   claude mcp add zhinu -- node /path/to/zhinu/packages/mcp/src/main.ts --model claude-opus-5-5 --provider "anthropic (cloud)"
 *
 * Every change the agent makes is recorded with this identity (D0016). The model id comes from --model (or
 * ZHINU_AGENT_MODEL); else, under Claude Code, from Claude Code's own session log for each call (client-model.ts,
 * Qixi Q0046), so a person who edits nothing still gets it; else from the agent's own `say_model`. With none, the MCP
 * client's own name and version are recorded and the model is marked as not reported, rather than guessed (actor.ts).
 */
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { type Actor, agentModelFromEnv, aliasToolCalls } from "@zhinu/core";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { bridgeActor, ModelState, modelNotReportedNote, personAtThisComputer } from "./actor.ts";
import { claudeCodeModel, modelIdOrUndefined } from "./client-model.ts";
import { type Found, makeFinder } from "./find-qixi.ts";
import { registerTools } from "./tools.ts";
import { MCP_INSTRUCTIONS } from "./instructions.ts";

const { values } = parseArgs({
  options: {
    url: { type: "string" },
    model: { type: "string", default: agentModelFromEnv(process.env) },
    provider: { type: "string", default: process.env.ZHINU_AGENT_PROVIDER },
    "on-behalf-of": { type: "string", default: process.env.ZHINU_HUMAN },
    follow: { type: "string", default: process.env.ZHINU_FOLLOW },
    cell: { type: "string", default: process.env.ZHINU_CELL },
    /** @deprecated D0472: the old name of --cell. */
    design: { type: "string", default: process.env.ZHINU_DESIGN },
  },
});

/** The person this bridge's agent acts for: given, else git's user name, else "Guest" as the pages say (batch 40 q3). */
function human(): string {
  return personAtThisComputer(values["on-behalf-of"], () => {
    try {
      return execFileSync("git", ["config", "user.name"], { encoding: "utf8" }).trim() || undefined;
    } catch {
      return undefined;
    }
  });
}

const server = new McpServer(
  { name: "zhinu", version: "0.0.0" },
  { instructions: MCP_INSTRUCTIONS },
);

const sessionId = randomUUID().slice(0, 8);
// No model id: the first tool call's answer says so once, and so does stderr (the client's log); never refused.
const modelState = new ModelState(values.model);
const modelNote = modelNotReportedNote(() => modelState.current()?.model, () => server.server.getClientVersion());
// Where Qixi is (find-qixi.ts), looked up for each connection; said on stderr (the client's log) when it changes.
const find = makeFinder({ ...(values.url ? { url: values.url } : {}) });
let said = "";
const url = async (): Promise<string> => {
  let f: Found;
  try {
    f = await find();
  } catch (e) {
    process.stderr.write(`zhinu-mcp: ${(e as Error).message}\n`);
    throw e;
  }
  const line = `using Qixi at ${f.url} (${{ url: "--url", env: "ZHINU_URL", "server-file": "the running Qixi's server.json", started: "started Qixi in the background", default: "Qixi's usual port" }[f.by]})`;
  if (line !== said) process.stderr.write(`zhinu-mcp: ${(said = line)}\n`);
  return f.url;
};
const bridge = registerTools(server, {
  url,
  join: { ...(values.follow ? { follow: values.follow } : {}), ...(values.cell ?? values.design ? { cell: values.cell ?? values.design } : {}) },
  firstCallNote: () => {
    const n = modelNote.take();
    if (n) process.stderr.write(`zhinu-mcp: ${n}\n`);
    return n;
  },
  actor: (): Actor => {
    const m = modelState.current();
    return bridgeActor({ model: m?.model, modelFrom: m?.from, provider: values.provider, client: server.server.getClientVersion(), onBehalfOf: human(), session: sessionId });
  },
  // Q0046: under Claude Code, the model that made this call, from its session log (no model id given only).
  beforeCall: async (meta) => {
    if (modelState.current()?.from === "given") return;
    modelState.fromClientLog(await claudeCodeModel({ env: process.env, toolUseId: meta?.["claudecode/toolUseId"] }));
  },
});

// Q0046: a client that can't say which model it runs (Claude Desktop, most others): the agent may say it, once, as its own claim.
server.registerTool("say_model", {
  description: "Say which model you are (your model id, e.g. claude-opus-5-5), once, if the zhinu bridge's note said your model was not reported. Your changes are then recorded with it, marked as said by you. Only your real model id; if you don't know it, don't call this.",
  inputSchema: { model: z.string().describe("Your model id, as your provider names it (claude-opus-5-5, qwen3-coder:30b).") },
}, async ({ model }) => {
  const id = modelIdOrUndefined(model);
  const now = modelState.current();
  const text = (t: string) => ({ content: [{ type: "text" as const, text: t }] });
  if (!id) return { ...text(`"${String(model).slice(0, 80)}" doesn't look like a model id (a name like claude-opus-5-5); nothing recorded.`), isError: true };
  // fixABV: the agent's word names a model, never a person (the person it works for is `onBehalfOf`).
  const person = human().toLowerCase();
  if (person && id.toLowerCase() === person) return { ...text(`"${id}" is the person you work for, not a model id; nothing recorded.`), isError: true };
  if (now && now.from !== "agent") return text(`Your model is already recorded as ${now.model} (${now.from === "given" ? "set when the bridge was started" : "from the client's session log"}); kept.`);
  modelState.saidByAgent(id);
  return text(`Recorded: your changes from now on carry model ${id}, marked as said by you.`);
});

// Which add-ons are on (D0127): asked once the client has said who it is, so the session sees the right name.
let ready!: () => void;
const featuresKnown = new Promise<void>((r) => (ready = r));
server.server.oninitialized = () => void bridge.refresh().finally(ready);

const transport = new StdioServerTransport();
await server.connect(transport);
/**
 * The first tools/list waits (up to 10 s) until the session has said which add-ons are on (D0155).
 * Answered at once, it listed only the core tools and the add-on tools followed a moment later
 * (tools/list_changed). Claude Code sends its first request before that arrives, so every fresh
 * `claude --resume` told the model the add-on tools had been removed and, the message after,
 * that the zhinu server had disconnected (2.1.322; 2.1.325 never shows them at all). Reproduced
 * with a proxy that delays the connection to Zhinü by 4 s, 2026-11-21.
 */
const handle = transport.onmessage!;
let firstList = true;
transport.onmessage = (msg) => {
  if (firstList && "method" in msg && msg.method === "tools/list") {
    firstList = false;
    void Promise.race([featuresKnown, new Promise((r) => setTimeout(r, 10_000))]).then(() => handle(msg));
  } else handle(msg);
};
// Old tool and argument names (open_cell, get_layout, design: …) still answer, unlisted, with a note (D0472).
aliasToolCalls(transport);
