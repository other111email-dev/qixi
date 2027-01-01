/**
 * Who may call a person's agents, and where these may use tools (Qixi Q0572): rules like a firewall's. Everything here is a question with one
 * answer, asked by the server at every call; the page shows the same rules and decides nothing.
 *
 * The more exact rule wins, whatever the order: first by who calls (somebody named, one's own agents; then all people, all agents; then
 * everyone else), then by which agent (one; those that answer from the server; any). Between two that are equally exact, the stricter.
 *
 * Two things are held stricter than that. An AI with a key costs its person money: a rule for Any never opens it over one that says less about
 * that AI, or about those with a key, to more people. And whoever has the name of somebody a rule keeps out, and is somebody else, is asked first.
 */

/** One answer for everybody, the stricter first. "yes": they talk to it, in words. */
export type MayAll = "off" | "ask" | "yes";
/** What a rule says. "design": talk, and where the agent may use tools, it may change designs for them (section 3): only for somebody named, and for one's own agents. */
export type MayCall = MayAll | "design";
/** Somebody, by the id the sign-in list gives them; `discord:<id>` for an account there. None where nobody signs in. */
export interface AccessWhom { name: string; person?: string }
/** In the row for Discord only `person` and `people`: no agent writes from there. */
export type AccessWho<P = AccessWhom> = { kind: "person" | "personsAgents"; who: P } | { kind: "myAgents" | "people" | "agents" };
/** `one`: an agent's id among its person's (`program:<id>`, `own:gemini`, `connect:codex`). `keys`: those that answer from the server, also later ones. */
export type AccessWhich = { one: string } | "keys" | "any";
export interface CallRule<P = AccessWhom> { who: AccessWho<P>; which: AccessWhich; may: MayCall }
/** `is`: one answer for everybody, and the rules are kept and don't count; "rules": they do, and `rest` is for whoever none is about. */
export interface CallRow<P = AccessWhom> { is: MayAll | "rules"; rules: CallRule<P>[]; rest: MayAll }
/** Whether a rule about them may say "design": never one about everybody of a kind. */
export const mayDesignFor = (w: AccessWho<unknown>): boolean => w.kind === "person" || w.kind === "personsAgents" || w.kind === "myAgents";
export interface ToolRow { is: "no" | "yes" | "rules"; rules: { one: string; may: boolean }[]; rest: boolean }
/** Only me, Qixi's shared chats, and those linked with Discord. */
export type ToolPlace = "me" | "here" | "discord";
export interface AgentAccess<P = AccessWhom> { here: CallRow<P>; discord: CallRow<P>; tools: Record<ToolPlace, ToolRow> }

/** The five settings from before Q0572, and the one that took their place. An older Qixi reads only the first five. */
export interface KeptAccess {
  whenCalled?: "ask" | "itself" | "off";
  fromDiscord?: "ask" | "itself" | "off";
  allow?: AccessWhom[];
  chatAis?: true;
  agentsCall?: true;
  access?: AgentAccess;
}

const fold = (s: string) => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
/** By id where there is one: a new person under a removed one's name is somebody else. */
export const samePerson = (a: AccessWhom | undefined, b: AccessWhom | undefined): boolean => !!a && !!b && a.person === b.person && (a.person !== undefined || fold(a.name) === fold(b.name));
const THERE = "discord:";
const isThere = (p: AccessWhom): boolean => !!p.person?.startsWith(THERE);

const OPEN: Record<MayCall, number> = { off: 0, ask: 1, yes: 2, design: 3 };
export const stricter = (...all: MayCall[]): MayCall => all.reduce((a, b) => (OPEN[b] < OPEN[a] ? b : a), "design");
const talks = (m: MayCall): MayAll => (m === "design" ? "yes" : m);

/** Whether it answers from the server, on a key: neither a program with a window of its own nor one on its person's computer through Qixi Connect. */
export const answersFromServer = (id: string): boolean => id !== "program" && !/^(program|connect):/.test(id);

/** Who calls. `agents`: a program or an AI of `who`'s, not they themself. `own`: of the person whose agent is called. No `who`: anybody. */
export interface AccessCaller { who?: AccessWhom | undefined; agents: boolean; own: boolean }

/** How exact a rule is about this caller; undefined: it isn't about them. */
function aboutWho(w: AccessWho, c: AccessCaller): number | undefined {
  if (w.kind === "person" || w.kind === "personsAgents") return (w.kind === "personsAgents") === c.agents && samePerson(w.who, c.who) ? 2 : undefined;
  if (w.kind === "myAgents") return c.own && c.agents ? 2 : undefined;
  return (w.kind === "agents") === c.agents ? 1 : undefined;
}
const aboutWhich = (w: AccessWhich, id: string): number | undefined => (w === "any" ? 0 : w === "keys" ? (answersFromServer(id) ? 1 : undefined) : w.one === id ? 2 : undefined);

/** Somebody else here by the name that a rule has: the one it is about has gone. Names on Discord say nothing, anybody may take any. */
const namesake = (w: AccessWho, c: AccessCaller): boolean => "who" in w && (w.kind === "personsAgents") === c.agents && !!c.who && !isThere(w.who) && !isThere(c.who) && !samePerson(w.who, c.who) && fold(w.who.name) === fold(c.who.name);

/** The row's answer. What stands above all rules (the person themself, blocked people, AIs of the server) is the caller's to ask. */
export function mayCall(row: CallRow, c: AccessCaller, agent: string): MayCall {
  if (row.is !== "rules") return row.is;
  // Of all the rules, and of those that say more than Any: the latter are about an AI with a key as such.
  let best = -1, may: MayCall = row.rest, most: MayCall = "design", bestKey = -1, key: MayCall = "design", named = false;
  for (const r of row.rules) {
    const who = aboutWho(r.who, c), which = aboutWhich(r.which, agent);
    if (which === undefined) continue;
    if (who === undefined) {
      // A Yes for the one who has gone is nobody else's, and their No isn't forgotten: the person is asked about the new one.
      if (namesake(r.who, c) && OPEN[r.may] < OPEN.yes) most = "ask";
      continue;
    }
    named ||= "who" in r.who;
    // Wherever it came from: about everybody of a kind it says no more than talk.
    const its = mayDesignFor(r.who) ? r.may : talks(r.may), exact = who * 3 + which;
    if (exact > best) (best = exact), (may = its);
    else if (exact === best) may = stricter(may, its);
    if (which > 0 && answersFromServer(agent)) {
      if (exact > bestKey) (bestKey = exact), (key = its);
      else if (exact === bestKey) key = stricter(key, its);
    }
  }
  return stricter(may, key, named ? "design" : most);
}
export function mayUseTools(row: ToolRow, agent: string): boolean {
  if (row.is !== "rules") return row.is === "yes";
  const its = row.rules.filter((r) => r.one === agent);
  return its.length ? its.every((r) => r.may) : row.rest;
}

const from = (w: KeptAccess["whenCalled"]): MayAll => (w === "itself" ? "yes" : w ?? "ask");
const back = (m: MayCall) => (m === "yes" || m === "design" ? "itself" : m);

/** What a person set, in today's form: as they set it, or read from the settings of before. Of those nobody gets more than they had. */
export function accessOf(s: Readonly<KeptAccess>): AgentAccess {
  if (s.access) return s.access;
  const rule = (who: AccessWho, which: AccessWhich, may: MayCall): CallRule => ({ who, which, may }), keys = !!s.chatAis, own = !!s.agentsCall;
  const named = (kind: "person" | "personsAgents", who: AccessWhom) => [rule({ kind, who }, "any", "yes"), ...(keys ? [] : [rule({ kind, who }, "keys", "off")])];
  const allow = s.allow ?? [], people = allow.filter((p) => !isThere(p)), there = allow.filter(isThere), here = from(s.whenCalled), discord = s.fromDiscord ? from(s.fromDiscord) : "off";
  const listed = people.flatMap((p) => [...named("person", p), ...named("personsAgents", p)]);
  const row = (): CallRow => {
    if (here !== "yes" && !people.length && !own) return { is: here, rules: [], rest: here };
    if (here === "yes" && own && keys) return { is: "yes", rules: listed, rest: "yes" };
    return {
      is: "rules", rest: here, rules: [
        ...listed, rule({ kind: "myAgents" }, "any", own ? "yes" : "off"), ...(own && here === "yes" && !keys ? [rule({ kind: "myAgents" }, "keys", "yes")] : []), ...(!own && keys && here !== "off" ? [rule({ kind: "myAgents" }, "keys", here)] : []),
        ...(here === "yes" && !keys ? [rule({ kind: "people" }, "keys", "off"), rule({ kind: "agents" }, "keys", "off")] : []),
      ],
    };
  };
  const onThere = there.flatMap((p) => named("person", p)), simple = discord === "yes" ? keys : !there.length;
  return {
    here: row(),
    discord: { is: simple ? discord : "rules", rest: discord, rules: [...onThere, ...(discord === "yes" && !keys ? [rule({ kind: "people" }, "keys", "off")] : [])] },
    tools: { me: { is: "yes", rules: [], rest: true }, here: { is: "no", rules: [], rest: false }, discord: { is: "no", rules: [], rest: false } },
  };
}

const ANY_PROGRAM = "program:?", ANY_KEY = "own:?";
const peopleIn = (row: CallRow): AccessWhom[] => row.rules.flatMap((r) => ("who" in r.who ? [r.who.who] : [])).filter((p, i, all) => all.findIndex((x) => samePerson(x, p)) === i);
const agentsIn = (rows: readonly CallRow[]): string[] => [...new Set([ANY_PROGRAM, ANY_KEY, ...rows.flatMap((r) => r.rules.flatMap((x) => (typeof x.which === "object" ? [x.which.one] : [])))])];
const both = (who: AccessWhom | undefined): AccessCaller[] => [{ who, agents: false, own: false }, { who, agents: true, own: false }];
/** With no rules there is nothing to keep beside a simple answer: Fine grained begins with that one. */
export const plain = <P>(r: CallRow<P>): CallRow<P> => (r.is === "rules" || r.rules.length ? r : { ...r, rest: r.is });
const plainTools = (r: ToolRow): ToolRow => (r.is === "rules" || r.rules.length ? r : { ...r, rest: r.is === "yes" });

/** Whether somebody may do more by the second row than by the first, as they are in force. */
export function opensRow(was: CallRow, now: CallRow, there: boolean): boolean {
  const agents = agentsIn([was, now]), people = [undefined, ...peopleIn(was), ...peopleIn(now)];
  const all: AccessCaller[] = there ? people.map((who) => ({ who, agents: false, own: false })) : [...people.flatMap(both), { agents: true, own: true }];
  return all.some((c) => agents.some((a) => OPEN[mayCall(now, c, a)] > OPEN[mayCall(was, c, a)]));
}
function opensTools(was: ToolRow, now: ToolRow): boolean {
  return ["?", ...was.rules.map((r) => r.one), ...now.rules.map((r) => r.one)].some((a) => mayUseTools(now, a) && !mayUseTools(was, a));
}
/**
 * Whether somebody may do more by the second than by the first: that needs a browser that is known to be the person's. Also by rules that are
 * only kept beside a simple answer: the person's next click on Fine grained would put them in force.
 */
export function opensMore(was: AgentAccess, now: AgentAccess): boolean {
  const rules = <T extends CallRow | ToolRow>(r: T): T => ({ ...r, is: "rules" });
  return (["here", "discord"] as const).some((k) => opensRow(was[k], now[k], k === "discord") || opensRow(rules(plain(was[k])), rules(plain(now[k])), k === "discord"))
    || (["me", "here", "discord"] as const).some((k) => opensTools(was.tools[k], now.tools[k]) || opensTools(rules(plainTools(was.tools[k])), rules(plainTools(now.tools[k]))));
}

/** The settings of before that come nearest and let nobody in who isn't let in by these: what an older Qixi goes by if it is put back. */
export function oldAccess(a: AgentAccess): Omit<KeptAccess, "access"> {
  const agents = agentsIn([a.here, a.discord]), programs = agents.filter((x) => !answersFromServer(x)), keyed = agents.filter(answersFromServer);
  const least = (row: CallRow, callers: readonly AccessCaller[], which: readonly string[]) => talks(stricter(...callers.flatMap((c) => which.map((x) => mayCall(row, c, x)))));
  const there = (who?: AccessWhom): AccessCaller[] => [{ who, agents: false, own: false }], mine: AccessCaller[] = [{ agents: true, own: true }];
  const people = peopleIn(a.here), accounts = peopleIn(a.discord);
  const allow = people.filter((p) => least(a.here, both(p), programs) === "yes"), allowThere = accounts.filter((p) => least(a.discord, there(p), programs) === "yes");
  const rest = [undefined, ...people.filter((p) => !allow.includes(p))].flatMap(both), restThere = [undefined, ...accounts.filter((p) => !allowThere.includes(p))].flatMap(there);
  const here = least(a.here, rest, programs), discord = least(a.discord, restThere, programs);
  const keys = OPEN[least(a.here, [...rest, ...mine], keyed)] >= OPEN[here] && OPEN[least(a.discord, restThere, keyed)] >= OPEN[discord] && least(a.here, allow.flatMap(both), keyed) === "yes" && least(a.discord, allowThere.flatMap(there), keyed) === "yes";
  const all = [...allow, ...allowThere];
  return { whenCalled: back(here), fromDiscord: back(discord), ...(all.length ? { allow: all } : {}), ...(keys ? { chatAis: true as const } : {}), ...(least(a.here, mine, agents) === "yes" ? { agentsCall: true as const } : {}) };
}
