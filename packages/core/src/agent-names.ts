/**
 * How an @ names an agent (docs/batch-58-at.md): the same in one's own chat, in shared rooms and on Discord. No host, no storage.
 *   @my agent · @Ben's agent      the person's primary agent
 *   @my Gemini · @Ben's Gemini    one of their AIs, by its plain name
 *   @Gemini                       in one's own chat only, where everything is one's own
 * What may be called, and what a call does, is for who uses this to decide.
 */
export interface NamedAi { /** Stays the same when the name changes. */ id: string; name: string }
export interface AgentOwner<W> { who: W; name: string; ais?: readonly NamedAi[] }
/** `who` absent: the writer's own ("my"). `ai` absent: the primary one. `at`, `end`: where it stands in the text, with its @. */
export interface AgentNamed<W> { who?: W; ai?: NamedAi; at: number; end: number }
/** What looks like a call of an AI that isn't in the lists: `name` as it is known, or as it was written. */
export interface AgentMissing<W> { who?: W; missing: string; at: number; end: number }
type Own = { ais?: readonly NamedAi[]; /** One's own chat: "@Gemini" is enough. */ chat?: boolean };
/** AIs that people know by name, whether somebody has them here or not: "@Claude Code" is never a call of "Claude". */
const PROGRAMS = ["Claude Code", "Codex", "Antigravity"];

const APOSTROPHES = "'`\\u00b4\\u02b9\\u02bc\\u2018\\u2019\\u2032\\uff07";
const escaped = (s: string) => s.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
/** A name ends where no letter or digit goes on, and "Sonnet 5" isn't found in "Sonnet 5.6". */
const END = "(?![\\p{L}\\p{N}_])(?!\\.\\p{N})";
/** In one's own chat "Codex 2" is another one than "Codex", also when it is gone: the box says so before anything is sent. */
const NUMBER = `[^\\S\\n]+\\p{N}+(?:\\.\\p{N}+)*${END}`;

/**
 * The text without what it quotes or shows as code, which is mostly pasted and calls nobody. As long as it was, line by line, so that a place
 * in it is the same place in the text.
 */
export function unquoted(text: string): string {
  const dots = (s: string) => s.replace(/[^\n]/g, "\u00b7");
  let fence: string | undefined;
  return text.split("\n").map((l) => {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1], within = fence !== undefined;
    if (fence === undefined) fence = f;
    else if (f && f[0] === fence[0] && f.length >= fence.length) fence = undefined;
    return within || f || /^\s*>/.test(l) ? dots(l) : l;
  }).join("\n").replace(/(?<!`)(`+)(?!`)(?:(?!\n\s*\n)[\s\S])*?[^`]\1(?!`)/g, dots);
}

/** Whom the text calls, in its order. */
export const agentsNamed = <W>(text: string, people: readonly AgentOwner<W>[], own: Own = {}): AgentNamed<W>[] => scan(text, people, own).flatMap((x) => ("missing" in x ? [] : [x]));
/** Whom it seems to call who can't be called here, to say so: a program by its name, or in one's own chat a number that no AI has. */
export const agentsMissing = <W>(text: string, people: readonly AgentOwner<W>[], own: Own = {}): AgentMissing<W>[] => scan(text, people, own).flatMap((x) => ("missing" in x ? [x] : []));

function scan<W>(text: string, people: readonly AgentOwner<W>[], own: Own): (AgentNamed<W> | AgentMissing<W>)[] {
  const out: (AgentNamed<W> | AgentMissing<W>)[] = [], longest = <T extends { name: string }>(l: readonly T[]) => l.filter((x) => x.name.trim()).sort((a, b) => b.name.trim().length - a.name.trim().length);
  const which = (from: number, ais: readonly NamedAi[] = []): { ai?: NamedAi; missing?: string; end: number } | undefined => {
    const fits = (name: string) => {
      const m = new RegExp(`${name}${END}`, "iuy");
      m.lastIndex = from;
      return m.exec(text)?.[0].length;
    };
    const has = new Set(ais.map((a) => a.name.trim().toLowerCase()));
    const known: { name: string; ai?: NamedAi; missing?: string }[] = [...ais.map((ai) => ({ name: ai.name, ai })), ...PROGRAMS.filter((p) => !has.has(p.toLowerCase())).map((name) => ({ name, missing: name })), ...(has.has("agent") ? [] : [{ name: "agent" }])];
    const one = longest(known).find((k) => fits(escaped(k.name)));
    if (!one) return undefined;
    // Nothing warns in a room, and there it is mostly the task: "@Ben's Codex 2 motors, please". "agent" never has a number.
    const n = own.chat && one.name.toLowerCase() !== "agent" ? fits(`${escaped(one.name)}${NUMBER}`) : undefined, end = from + (n ?? fits(escaped(one.name))!);
    if (n) return { missing: text.slice(from, end).replace(/\s+/g, " "), end };
    return { ...(one.ai ? { ai: one.ai } : {}), ...(one.missing !== undefined ? { missing: one.missing } : {}), end };
  };
  for (let at = text.indexOf("@"); at >= 0; at = text.indexOf("@", at + 1)) {
    if (at > 0 && /[\p{L}\p{N}_.]/u.test(text[at - 1]!)) continue; // an e-mail address
    const after = (rule: string) => {
      const m = new RegExp(rule, "iuy");
      m.lastIndex = at + 1;
      const got = m.exec(text);
      return got ? at + 1 + got[0].length : undefined;
    };
    // The longest name that fits, before "my": somebody may be called "My".
    let found: AgentNamed<W> | AgentMissing<W> | undefined;
    const as = (w: NonNullable<ReturnType<typeof which>>, who?: W) => ({ ...(who === undefined ? {} : { who }), ...(w.missing !== undefined ? { missing: w.missing } : w.ai ? { ai: w.ai } : {}), at, end: w.end });
    for (const p of longest(people)) {
      const from = after(`${escaped(p.name)}\\s?[${APOSTROPHES}]\\s?s\\s+`);
      if (from === undefined) continue;
      const w = which(from, p.ais);
      if (w) found = as(w, p.who);
      break;
    }
    if (!found) {
      const my = after("my\\s+"), w = my !== undefined ? which(my, own.ais) : own.chat ? which(at + 1, own.ais) : undefined;
      if (w) found = as(w);
    }
    if (found) out.push(found);
  }
  return out;
}

/** In shared rooms: everybody there, and every agent that the writer may call. For a person to write; what is quoted or code says neither. */
export const EVERYONE = "@everyone", ALL_AGENTS = "@all agents";
export function saysAll(text: string): { all: typeof EVERYONE | typeof ALL_AGENTS; at: number; end: number }[] {
  return [...unquoted(text).matchAll(new RegExp(`(?<![\\p{L}\\p{N}_.])@(?:(everyone)|all\\s+agents)${END}`, "giu"))].map((m) => ({ all: m[1] ? EVERYONE : ALL_AGENTS, at: m.index, end: m.index + m[0].length }));
}

/** The words that call it, as a list offers them: "@my Gemini", "@Ben's agent"; `chat`: one's own chat. */
export const agentCall = (owner: { name: string } | "me" | "chat", ai?: Pick<NamedAi, "name">): string =>
  `@${owner === "chat" ? (ai ? "" : "my ") : owner === "me" ? "my " : `${owner.name}'s `}${ai?.name ?? "agent"}`;

/** Names for a person's AIs that an @ can tell apart, in their order: "Codex", "Codex 2". "agent" is the primary one's word. */
export function aiNames(ais: readonly NamedAi[]): NamedAi[] {
  const taken = new Set(["agent"]);
  return ais.map((a) => {
    const base = a.name.replace(/[@\s]+/g, " ").trim() || "AI";
    let name = base;
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} ${n}`;
    taken.add(name.toLowerCase());
    return { id: a.id, name };
  });
}
