/** Whom a message names (Q0122, Q0220): "@Name", "@Name's agent", "@my agent". */

export const fold = (s: string): string => s.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
/** The apostrophes that keyboards put between a name and its s. */
const APOSTROPHES = /['`\u00b4\u02b9\u02bc\u2018\u2019\u2032\uff07]/g;
const plain = (s: string): string => s.replace(APOSTROPHES, "'").toLowerCase();

export interface Named<T> {
  /** Undefined: "@my agent". */
  who?: T;
  /** "@Name's agent". */
  agent: boolean;
}

/** The longest name that fits, in the order they stand. An @ inside a word (an e-mail address) names nobody. */
export function namesIn<T extends { name: string }>(text: string, people: readonly T[]): Named<T>[] {
  const out: Named<T>[] = [], all = [...people].sort((a, b) => b.name.length - a.name.length);
  for (let i = text.indexOf("@"); i >= 0; i = text.indexOf("@", i + 1)) {
    if (i > 0 && /[\p{L}\p{N}_.]/u.test(text[i - 1]!)) continue;
    // As it is drawn: several spaces and a line's end look like one space.
    const rest = text.slice(i + 1, i + 300).replace(/\s+/g, " "), low = plain(rest);
    if (/^my agent\b/i.test(rest)) {
      out.push({ agent: true });
      continue;
    }
    const p = all.find((x) => low.startsWith(plain(x.name)) && !/^(?![\u02b9\u02bc])[\p{L}\p{N}]/u.test(rest.slice(x.name.length)));
    if (p) out.push({ who: p, agent: /^ ?['`\u00b4\u02b9\u02bc\u2018\u2019\u2032\uff07] ?s agent\b/i.test(rest.slice(p.name.length)) });
  }
  return out;
}

/** The words that are the writer's own as far as Markdown says so: without quotes and code, which are mostly pasted. */
export function ownWords(text: string): string {
  const out: string[] = [];
  let fence: string | undefined;
  for (const l of text.split("\n")) {
    const f = /^ {0,3}(`{3,}|~{3,})/.exec(l)?.[1];
    if (fence !== undefined) {
      if (f && f[0] === fence[0] && f.length >= fence.length) fence = undefined;
      continue;
    }
    if (f) fence = f;
    else if (!/^\s*>/.test(l)) out.push(l.replace(/(?<!`)(`+)(?!`).*?[^`]\1(?!`)/g, " "));
  }
  return out.join("\n");
}

/**
 * The AI members that a message calls, each once, in the order they are named. `others`: names that aren't theirs, so
 * "@Claude Bernard" calls the person of that name. A person with the very name of a member is the one who is meant.
 */
export function calledIn<T extends { name: string }>(text: string, members: readonly T[], others: readonly string[]): T[] {
  type X = { name: string; m?: T };
  const all: X[] = [...others.map((name) => ({ name })), ...members.filter((m) => !others.some((o) => fold(o) === fold(m.name))).map((m) => ({ name: m.name, m }))];
  const out: T[] = [];
  for (const { who, agent } of namesIn(ownWords(text), all)) if (who?.m && !agent && !out.includes(who.m)) out.push(who.m);
  return out;
}

/** What an AI is called when nobody gave it a name: by the family its model belongs to. */
export function plainName(model: string, else_: string): string {
  const m = model.toLowerCase();
  return /claude/.test(m) ? "Claude" : /gemini/.test(m) ? "Gemini" : /(^|\/)(gpt-(?!oss)|chatgpt|o\d)/.test(m) ? "ChatGPT" : else_;
}

/** A member's name as it may be, or why not. `taken`: names of members and people here. */
export function memberName(raw: unknown, taken: readonly string[]): string {
  const name = typeof raw === "string" ? raw.normalize("NFC").replace(/\s+/g, " ").trim() : "";
  if (!/^[\p{L}\p{N}][\p{L}\p{M}\p{N} .'\u2019+-]{0,39}$/u.test(name)) throw new Error("An AI's name has 1 to 40 letters, digits, spaces, dots or dashes");
  if (/\bagent\b/i.test(name) || fold(name) === "my") throw new Error("An AI in a room can't be called an agent: that is what people's own programs are called here");
  if (taken.some((t) => fold(plain(t)) === fold(plain(name)))) throw new Error(`There is a ${name} here already: give this one another name`);
  return name;
}
