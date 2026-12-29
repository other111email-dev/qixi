import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
/**
 * Batch 37 s2: the real bridge over stdio with no model id says so once, on its first tool call's answer (and on
 * stderr); the call still runs, the next answer has no note. With --model there is no note at all.
 */
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { connectSession } from "@zhinu/core";
import { serve } from "@zhinu/server";
import { afterAll, beforeAll, expect, it } from "vitest";
process.env.ZHINU_KB = mkdtempSync(join(tmpdir(), "zhinu-ws-")); // never the real workspace
process.env.ZHINU_CONFIG_DIR = mkdtempSync(join(tmpdir(), "zhinu-cfg-"));
delete process.env.ZHINU_FEATURES;

const REPO = join(import.meta.dirname, "../../..");
let url = "";
let stop: () => void;
beforeAll(async () => {
  const http = await serve(0, { fixtures: join(REPO, "fixtures/kicad") });
  url = `ws://127.0.0.1:${(http.address() as AddressInfo).port}/rpc`;
  stop = () => http.close();
}, 30_000);
afterAll(() => stop());

// The test runner may itself run under Claude Code: its session never leaks into the bridges started here.
const CC = ["ZHINU_AGENT_MODEL", "CLAUDE_CODE_SESSION_ID", "CLAUDE_CONFIG_DIR"];
async function bridge(extra: string[], add: Record<string, string> = {}): Promise<{ mcp: Client; stderr: () => string }> {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(process.env)) if (v !== undefined && !CC.includes(k)) env[k] = v;
  Object.assign(env, add);
  const t = new StdioClientTransport({ command: process.execPath, args: ["--no-warnings", join(import.meta.dirname, "main.ts"), "--url", url, "--on-behalf-of", "Ben", ...extra], env, stderr: "pipe" });
  let err = "";
  t.stderr?.on("data", (d: Buffer) => (err += d.toString()));
  const mcp = new Client({ name: "claude-code", version: "9.9.9" });
  await mcp.connect(t);
  return { mcp, stderr: () => err };
}
const texts = async (mcp: Client, name: string) => ((await mcp.callTool({ name, arguments: {} })) as { content: { type: string; text?: string }[] }).content.map((c) => c.text ?? "");

it("no model id: one note on the first answer, the call still ran", async () => {
  const { mcp, stderr } = await bridge([]);
  try {
    const first = await texts(mcp, "list_cells");
    expect(first[1]).toContain("schematic_drawing_guide"); // the few lines that matter, once (batch 55 item 9)
    expect(first[0]).toContain("fixture/"); // the tool's own answer, unchanged
    expect(first.at(-1)).toContain('"claude-code 9.9.9, model not reported"');
    expect((await texts(mcp, "list_cells")).join("\n")).not.toContain("model not reported");
    expect(stderr()).toContain("no model id was given");
  } finally {
    await mcp.close();
  }
}, 60_000);

it("with --model: no note", async () => {
  const { mcp } = await bridge(["--model", "test-model", "--provider", "vitest (not an AI)"]);
  try {
    expect((await texts(mcp, "list_cells")).join("\n")).not.toContain("model not reported");
  } finally {
    await mcp.close();
  }
}, 60_000);

// Batch 38 b5 (Q0046): a person who edits nothing. Under Claude Code the bridge reads the model of each call from Claude
// Code's session log (CLAUDE_CODE_SESSION_ID + the call's claudecode/toolUseId); other clients' agents may say it.
const SESSION = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
const ids = ["toolu_01LIST000001", "toolu_01OPEN000002", "toolu_01NOTE000003"];
const call = (id: string) => JSON.stringify({ type: "assistant", message: { model: "claude-haiku-5-5", content: [{ type: "tool_use", id, name: "x", input: {} }] } });
async function authorOf(text: string) {
  const viewer = await connectSession(url, { kind: "human", id: "Ben" }, WebSocket as never);
  try {
    const st = (await viewer.call("state.get", {}))!;
    const o = Object.values(st.project.overlays).find((x) => x.text === text)!;
    return st.project.provenance[o.uuid]!.createdBy;
  } finally {
    viewer.close();
  }
}
const run = async (mcp: Client, name: string, args: Record<string, unknown>, id?: string) =>
  ((await mcp.callTool({ name, arguments: args, ...(id ? { _meta: { "claudecode/toolUseId": id } } : {}) })) as { content: { text?: string }[] }).content.map((c) => c.text ?? "").join("\n");

it("under Claude Code with no model id: the model comes from its session log, marked so, and no note", async () => {
  const config = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  mkdirSync(join(config, "projects", "-proj"), { recursive: true });
  writeFileSync(join(config, "projects", "-proj", `${SESSION}.jsonl`), `${ids.map(call).join("\n")}\n`);
  const { mcp } = await bridge([], { CLAUDE_CODE_SESSION_ID: SESSION, CLAUDE_CONFIG_DIR: config });
  try {
    expect(await run(mcp, "list_cells", {}, ids[0])).not.toContain("model not reported");
    await run(mcp, "open_cell", { id: "fixture/reused_sheet" }, ids[1]);
    await run(mcp, "annotate", { target: "C201", text: "from the session log" }, ids[2]);
    expect(await authorOf("from the session log")).toMatchObject({ kind: "agent", model: "claude-haiku-5-5", provider: "claude-code 9.9.9 (model from the client's session log)", onBehalfOf: "Ben" });
  } finally {
    await mcp.close();
  }
}, 60_000);

it("a client that can't say: the note points to say_model, and what the agent says is recorded as its word", async () => {
  const { mcp } = await bridge([]);
  try {
    expect(await run(mcp, "list_cells", {})).toContain("say_model");
    expect(await run(mcp, "say_model", { model: "not a model id!" })).toContain("doesn't look like a model id");
    expect(await run(mcp, "say_model", { model: "ben" })).toContain("is the person you work for"); // fixABV
    expect(await run(mcp, "say_model", { model: "claude-opus-5-5" })).toContain("Recorded");
    await run(mcp, "open_cell", { id: "fixture/reused_sheet" });
    await run(mcp, "annotate", { target: "C201", text: "said by the agent" });
    expect(await authorOf("said by the agent")).toMatchObject({ model: "claude-opus-5-5", provider: "claude-code 9.9.9 (model said by the agent)" });
  } finally {
    await mcp.close();
  }
}, 60_000);

it("a model id given wins over what the agent says", async () => {
  const { mcp } = await bridge(["--model", "test-model"]);
  try {
    expect(await run(mcp, "say_model", { model: "claude-opus-5-5" })).toContain("already recorded as test-model");
  } finally {
    await mcp.close();
  }
}, 60_000);
