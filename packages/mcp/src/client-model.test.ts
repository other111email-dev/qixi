/**
 * Batch 38 b5 (Q0046): the model of a Claude Code tool call, read from Claude Code's session log. Only the matching
 * assistant message's `model` is taken; never through a link, never from a path built from untrusted parts, never a guess.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, it } from "vitest";
import { claudeCodeModel, claudeCodeModelOnce, modelIdOrUndefined } from "./client-model.ts";

const SESSION = "0f1e2d3c-4b5a-4968-8776-a5b4c3d2e1f0";
const call = (id: string, model: string) => JSON.stringify({ type: "assistant", sessionId: SESSION, message: { model, role: "assistant", content: [{ type: "text", text: "secret words" }, { type: "tool_use", id, name: "mcp__zhinu__list_cells", input: {} }] } });

function configWith(lines: string[], session = SESSION): string {
  const dir = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  mkdirSync(join(dir, "projects", "-home-someone-proj"), { recursive: true });
  writeFileSync(join(dir, "projects", "-home-someone-proj", `${session}.jsonl`), `${lines.join("\n")}\n`);
  return dir;
}

it("reads the model of the assistant message that made the call, per call", () => {
  const configDir = configWith([
    JSON.stringify({ type: "user", message: { content: "please list toolu_01AAAAAAAA" } }), // mentions the id, isn't the call
    call("toolu_01AAAAAAAA", "claude-haiku-5-5"),
    JSON.stringify({ type: "user", message: { content: [{ type: "tool_result", tool_use_id: "toolu_01AAAAAAAA" }] } }),
    call("toolu_01BBBBBBBB", "claude-opus-5-5"), // after /model
  ]);
  const env = { CLAUDE_CODE_SESSION_ID: SESSION };
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01AAAAAAAA", configDir })).toBe("claude-haiku-5-5");
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01BBBBBBBB", configDir })).toBe("claude-opus-5-5");
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01CCCCCCCC", configDir })).toBeUndefined();
  // CLAUDE_CONFIG_DIR is where Claude Code keeps its files when set.
  expect(claudeCodeModelOnce({ env: { ...env, CLAUDE_CONFIG_DIR: configDir }, toolUseId: "toolu_01AAAAAAAA" })).toBe("claude-haiku-5-5");
});

it("never guesses: no session, odd ids, a synthetic or sentence model, a linked transcript all give nothing", () => {
  const configDir = configWith([call("toolu_01AAAAAAAA", "<synthetic>"), call("toolu_01DDDDDDDD", "the best model there is")]);
  expect(claudeCodeModelOnce({ env: {}, toolUseId: "toolu_01AAAAAAAA", configDir })).toBeUndefined();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: "../../etc/passwd" }, toolUseId: "toolu_01AAAAAAAA", configDir })).toBeUndefined();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: SESSION }, toolUseId: "../x", configDir })).toBeUndefined();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: SESSION }, toolUseId: 42, configDir })).toBeUndefined();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: SESSION }, toolUseId: "toolu_01AAAAAAAA", configDir })).toBeUndefined();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: SESSION }, toolUseId: "toolu_01DDDDDDDD", configDir })).toBeUndefined();

  const other = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  const real = join(other, "elsewhere.jsonl");
  writeFileSync(real, `${call("toolu_01EEEEEEEE", "claude-opus-5-5")}\n`);
  const session = "11111111-2222-4333-8444-555555555555";
  mkdirSync(join(other, "projects", "p"), { recursive: true });
  symlinkSync(real, join(other, "projects", "p", `${session}.jsonl`));
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: session }, toolUseId: "toolu_01EEEEEEEE", configDir: other })).toBeUndefined();

  expect(modelIdOrUndefined("claude-opus-5-5")).toBe("claude-opus-5-5");
  expect(modelIdOrUndefined("arn:aws:bedrock:us-east-1:123456789012:x")).toBeUndefined();
});

it("waits briefly for a line still being written, but not when there is no transcript at all", async () => {
  const configDir = configWith([]);
  const env = { CLAUDE_CODE_SESSION_ID: SESSION };
  setTimeout(() => writeFileSync(join(configDir, "projects", "-home-someone-proj", `${SESSION}.jsonl`), `${call("toolu_01FFFFFFFF", "claude-sonnet-5-5")}\n`), 50);
  expect(await claudeCodeModel({ env, toolUseId: "toolu_01FFFFFFFF", configDir, waitMs: 100 })).toBe("claude-sonnet-5-5");

  const t0 = Date.now();
  expect(await claudeCodeModel({ env: { CLAUDE_CODE_SESSION_ID: "22222222-2222-4333-8444-555555555555" }, toolUseId: "toolu_01FFFFFFFF", configDir })).toBeUndefined();
  expect(Date.now() - t0).toBeLessThan(150);
});

it("fixABV: a subagent's call is read from its own transcript, not given the main session's model", () => {
  const configDir = configWith([call("toolu_01MAINMAIN", "claude-opus-5-5")]);
  const sub = join(configDir, "projects", "-home-someone-proj", SESSION, "subagents");
  mkdirSync(sub, { recursive: true });
  writeFileSync(join(sub, "agent-a0f8072f5da05075d.jsonl"), `${call("toolu_01SUBSUBSU", "claude-haiku-5-5")}\n`);
  writeFileSync(join(sub, "notes.jsonl"), `${call("toolu_01ODDODDOD", "claude-haiku-5-5")}\n`); // not a subagent's name
  const env = { CLAUDE_CODE_SESSION_ID: SESSION };
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01MAINMAIN", configDir })).toBe("claude-opus-5-5");
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01SUBSUBSU", configDir })).toBe("claude-haiku-5-5");
  expect(claudeCodeModelOnce({ env, toolUseId: "toolu_01ODDODDOD", configDir })).toBeUndefined();
});

it("fixABV: a linked project folder, a linked subagents folder and a FIFO are not followed or waited on", () => {
  const other = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  const realProj = join(other, "real-proj");
  mkdirSync(realProj, { recursive: true });
  const session = "33333333-2222-4333-8444-555555555555";
  writeFileSync(join(realProj, `${session}.jsonl`), `${call("toolu_01LINKLINK", "claude-opus-5-5")}\n`);
  mkdirSync(join(other, "projects"), { recursive: true });
  symlinkSync(realProj, join(other, "projects", "linked"));
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: session }, toolUseId: "toolu_01LINKLINK", configDir: other })).toBeUndefined();

  const configDir = configWith([call("toolu_01MAINMAIN", "claude-opus-5-5")]);
  const sessDir = join(configDir, "projects", "-home-someone-proj", SESSION);
  mkdirSync(sessDir, { recursive: true });
  const elsewhere = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  writeFileSync(join(elsewhere, "agent-x1.jsonl"), `${call("toolu_01SUBLINKS", "claude-haiku-5-5")}\n`);
  symlinkSync(elsewhere, join(sessDir, "subagents"));
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: SESSION }, toolUseId: "toolu_01SUBLINKS", configDir })).toBeUndefined();

  const fifoCfg = mkdtempSync(join(tmpdir(), "zhinu-cc-"));
  mkdirSync(join(fifoCfg, "projects", "p"), { recursive: true });
  const fifoSession = "44444444-2222-4333-8444-555555555555";
  execFileSync("mkfifo", [join(fifoCfg, "projects", "p", `${fifoSession}.jsonl`)]);
  const t0 = Date.now();
  expect(claudeCodeModelOnce({ env: { CLAUDE_CODE_SESSION_ID: fifoSession }, toolUseId: "toolu_01FIFOFIFO", configDir: fifoCfg })).toBeUndefined();
  expect(Date.now() - t0).toBeLessThan(1000);
});
