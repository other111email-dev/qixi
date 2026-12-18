/**
 * Add-on prompt sections reach every provider (D0225, D0258; batch 11 item 7): the chat agent puts them in
 * `system` (Anthropic, OpenAI-compatible) and in `addons` (Claude Code, whose own prompt is fixed), and
 * Claude Code is started with them after its fixed instructions. Scripted models and a stand-in `claude`;
 * no network, no real model.
 */
import { chmodSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { ChatAgent, SYSTEM_PROMPT } from "../agent.ts";
import type { ToolContext } from "../tools.ts";
import { appendedPrompt, ClaudeCodeModel } from "./claude-code.ts";
import type { ChatModel, TurnContext } from "./types.ts";

const ADDON = "You are also helping with mechanical items (test add-on). There may be no schematic open.";

/** A session stand-in: every add-on off but the host one, which has a prompt and no tools. */
const session = (prompts: { module: string; text: string }[]): ToolContext => ({
  call: (async (method: string) => {
    if (method === "features.list") return { on: [] };
    if (method === "addons.tools") return { tools: [], prompts };
    throw new Error(`unexpected ${method}`);
  }) as ToolContext["call"],
  project: async () => undefined,
});

/** A model that only records what it was given. */
class Recorder implements ChatModel {
  seen: TurnContext[] = [];
  async send(_t: string, ctx: TurnContext) {
    this.seen.push(ctx);
  }
  reset() {}
}

describe("the chat agent passes add-on prompts", () => {
  it("in `system` for every provider and in `addons` for those with a fixed prompt, before the context", async () => {
    const m = new Recorder();
    const agent = new ChatAgent(m, session([{ module: "niulang", text: ADDON }]), () => "Open in Niulang: ecc83-pp");
    await agent.send("how many holes on the pcb?", () => undefined);
    const ctx = m.seen[0]!;
    expect(ctx.system).toBe(`${SYSTEM_PROMPT}\n\n${ADDON}\n\nOpen in Niulang: ecc83-pp`);
    expect(ctx.addons).toBe(ADDON);
    expect(ctx.context).toBe("Open in Niulang: ecc83-pp");
  });

  it("without add-ons, nothing extra", async () => {
    const m = new Recorder();
    await new ChatAgent(m, session([])).send("hi", () => undefined);
    expect(m.seen[0]!.system).toBe(SYSTEM_PROMPT);
    expect(m.seen[0]!.addons).toBeUndefined();
  });
});

describe("Claude Code gets the add-on prompts", () => {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-cc-addons-"));
  const log = join(dir, "argv.jsonl");
  const bin = join(dir, "claude");
  // Logs its argv on start; answers each stream-json message with a result line.
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify(process.argv.slice(2)) + "\\n");
console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "s1" }));
require("node:readline").createInterface({ input: process.stdin }).on("line", () => {
  console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "ok" }] } }));
  console.log(JSON.stringify({ type: "result", session_id: "s1" }));
});
`);
  chmodSync(bin, 0o755);
  const prev = process.env.ZHINU_CLAUDE_BIN;
  process.env.ZHINU_CLAUDE_BIN = bin;
  afterAll(() => {
    if (prev === undefined) delete process.env.ZHINU_CLAUDE_BIN;
    else process.env.ZHINU_CLAUDE_BIN = prev;
  });
  const argv = (): string[][] => readFileSync(log, "utf8").trim().split("\n").map((l) => JSON.parse(l) as string[]);
  const appended = (a: string[]) => a[a.indexOf("--append-system-prompt") + 1];
  const ctx = (addons: string | undefined, context?: string): TurnContext => ({
    system: "unused by Claude Code", ...(addons ? { addons } : {}), ...(context ? { context } : {}),
    tools: [], runTool: async () => ({ text: "", isError: false }), emit: () => undefined, signal: new AbortController().signal, maxSteps: 2,
  });

  it("appends fixed instructions, then add-ons, then the context", () => {
    expect(appendedPrompt("FIXED", { addons: "ADD", context: "CTX" })).toBe("FIXED\n\nADD\n\nCTX");
    expect(appendedPrompt("FIXED", {})).toBe("FIXED");
  });

  it("starts claude with them, and restarts (resuming) when the add-ons change", async () => {
    const m = new ClaudeCodeModel({ model: "claude-opus-5-5", cwd: dir, access: "read", appendSystemPrompt: "FIXED" });
    try {
      await m.send("how many holes on the pcb?", ctx(ADDON, "Open in Niulang: ecc83-pp"));
      expect(appended(argv()[0]!)).toBe(`FIXED\n\n${ADDON}\n\nOpen in Niulang: ecc83-pp`);
      await m.send("again", ctx(ADDON, "Open in Niulang: ecc83-pp"));
      expect(argv()).toHaveLength(1); // same prompt: same process
      await m.send("and now?", ctx(undefined, "Open in Niulang: ecc83-pp"));
      expect(argv()).toHaveLength(2); // add-on turned off: a fresh process without its section
      expect(appended(argv()[1]!)).toBe("FIXED\n\nOpen in Niulang: ecc83-pp");
      expect(argv()[1]).toContain("--resume");
    } finally {
      m.reset();
    }
  });
});
