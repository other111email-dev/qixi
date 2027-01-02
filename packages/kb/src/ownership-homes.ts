/**
 * Ownership homes follow the cell layout (Qixi Q0027, batch 34 k2; amends Q0023): a cell in a library has the same
 * folders as a cell in a project (Q0008: `views/<view>/`, `knowledge/`), so every home a rule gives a project cell's
 * folder it also gives a library cell's. Batch 33 moved datasheets into the cell (`views/datasheet/`, Q0023) and put
 * Niulang's bodies, refs and assemblies into library cells (Niulang 0229); the shipped rules still named only
 * `projects/**`, so in block mode those writes were refused (batch 33 p1).
 *
 * `LIBRARY_HOMES`: for a home a rule may have, the homes it gains (added to the same rule, so the same kinds and owner).
 * `withLibraryHomes`: `_kb/ownership.md`'s front matter with them added, as text: comments, layout, `mode` and every
 * other line kept; no home removed, no rule added; a second run changes nothing. Used by the shipped default (it is a
 * fixed point), the kbSchemaVersion 14 migration (kb-host `kb-v14.ts`) and `rewriteOwnershipV6`'s output.
 * Portable (D0019).
 */
import { FRONT_MATTER } from "./front-matter.ts";
import { parse as parseYaml } from "yaml";

/** A home → the homes the same rule gains (Q0027). Order: as written after the home. */
export const LIBRARY_HOMES: readonly (readonly [string, readonly string[]])[] = [
  // Knowledge at any level of a cell (the cell's own `knowledge/`, a view's `views/<view>/knowledge/`).
  ["projects/**/knowledge/**", ["libraries/**/knowledge/**"]],
  ["projects/**/knowledge/knowledge.jsonl", ["libraries/**/knowledge/knowledge.jsonl"]],
  // A knowledge folder's files by kind (Qixi Q0042, kbSchemaVersion 20): the same pairing per file.
  ...["roles", "groups", "chains", "behaviour", "probes", "fmea", "answers", "talk", "notes"].map((f) => [`projects/**/knowledge/${f}.jsonl`, [`libraries/**/knowledge/${f}.jsonl`]] as const),
  // Niulang's views (bodies, named refs, features in 3d; instances, mates, routes in assembly; a board's STEP).
  ["projects/**/views/3d/**", ["libraries/**/views/3d/**"]],
  ["projects/**/views/assembly/**", ["libraries/**/views/assembly/**"]],
  ["projects/**/views/layout/derived/**", ["libraries/**/views/layout/derived/**"]],
  // The datasheet view (Q0023, kbSchemaVersion 11): a part's datasheet in its cell, project or library.
  ["projects/**/released/**", ["projects/**/views/datasheet/**", "libraries/**/views/datasheet/**"]],
];

/** The homes `withLibraryHomes` adds to a rule's list (the list kept, the new ones after the home they follow). */
export function homesWithLibraries(homes: readonly string[]): string[] {
  const out = [...homes];
  for (const [from, adds] of LIBRARY_HOMES) {
    if (!homes.includes(from)) continue;
    let at = out.indexOf(from);
    for (const a of adds) {
      if (out.includes(a)) continue;
      out.splice(++at, 0, a);
    }
  }
  return out;
}

export interface LibraryHomesEdit {
  /** The file's new text (the same text when nothing was added). */
  text: string;
  /** "kinds: home" for every home added. */
  added: string[];
  /** Rules whose home list couldn't be edited as text (not one `home: [ … ]` line); left as they are. */
  left: string[];
}

const FRONT = FRONT_MATTER;

// `_kb/ownership.md` with the homes that put a cell two folders under `projects/` at any depth instead (Qixi Q0577, Q0578,
// kbSchemaVersion 22): `projects/*/*/README.md` → `projects/**/*.cell/README.md`. Text only; a second run changes nothing.
export const withCellHomes = (text: string): string => text.replace(/(["'\s[,])projects\/\*\/\*\//g, "$1projects/**/*.cell/");

/**
 * `_kb/ownership.md` with the library homes added to its rules (see the top of this file). Only `home:` lines written
 * as one flow list (`home: ["a", "b"]`, as Zhinü writes them) are edited; a rule whose homes are a block list or a
 * single string is named in `left` and not touched. A file without front matter, or whose front matter isn't valid
 * YAML, is returned as it is.
 */
export function withLibraryHomes(text: string): LibraryHomesEdit {
  const m = FRONT.exec(text);
  if (!m) return { text, added: [], left: [] };
  try {
    parseYaml(m[1]!);
  } catch {
    return { text, added: [], left: ["the front matter isn't valid YAML"] };
  }
  const added: string[] = [];
  const left: string[] = [];
  const lines = m[1]!.split("\n");
  let kinds = "";
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const k = /^\s*(?:-\s+)?kinds?:\s*(.*?)\s*(?:#.*)?$/.exec(line);
    if (k) kinds = k[1]!;
    const h = /^(\s*(?:-\s+)?home:\s*)(.*?)(\s*(?:#.*)?)(\r?)$/.exec(line);
    if (!h) continue;
    let homes: unknown;
    try {
      homes = parseYaml(h[2]!);
    } catch {
      homes = undefined;
    }
    const flow = h[2]!.startsWith("[") && h[2]!.endsWith("]");
    // A flow list spread over several lines (`home: [` and the items below): never edited, always said (batch 34 review, chain A #5).
    if (h[2]!.startsWith("[") && !h[2]!.endsWith("]")) {
      left.push(`${kinds || "a rule"}: its home list spans several lines; add the library homes by hand (Q0027)`);
      continue;
    }
    if (!flow || !Array.isArray(homes) || !homes.every((x) => typeof x === "string")) {
      // A home list we can't edit as one line: say so only when it would have gained something.
      const list = typeof homes === "string" ? [homes] : Array.isArray(homes) ? homes.filter((x): x is string => typeof x === "string") : [];
      const block = !h[2]!.trim() ? blockList(lines, i) : [];
      if (homesWithLibraries([...list, ...block]).length > list.length + block.length) left.push(`${kinds || "a rule"}: its home isn't one [ … ] line; add the library homes by hand (Q0027)`);
      continue;
    }
    const next = homesWithLibraries(homes as string[]);
    if (next.length === homes.length) continue;
    for (const a of next.filter((x) => !(homes as string[]).includes(x))) added.push(`${kinds}: ${a}`);
    lines[i] = `${h[1]}[${next.map((x) => JSON.stringify(x)).join(", ")}]${h[3]}${h[4]}`;
  }
  if (!added.length) return { text, added, left };
  const fm = lines.join("\n");
  // The edit is a text edit: prove it before keeping it (batch 34 review, chain A #6). The new front matter must parse,
  // and be the old one with homes only added: same mode, same rules, same kinds, every old home still there.
  let ok = false;
  try {
    ok = onlyHomesAdded(parseYaml(m[1]!), parseYaml(fm));
  } catch {
    ok = false;
  }
  if (!ok) return { text, added: [], left: [...left, "the edit didn't check out (it would have changed more than homes); nothing written, add the library homes by hand (Q0027)"] };
  const at = m[0].indexOf("\n") + 1;
  return { text: text.slice(0, at) + fm + text.slice(at + m[1]!.length), added, left };
}

/** `b` is `a` with only homes added: every value the same except `home`, whose list in `b` holds every home of `a`. */
function onlyHomesAdded(a: unknown, b: unknown, key?: string): boolean {
  if (key === "home") {
    const as = typeof a === "string" ? [a] : a, bs = typeof b === "string" ? [b] : b;
    return Array.isArray(as) && Array.isArray(bs) && as.every((x) => bs.includes(x));
  }
  if (Array.isArray(a) || Array.isArray(b)) return Array.isArray(a) && Array.isArray(b) && a.length === b.length && a.every((x, i) => onlyHomesAdded(x, b[i]));
  if (a && b && typeof a === "object" && typeof b === "object") {
    const ka = Object.keys(a), kb = Object.keys(b);
    return ka.length === kb.length && ka.every((k) => k in (b as object) && onlyHomesAdded((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k], k));
  }
  return a === b;
}

/** A block list's items under a `home:` line (`- "a"` lines indented deeper), for the `left` message only. */
function blockList(lines: string[], at: number): string[] {
  const out: string[] = [];
  for (let j = at + 1; j < lines.length; j++) {
    const b = /^\s+-\s+(.*?)\s*(?:#.*)?$/.exec(lines[j]!);
    if (!b) break;
    try {
      const v = parseYaml(b[1]!);
      if (typeof v === "string") out.push(v);
    } catch {
      /* not a string */
    }
  }
  return out;
}
