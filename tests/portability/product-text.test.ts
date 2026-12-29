/**
 * Product text never points at the internal docs (batch 39 n2): the release copy leaves out `docs/`, `later.md`,
 * PLAN and the batch reports (release/exclude.txt), so a message, tooltip, agent tool description or file the app
 * writes that names them dangles for everyone outside. Say it in plain words, or cite a decision id (DECISIONS.md
 * in the release indexes them).
 *
 * Code comments may still cite them (the release copy keeps the ids and the comments are for developers); this
 * test strips comments and checks everything else: strings, templates, JSX text, and the JSON data files shipped
 * with the app. It walks the folders itself (no git), so it runs the same in the release copy.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { expect, it } from "vitest";

const REPO = join(import.meta.dirname, "../..");

/** Where product code and the data it ships live. */
const ROOTS = ["packages", "apps/zhinu/web/src", "apps/zhinu/desktop", "apps/niulang/src", "apps/niulang/dev", "apps/qixi/src", "apps/setup/src"];
const SKIP_DIRS = new Set(["node_modules", "dist", "build", "out", "test-results", ".vite", "spike"]);
const CODE = /\.(ts|tsx|mts|mjs|js|jsx)$/;
const DATA = /\.json$/;
const TEST = /\.(test|spec)\.(ts|tsx|mts|mjs|js)$|(^|\/)(test|tests|__tests__|fixtures?)\//;

/** What points at a left-out doc: a `docs/…` path, later.md, PLAN (§n, Phase n, PLAN.md). Not another site's own `https://<site>/docs/…` (Google's terms, Q0210); a link into a repo's docs/ has more before it and counts. */
const LEFT_OUT = [/(?<![\w.-])(?<!https:\/\/[\w.-]+\/)docs\/[\w.-]/, /\blater\.md\b/, /\bPLAN\b/];

/** Removes `//` and `/* *\/` comments, keeping strings, templates and everything else (line breaks kept, so line numbers stay). */
export function stripComments(src: string): string {
  let out = "";
  let i = 0;
  let quote: string | undefined;
  while (i < src.length) {
    const c = src[i]!, n = src[i + 1];
    if (quote) {
      out += c;
      if (c === "\\") { out += n ?? ""; i += 2; continue; }
      // A '…' or "…" string ends at its line: an apostrophe in JSX text ("don't") or a regex isn't a string.
      if (c === quote || (c === "\n" && quote !== "`")) quote = undefined;
      i++;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") { quote = c; out += c; i++; continue; }
    // `//` right after a URL scheme (`https://` in JSX text, outside any quote) is a link, not a comment: keep the line.
    if (c === "/" && n === "/" && !/\b(https?|file|ftp|wss?):$/i.test(out)) { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && n === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end < 0 ? src.length : end + 2;
      out += src.slice(i, stop).replace(/[^\n]/g, "");
      i = stop;
      continue;
    }
    // A regex literal (a `/` where a value starts): copied as it is, so its quotes don't open a string.
    if (c === "/" && /[(,=:[!&|?{};+\-*%<>~^]$|^$|\breturn$/.test(out.trimEnd().slice(-6))) {
      let j = i + 1, cls = false;
      while (j < src.length && src[j] !== "\n") {
        const d = src[j]!;
        if (d === "\\") { j += 2; continue; }
        if (d === "[") cls = true;
        else if (d === "]") cls = false;
        else if (d === "/" && !cls) break;
        j++;
      }
      if (src[j] === "/") { out += src.slice(i, j + 1); i = j + 1; continue; }
    }
    out += c;
    i++;
  }
  return out;
}

function* files(dir: string): Generator<string> {
  let names: string[];
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (SKIP_DIRS.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* files(p);
    else yield p;
  }
}

it("strips comments but keeps strings", () => {
  expect(stripComments(`a("x // y"); // PLAN\n/* later.md */ b('docs/z')`)).toBe(`a("x // y"); \n b('docs/z')`);
});

it("keeps JSX text with a link in it (a URL's // is not a comment), and regexes and closing tags as they are", () => {
  // Batch 39 fixPLC: `https://` in JSX text used to strip the rest of the line, hiding a PLAN after it.
  const jsx = `const a = <p>See https://example.com and PLAN §5</p>;`;
  expect(stripComments(jsx)).toBe(jsx);
  expect(stripComments(`const b = <p>file:///tmp/later.md</p>;`)).toBe(`const b = <p>file:///tmp/later.md</p>;`);
  expect(stripComments(`const d = s.replace(/"/g, "docs/x"); // e`)).toBe(`const d = s.replace(/"/g, "docs/x"); `);
  expect(stripComments(`default: // later.md`)).toBe(`default: `);
});

it("another site's /docs/ page isn't ours; ours is found by a path or in a link to a repo", () => {
  const found = (s: string) => LEFT_OUT.some((r) => r.test(s));
  expect(["https://aistudio.google.com/docs/terms", "see docs/PLAN.md", "docs/server.md", "https://github.com/a/b/blob/main/docs/server.md", "https://aistudio.google.com/docs/terms and docs/x"].map(found)).toEqual([false, true, true, true, true]);
});

it("no product string, tool description or shipped data names docs/, later.md or PLAN", () => {
  const found: string[] = [];
  for (const root of ROOTS) {
    for (const f of files(join(REPO, root))) {
      const rel = relative(REPO, f);
      if (TEST.test(rel) || !(CODE.test(f) || DATA.test(f)) || rel.endsWith("package.json") || /tsconfig.*\.json$/.test(rel)) continue;
      const text = readFileSync(f, "utf8");
      const body = CODE.test(f) ? stripComments(text) : text;
      body.split("\n").forEach((line, k) => {
        if (LEFT_OUT.some((r) => r.test(line))) found.push(`${rel}:${k + 1}: ${line.trim().slice(0, 160)}`);
      });
    }
  }
  expect(found, "say it in plain words, or cite a decision id (DECISIONS.md lists them)").toEqual([]);
});

it("e2e specs and scripts write their screenshots to the ignored tests/e2e/shots/, never into docs/ (Q0050)", () => {
  // Batch 39 fixPLC: n3's new spec still wrote to docs/batch-39-reports/ after n4 moved every other one.
  const found: string[] = [];
  for (const f of files(join(REPO, "tests/e2e"))) {
    if (!/\.(ts|mts|mjs|js)$/.test(f)) continue;
    stripComments(readFileSync(f, "utf8")).split("\n").forEach((line, k) => {
      if (/docs\/(batch-\d|screenshots)/.test(line)) found.push(`${relative(REPO, f)}:${k + 1}: ${line.trim().slice(0, 160)}`);
    });
  }
  expect(found, "write to tests/e2e/shots/ instead").toEqual([]);
});
