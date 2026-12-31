/**
 * In one's own chat an AI is called with an @, for the message it stands in (Qixi Q0450). The box fills in the @ of the one that a person
 * chose in "Your account"; without any @ the message is a note to oneself, which no AI gets. The filled-in @ isn't part of what stands in the
 * box (box-text.ts): so an untouched box is an empty one for everything that asks. How an @ names an AI is core's (agent-names.ts).
 */
import { agentCall, agentsMissing, agentsNamed, type AiChoice, aiFullText, type AiMine, type AiProgram, aiNames, aiUntilText, type ChatStatus, type KnownAi, namedAis, type OwnProgram, unquoted } from "@zhinu/core";
import { type AiPick, setUpHere } from "../account/ais.ts";
import { pickedThere } from "./MyComputer.tsx";

export interface CallAi {
  /** `program:…`: one of `own`. */
  id: AiChoice | `program:${string}`;
  /** After the @. */
  name: string;
  /** In the list: what it is. */
  about: string;
  /** A program of the person's own, which answers when it has looked (Qixi Q0490). `listens`: a call reaches it at once. */
  own?: { listens: boolean };
  /** Why it can't answer now, a sentence's end: "Gemini can't answer now: …". */
  why?: string;
}
/** One that answers here, not in a window of its own. */
export type HereAi = CallAi & { id: AiChoice };
export const isHere = (a: CallAi): a is HereAi => !a.own;
export interface ChatCalls {
  /** Which AIs there are is known. Before that everything goes to the one the server knows as chosen. */
  known: boolean;
  ais: readonly CallAi[];
  /** The one whose @ the box fills in. */
  primary?: CallAi | undefined;
}
/** Whom a message is for: absent parts are the chosen one. `called`: its name, as the talk shows it. `next`: who answers after it, in this order. */
export interface CallTo { ai?: AiChoice; called?: string; next?: { ai: AiChoice; called: string }[]; /** Programs of the person's own that get it as well, each at once (Qixi Q0510). */ programs?: { id: string; called: string }[] }
export interface Called {
  /** A note to oneself: no AI is called. */
  note: boolean;
  to: CallTo;
  /** Who answers, in the order written. */
  ais: readonly CallAi[];
  /** Only programs of the person's own are called: each gets the message as `words`, kept like a note, and no AI is asked. With AIs that answer here they are in `to`. */
  own?: CallAi[];
  /** The first of them that can't answer now: then none is asked. */
  cant?: CallAi;
  /** What the AI gets, or the note: without the call it begins with. */
  words: string;
  /** Also written with an @, behind a call, and it gets nothing: it can't be called here. */
  not?: string;
  /** Why it is a note though it has an @: this one can't be called here ("Claude Code", "Codex 2"). */
  missing?: string;
}

/** What the line over the box says of it, to compare: all but the words, so a key that changes nothing else draws nothing there, and what is added to `Called` counts by itself. */
export const calledKey = ({ words: _words, to: _to, ...rest }: Called): string => JSON.stringify(rest);

/** Whom the words call, and before them who can't be called here. What is quoted or code calls nobody. */
const callsIn = (text: string, c: ChatCalls) => {
  const own = { ais: c.ais, chat: true }, t = unquoted(text), named = agentsNamed(t, [], own), gone = agentsMissing(t, [], own)[0], leads = !!gone && !(named[0] && named[0].at < gone.at);
  return { named, gone: leads ? gone : undefined, not: gone };
};

/** The words in pieces, to colour the calls in them. */
export function callPieces(text: string, c: ChatCalls | undefined): { text: string; call?: true }[] {
  const out: { text: string; call?: true }[] = [];
  let at = 0;
  for (const n of c?.known && text.includes("@") ? callsIn(text, c).named : []) {
    out.push({ text: text.slice(at, n.at) }, { text: text.slice(n.at, n.end), call: true });
    at = n.end;
  }
  return [...out, { text: text.slice(at) }].filter((p) => p.text);
}

/** What the box fills in; "": nobody to call. */
export const filledIn = (c: ChatCalls | undefined): string => (c?.known && c.primary ? `${agentCall("chat", c.primary)} ` : "");

/** `text`: what stands in the box, without the filled-in @. `plain`: that one was taken out. */
export function whoIsCalled(text: string, plain: boolean, c: ChatCalls | undefined): Called {
  if (!c?.known) return { note: !!c && plain, to: {}, ais: [], words: text };
  // An answer begins with what it answers; whom it calls comes after that.
  const lead = /^(?:>.*(?:\n|$))*/.exec(text)![0].length;
  const { named, gone, not } = callsIn(text, c), first = named[0], leads = !!first && !text.slice(lead, first.at).trim();
  // Nobody else gets what was meant for one that isn't here.
  if (gone && (plain || !c.primary || !text.slice(lead, gone.at).trim())) return { note: true, to: {}, ais: [], words: text, missing: gone.missing };
  const of = (n: (typeof named)[number]) => (n.ai ? c.ais.find((a) => a.id === n.ai!.id) : c.primary);
  // One that is written at once after the filled-in one takes its place.
  const all = [...(!plain && !leads ? [c.primary] : []), ...named.map(of)].filter((x) => x !== undefined), ais = all.filter((x, i) => all.findIndex((y) => y.id === x.id) === i), ai = ais[0];
  if (!ai) return { note: true, to: {}, ais, words: text };
  // Names alone ask nothing.
  const bare = named.reduceRight((t, n) => t.slice(0, n.at) + t.slice(n.end), text), cant = ais.find((a) => a.why !== undefined);
  const own = ais.filter((a) => a.own), [here, ...next] = ais.filter(isHere);
  // The call it begins with is said beside the message; one of a program, before an AI that answers here, stays in the words.
  const words = named.length && !/[\p{L}\p{N}]/u.test(bare) ? "" : leads && !lead && !(here && ai.own) ? text.slice(first!.end).replace(/^[,:]?\s/, "") : text;
  if (!here) return { note: false, to: {}, ais, words, own, ...(not ? { not: not.missing } : {}) };
  return { note: false, to: { ai: here.id, called: here.name, ...(next.length ? { next: next.map((a) => ({ ai: a.id, called: a.name })) } : {}), ...(own.length ? { programs: own.map((a) => ({ id: a.id, called: a.name })) } : {}) }, ais, words, ...(cant ? { cant } : {}), ...(not ? { not: not.missing } : {}) };
}

/** Whether the text begins with a whole call and goes on after it: it then stands instead of the filled-in one. */
export const beginsWithCall = (text: string, c: ChatCalls | undefined): boolean => {
  const x = c?.known ? callsIn(text, c) : undefined, n = x?.gone ?? x?.named[0];
  return n?.at === 0 && /^\s/.test(text.slice(n.end));
};

/**
 * What the person made of the box: `shown` is all that stands there now, with the filled-in @ (`prefix`) if there was one. A letter taken off its
 * end takes the whole @ out, as one thing.
 */
export function typedInto(shown: string, was: { text: string; plain: boolean }, prefix: string, c: ChatCalls | undefined): { text: string; plain: boolean } {
  if (!prefix) return { text: shown, plain: was.plain };
  // Written by the person themself it is no filled-in one: it stays when others are called behind it (Q0510).
  if (was.plain && shown.startsWith(prefix)) return { text: shown, plain: true };
  if (shown.startsWith(prefix)) {
    const text = shown.slice(prefix.length);
    return beginsWithCall(text, c) ? { text, plain: true } : { text, plain: false };
  }
  if (!was.plain && shown === prefix.slice(0, -1) + was.text) return { text: was.text, plain: true };
  return { text: shown, plain: true };
}

/**
 * Words back into the box, beside what was typed there since. `to`: whom they were for. A note there stays one, so the whole is a note then:
 * whoever wants an answer calls again.
 */
export function backInBox(words: string, to: CallTo, box: { text: string; plain: boolean }, c: ChatCalls | undefined): { text: string; plain: boolean } {
  const there = box.text.trim(), other = to.called !== undefined && (to.ai !== c?.primary?.id || !!to.programs);
  if (there && whoIsCalled(box.text, box.plain, c).note) {
    // An @ within the words would call that one, with the note: as a quote they call nobody.
    const all = `${words}\n${box.text}`;
    return { text: whoIsCalled(all, true, c).note ? all : `${words.replace(/^/gm, "> ")}\n\n${box.text}`, plain: true };
  }
  // With a comma where the name would go on into the words ("@Claude Code review", "@Codex 2 parts").
  const said = (gap: string) => (other ? `@${to.called}${gap}${words}` : words), text = other && whoIsCalled(words, true, c).to.ai === to.ai ? words : whoIsCalled(said(" "), other, c).to.ai === to.ai ? said(" ") : said(", ");
  return { text: there ? `${text}\n${box.text}` : text, plain: other };
}

/** The list on typing @: one's AIs that can answer now. `typed`: what stands after the @. */
export function callList(c: ChatCalls | undefined, typed: string): { say: string; note: string }[] {
  const q = typed.toLowerCase().replace(/^my\s+/, "");
  if (!c?.known || c.ais.some((a) => q === `${a.name.toLowerCase()} `)) return [];
  return c.ais.filter((a) => !a.why && a.name.toLowerCase().includes(q)).slice(0, 8).map((a) => ({ say: a.name, note: a.id === c.primary?.id ? `${a.about} · answers unless you call another` : a.about }));
}

/** `picks`: what `chatAis` has, for how each one is. `own`: this computer's own AI. `programs`: what an @ calls in a window of its own, by the rooms' names; "asking": not known yet. `all`: the person's programs, which say whether each has ever connected. */
export function chatCalls(mine: AiMine | undefined, picks: readonly AiPick[], own: ChatStatus | undefined, theirs: readonly OwnProgram[] | "asking" = [], all?: readonly AiProgram[]): ChatCalls {
  const programs = theirs === "asking" ? [] : theirs;
  // Until then nothing goes: it would stay a note, while the person's default is about to stand in the box.
  if (mine?.choice === "program" && theirs === "asking") return { known: false, ais: [] };
  if (!mine || (mine.choice === "computer" && mine.computer && !own)) return { known: false, ais: [] };
  const here = own && setUpHere(own), at = pickedThere(mine);
  const known: KnownAi[] = [
    ...mine.server.map((s) => ({ id: `server:${s.id}` as const, name: s.name })),
    ...(["gemini", "anthropic", "compat"] as const).flatMap((k) => (mine.own[k] ? [{ id: `own:${k}` as const, model: mine.own[k].model, held: !mine.own[k].kept }] : [])),
    ...(mine.connect?.ais ?? []).filter((a) => a.state !== "missing").map((a) => ({ id: `connect:${a.ai}` as const })),
    ...(mine.computer && here ? [{ id: "computer" as const, /* as the server names it (AiHost.aisOf): Claude Code's model may be "opus" */ model: own.config.provider === "claude-code" ? "claude" : own.config.model || (own.config.provider === "openai-compatible" ? "" : "claude") }] : []),
    ...(picks.some((p) => p.choice === "program") ? [{ id: "program" as const }] : []),
  ];
  // The chosen one is there also when it can't answer: the box then says why, and doesn't call another instead.
  if (at !== "none" && at !== "connect" && at !== "program" && at !== "computer" && !known.some((a) => a.id === at)) known.push({ id: at, ...(mine.gone !== undefined ? { name: mine.gone } : {}) });
  const why = (id: AiChoice): string | undefined => {
    if (id === "program") return programs.length ? `call it by its name: ${programs.map((p) => `@${p.name}`).join(", ")}` : "it answers in its own window, not here";
    const s = mine.server.find((x) => `server:${x.id}` === id);
    if (s) return s.use.full && !(Date.parse(s.use.full.until) <= Date.now()) ? `${aiFullText(s.use.full, s.name).replace(/^You/, "you")}. It can be used again ${aiUntilText(s.use.full)}` : undefined;
    if (id.startsWith("server:")) return "it isn't open to you now";
    if (id.startsWith("connect")) return id === at && !mine.ready ? (mine.connectNew ? "this browser is new" : mine.connect?.why ?? "your computer isn't connected. Is it on and awake?") : picks.find((p) => p.choice === id)?.why;
    if (id.startsWith("own:") && !mine.own[id.slice(4) as keyof AiMine["own"]]) return "its key isn't here any more, or not on this device. Enter it in Your account";
    return picks.find((p) => p.choice === id)?.why;
  };
  const about = (id: AiChoice): string => (id === "program" ? "works in its own window" : id.startsWith("server:") ? "on this server" : id.startsWith("own:") ? "your own key" : id.startsWith("connect") ? "on your computer" : mine.hosted ? "on this server" : "this computer's own");
  const ais = namedAis(known).map((a): CallAi => { const id = a.id as AiChoice, w = why(id); return { id, name: a.name, about: about(id), ...(w ? { why: w } : {}) }; });
  // "My computer" with no AI on it that is known: "@my computer" would be somebody's name for something else, so it has one word.
  if (at === "connect") ais.push({ id: "connect", name: "computer", about: "your computer", why: why("connect") ?? "no AI is ready there" });
  // After the AIs, so whoever answers here keeps its name: with a "Codex" among them the program is "Codex 2".
  for (const p of aiNames([...ais, ...programs]).slice(ais.length)) ais.push({ id: p.id as `program:${string}`, name: p.name, about: programs.find((x) => x.id === p.id)!.listens ? "in its own window · listens now" : "in its own window", own: { listens: !!programs.find((x) => x.id === p.id)!.listens } });
  // One's own coding agent too (Ben, 2026-12-31: "the @ will be printed by default"); of several the first by name, as the choice in Your account names it.
  // One that never connected isn't it: what goes there would wait for good.
  // By its key, as one may have two of one name; of those the one that listens, then the one heard last.
  const its = new Map((all ?? []).map((p) => [`program:${p.id}`, p])), named = (p: OwnProgram) => its.get(p.id)?.name ?? p.name, heard = (p: OwnProgram) => its.get(p.id)?.lastSeen ?? "";
  const agents = programs.filter((p) => !its.has(p.id) || heard(p)).sort((a, b) => named(a).localeCompare(named(b)) || Number(!!b.listens) - Number(!!a.listens) || heard(b).localeCompare(heard(a)));
  const agent = at === "program" && agents[0] ? ais.find((a) => a.id === agents[0]!.id) : undefined;
  return { known: true, ais, primary: at === "none" ? undefined : agent ?? ais.filter(isHere).find((a) => a.id === at && at !== "program") };
}
