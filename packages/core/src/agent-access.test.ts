/** Who may call a person's agents (Q0572): each rule once, and every mix of the settings of before against what they said then. */
import { expect, it } from "vitest";
import { type MayAll, type AccessCaller, accessOf, type AccessWhom, type AgentAccess, answersFromServer, type CallRow, type CallRule, type KeptAccess, mayCall, type MayCall, mayUseTools, oldAccess, opensMore } from "./agent-access.ts";

const GEORGE = { name: "George", person: "p-george" }, MEI = { name: "Mei", person: "p-mei" }, KAI = { name: "Kai", person: "discord:111" }, LEO = { name: "Leo", person: "discord:222" };
const CODEX = "program:codex", CLAUDE = "program:claude", GEMINI = "own:gemini";
const is = (who: AccessWhom | undefined, agents = false): AccessCaller => ({ who, agents, own: false }), mine: AccessCaller = { agents: true, own: true };
const rules = (list: CallRule[], rest: MayAll = "off"): CallRow => ({ is: "rules", rules: list, rest });
const person = (who: AccessWhom, may: MayCall, which: CallRule["which"] = "any"): CallRule => ({ who: { kind: "person", who }, which, may });
const all = (kind: "people" | "agents" | "myAgents", may: MayCall, which: CallRule["which"] = "any"): CallRule => ({ who: { kind }, which, may });

it("the more exact rule wins in either order: by who first, then by which agent, and of two alike the stricter", () => {
  const george = [person(GEORGE, "off"), all("people", "yes")];
  for (const l of [george, [...george].reverse()]) expect([mayCall(rules(l), is(GEORGE), CODEX), mayCall(rules(l), is(MEI), CODEX), mayCall(rules(l), is(MEI, true), CODEX)]).toEqual(["off", "yes", "off"]);
  const own = [all("myAgents", "off", { one: CODEX }), all("myAgents", "yes")];
  for (const l of [own, [...own].reverse()]) expect([CODEX, CLAUDE, GEMINI].map((a) => mayCall(rules(l), mine, a))).toEqual(["off", "yes", "yes"]);
  // One named agent for everybody doesn't go before somebody named.
  expect(mayCall(rules([all("people", "yes", { one: CODEX }), person(GEORGE, "off")]), is(GEORGE), CODEX)).toBe("off");
  expect(mayCall(rules([all("people", "yes"), all("people", "ask", "keys"), all("people", "off", { one: GEMINI })]), is(MEI), GEMINI)).toBe("off");
  expect(["own:another", CODEX].map((a) => mayCall(rules([all("people", "yes"), all("people", "ask", "keys")]), is(MEI), a))).toEqual(["ask", "yes"]);
  for (const l of [[person(GEORGE, "yes"), person(GEORGE, "ask")], [person(GEORGE, "ask"), person(GEORGE, "yes")]]) expect(mayCall(rules(l, "yes"), is(GEORGE), CODEX)).toBe("ask");
  // All agents are one's own too; those named as one's own go before.
  expect([mayCall(rules([all("agents", "yes")]), mine, CODEX), mayCall(rules([all("agents", "yes"), all("myAgents", "off")]), mine, CODEX)]).toEqual(["yes", "off"]);
});

it("a person isn't their agent, nor somebody else of their name, nor an account on Discord that is called so", () => {
  const r = rules([person(GEORGE, "yes")]);
  expect([is(GEORGE, true), is({ name: "George", person: "p-other" }), is({ name: "George", person: "discord:9" }), is({ name: "George" }), is(undefined)].map((c) => mayCall(r, c, CODEX))).toEqual(Array(5).fill("off"));
  expect(mayCall(rules([person({ name: "George" }, "yes")]), is({ name: " george " }), CODEX)).toBe("yes");
});

it("an AI with a key costs its person money: Any opens none over a rule about those, in either order; a rule that names them does", () => {
  const key = all("people", "off", "keys");
  for (const l of [[key, person(GEORGE, "yes")], [person(GEORGE, "yes"), key]]) expect([GEMINI, CODEX].map((a) => mayCall(rules(l, "yes"), is(GEORGE), a))).toEqual(["off", "yes"]);
  expect(mayCall(rules([all("people", "ask", { one: GEMINI }), person(GEORGE, "yes")]), is(GEORGE), GEMINI)).toBe("ask");
  expect(mayCall(rules([key, person(GEORGE, "yes"), person(GEORGE, "yes", "keys")]), is(GEORGE), GEMINI)).toBe("yes");
  expect(mayCall(rules([all("people", "yes", "keys"), person(GEORGE, "off")]), is(GEORGE), GEMINI)).toBe("off");
  // Carried over: nobody's AIs with a key were open, and "George, Any, Yes" added then opens the programs alone.
  const was = accessOf({ whenCalled: "itself" }).here;
  expect([GEMINI, CODEX].map((a) => mayCall({ ...was, rules: [...was.rules, person(GEORGE, "yes")] }, is(GEORGE), a))).toEqual(["off", "yes"]);
});

it("somebody new by the name of one who has gone: no Yes of theirs, and after their No the person is asked first, until a rule names the new one", () => {
  const again = { name: "george ", person: "p-george-2" };
  expect(mayCall(rules([person(GEORGE, "yes")]), is(again), CODEX)).toBe("off");
  expect([again, MEI].map((p) => mayCall(rules([person(GEORGE, "off")], "yes"), is(p), CODEX))).toEqual(["ask", "yes"]);
  expect(mayCall(rules([person(GEORGE, "off"), all("people", "off")], "yes"), is(again), CODEX)).toBe("off");
  expect([mayCall(rules([person(GEORGE, "off"), person(again, "yes")]), is(again), CODEX), mayCall(rules([person(GEORGE, "off")], "yes"), is(again, true), CODEX)]).toEqual(["yes", "yes"]);
  // On Discord anybody takes any name.
  expect(mayCall(rules([person(KAI, "off")], "yes"), is({ name: "Kai", person: "discord:9" }), CODEX)).toBe("yes");
});

it("a simple answer is for all, and the rules stay for later", () => {
  const r = rules([person(GEORGE, "off")], "ask");
  expect([mayCall({ ...r, is: "yes" }, is(GEORGE), CODEX), mayCall({ ...r, is: "off" }, is(MEI), CODEX), mayCall(r, is(GEORGE), CODEX), mayCall(r, is(MEI), CODEX)]).toEqual(["yes", "off", "off", "ask"]);
});

it("tools: one answer, or one for each agent; of two about one agent the No", () => {
  const t = { is: "rules" as const, rules: [{ one: CODEX, may: true }, { one: GEMINI, may: true }, { one: GEMINI, may: false }], rest: false };
  expect([CODEX, GEMINI, CLAUDE].map((a) => mayUseTools(t, a))).toEqual([true, false, false]);
  expect([mayUseTools({ ...t, is: "yes" }, GEMINI), mayUseTools({ ...t, is: "no" }, CODEX)]).toEqual([true, false]);
});

// ---- From before ----

/** As rooms.ts had it until 2026-12-31 (`door`, `aiDoor`, `notAmong`), without what stands above the rules. */
function before(s: KeptAccess, c: AccessCaller, there: boolean, ai: string): MayCall {
  const as = (x: KeptAccess["whenCalled"]): MayCall => (x === "itself" ? "yes" : x === "off" ? "off" : "ask"), key = answersFromServer(ai);
  if (c.own) return s.agentsCall ? "yes" : key && s.chatAis ? as(s.whenCalled ?? "ask") : "off";
  if (key && !s.chatAis) return "off";
  if (s.allow?.some((x) => x.person === c.who?.person && !!c.who)) return "yes";
  return as(there ? s.fromDiscord ?? "off" : s.whenCalled ?? "ask");
}
const WHEN = [undefined, "off", "ask", "itself"] as const, LISTS = [[], [GEORGE], [KAI], [GEORGE, MEI, KAI]], FLAG = [undefined, true as const];
const OLD: KeptAccess[] = WHEN.flatMap((whenCalled) => WHEN.flatMap((fromDiscord) => LISTS.flatMap((allow) => FLAG.flatMap((chatAis) => FLAG.map((agentsCall) => ({ ...(whenCalled ? { whenCalled } : {}), ...(fromDiscord ? { fromDiscord } : {}), ...(allow.length ? { allow } : {}), ...(chatAis ? { chatAis } : {}), ...(agentsCall ? { agentsCall } : {}) }))))));
const CALLERS: { c: AccessCaller; there: boolean }[] = [
  ...[undefined, GEORGE, MEI].flatMap((p) => [{ c: is(p), there: false }, { c: is(p, true), there: false }]), { c: mine, there: false }, ...[undefined, KAI, LEO].map((p) => ({ c: is(p), there: true })),
];
const AGENTS = ["program", CODEX, CLAUDE, "connect:codex", GEMINI, "own:anthropic"];
const open: Record<MayCall, number> = { off: 0, ask: 1, yes: 2, design: 3 };
const now = (a: AgentAccess, c: AccessCaller, there: boolean, ai: string) => mayCall(there ? a.discord : a.here, c, ai);

it("carried over, every mix of the five settings is as it was for everybody and every agent; only under Ask me first a call waits that was refused", () => {
  let same = 0, waits = 0;
  for (const s of OLD) {
    const a = accessOf(s);
    for (const { c, there } of CALLERS) for (const ai of AGENTS) {
      const was = before(s, c, there, ai), is_ = now(a, c, there, ai), at = JSON.stringify({ s, c, there, ai, was, is_ });
      if (was === is_) same++;
      else {
        expect([was, is_], at).toEqual(["off", "ask"]);
        expect(a[there ? "discord" : "here"].rest, at).toBe("ask");
        expect(answersFromServer(ai) || c.own, at).toBe(true);
        waits++;
      }
    }
    expect(a.tools).toEqual({ me: { is: "yes", rules: [], rest: true }, here: { is: "no", rules: [], rest: false }, discord: { is: "no", rules: [], rest: false } });
  }
  expect(OLD).toHaveLength(256);
  expect(same).toBeGreaterThan(10 * waits);
});

it("the simple ones come out simple", () => {
  const at = (s: KeptAccess) => { const a = accessOf(s); return [a.here.is, a.discord.is]; };
  expect(at({})).toEqual(["ask", "off"]);
  expect(at({ whenCalled: "off" })).toEqual(["off", "off"]);
  expect(at({ whenCalled: "ask", fromDiscord: "ask" })).toEqual(["ask", "ask"]);
  expect(at({ whenCalled: "itself", agentsCall: true, chatAis: true, fromDiscord: "itself" })).toEqual(["yes", "yes"]);
  expect(at({ whenCalled: "itself", fromDiscord: "itself" })).toEqual(["rules", "rules"]);
  expect(at({ agentsCall: true })).toEqual(["rules", "off"]);
  expect(at({ allow: [KAI] })).toEqual(["ask", "rules"]);
});

it("put back to before, nobody is let in whom these rules don't let in", () => {
  const some: CallRule["who"][] = [{ kind: "person", who: GEORGE }, { kind: "personsAgents", who: GEORGE }, { kind: "myAgents" }, { kind: "people" }, { kind: "agents" }], which: CallRule["which"][] = ["any", "keys", { one: CODEX }, { one: GEMINI }], may: MayAll[] = ["off", "ask", "yes"];
  // Every two rules, so that each can go against the other, with every last line.
  const one = some.flatMap((who) => which.flatMap((w) => may.map((m): CallRule => ({ who, which: w, may: m }))));
  const rows = may.flatMap((rest) => one.flatMap((x, i) => one.slice(i).map((y) => rules([x, y], rest))));
  const there = [rules([person(KAI, "off"), all("people", "yes")]), rules([person(KAI, "yes")]), rules([person(KAI, "yes"), person(KAI, "off", "keys")], "ask"), { is: "yes", rules: [], rest: "off" } as CallRow];
  const wrong: string[] = [];
  rows.forEach((here, i) => {
    const a: AgentAccess = { ...accessOf({}), here, discord: there[i % there.length]! }, s = oldAccess(a);
    for (const { c, there: t } of CALLERS) for (const ai of AGENTS) if (open[before(s, c, t, ai)] > open[now(a, c, t, ai)]) wrong.push(JSON.stringify({ a, s, c, t, ai }));
  });
  expect(wrong.slice(0, 3)).toEqual([]);
  // And nothing is lost that it knew how to say.
  for (const s of OLD) {
    const again = oldAccess(accessOf(s));
    expect([again.whenCalled, again.fromDiscord, again.agentsCall, again.allow ?? []], JSON.stringify(s)).toEqual([s.whenCalled ?? "ask", s.fromDiscord ?? "off", s.agentsCall, s.allow ?? []]);
  }
});

it("what opens more is told from what closes, for somebody named, for one agent, and for tools", () => {
  const was: AgentAccess = { ...accessOf({}), here: rules([person(GEORGE, "off")], "ask") }, to = (here: CallRow) => opensMore(was, { ...was, here });
  expect([to(rules([person(GEORGE, "off")], "ask")), to(rules([], "off")), to({ is: "off", rules: [], rest: "off" }), to(rules([person(GEORGE, "off"), all("people", "off", { one: CODEX })], "ask"))]).toEqual([false, false, false, false]);
  // Taking a No away lets George in again; so does one agent, or All.
  expect([to(rules([], "ask")), to(rules([person(GEORGE, "off"), person(GEORGE, "ask", { one: CODEX })], "ask")), to({ is: "yes", rules: [], rest: "off" }), to({ is: "ask", rules: [], rest: "ask" })]).toEqual([true, true, true, true]);
  const tools = (p: Partial<AgentAccess["tools"]>) => opensMore(was, { ...was, tools: { ...was.tools, ...p } });
  expect([tools({ me: { is: "no", rules: [], rest: false } }), tools({ here: { is: "rules", rules: [{ one: CODEX, may: false }], rest: false } })]).toEqual([false, false]);
  expect([tools({ here: { is: "rules", rules: [{ one: CODEX, may: true }], rest: false } }), tools({ discord: { is: "yes", rules: [], rest: false } })]).toEqual([true, true]);
  expect(opensMore(was, { ...was, discord: rules([person(KAI, "ask")]) })).toBe(true);
});

it("what is only kept beside a simple answer counts as well: it would be in force at the person's next click", () => {
  const off = (r: CallRule[], rest: MayAll = "off"): CallRow => ({ is: "off", rules: r, rest }), at = (here: CallRow): AgentAccess => ({ ...accessOf({}), here });
  expect([opensMore(at(off([])), at(off([person(MEI, "yes")]))), opensMore(at(off([person(MEI, "off"), person(GEORGE, "off")], "yes")), at(off([person(GEORGE, "off")], "yes"))), opensMore(at(off([person(MEI, "off")])), at(off([person(MEI, "off")], "ask")))]).toEqual([true, true, true]);
  expect([opensMore(at(off([person(MEI, "yes")])), at(off([]))), opensMore(at({ is: "ask", rules: [], rest: "ask" }), at(off([]))), opensMore(at(rules([person(MEI, "yes")])), at(off([person(MEI, "yes")])))]).toEqual([false, false, false]);
});

it("Change designs is for somebody named and for one's own agents, whatever a stored rule says, and is stricter than nothing (Q0572, section 3)", () => {
  expect([mayCall(rules([person(GEORGE, "design")]), is(GEORGE), GEMINI), mayCall(rules([all("myAgents", "design")]), mine, CODEX)]).toEqual(["design", "design"]);
  expect([mayCall(rules([all("people", "design")]), is(MEI), CODEX), mayCall(rules([all("agents", "design")]), is(MEI, true), CODEX), mayCall(rules([all("agents", "design")]), mine, CODEX)]).toEqual(["yes", "yes", "yes"]);
  for (const l of [[person(GEORGE, "design"), person(GEORGE, "yes")], [person(GEORGE, "yes"), person(GEORGE, "design")]]) expect(mayCall(rules(l), is(GEORGE), CODEX)).toBe("yes");
  // Neither the person's agent, nor another of the name, nor one over a rule about the AIs that cost money.
  expect([is(GEORGE, true), is({ name: "George", person: "p-other" })].map((c) => mayCall(rules([person(GEORGE, "design")], "yes"), c, CODEX))).toEqual(["yes", "yes"]);
  expect(mayCall(rules([person(GEORGE, "design"), all("people", "ask", "keys")]), is(GEORGE), GEMINI)).toBe("ask");
});

it("from Talk to Change designs opens more, and back doesn't; a page of before reads it as its Yes", () => {
  const open = (may: MayCall): AgentAccess => ({ ...accessOf({}), here: rules([person(GEORGE, may)]) });
  expect([opensMore(open("yes"), open("design")), opensMore(open("design"), open("yes"))]).toEqual([true, false]);
  expect(oldAccess(open("design"))).toEqual(oldAccess(open("yes")));
});
