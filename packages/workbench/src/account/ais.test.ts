import type { AiMine, AiProgram } from "@zhinu/core";
import { expect, it } from "vitest";
import { aiRows } from "./ais.ts";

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
