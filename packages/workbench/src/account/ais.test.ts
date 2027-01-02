import type { AiMine, AiProgram } from "@zhinu/core";
import { expect, it } from "vitest";
import { agentTakesChat, aiRows, chatAis, readyAis } from "./ais.ts";

const mine: AiMine = { choice: "none", server: [], own: {}, computer: false, programs: true, ready: false };
const laptop: AiProgram = { id: "c1", name: "Mei's laptop", at: "2026-12-01T00:00:00Z", computer: true, lastSeen: "2026-12-02T00:00:00Z" };
const says = (m: Partial<AiMine>, p?: AiProgram[]) => aiRows({ ...mine, ...m }, p, undefined).map((r) => [r.name, r.state, r.is, r.can?.does]);

it("a computer is one of the AIs, named for what is on it", () => {
  const on = (ais: NonNullable<AiMine["connect"]>["ais"]) => says({ connect: { has: true, connected: true, ais, computers: [{ id: "c1", ais }] } }, [laptop]);
  expect(on([{ ai: "codex", state: "ready" }, { ai: "antigravity", state: "missing" }])).toEqual([["Codex on Mei's laptop", "Ready", "ok", "disconnect"]]);
  expect(on([{ ai: "codex", state: "ready" }, { ai: "claude", state: "ready" }])).toEqual([["Codex and Claude Code on Mei's laptop", "Ready", "ok", "disconnect"]]);
  expect(on([{ ai: "codex", state: "signedOut" }])).toEqual([["Codex on Mei's laptop", "Needs signing in on that computer", "warn", "disconnect"]]);
  expect(says({ connect: { has: true, connected: false, ais: [] } }, [laptop])).toEqual([["AI on Mei's laptop", "Not connected now", "warn", "disconnect"]]);
});

it("keys, agents and the server's, each with how it is", () => {
  const own = { kind: "gemini" as const, model: "gemini-x", models: [], kept: true };
  expect(says({ own: { gemini: own } })).toEqual([["Gemini", "Ready", "ok", "manage"]]);
  expect(says({ own: { gemini: { ...own, over: "2026-12-30T08:00:00Z" } } })[0]![1]).toMatch(/^Daily limit reached, again at \d\d:\d\d$/);
  expect(says({}, [{ id: "p", name: "Claude Code", at: "2026-12-01T00:00:00Z" }])).toEqual([["Claude Code, its own window", "Not connected yet", "warn", "disconnect"]]);
  expect(says({ server: [{ id: "s", name: "Sonnet", by: "Ada", use: { unit: "$", amount: { h5: 0, day: 0, week: 0, month: 0 } } }] })).toEqual([["Server AI: Sonnet", "Ready", "ok", undefined]]);
  expect(says({})).toEqual([]);
});

it("one program both ways: two rows that tell them apart", () => {
  const ais = [{ ai: "codex" as const, state: "ready" as const }], both: AiProgram[] = [laptop, { id: "p", name: "Codex", at: "2026-12-01T00:00:00Z", lastSeen: "2026-12-02T00:00:00Z" }];
  expect(says({ connect: { has: true, connected: true, ais, computers: [{ id: "c1", ais }] } }, both).map((r) => r[0])).toEqual(["Codex on Mei's laptop", "Codex, its own window"]);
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
  const status = (model: string) => ({ config: { provider: "openai-compatible", model }, claudeCode: { installed: false, loggedIn: false }, local: { ok: true, models: [] } }) as never;
  expect(readyAis(all, [laptop, desk, agent("Claude Code", "2026-12-02T00:00:00Z"), agent("Codex")], status(""))).toEqual([
    { choice: "connect:codex", label: "Codex on Mei's laptop or desk" },
    { choice: "own:gemini", label: "Gemini" },
    { choice: "server:s", label: "Server AI: Sonnet" },
    { choice: "program", label: "Claude Code, in its own window" },
  ]);
  // An agent with a window of its own can be the default as well (Ben, 2026-12-31): its @ is filled in, and it answers when it looks.
  expect(chatAis(all, [agent("Claude Code", "2026-12-02T00:00:00Z")], status("")).at(-1)).toEqual({ choice: "program", label: "Claude Code, in its own window" });
  expect(readyAis(mine, [agent("Claude Code", "2026-12-02T00:00:00Z")], undefined)).toEqual([{ choice: "program", label: "Claude Code, in its own window" }]);
  expect(readyAis({ ...mine, computer: true, hosted: true }, [], status("qwen3"))).toEqual([{ choice: "computer", label: "Local AI on server: qwen3" }]);
  // Not set up: no row either (Ben, 2026-12-30). One that is only reached from the server isn't called local.
  expect([aiRows({ ...mine, computer: true, hosted: true }, [], status("")), aiRows({ ...mine, computer: true, hosted: true }, [], undefined)]).toEqual([[], []]);
  expect(aiRows({ ...mine, computer: true, hosted: true, choice: "computer" }, [], undefined).map((r) => r.state)).toEqual(["Asking…"]);
  expect(readyAis({ ...mine, computer: true, hosted: true }, [], status("gpt-oss:120b-cloud"))).toEqual([{ choice: "computer", label: "AI on server: gpt-oss:120b-cloud" }]);
  const away = { config: { provider: "anthropic", model: "opus" }, claudeCode: { installed: false, loggedIn: false }, local: { ok: true, models: [] } } as never;
  expect(readyAis({ ...mine, computer: true, hosted: true }, [], away)).toEqual([{ choice: "computer", label: "AI on server: opus" }]);
  expect(readyAis(mine, undefined, undefined)).toEqual([]);
});

it("an agent that connects takes the chat only from somebody without any other AI", () => {
  const use = { unit: "$" as const, amount: { h5: 0, day: 0, week: 0, month: 0 } }, off = { connect: { has: true, connected: false } } as Partial<AiMine>;
  const takes = (m: Partial<AiMine>) => agentTakesChat({ ...mine, ...m });
  expect([takes({}), takes({ choice: "computer" })]).toEqual([true, true]);
  expect([takes({ ready: true }), takes({ server: [{ id: "s", name: "Sonnet", use }] }), takes({ own: { gemini: { kind: "gemini", model: "g", models: [], kept: true } } as AiMine["own"] }), takes({ choice: "connect:codex", ...off }), takes(off), takes({ choice: "program" })]).toEqual([false, false, false, false, false, false]);
});

it("what can't answer now is not offered, and says why where it is the chosen one", () => {
  const key = { kind: "gemini" as const, model: "gemini-x", models: [], kept: true, over: "2026-12-30T08:00:00Z" }, ais = (state: "ready" | "signedOut") => [{ ai: "codex" as const, state }];
  const why = (m: Partial<AiMine>, p?: AiProgram[], own?: unknown) => (expect(readyAis({ ...mine, ...m }, p, own as never)).toEqual([]), chatAis({ ...mine, ...m }, p, own as never).map((x) => x.why));
  expect(why({ own: { gemini: key } })[0]).toMatch(/^daily limit reached, again at/);
  expect(why({ connect: { has: true, connected: true, ais: ais("signedOut"), computers: [{ id: "c1", ais: ais("signedOut") }] } }, [laptop])).toEqual(["not signed in there"]);
  const cc = (installed: boolean, loggedIn: boolean, checking = false) => ({ config: { provider: "claude-code", model: "" }, claudeCode: { installed, loggedIn, checking }, local: { ok: false, models: [], error: "fetch failed" } });
  expect(why({ computer: true }, [], cc(false, false))).toEqual(["Claude Code isn't installed there"]);
  expect(why({ computer: true }, [], cc(true, false))).toEqual(["Claude Code isn't signed in there"]);
  expect(readyAis({ ...mine, computer: true }, [], cc(false, false, true) as never)).toHaveLength(1);
  expect(why({ computer: true }, [], { ...cc(false, false), config: { provider: "openai-compatible", model: "qwen3" } })).toEqual(["its model can't be reached now"]);
  // One that answers, only not with a list of models, can be picked.
  expect(readyAis({ ...mine, computer: true }, [], { ...cc(false, false), config: { provider: "openai-compatible", model: "qwen3" }, local: { ok: false, models: [], error: "answered 404" } } as never)).toHaveLength(1);
  // Ready on one of two computers: only that one is named.
  const two = { has: true, connected: true, ais: ais("ready"), computers: [{ id: "c1", ais: ais("signedOut") }, { id: "c2", ais: ais("ready") }] };
  expect(readyAis({ ...mine, connect: two }, [laptop, { ...laptop, id: "c2", name: "desk" }], undefined)).toEqual([{ choice: "connect:codex", label: "Codex on desk" }]);
});

it("in a new browser it is the browser that is new, not the computer that is off", () => {
  expect(says({ connectNew: true, connectNewHas: true }, [laptop])).toEqual([["AI on Mei's laptop", "Not from this browser yet: it is new", "warn", "disconnect"]]);
});

it("a computer's switch for Antigravity, and one reason at a time to update its Qixi Connect (Q0571)", () => {
  const ais = [{ ai: "codex" as const, state: "ready" as const }], row = (c: object, m: Partial<AiMine> = {}) => aiRows({ ...mine, connect: { has: true, connected: true, ais, computers: [{ id: "c1", ais, ...c }] }, ...m }, [laptop], undefined)[0]!;
  expect([row({}).computer, row({ antigravity: "asks" }).computer]).toEqual([undefined, { name: "Mei's laptop", antigravity: "asks" }]);
  // Available, or not with what to do: nothing between (Ben, 2026-12-31). In their own chat it can still be picked.
  const old = row({ notInRooms: ["codex"], newer: "Antigravity" });
  expect([old.state, old.is, old.computer, old.picks]).toEqual(["Not available: update Connect", "warn", { name: "Mei's laptop", update: "" }, [{ choice: "connect:codex", label: "Codex on Mei's laptop" }]]);
  expect(row({ newer: "Antigravity" })).toMatchObject({ state: "Ready", computer: { update: expect.stringContaining("Antigravity") } });
  expect(row({}, { connect: { has: true, connected: false, ais: [], old: ["c1"] } })).toMatchObject({ is: "warn", computer: { update: expect.any(String) } });
  expect(row({ antigravity: "on", newer: "Antigravity" }, { connectNew: true }).computer).toBeUndefined();
});

it("with nothing but Antigravity there the row says how that is, not that nothing is installed (Q0571)", () => {
  const row = (antigravity?: "asks" | "off") => says({ connect: { has: true, connected: true, ais: [], computers: [{ id: "c1", ais: [], ...(antigravity ? { antigravity } : {}) }] } }, [laptop])[0]!.slice(0, 2);
  expect([row("asks"), row("off"), row()]).toEqual([["Antigravity on Mei's laptop", "Antigravity waits for your yes on that computer: press On"], ["Antigravity on Mei's laptop", "Antigravity is turned off"], ["AI on Mei's laptop", "No AI is installed there"]]);
});
