#!/usr/bin/env node
// shared-library-words.mjs: put Qixi's lists of quantities, units and categories into the shared library's rules (Q0579, Q0580).
//
//   node scripts/shared-library-words.mjs <qixi-library repo> [--check]
//
// The one list is packages/core/src/quantities.ts. The library's check refuses a datasheet number whose name or unit isn't
// in it, so its tools/rules.mjs carries the words between two marker lines, written by this script. Change the list here,
// run this, commit there, then sync-shared-library-rules.sh as ever; shared-library-rules.test.ts fails while they differ.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { CATEGORIES } from "../packages/core/src/categories.ts";
import { QUANTITIES, QUANTITIES_VERSION, UNIT_ATOMS } from "../packages/core/src/quantities.ts";

const [repo, flag] = process.argv.slice(2);
if (!repo) throw new Error("which qixi-library repo?");
const file = join(repo, "tools", "rules.mjs"), text = readFileSync(file, "utf8");
const START = "// Written by Qixi's scripts/shared-library-words.mjs from its list of quantities; change them there.\n", END = "// (end of the written words)\n";
const a = text.indexOf(START), b = text.indexOf(END);
if (a < 0 || b < a) throw new Error(`${file} has no marker lines`);
const wrap = (words) => words.reduce((l, w) => (l.at(-1).length + w.length < 118 ? (l[l.length - 1] += `${l.at(-1) ? " " : ""}${w}`) : l.push(w), l), [""]).map((l) => `  ${l}`).join("\n");
const block = `${START}export const WORDS = {
  version: "${QUANTITIES_VERSION}",
  /** Names a number can have. */
  quantities: new Set(\`
${wrap(QUANTITIES.filter((e) => e.role !== "condition").map((e) => e.name).sort())}
  \`.trim().split(/\\s+/)),
  /** Names only a condition has. */
  conditions: new Set(\`
${wrap(QUANTITIES.filter((e) => e.role === "condition").map((e) => e.name).sort())}
  \`.trim().split(/\\s+/)),
  /** What a unit is made of, with its prefix. */
  units: new Set(\`
${wrap([...UNIT_ATOMS].sort())}
  \`.trim().split(/\\s+/)),
  /** Said in words, one of a few. */
  values: ${JSON.stringify(Object.fromEntries(QUANTITIES.filter((e) => e.values).map((e) => [e.name, e.values])), null, 2).replace(/\n\s+(?="[^"]+",?\n)|\n\s+(?=\])/g, " ").replaceAll("\n", "\n  ")},
  /** What a part can be found under (Q0580). */
  categories: new Set(\`
${wrap(Object.keys(CATEGORIES).sort())}
  \`.trim().split(/\\s+/)),
};
`;
const next = text.slice(0, a) + block + text.slice(b);
if (flag === "--check") process.exitCode = next === text ? 0 : 1;
else writeFileSync(file, next);
console.log(next === text ? "the same words" : flag === "--check" ? "the words differ" : `wrote ${QUANTITIES.length} names`);
