/**
 * Verdicts that came in a project file (Qixi Q0063, Q0040): each is marked with whose file said it (`said`), so it is
 * shown as that person's word and never as a verdict given here. Left alone: a line or file that is exactly what was here
 * before, whose verdicts were given here; and the past (histories, releases, runs), which nobody reads verdicts from.
 */
import { existsSync, lstatSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { settleVerification } from "@zhinu/core";
import { frontMatterText, parseFrontMatter } from "@zhinu/kb";
import { isLines, isPage, isPast } from "./files.ts";

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const FIELDS = ["ver", "verification"];
const GIVEN = new Set(["verified", "acknowledged", "disputed"]);
/** JSON that can hold a verdict: a word in it says so, or a letter written as `\\u0076` might. */
const HAS = /"(ver|verification|verified)"|\\u00/i;
export const mayHoldVerdicts = (path: string) => isPage(path) || isLines(path) || /\.json$/i.test(path);

/** Its events as a list, whichever of the shapes `verdictsOf` reads it has; undefined: not a verification. */
function events(v: unknown): Obj[] | undefined {
  if (typeof v === "string") return v === "unverified" ? [] : GIVEN.has(v) ? [{ level: v, by: "?", at: "" }] : undefined;
  if (!isObj(v)) return undefined;
  // A list with nothing in it that can be read says nothing: then the level beside it is what readers show.
  const listed = Array.isArray(v["history"]) ? v["history"].filter(isObj) : [];
  if (listed.length) return listed;
  if (typeof v["level"] !== "string" && !Array.isArray(v["history"])) return undefined;
  const { history: _h, stale: _s, ...one } = v;
  return GIVEN.has(String(v["level"])) ? [{ ...one, by: typeof v["by"] === "string" ? v["by"] : "?", at: typeof v["at"] === "string" ? v["at"] : typeof v["date"] === "string" ? v["date"] : "" }] : [];
}

/** Go through a value; `change` gives what a verification becomes. */
function through(v: unknown, change: (old: unknown, events: Obj[]) => unknown): unknown {
  if (Array.isArray(v)) return v.map((x) => through(x, change));
  if (!isObj(v)) return v;
  const out: Obj = {};
  const set = (k: string, x: unknown) => Object.defineProperty(out, k, { value: x, enumerable: true, configurable: true, writable: true });
  for (const [k, x] of Object.entries(v)) {
    const ev = FIELDS.includes(k) ? events(x) : undefined;
    set(k, ev ? change(x, ev) : through(x, change));
  }
  // Niulang's older `verified: true` in a line's provenance.
  if (v["verified"] === true && (typeof v["by"] === "string" || typeof v["model"] === "string") && !FIELDS.some((f) => Object.hasOwn(v, f))) {
    delete out["verified"];
    set("verification", change(true, [{ level: "verified", by: "?", at: "" }]));
  }
  return out;
}

const canonical = (v: unknown) => JSON.stringify(through(v, (old, ev) => (ev.length ? { stale: isObj(old) && old["stale"] === true, history: ev.map(({ said: _s, ...e }) => e) } : null)));
const marked = (v: unknown, sender: string) => through(v, (old, ev) => {
  // A level that is no level ("verified by Olga") is shown as it is written by some readers: kept beside, not as the level.
  if (!ev.length) return isObj(old) && typeof old["level"] === "string" && old["level"] !== "unverified" ? { ...old, level: "unverified", wrote: old["level"] } : old;
  const { by: _b, at: _a, date: _d, note: _n, kind: _k, how: _h, ...rest } = isObj(old) ? old : ({} as Obj);
  const history = ev.map((e) => ({ ...e, said: sender }));
  return { ...rest, level: settleVerification({ history }).level, stale: isObj(old) && old["stale"] === true, history };
});

/** A file's text for comparing two Qixis' copies: the same whether or not its verdicts are marked as having come in. */
export function withoutMarks(path: string, text: string): string {
  const md = isPage(path);
  if (md ? !text.startsWith("---") : !HAS.test(text)) return text;
  try {
    if (/\.json$/i.test(path)) return canonical(JSON.parse(text));
    if (md) {
      const { fm, body } = parseFrontMatter(text);
      return `${canonical(fm)}\n${body}`;
    }
    return text.split("\n").map((l) => (HAS.test(l) ? canonical(JSON.parse(l)) : l)).join("\n");
  } catch {
    return text; // not what its name says: as it is
  }
}

/** Mark the verdicts in one file's text; `here`: the same file as it was here. */
export function markText(path: string, text: string, sender: string, here?: string): string {
  const md = isPage(path);
  if (md ? !text.startsWith("---") : !HAS.test(text)) return text;
  if (here !== undefined && withoutMarks(path, here) === withoutMarks(path, text)) return here;
  if (/\.json$/i.test(path)) return `${JSON.stringify(marked(JSON.parse(text), sender), null, /^\{\s*\n/.test(text) ? 2 : undefined)}${text.endsWith("\n") ? "\n" : ""}`;
  if (md) {
    const { fm, body } = parseFrontMatter(text), next = marked(fm, sender) as typeof fm;
    if (JSON.stringify(next) === JSON.stringify(fm)) return text;
    const head = frontMatterText(next, "x"), end = "\n---\n"; // what is below it stays as it was written
    return head.slice(0, head.indexOf(end) + end.length) + body;
  }
  // A line that is here as it stands keeps what was said here. Not a provenance line of its own: what it is about is in another line.
  const mine = new Map((here ?? "").split("\n").filter((l) => HAS.test(l)).map((l) => [withoutMarks(path, l), l]));
  return text.split("\n").map((l) => {
    if (!HAS.test(l)) return l;
    let v: unknown;
    try {
      v = JSON.parse(l);
    } catch {
      return l; // a cut line: nothing reads it
    }
    const own = isObj(v) && v["kind"] !== "prov" ? mine.get(canonical(v)) : undefined;
    return own ?? JSON.stringify(marked(v, sender));
  }).join("\n");
}

/** Mark every verdict in a folder that came in a file; `before`: what it replaces here. */
export async function markVerdicts(dir: string, sender: string, before?: string): Promise<void> {
  const walk = async (rel: string) => {
    for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) {
        await walk(p);
      } else if (e.isFile() && mayHoldVerdicts(p) && !isPast(p)) {
        await new Promise((go) => setImmediate(go)); // others are served between two files
        const at = join(dir, p), here = before === undefined ? undefined : join(before, p);
        const text = readFileSync(at, "utf8");
        let next: string;
        try {
          next = markText(p, text, sender, here && existsSync(here) && lstatSync(here).isFile() ? readFileSync(here, "utf8") : undefined);
        } catch {
          if (/\.json$/i.test(p) && !isJson(text)) continue; // can't be read by anything
          throw new Error(`${p} can't be read`);
        }
        if (next !== text) writeFileSync(at, next);
      }
    }
  };
  await walk("");
}
const isJson = (t: string) => {
  try {
    JSON.parse(t);
    return true;
  } catch {
    return false;
  }
};
