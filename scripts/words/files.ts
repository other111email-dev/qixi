/** Where the interface's words are, and the dictionaries (Qixi Q0560). Shared by the build (plugin.ts) and the list (list.ts). */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative, sep } from "node:path";

export const ROOT = join(import.meta.dirname, "../..");
export const WORDS = join(ROOT, "packages/ui/words");
export const LANGS = ["zh-CN"] as const;

/** The source a person sees the words of. What the server runs too (core, kb, …) stays in English: it is written down there. So does the website's parts page (Q0574), which is built without this. */
const SHOWN = /^(packages\/(workbench|ui|view3d)|apps\/zhinu\/web|apps\/niulang)\/src\/(?!parts-page\/).*\.tsx?$/;
/** Of an absolute path (a module's id): its path in the repository, when its words are shown. */
export function shown(id: string): string | undefined {
  const file = relative(ROOT, id.replace(/[?#].*$/, "")).split(sep).join("/");
  return SHOWN.test(file) && !/\.(test|spec|worker)\.tsx?$|\.d\.ts$|words-jsx\.ts$/.test(file) ? file : undefined;
}
const json = <T>(file: string, none: T): T => (existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as T) : none);

export interface Dictionary { dict: Record<string, string>; server: string[]; files: string[] }
/** Every `<lang>/*.json` in one: English → translation. `server.json` holds what the server says while it runs. */
export function readDictionary(lang: string): Dictionary {
  const dir = join(WORDS, lang), files = existsSync(dir) ? readdirSync(dir).filter((f) => f.endsWith(".json")).sort().map((f) => join(dir, f)) : [];
  const dict: Record<string, string> = {}, server: string[] = [];
  for (const f of files) {
    const d = json<Record<string, string>>(f, {});
    Object.assign(dict, d);
    if (f.endsWith("server.json")) server.push(...Object.keys(d));
  }
  return { dict, server, files };
}

/**
 * Texts outside the places the build takes by itself, each looked at and found to be only shown (never compared, kept or
 * sent): by file, or by folder ending in "/".
 */
export function readPicked(): (file: string) => ReadonlySet<string> {
  const all = Object.entries(json<Record<string, string[]>>(join(WORDS, "picked.json"), {}));
  return (file) => new Set(all.filter(([at]) => (at.endsWith("/") ? file.startsWith(at) : file === at)).flatMap(([, texts]) => texts));
}

/** The key of a text in a file: "Open||packages/workbench/src/chat/" where the dictionary has another word for it there. */
export function keyIn(file: string, places: ReadonlyMap<string, string[]>): (text: string) => string {
  return (text) => {
    const at = places.get(text)?.filter((p) => file.startsWith(p)).sort((a, b) => b.length - a.length)[0];
    return at ? `${text}||${at}` : text;
  };
}
export function placesOf(dicts: readonly Dictionary[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const k of dicts.flatMap((d) => Object.keys(d.dict))) {
    const i = k.indexOf("||");
    if (i > 0) out.set(k.slice(0, i), [...(out.get(k.slice(0, i)) ?? []), k.slice(i + 2)]);
  }
  return out;
}
