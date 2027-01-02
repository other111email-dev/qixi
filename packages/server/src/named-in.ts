/**
 * Whether names are still written somewhere in a knowledge base (Qixi Q0590). For the one question that has no second
 * chance: what is erased. A cell is named in many fields and files (a part's `Design`, a servo's `assembly`, a page's
 * `tests:`), and new ones come; so this knows no list of them. It finds too much rather than too little.
 */
import { open } from "node:fs/promises";
import { join } from "node:path";
import { StringDecoder } from "node:string_decoder";
import { bareCellPath } from "@zhinu/kb";

const PIECE = 4 * 1024 * 1024;
/** What two pieces of one long line have in common: longer than any name. */
const OVERLAP = 4096;
/** Between two names. */
const MARKS = /["'`/\\()<>[\]{}\n\r\t,:=#|]/;
const WORD = /[^"'`/\\()<>[\]{}\n\r\t,:=#|]+/g;
/** Fields whose values are words of the format, never a cell: one called "top" isn't used by a layer. */
const NO_NAMES = new Set(["kind", "type", "layer", "layers", "side", "status", "unit", "origin", "level", "feature", "op", "role"]);

/** Shapes, results, pictures: they name nothing, and are the largest files there are. */
const NO_TEXT = /\.(step|stp|stl|3mf|gds|raw|pdf|png|jpe?g|webp|gif|mp4|webm|zip)$/i;

export interface Wanted {
  /** What cells are called: ids, folders without `.cell`, titles. In lower case. */
  names: ReadonlySet<string>;
  /** File names, with no folder. In lower case. */
  files: ReadonlySet<string>;
}
/** data: every value counts. page: the text of a page, where only a link or a path does. other: code, a circuit: what is in quotes or a path. */
type Mode = "data" | "page" | "other";

/** Which of the names are in which of `paths` (relative to `root`), whatever their size; pictures and other binary files aside. Throws when one can't be read. */
export async function namedIn(root: string, paths: readonly string[], wanted: Wanted): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (!wanted.names.size && !wanted.files.size) return out;
  // A name with a mark in it ("LM358 (SOIC)") is looked for as it is.
  const odd = [...new Set([...wanted.names, ...wanted.files])].filter((w) => MARKS.test(w));
  for (const path of paths) {
    if (NO_TEXT.test(path)) continue;
    const found = new Set<string>();
    let key = "";
    const look = (text: string, mode: Mode) => {
      seek(text, mode);
      // A line break in a value is written \n there, and a script may have written other letters as \u….
      if (/\\[nrtbfu]/.test(text)) seek(text.replace(/\\u([0-9a-f]{4})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)).toLowerCase()).replace(/\\[nrtbf]/g, "\n"), mode);
    };
    const seek = (text: string, mode: Mode) => {
      for (const w of odd) if (!found.has(w) && (text.includes(w) || text.includes(JSON.stringify(w).slice(1, -1)))) found.add(w);
      for (const m of text.matchAll(WORD)) {
        const before = text[m.index - 1] ?? "", end = m.index + m[0].length;
        const said = m[0].trim().replace(/^- /, ""), t = said.replace(/(?<=.)[.;!?]+$/, "");
        const isKey = text[end] === '"' && /^"\s*:/.test(text.slice(end, end + 8));
        if (isKey) key = t;
        if (wanted.files.has(t)) found.add(t);
        else if (/\s/.test(t)) for (const p of t.split(/\s+/)) if (wanted.files.has(p)) found.add(p);
        const name = [said, t, bareCellPath(t)].find((x) => wanted.names.has(x));
        if (name !== undefined && (mode === "data" ? isKey || !NO_NAMES.has(key) : (mode === "page" ? ":/([" : ":/\"'`").includes(before || "\n"))) found.add(name);
      }
    };
    const page = /\.(md|markdown)$/i.test(path);
    const mode: Mode = page ? "page" : /\.(jsonl?|ndjson|ya?ml|csv|tsv)$/i.test(path) ? "data" : "other";
    const f = await open(join(root, path), "r");
    try {
      const buf = Buffer.alloc(PIECE), utf8 = new StringDecoder("utf8");
      let rest = "", first = true, head = false;
      for (;;) {
        const { bytesRead } = await f.read(buf, 0, PIECE);
        if (first && mode === "other" && buf.subarray(0, Math.min(bytesRead, 8192)).includes(0)) break; // not text
        let text = rest + (bytesRead ? utf8.write(buf.subarray(0, bytesRead)) : utf8.end()).toLowerCase();
        // Nothing is cut in the middle of a name: the last line waits for the next piece; a very long one is looked at in parts that overlap.
        const cut = bytesRead ? text.lastIndexOf("\n") + 1 : text.length;
        if (text.length - cut < PIECE) (rest = text.slice(cut)), (text = text.slice(0, cut));
        else rest = text.slice(-OVERLAP);
        if (bytesRead && !text) continue;
        // A page's first part is data; where it doesn't end, all of it.
        if (page && first && /^\ufeff?---\s*(\n|$)/.test(text)) head = true;
        const end = head ? text.indexOf("\n---", first ? 3 : 0) : -1;
        if (end >= 0) look(text.slice(0, end + 1), "data"), look(text.slice(end), "page"), (head = false);
        else look(text, head ? "data" : mode);
        first = false;
        if (!bytesRead) break;
      }
    } finally {
      await f.close();
    }
    for (const w of found) out.set(w, [...(out.get(w) ?? []), path]);
  }
  return out;
}
