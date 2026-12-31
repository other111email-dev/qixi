import type { AiMine, ChatStatus } from "@zhinu/core";
import { expect, it } from "vitest";
import { chatAis } from "../account/ais.ts";
import { backInBox, type ChatCalls, callList, chatCalls, filledIn, typedInto, whoIsCalled } from "./at-call.ts";

const gemini = { id: "own:gemini" as const, name: "Gemini", about: "your own key" }, sonnet = { id: "server:s" as const, name: "Sonnet 5.6", about: "on this server" }, codex = { id: "connect:codex" as const, name: "Codex", about: "on your computer", why: "your computer isn't connected" };
const calls: ChatCalls = { known: true, ais: [sonnet, gemini, codex], primary: gemini };
/** Types into the box as a person does, a letter at a time; "⌫" takes one off the end. */
const type = (keys: string, was = { text: "", plain: false }, c: ChatCalls = calls) => {
  let now = was;
  for (const k of keys) {
    const pre = filledIn(c), shown = (now.plain ? "" : pre) + now.text;
    now = typedInto(k === "⌫" ? shown.slice(0, -1) : shown + k, now, pre, c);
  }
  return now;
};
const get = (keys: string, c = calls) => { const b = type(keys, undefined, c); return whoIsCalled(b.text, b.plain, c); };

it("fills in the chosen one, and counts it as nothing written", () => {
  expect(filledIn(calls)).toBe("@Gemini ");
  expect(type("")).toEqual({ text: "", plain: false });
  expect(get("what is R1?")).toMatchObject({ note: false, to: { ai: "own:gemini", called: "Gemini" }, words: "what is R1?" });
});

it("goes out as one thing, and what is written then is a note", () => {
  expect(type("⌫")).toEqual({ text: "", plain: true });
  expect(get("⌫buy solder")).toEqual({ note: true, to: {}, words: "buy solder" });
  // Written again by hand it is the filled-in one again.
  expect(type("⌫@Gemini hi")).toEqual({ text: "hi", plain: false });
  // Only what stood behind it was taken off.
  expect(type("a⌫")).toEqual({ text: "", plain: false });
});

it("another one written behind it, or in its place, is called instead", () => {
  expect(type("@Sonnet 5.6 hi")).toEqual({ text: "@Sonnet 5.6 hi", plain: true });
  for (const k of ["@Sonnet 5.6 hi", "⌫@Sonnet 5.6 hi", "⌫@my sonnet 5.6, hi"]) expect(get(k), k).toMatchObject({ note: false, to: { ai: "server:s", called: "Sonnet 5.6" }, words: "hi" });
  expect(get("⌫@my agent hi")).toMatchObject({ to: { ai: "own:gemini" }, words: "hi" });
  expect(get("⌫hey @Codex look").words).toBe("hey @Codex look");
  expect(get("⌫hey @Codex look").ai?.why).toMatch(/isn't connected/);
  expect(get("⌫@Sonnet 5 hi").note).toBe(true); // nobody's name
});

it("of two only the first is called, and the other is named", () => {
  expect(get("ask @Sonnet 5.6 too")).toMatchObject({ to: { ai: "own:gemini" }, not: "Sonnet 5.6" });
  expect(get("say it, @Gemini").not).toBeUndefined();
  expect(get("⌫@Codex or @Sonnet 5.6")).toMatchObject({ to: { ai: "connect:codex" }, not: "Sonnet 5.6" });
});

it("without a chosen one everything is a note until an @ calls one", () => {
  const none = { ...calls, primary: undefined };
  expect(filledIn(none)).toBe("");
  expect(get("hello", none)).toMatchObject({ note: true, words: "hello" });
  expect(get("@Gemini hello", none)).toMatchObject({ note: false, words: "hello" });
  // Not known yet: to the one the server has.
  expect(whoIsCalled("hello", false, { known: false, ais: [] })).toEqual({ note: false, to: {}, words: "hello" });
});

it("what is quoted or shown as code calls nobody", () => {
  for (const t of ["> @Gemini said this", "my key note `@Gemini`", "```\n@my agent do it\n```"]) expect(whoIsCalled(t, true, calls), t).toEqual({ note: true, to: {}, words: t });
  // Behind a quote it is a call, and the quote goes along.
  expect(whoIsCalled("> @Sonnet 5.6 said\n@Gemini right?", true, calls)).toEqual({ note: false, to: { ai: "own:gemini", called: "Gemini" }, ai: gemini, words: "> @Sonnet 5.6 said\n@Gemini right?" });
  // With the filled-in one it goes there, and no second one is told of.
  expect(whoIsCalled("why `@Sonnet 5.6`?", false, calls)).toEqual({ note: false, to: { ai: "own:gemini", called: "Gemini" }, ai: gemini, words: "why `@Sonnet 5.6`?" });
});

it("one that isn't here calls no other, and is named", () => {
  const c: ChatCalls = { known: true, ais: [{ ...sonnet, name: "Claude" }, gemini], primary: gemini };
  for (const k of ["@Claude Code run the tests", "⌫@Claude Code run the tests", "⌫@my Claude Code run the tests"]) expect(get(k, c), k).toMatchObject({ note: true, to: {}, missing: "Claude Code" });
  expect(get("@Codex hi", c)).toMatchObject({ note: true, missing: "Codex" });
  expect(get("⌫@Claude 2 hi", c)).toMatchObject({ note: true, missing: "Claude 2" });
  expect(get("⌫@Claude Code or @Gemini", c)).toMatchObject({ note: true, missing: "Claude Code" });
  // Only spoken of, behind the filled-in one.
  expect(get("are you better than @Claude Code?", c)).toMatchObject({ to: { ai: "own:gemini" }, note: false });
  expect(get("@Claude hi", c)).toMatchObject({ to: { ai: "server:s" }, words: "hi" });
});

it("words that come back into the box keep whom they were for, and a note there stays a note", () => {
  const to = { ai: sonnet.id, called: sonnet.name }, prim = { ai: gemini.id, called: gemini.name }, empty = { text: "", plain: false };
  const whose = (b: { text: string; plain: boolean }) => whoIsCalled(b.text, b.plain, calls);
  expect(backInBox("hi", prim, empty, calls)).toEqual({ text: "hi", plain: false });
  expect(backInBox("hi", to, empty, calls)).toEqual({ text: "@Sonnet 5.6 hi", plain: true });
  expect(whose(backInBox("2 resistors", to, empty, calls))).toMatchObject({ to, words: "2 resistors" });
  expect(backInBox("hi", prim, { text: "and this", plain: false }, calls)).toEqual({ text: "hi\nand this", plain: false });
  for (const w of ["hi", "is @Sonnet 5.6 better?"]) for (const t of [prim, to]) {
    const b = backInBox(w, t, { text: "my secret", plain: true }, calls);
    expect(b.text).toContain("my secret");
    expect(whose(b).note, `${w} ${t.called}`).toBe(true);
  }
});

it("the list has those that can answer, and goes when the name is whole", () => {
  expect(callList(calls, "").map((x) => x.say)).toEqual(["Sonnet 5.6", "Gemini"]);
  expect(callList(calls, "my son").map((x) => x.say)).toEqual(["Sonnet 5.6"]);
  expect(callList(calls, "Sonnet 5.6 ")).toEqual([]);
});

const mine = (m: Partial<AiMine>): AiMine => ({ choice: "none", ready: false, server: [], own: {}, ...m }) as AiMine;
const from = (m: AiMine, own?: ChatStatus) => chatCalls(m, chatAis(m, [], own), own);
const s = { id: "s", name: "Sonnet 5.6", by: "Ben", use: { unit: "$", amount: {} } };
it("names what a person has, and says why one can't answer", () => {
  const all = from(mine({ choice: "own:gemini", ready: true, server: [s as never], own: { gemini: { model: "gemini-3-flash", kept: true, models: [] } as never } }));
  expect(all.ais.map((a) => [a.id, a.name, a.why])).toEqual([["server:s", "Sonnet 5.6", undefined], ["own:gemini", "Gemini", undefined]]);
  expect(all.primary?.name).toBe("Gemini");
  // The chosen one that is gone stays the filled-in one: no other gets the words instead.
  const gone = from(mine({ choice: "server:old", gone: "Opus", server: [s as never] }));
  expect(gone.primary).toMatchObject({ name: "Opus", why: expect.stringMatching(/isn't open to you now/) });
  const full = from(mine({ choice: "server:s", server: [{ ...s, use: { ...s.use, full: { span: "day", until: new Date(Date.now() + 3600_000).toISOString() } } } as never] }));
  expect(full.primary?.why).toMatch(/^you have used up today's AI credits for Sonnet 5.6\. It can be used again at \d\d:\d\d$/);
  expect(from(mine({ choice: "program", server: [s as never] })).primary).toBeUndefined();
});
it("this computer's own AI is one of them once it is set up", () => {
  const own = (model: string) => ({ config: { provider: "openai-compatible", model }, local: { ok: true }, claudeCode: {} }) as unknown as ChatStatus, m = mine({ choice: "computer", computer: true });
  expect(from(m).known).toBe(false);
  expect(from(m, own(""))).toMatchObject({ known: true, ais: [], primary: undefined });
  expect(from(m, own("qwen3:8b")).primary).toMatchObject({ id: "computer", name: "qwen3" });
  // As the server names it, whichever model Claude Code is set to.
  expect(from(m, { ...own("opus"), config: { provider: "claude-code", model: "opus" } } as ChatStatus).primary).toMatchObject({ id: "computer", name: "Claude" });
});
