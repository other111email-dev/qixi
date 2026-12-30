import type { AiMine, AiProgram } from "@zhinu/core";
import { expect, it } from "vitest";
import { aiRows, readyAis } from "./ais.ts";

const mine: AiMine = { choice: "none", server: [], own: {}, computer: false, programs: true, ready: false };
const laptop: AiProgram = { id: "c1", name: "Mei's laptop", at: "2026-12-01T00:00:00Z", computer: true, lastSeen: "2026-12-02T00:00:00Z" };
const says = (m: Partial<AiMine>, p?: AiProgram[]) => aiRows({ ...mine, ...m }, p, undefined).map((r) => [r.name, r.state, r.is, r.can?.does]);

it("a computer is one of the AIs, named for what is on it", () => {
  const on = (ais: NonNullable<AiMine["connect"]>["ais"]) => says({ connect: { has: true, connected: true, ais, computers: [{ id: "c1", ais }] } }, [laptop]);
  expect(on([{ ai: "codex", state: "ready" }, { ai: "antigravity", state: "missing" }])).toEqual([["Codex on Mei's laptop", "Ready", "ok", "disconnect"]]);
  expect(on([{ ai: "codex", state: "signedOut" }])).toEqual([["Codex on Mei's laptop", "Needs signing in on that computer", "warn", "disconnect"]]);
  expect(says({ connect: { has: true, connected: false, ais: [] } }, [laptop])).toEqual([["AI on Mei's laptop", "Not connected now", "warn", "disconnect"]]);
});

it("keys, agents and the server's, each with how it is", () => {
  const own = { kind: "gemini" as const, model: "gemini-x", models: [], kept: true };
  expect(says({ own: { gemini: own } })).toEqual([["Gemini", "Ready", "ok", "manage"]]);
  expect(says({ own: { gemini: { ...own, over: "2026-12-30T08:00:00Z" } } })[0]![1]).toMatch(/^Daily limit reached, again at \d\d:\d\d$/);
  expect(says({}, [{ id: "p", name: "Claude Code", at: "2026-12-01T00:00:00Z" }])).toEqual([["Claude Code", "Not connected yet", "warn", "disconnect"]]);
  expect(says({ server: [{ id: "s", name: "Sonnet", by: "Ada", use: { unit: "$", amount: { h5: 0, day: 0, week: 0, month: 0 } } }] })).toEqual([["Server AI: Sonnet", "Ready", "ok", undefined]]);
  expect(says({})).toEqual([]);
});

it("the chat's list has what is ready here, and nothing else", () => {
  const use = { unit: "$" as const, amount: { h5: 0, day: 0, week: 0, month: 0 } }, key = { kind: "gemini" as const, model: "gemini-x", models: [], kept: true };
  const desk: AiProgram = { ...laptop, id: "c2", name: "desk" }, agent = (name: string, lastSeen?: string): AiProgram => ({ id: name, name, at: "2026-12-01T00:00:00Z", ...(lastSeen ? { lastSeen } : {}) });
  const ais = [{ ai: "codex" as const, state: "ready" as const }, { ai: "antigravity" as const, state: "signedOut" as const }];
  const all: AiMine = {
    ...mine, computer: true, hosted: true, own: { gemini: key, anthropic: { ...key, kind: "anthropic", over: "2026-12-30T08:00:00Z" } },
    server: [{ id: "s", name: "Sonnet", use }, { id: "h", name: "Haiku", use: { ...use, full: { span: "day", until: "2026-12-30T08:00:00Z" } } }],
    connect: { has: true, connected: true, ais, computers: [{ id: "c1", ais }, { id: "c2", ais }] },
  };
  const status = (model: string) => ({ config: { provider: "openai-compatible", model } }) as never;
  expect(readyAis(all, [laptop, desk, agent("Claude Code", "2026-12-02T00:00:00Z"), agent("Codex")], status(""))).toEqual([
    { choice: "connect:codex", label: "Codex on Mei's laptop or desk" },
    { choice: "own:gemini", label: "Gemini" },
    { choice: "server:s", label: "Server AI: Sonnet" },
    { choice: "program", label: "Claude Code, in its own window" },
  ]);
  expect(readyAis({ ...mine, computer: true, hosted: true }, [], status("qwen3"))).toEqual([{ choice: "computer", label: "This server's own: qwen3" }]);
  expect(readyAis(mine, undefined, undefined)).toEqual([]);
});
