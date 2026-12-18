/**
 * The drawing kind's home (Niulang 0231, batch 34 d2; Qixi Q0027's rules): a cell's drawings are its own Drawing view,
 * `views/drawing/` (kbSchemaVersion 15), in a project cell or a library cell, owned like the 3D and assembly views
 * they draw (mechanical engineering). Before, `drawing` had no rule (free), and its file sat in the 3D view.
 *
 * `withDrawingHome`: `_kb/ownership.md` with that rule added, as text (comments, layout, quoting, prose and every other
 * line kept; **`mode` never touched**, no home removed, no other rule changed). Added only when no rule names `drawing`
 * yet (a person's own rule for it is left as it is); after the rule that holds `mechanical-body` when there is one,
 * else after the last rule. Rules not written as a block list (`rules: [ … ]`) are left and named. A second run changes
 * nothing. Used by the shipped default (a fixed point) and the kbSchemaVersion 15 migration (kb-host `kb-v15.ts`).
 * Portable (D0019).
 */
import { parse as parseYaml } from "yaml";

/** The kind and its homes (Niulang 0231). */
export const DRAWING_KIND = "drawing";
export const DRAWING_HOMES: readonly string[] = ["projects/**/views/drawing/**", "libraries/**/views/drawing/**"];
export const DRAWING_OWNER = "mechanical engineering";

export interface DrawingHomeEdit {
  /** The file's new text (the same text when nothing was added). */
  text: string;
  /** Whether the rule was added. */
  added: boolean;
  /** Why it wasn't, when it should have been (said in the migration's notes). */
  left?: string;
}

const FRONT = /^---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/;

const indentOf = (l: string) => /^\s*/.exec(l)![0].length;
const blank = (l: string) => !l.trim() || /^\s*#/.test(l);

/** `_kb/ownership.md` with the drawing kind's rule added (see the top of this file). */
export function withDrawingHome(text: string): DrawingHomeEdit {
  const m = FRONT.exec(text);
  if (!m) return { text, added: false };
  let fm: unknown;
  try {
    fm = parseYaml(m[1]!);
  } catch {
    return { text, added: false, left: "the front matter isn't valid YAML" };
  }
  const rules = (fm as { rules?: unknown } | null)?.rules;
  if (!Array.isArray(rules)) return { text, added: false, left: "no rules list" };
  const kindsOf = (r: unknown): string[] => {
    const k = (r as { kinds?: unknown } | null)?.kinds;
    return Array.isArray(k) ? k.filter((x): x is string => typeof x === "string") : typeof k === "string" ? [k] : [];
  };
  if (rules.some((r) => kindsOf(r).includes(DRAWING_KIND))) return { text, added: false };

  const nl = /\r\n/.test(m[1]!) ? "\r\n" : "\n";
  const lines = m[1]!.split("\n").map((l) => l.replace(/\r$/, ""));
  const at = lines.findIndex((l) => /^rules:\s*(#.*)?$/.test(l));
  if (at < 0) return { text, added: false, left: "its rules aren't a block list; add the drawing rule by hand (Niulang 0231)" };
  // The rules' items: `- ` lines at one indent under `rules:`, each running to the next item or the end of the list.
  const items: { start: number; end: number }[] = [];
  let dash = -1;
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i]!;
    if (blank(l)) continue;
    const ind = indentOf(l);
    if (ind === 0 && !l.startsWith("-")) break; // the next top-level key
    if (/^\s*-\s/.test(l) && (dash < 0 || ind === dash)) {
      dash = ind;
      items.push({ start: i, end: i });
    } else if (items.length) items[items.length - 1]!.end = i;
    else break;
  }
  if (!items.length) return { text, added: false, left: "its rules aren't a block list; add the drawing rule by hand (Niulang 0231)" };
  const mech = items.find((it) => /mechanical-body/.test(lines.slice(it.start, it.end + 1).join("\n")));
  const after = (mech ?? items[items.length - 1]!).end;
  const pad = " ".repeat(dash);
  const rule = [`${pad}- kinds: [${DRAWING_KIND}]`, `${pad}  home: [${DRAWING_HOMES.map((h) => JSON.stringify(h)).join(", ")}]`, `${pad}  owner: ${DRAWING_OWNER}`];
  lines.splice(after + 1, 0, ...rule);
  const out = lines.join(nl);
  // Checked: the result reads, has the rule, and everything else as it was (mode, the other rules).
  try {
    const again = parseYaml(out) as { rules?: unknown[]; mode?: unknown };
    const before = fm as { mode?: unknown };
    if (again.mode !== before.mode || !Array.isArray(again.rules) || again.rules.length !== rules.length + 1 || !again.rules.some((r) => kindsOf(r).includes(DRAWING_KIND))) throw new Error("changed more than the rule");
  } catch {
    return { text, added: false, left: "the rule couldn't be added as text; add it by hand (Niulang 0231)" };
  }
  const start = m[0].indexOf("\n") + 1;
  return { text: text.slice(0, start) + out + text.slice(start + m[1]!.length), added: true };
}
