/**
 * The interface in another language (Qixi Q0560). English is what the source says; a page in Chinese has a dictionary,
 * loaded before any of its code (scripts/words/plugin.ts puts it there), and a page in English has none and loads nothing.
 * Words without a translation stay in English.
 *
 * Most of the source never calls this: the build wraps the words between tags, titles, labels and toasts by itself
 * (scripts/words/transform.ts). `t` is for the rest: a word made in a helper, or one compared with another.
 */
export const LANGUAGES = { en: "English", "zh-CN": "简体中文" } as const;
export type Language = keyof typeof LANGUAGES;
export type LanguageChoice = "auto" | Language;
/** One choice for a device, not one for each knowledge base: apps/*\/index.html keep it out of what they keep apart. */
export const LANGUAGE_KEY = "qixi.language";

export interface Words {
  lang: Language;
  dict: Record<string, string>;
  /** What the server says in English while it runs: only these are looked for in a text that comes from it. */
  server?: string[];
}
const page = globalThis as { __qixiWords?: Words };
/** The language this page was loaded in. */
export const language = (): Language => page.__qixiWords?.lang ?? "en";
/** For `toLocaleString` and the like: the page's language where one was loaded, else the browser's own ways. */
export const locale = (): string[] => (page.__qixiWords ? [page.__qixiWords.lang] : []);

/** Without the place it is for ("Open||chat/rooms" is the English "Open"). */
const plain = (key: string): string => { const i = key.indexOf("||"); return i < 0 ? key : key.slice(0, i); };

/** The pattern for a key: its translation; else the English. */
export function wordsFor(key: string): string {
  const dict = page.__qixiWords?.dict;
  if (!dict) return plain(key);
  const hit = dict[key] ?? dict[plain(key)];
  if (hit !== undefined) return hit;
  // " more" and "more" are one entry: the spaces around stay.
  const m = /^(\s*)([\s\S]*?)(\s*)$/.exec(plain(key))!, inner = dict[m[2]!];
  return inner === undefined ? plain(key) : m[1]! + inner + m[3]!;
}

/** English words, `{0}`, `{1}` … for what is put in; in the page's language. */
export function t(key: string, ...args: unknown[]): string {
  const p = wordsFor(key);
  return args.length ? p.replace(/\{(\d+)\}/g, (m, i: string) => (Number(i) < args.length ? String(args[Number(i)]) : m)) : p;
}

let patterns: { re: RegExp; key: string }[] | undefined;
/** A text that came ready made, from the server or from a list of names: translated where the dictionary knows it. */
export function said(text: string): string {
  const w = page.__qixiWords;
  if (!w || !text) return text;
  const whole = wordsFor(text);
  if (whole !== text) return whole;
  patterns ??= (w.server ?? []).filter((k) => k.includes("{0}")).map((key) => ({ key, re: new RegExp(`^${key.split(/\{\d+\}/).map((s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("([\\s\\S]*?)")}$`) }));
  for (const { re, key } of patterns) {
    const m = re.exec(text);
    // In the order they stand in the English, which is the order of their numbers.
    if (m) return t(key, ...m.slice(1));
  }
  return text;
}

let back: Map<string, string[]> | undefined;
/** The English of a word on this page, for what is asked for by its English name (an agent's): all of them, where one Chinese word stands for several. */
export function english(text: string): string[] {
  const w = page.__qixiWords;
  if (!w) return [];
  if (!back) {
    back = new Map();
    for (const [k, v] of Object.entries(w.dict)) back.set(v, [...(back.get(v) ?? []), plain(k)]);
  }
  return back.get(text) ?? [];
}

/** What a browser asks for: Simplified Chinese for any Chinese but the Traditional ones. */
export const languageOf = (asked: string | undefined): Language => (/^zh\b/i.test(asked ?? "") && !/hant|-(tw|hk|mo)\b/i.test(asked!) ? "zh-CN" : "en");
export const isLanguageChoice = (x: unknown): x is LanguageChoice => x === "auto" || (typeof x === "string" && Object.hasOwn(LANGUAGES, x));
/** The cookie the server's own pages (sign-in) read; it holds nothing but the language. */
export const languageCookie = (c: LanguageChoice): string => `qixi-language=${c}; Path=/; SameSite=Lax; Max-Age=${c === "auto" ? 0 : 31536000}`;
