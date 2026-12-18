#!/usr/bin/env node
// Stand-in for the Claude Code CLI in tests (not an AI). It reads the arguments Zhinü
// passes, starts the MCP server from --mcp-config once like Claude Code would, then takes
// stream-json user messages on stdin (D0155): for each it lists the tools, calls one Zhinü
// tool and prints Claude Code's stream-json events, ending the turn with a `result` line.
// A message whose last line contains "slow" answers in part and then waits until it is interrupted
// (control_request "interrupt"). Logs to $FAKE_CLAUDE_LOG: {start} once per process, {msg} per message.
// A message whose last line is `ask <Tool> <json input>` (Qixi Q0015) sends Claude Code's permission prompt to the host
// (a `can_use_tool` control_request, as `--permission-prompts host` does), waits for the control_response, logs it as
// {permission} and says "Permission: allow" or "Permission: deny (…)". `ask-cancel …` takes the prompt back after 300 ms.
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const argv = process.argv.slice(2);
if (argv[0] === "auth") { console.log(JSON.stringify({ loggedIn: true, authMethod: "test" })); process.exit(0); }
if (argv[0] === "--version") { console.log("0.0.0 (fake Claude Code)"); process.exit(0); }
const opt = (name) => { const i = argv.indexOf(name); return i >= 0 ? argv[i + 1] : undefined; };
const log = (o) => process.env.FAKE_CLAUDE_LOG && appendFileSync(process.env.FAKE_CLAUDE_LOG, JSON.stringify({ pid: process.pid, ...o }) + "\n");
log({ start: true, argv, cwd: process.cwd() });
// Like the installed Claude Code (2.1.335): an unknown --permission-mode stops it (Q0015 review fix 2).
const mode = opt("--permission-mode");
if (mode !== undefined && !["default", "acceptEdits", "plan", "auto", "bypassPermissions", "dontAsk"].includes(mode)) {
  process.stderr.write(`error: option '--permission-mode <mode>' argument '${mode}' is invalid.\n`);
  process.exit(1);
}

const out = (o) => process.stdout.write(JSON.stringify(o) + "\n");
const session = opt("--resume") ?? "sess-1";

const server = JSON.parse(opt("--mcp-config")).mcpServers.zhinu;
let mcp;
if (server) {
  mcp = new Client({ name: "claude-code", version: "0.0.0" });
  await mcp.connect(new StdioClientTransport({ command: server.command, args: server.args }));
}

let waiting; // the interrupt that ends a "slow" turn
const answers = new Map(); // permission request id → resolve
let nextReq = 0;
let queue = Promise.resolve();
const turn = async (text) => {
  out({ type: "system", subtype: "init", session_id: session, model: opt("--model") });
  const tools = mcp ? (await mcp.listTools()).tools.length : 0;
  log({ msg: text, tools });
  if (mcp) {
    const input = { targets: ["R1"], text: `via Claude Code: ${text}` };
    out({ type: "assistant", message: { content: [{ type: "tool_use", id: "tu1", name: "mcp__zhinu__highlight", input }] } });
    const r = await mcp.callTool({ name: "highlight", arguments: input });
    out({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "tu1", content: r.content, is_error: !!r.isError }] } });
  }
  const last = text.split("\n").at(-1);
  const ask = /^(ask|ask-cancel) (\w+) (.*)$/.exec(last);
  if (ask) {
    const request_id = `req-${++nextReq}`;
    const input = JSON.parse(ask[3]);
    out({ type: "control_request", request_id, request: { subtype: "can_use_tool", tool_name: ask[2], input, tool_use_id: `tu-${nextReq}`, description: "fake Claude Code wants this" } });
    if (ask[1] === "ask-cancel") setTimeout(() => {
      out({ type: "control_cancel_request", request_id });
      answers.get(request_id)?.({ behavior: "cancelled" });
    }, 300);
    const r = await new Promise((res) => answers.set(request_id, res));
    answers.delete(request_id);
    log({ permission: r, request_id });
    const said = r.behavior === "allow" ? "Permission: allow" : `Permission: ${r.behavior}${r.message ? ` (${r.message})` : ""}`;
    out({ type: "assistant", message: { content: [{ type: "text", text: said }] } });
    out({ type: "result", subtype: "success", is_error: false, result: said, session_id: session });
    return;
  }
  if (last.includes("slow")) { // the message itself, not a recap of earlier ones
    out({ type: "assistant", message: { content: [{ type: "text", text: "Starting a long answer…" }] } });
    await new Promise((r) => (waiting = r));
    out({ type: "result", subtype: "error_during_execution", is_error: true, session_id: session });
    return;
  }
  out({ type: "assistant", message: { content: [{ type: "text", text: `Done (${session}).` }] } });
  out({ type: "result", subtype: "success", is_error: false, result: `Done (${session}).`, session_id: session });
};

createInterface({ input: process.stdin }).on("line", (raw) => {
  const m = JSON.parse(raw);
  if (m.type === "control_response" && answers.has(m.response?.request_id)) {
    answers.get(m.response.request_id)(m.response.response);
  } else if (m.type === "control_request" && m.request?.subtype === "interrupt") {
    log({ interrupt: true });
    out({ type: "control_response", response: { subtype: "success", request_id: m.request_id } });
    waiting?.();
    waiting = undefined;
  } else if (m.type === "user") {
    const content = m.message.content;
    const text = typeof content === "string" ? content : content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    queue = queue.then(() => turn(text));
  }
}).on("close", async () => {
  // Input gone: a prompt still waiting for its answer never gets one (a test that failed mid-card); don't stay behind.
  for (const resolve of answers.values()) resolve({ behavior: "deny", message: "input closed" });
  await queue;
  await mcp?.close();
  process.exit(0);
});
