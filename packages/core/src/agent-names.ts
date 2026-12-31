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

const APOSTROPHES = "'`\\u00b4\\u02b9\\u02bc\\u2018\\u2019\\u2032\\uff07";
const escaped = (s: string) => s.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s+");
/** A name ends where no letter or digit goes on, and "Sonnet 5" isn't found in "Sonnet 5.6". */
const END = "(?![\\p{L}\\p{N}_])(?!\\.\\p{N})";

export function agentsNamed<W>(text: string, people: readonly AgentOwner<W>[], own: { ais?: readonly NamedAi[]; /** One's own chat: "@Gemini" is enough. */ chat?: boolean } = {}): AgentNamed<W>[] {
  const out: AgentNamed<W>[] = [], longest = <T extends { name: string }>(l: readonly T[]) => l.filter((x) => x.name.trim()).sort((a, b) => b.name.trim().length - a.name.trim().length);
  const which = (from: number, ais: readonly NamedAi[] | undefined): { ai?: NamedAi; end: number } | undefined => {
    const fits = (name: string) => {
      const m = new RegExp(`${name}${END}`, "iuy");
      m.lastIndex = from;
      return m.exec(text)?.[0].length;
    };
    const ai = longest(ais ?? []).find((a) => fits(escaped(a.name)));
    if (ai) return { ai, end: from + fits(escaped(ai.name))! };
    const n = fits("agent");
    return n ? { end: from + n } : undefined;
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
    let found: AgentNamed<W> | undefined;
    for (const p of longest(people)) {
      const from = after(`${escaped(p.name)}\\s?[${APOSTROPHES}]\\s?s\\s+`);
      if (from === undefined) continue;
      const w = which(from, p.ais);
      if (w) found = { who: p.who, ...(w.ai ? { ai: w.ai } : {}), at, end: w.end };
      break;
    }
    if (!found) {
      const my = after("my\\s+"), w = my !== undefined ? which(my, own.ais) : own.chat ? which(at + 1, own.ais) : undefined;
      if (w) found = { ...(w.ai ? { ai: w.ai } : {}), at, end: w.end };
    }
    if (found) out.push(found);
  }
  return out;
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
