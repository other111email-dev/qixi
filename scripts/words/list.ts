/**
 * Which words of the interface have no translation yet (Qixi Q0560), read from the source the way the build reads it.
 *
 *   node scripts/words/list.ts                     # how much of each area is translated
 *   node scripts/words/list.ts --missing <path>    # the English without a translation under a path ("packages/workbench/src/chat"; "" for all)
 *   node scripts/words/list.ts --loose <path>      # texts the build leaves alone: pick them in picked.json, or t("…") in the source
 *   node scripts/words/list.ts --unused            # translations whose English is gone, and pieces ({0}) that don't fit
 *   node scripts/words/list.ts --compared          # texts that are translated and also compared with, to look at one by one
 *
 * --json prints the same as JSON. Nothing here fails for a missing translation, nor do the tests and the build: it stays English.
 */
import { globSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { type Dictionary, keyIn, LANGS, placesOf, readDictionary, readPicked, ROOT, shown, WORDS } from "./files.ts";
import { type Node, transformWords } from "./transform.ts";

export interface Seen { text: string; key: string; file: string; line: number }
type Parse = (file: string, code: string) => { program: unknown; errors: unknown[] };

/** Vite's own parser, from the app that has Vite. */
export async function parser(): Promise<Parse> {
  return ((await import(createRequire(join(ROOT, "apps/zhinu/web/package.json")).resolve("vite"))) as { parseSync: Parse }).parseSync;
}

export async function readSource(dicts: readonly Dictionary[], under = "", compare = true): Promise<{ found: Seen[]; loose: Seen[]; compared: Seen[]; broken: string[] }> {
  const parse = await parser(), picked = readPicked(), places = placesOf(dicts), found: Seen[] = [], loose: Seen[] = [], broken: string[] = [];
  const trees: { file: string; code: string; tree: Node }[] = [];
  for (const file of globSync(["packages/{workbench,ui,view3d}/src/**/*.{ts,tsx}", "apps/{zhinu/web,niulang}/src/**/*.{ts,tsx}"], { cwd: ROOT }).sort()) {
    if (!shown(join(ROOT, file)) || !file.startsWith(under)) continue;
    const code = readFileSync(join(ROOT, file), "utf8"), tree = parse(file, code).program as Node, key = keyIn(file, places);
    const r = transformWords(code, tree, { picked: picked(file), key });
    if (r.code && parse(file, r.code).errors.length) broken.push(file);
    // Counted once for the file: a file has up to thousands of lines.
    const ends = [...code.matchAll(/\n/g)].map((m) => m.index), line = (at: number) => { let lo = 0, hi = ends.length; while (lo < hi) { const m = (lo + hi) >> 1; if (ends[m]! < at) lo = m + 1; else hi = m; } return lo + 1; };
    const seen = (x: { text: string; start: number }): Seen => ({ text: x.text, key: key(x.text), file, line: line(x.start) });
    found.push(...r.found.map(seen));
    loose.push(...r.loose.map(seen));
    trees.push({ file, code, tree });
  }
  const all = new Set(found.map((f) => f.text)), compared: Seen[] = [];
  const lit = (n: unknown): string | undefined => { const x = n as Node | undefined; return x?.type === "Literal" && typeof x.value === "string" && /^[A-Z]|\s/.test(x.value) && all.has(x.value) ? x.value : undefined; };
  if (compare) for (const { file, code, tree } of trees) {
    const walk = (n: unknown): void => {
      if (Array.isArray(n)) return n.forEach(walk);
      if (!n || typeof n !== "object") return;
      const x = n as Node & { left?: unknown; right?: unknown; operator?: string; test?: unknown; callee?: Node & { property?: { name?: string }; object?: Node & { elements?: unknown[] } }; arguments?: unknown[] };
      const hits = x.type === "BinaryExpression" && /^[!=]==?$/.test(x.operator!) ? [x.left, x.right] : x.type === "SwitchCase" ? [x.test]
        : x.type === "CallExpression" && /^(includes|has|get|indexOf|startsWith|endsWith)$/.test(x.callee?.property?.name ?? "") ? [...x.arguments!, ...(x.callee!.object?.elements ?? [])] : [];
      for (const h of hits) { const s = lit(h); if (s) compared.push({ text: code.slice(x.start, x.end).replace(/\s+/g, " ").slice(0, 160), key: s, file, line: code.slice(0, x.start).split("\n").length }); }
      for (const k in x) if (k !== "type" && k !== "parent") walk(x[k]);
    };
    walk(tree);
  }
  return { found, loose, compared, broken };
}

/** As the page looks it up: the key, the text without its place, the text without the spaces around it. */
export const translated = (d: Dictionary, s: Pick<Seen, "text" | "key">): boolean => [s.key, s.text, s.text.trim()].some((k) => Object.hasOwn(d.dict, k));
const pieces = (s: string) => new Set(s.match(/\{\d+\}/g));
/** Pieces the translation names and the English hasn't: they would be shown as "{3}". */
export const wrongPieces = (en: string, other: string): string[] => [...pieces(other)].filter((p) => !pieces(en.split("||")[0]!).has(p));

/** Two folders deep in an app's or a package's source: "packages/workbench/src/chat". */
export const areaOf = (file: string): string => { const p = file.split("/"), src = p.indexOf("src"); return p.slice(0, Math.min(p.length - 1, src + 2)).join("/"); };

async function main() {
  const { values: v } = parseArgs({ options: { missing: { type: "string" }, loose: { type: "string" }, unused: { type: "boolean" }, compared: { type: "boolean" }, json: { type: "boolean" }, lang: { type: "string" } } });
  const lang = v.lang ?? LANGS[0], d = readDictionary(lang), r = await readSource([d], v.missing ?? v.loose ?? "", !!v.compared);
  const show = (list: Seen[]) => console.log(v.json ? JSON.stringify(list, null, 1) : list.map((s) => `${s.file}:${s.line}\t${JSON.stringify(s.text)}`).join("\n"));
  const once = (list: Seen[]) => [...new Map(list.map((s) => [s.key, s])).values()];
  if (r.broken.length) throw new Error(`the build's change breaks ${r.broken.join(", ")}`);
  // The sign-in pages have their own sentences (packages/server/src/access/chinese.ts).
  const signIn = async (): Promise<Seen[]> => {
    const { leftInEnglish, PAGES } = (await import("../../packages/server/src/access/sample-pages.ts")) as { leftInEnglish(p: string): string[]; PAGES: Record<string, string> };
    return once(Object.values(PAGES).flatMap(leftInEnglish).map((text) => ({ text, key: text, file: "packages/server/src/access/page.ts", line: 1 })));
  };
  if (v.missing !== undefined) return show([...once(r.found.filter((s) => !translated(d, s))), ...("packages/server/src/access".startsWith(v.missing) || v.missing.startsWith("packages/server") ? await signIn() : [])]);
  if (v.loose !== undefined) return show(r.loose);
  if (v.compared) return show(r.compared);
  if (v.unused) {
    const there = new Set(r.found.map((s) => `${s.file}\n${s.text}`));
    for (const [f, l] of Object.entries(JSON.parse(readFileSync(join(WORDS, "picked.json"), "utf8")) as Record<string, string[]>)) for (const x of l) if (!there.has(`${f}\n${x}`)) console.log(`picked, not in ${f}: ${JSON.stringify(x)}`);
    const keys = new Set(r.found.flatMap((s) => [s.key, s.text, s.text.trim()])), server = new Set(d.server);
    for (const [k, x] of Object.entries(d.dict)) {
      if (!keys.has(k) && !server.has(k)) console.log(`not in the source: ${JSON.stringify(k)}`);
      if (wrongPieces(k, x).length) console.log(`pieces don't fit: ${JSON.stringify(k)} → ${JSON.stringify(x)}`);
    }
    return;
  }
  const areas = new Map<string, { all: Set<string>; done: Set<string> }>();
  for (const s of r.found) {
    const a = areas.get(areaOf(s.file)) ?? { all: new Set(), done: new Set() };
    areas.set(areaOf(s.file), a);
    a.all.add(s.key);
    if (translated(d, s)) a.done.add(s.key);
  }
  for (const [a, x] of areas) console.log(`${String(Math.round((100 * x.done.size) / x.all.size)).padStart(3)} %  ${String(x.done.size).padStart(4)} of ${String(x.all.size).padStart(4)}  ${a}`);
  const all = once(r.found);
  console.log(`${lang}: ${all.filter((s) => translated(d, s)).length} of ${all.length} texts, ${(await signIn()).length} sentences of the sign-in pages still English; ${r.loose.length} more texts are left alone by the build (--loose)`);
}
if (process.argv[1] && import.meta.filename === process.argv[1]) await main();
