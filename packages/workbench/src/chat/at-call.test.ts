import type { AiMine, ChatStatus } from "@zhinu/core";
import { expect, it } from "vitest";
import { chatAis } from "../account/ais.ts";
import { callPieces, backInBox, type Called, calledKey, type ChatCalls, callList, chatCalls, filledIn, typedInto, whoIsCalled } from "./at-call.ts";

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
  expect(get("⌫buy solder")).toEqual({ note: true, to: {}, ais: [], words: "buy solder" });
  // Written again by hand it calls the same one, and stays when others are called behind it (Q0510).
  expect(get("⌫@Gemini hi")).toMatchObject({ note: false, to: { ai: "own:gemini" }, words: "hi" });
  expect(type("⌫@Gemini @Sonnet 5.6 hi")).toEqual({ text: "@Gemini @Sonnet 5.6 hi", plain: true });
  // Only what stood behind it was taken off.
  expect(type("a⌫")).toEqual({ text: "", plain: false });
});

it("another one written behind it, or in its place, is called instead", () => {
  expect(type("@Sonnet 5.6 hi")).toEqual({ text: "@Sonnet 5.6 hi", plain: true });
  for (const k of ["@Sonnet 5.6 hi", "⌫@Sonnet 5.6 hi", "⌫@my sonnet 5.6, hi"]) expect(get(k), k).toMatchObject({ note: false, to: { ai: "server:s", called: "Sonnet 5.6" }, words: "hi" });
  expect(get("⌫@my agent hi")).toMatchObject({ to: { ai: "own:gemini" }, words: "hi" });
  expect(get("⌫hey @Codex look").words).toBe("hey @Codex look");
  expect(get("⌫hey @Codex look").cant?.why).toMatch(/isn't connected/);
  expect(get("⌫@Sonnet 5 hi").note).toBe(true); // nobody's name
});

it("several are called in the order written, each once", () => {
  const S = { ai: "server:s", called: "Sonnet 5.6" }, G = { ai: "own:gemini", called: "Gemini" }, C = { ai: "connect:codex", called: "Codex" };
  expect(get("ask @Sonnet 5.6 too")).toMatchObject({ to: { ...G, next: [S] }, words: "ask @Sonnet 5.6 too" });
  expect(get("say it, @Gemini").to).toEqual(G);
  expect(get("⌫@Sonnet 5.6 @Gemini compare R1, @my agent")).toMatchObject({ to: { ...S, next: [G] }, words: "@Gemini compare R1, @my agent" });
  // One that can't answer stops them all, before anything is sent.
  expect(get("⌫@Gemini or @Codex")).toMatchObject({ to: { ...G, next: [C] }, cant: { name: "Codex" } });
  // Names alone ask nothing.
  expect(get("⌫@Sonnet 5.6, @Gemini").words).toBe("");
  // Behind a call, one that isn't here is named and gets nothing.
  expect(get("⌫@Gemini and @Claude Code, look")).toMatchObject({ to: G, not: "Claude Code" });
  // Back in the box they are called again as they were.
  const c = get("⌫@Sonnet 5.6 @Gemini compare"), b = backInBox(c.words, c.to, { text: "", plain: false }, calls);
  expect(whoIsCalled(b.text, b.plain, calls).to).toEqual(c.to);
  expect(callPieces("@Gemini compare `@Gemini`", calls)).toEqual([{ text: "@Gemini", call: true }, { text: " compare `@Gemini`" }]);
});

it("without a chosen one everything is a note until an @ calls one", () => {
  const none = { ...calls, primary: undefined };
  expect(filledIn(none)).toBe("");
  expect(get("hello", none)).toMatchObject({ note: true, words: "hello" });
  expect(get("@Gemini hello", none)).toMatchObject({ note: false, words: "hello" });
  // Not known yet: to the one the server has.
  expect(whoIsCalled("hello", false, { known: false, ais: [] })).toEqual({ note: false, to: {}, ais: [], words: "hello" });
});

it("what is quoted or shown as code calls nobody", () => {
  for (const t of ["> @Gemini said this", "my key note `@Gemini`", "```\n@my agent do it\n```"]) expect(whoIsCalled(t, true, calls), t).toEqual({ note: true, to: {}, ais: [], words: t });
  // Behind a quote it is a call, and the quote goes along.
  expect(whoIsCalled("> @Sonnet 5.6 said\n@Gemini right?", true, calls)).toEqual({ note: false, to: { ai: "own:gemini", called: "Gemini" }, ais: [gemini], words: "> @Sonnet 5.6 said\n@Gemini right?" });
  // Also where the box has its own @: the one that is written stands in its place, as without a quote.
  expect(whoIsCalled("> Me: this\n\n@Sonnet 5.6 right?", false, calls).ais).toHaveLength(1);
  // With the filled-in one it goes there, and no second one is told of.
  expect(whoIsCalled("why `@Sonnet 5.6`?", false, calls)).toEqual({ note: false, to: { ai: "own:gemini", called: "Gemini" }, ais: [gemini], words: "why `@Sonnet 5.6`?" });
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
  // One's own coding agent is filled in too; of several the first by name.
  const agents = chatCalls(mine({ choice: "program", server: [s as never] }), [], undefined, [{ id: "program:2", name: "Codex", listens: false }, { id: "program:1", name: "Claude Code", listens: true }] as never);
  expect([agents.primary?.name, filledIn(agents)]).toEqual(["Claude Code", "@Claude Code "]);
  expect(whoIsCalled("place R1", false, agents)).toMatchObject({ note: false, to: {}, words: "place R1", own: [{ name: "Claude Code" }] });
  expect(whoIsCalled("place R1", true, agents)).toMatchObject({ note: true });
  expect(whoIsCalled("@Sonnet 5.6 place R1", true, agents)).toMatchObject({ to: { ai: "server:s" } });
  // Not one that never connected: a message would wait there for good. The choice in Your account names the same one.
  const had = [{ id: "1", name: "Claude Code", at: "2026-12-01T00:00:00Z" }, { id: "2", name: "Codex", at: "2026-12-01T00:00:00Z", lastSeen: "2026-12-02T00:00:00Z" }], m = mine({ choice: "program" }), picks = chatAis(m, had, undefined);
  const theirs = [{ id: "program:1", name: "Claude Code" }, { id: "program:2", name: "Codex" }];
  expect([picks.at(-1)!.label, chatCalls(m, picks, undefined, theirs, had).primary?.name]).toEqual(["Codex, in its own window", "Codex"]);
  // By its key: an unused one of the same name, or a name that an @ writes otherwise, changes nothing.
  const same = [{ ...had[0]!, name: "Codex" }, had[1]!];
  expect(chatCalls(m, chatAis(m, same, undefined), undefined, [{ id: "program:1", name: "Codex" }, { id: "program:2", name: "Codex" }], same).primary?.id).toBe("program:2");
  const odd = [{ ...had[0]!, name: "Ben's agent" }, had[1]!];
  expect(chatCalls(m, chatAis(m, odd, undefined), undefined, [{ id: "program:1", name: "Bens agent" }, { id: "program:2", name: "Codex" }], odd).primary?.id).toBe("program:2");
  // Two of one name: the one that listens.
  expect(chatCalls(m, [], undefined, [{ id: "program:1", name: "Codex" }, { id: "program:2", name: "Codex", listens: true }]).primary?.id).toBe("program:2");
  // Not known yet: nothing can go, instead of becoming a note.
  expect(chatCalls(m, [], undefined, "asking")).toEqual({ known: false, ais: [] });
});
it("this computer's own AI is one of them once it is set up", () => {
  const own = (model: string) => ({ config: { provider: "openai-compatible", model }, local: { ok: true }, claudeCode: {} }) as unknown as ChatStatus, m = mine({ choice: "computer", computer: true });
  expect(from(m).known).toBe(false);
  expect(from(m, own(""))).toMatchObject({ known: true, ais: [], primary: undefined });
  expect(from(m, own("qwen3:8b")).primary).toMatchObject({ id: "computer", name: "qwen3" });
  // As the server names it, whichever model Claude Code is set to.
  expect(from(m, { ...own("opus"), config: { provider: "claude-code", model: "opus" } } as ChatStatus).primary).toMatchObject({ id: "computer", name: "Claude" });
});

it("a program of one's own is called by the rooms' name, alone or with others (Q0510)", () => {
  const mine = { choice: "own:gemini", ready: true, server: [], own: { gemini: { model: "gemini-3", kept: true } }, connect: { has: true, ais: [{ ai: "codex", state: "ready" }] } } as unknown as AiMine;
  const c = chatCalls(mine, [], undefined, [{ id: "program:k1", name: "Claude Code", listens: true }, { id: "program:k2", name: "Codex" }]);
  // Whoever answers here keeps its name.
  expect(c.ais.map((a) => [a.name, a.id, a.own?.listens])).toEqual([["Gemini", "own:gemini", undefined], ["Codex", "connect:codex", undefined], ["Claude Code", "program:k1", true], ["Codex 2", "program:k2", false]]);
  expect(filledIn(c)).toBe("@Gemini ");
  const x = get("@Claude Code route it", c);
  expect(x).toMatchObject({ note: false, to: {}, words: "route it", own: [{ id: "program:k1" }] });
  const P = { id: "program:k1", called: "Claude Code" }, P2 = { id: "program:k2", called: "Codex 2" }, G = { ai: "own:gemini", called: "Gemini" };
  // With the filled-in one, before or behind one that answers here, in any order: everybody gets it.
  expect(get("ask @Claude Code", c)).toMatchObject({ to: { ...G, programs: [P] }, words: "ask @Claude Code" });
  expect(get("ask @Claude Code", c).own).toBeUndefined();
  expect(get("⌫@Claude Code @Codex 2 both", c)).toMatchObject({ to: {}, own: [{ id: P.id }, { id: P2.id }], words: "@Codex 2 both" });
  const all = get("⌫@Gemini @Codex 2 @Codex @Claude Code who are you?", c);
  expect(all).toMatchObject({ to: { ...G, next: [{ ai: "connect:codex", called: "Codex" }], programs: [P2, P] }, words: "@Codex 2 @Codex @Claude Code who are you?" });
  // A program's name before that of an AI here stays in the words: beside the message stands only the AI's.
  const first = get("⌫@Claude Code @Gemini hi", c);
  expect(first).toMatchObject({ to: { ...G, programs: [P] }, words: "@Claude Code @Gemini hi" });
  // Back in the box each calls the same ones again.
  for (const y of [all, first, get("ask @Claude Code", c)]) { const b = backInBox(y.words, y.to, { text: "", plain: false }, c); expect(whoIsCalled(b.text, b.plain, c).to).toEqual(y.to); }
  expect(get("⌫@Claude Code", c).words).toBe("");
  expect(callList(c, "claude")).toEqual([{ say: "Claude Code", note: "in its own window · listens now" }]);
});

it("the line over the box is drawn again when anything it says changes, and not for a letter more", () => {
  const own = { id: "program:1" as const, name: "Claude Code", about: "in its own window", own: { listens: false } }, c: ChatCalls = { ...calls, ais: [sonnet, gemini, own] };
  const key = (text: string, of = c, plain = true) => calledKey(whoIsCalled(text, plain, of));
  const swap = (x: ChatCalls["ais"][number]): ChatCalls => ({ ...c, ais: c.ais.map((a) => (a.id === x.id ? x : a)) });
  for (const t of ["@Gemini what is R", "@Gemini @Sonnet 5.6 what is R", "@Claude Code what is R", "buy solde"]) expect(key(`${t}1`), t).toBe(key(t));
  expect(key("hi")).not.toBe(key("hi", c, false)); // note
  expect(key("@Gemini hi")).not.toBe(key("@Sonnet 5.6 hi")); // ais: who, how many, in which order
  expect(key("@Gemini @Sonnet 5.6 hi")).not.toBe(key("@Gemini hi"));
  expect(key("@Gemini @Sonnet 5.6 hi")).not.toBe(key("@Sonnet 5.6 @Gemini hi"));
  expect(key("@Gemini hi", swap({ ...gemini, why: "full" }))).not.toBe(key("@Gemini hi")); // cant, and why
  expect(key("@Gemini hi", swap({ ...gemini, why: "full" }))).not.toBe(key("@Gemini hi", swap({ ...gemini, why: "away" })));
  expect(key("@Claude Code hi", swap({ ...own, own: { listens: true } }))).not.toBe(key("@Claude Code hi")); // own: whether it listens
  expect(key("@Claude Code @Gemini hi")).not.toBe(key("@Claude Code hi")); // with whom
  expect(key("@Gemini and @Antigravity hi")).not.toBe(key("@Gemini and hi")); // not
  expect(key("@Antigravity hi")).not.toBe(key("hi")); // missing
  // Each field by itself.
  const base: Called = { note: false, to: {}, ais: [gemini], words: "hi" };
  for (const x of [{ note: true }, { ais: [sonnet] }, { cant: gemini }, { own: [own] }, { not: "Codex" }, { missing: "Codex" }]) expect(calledKey({ ...base, ...x }), JSON.stringify(x)).not.toBe(calledKey(base));
});
