#!/usr/bin/env node
// Prints a bundle report written by scripts/bundle-report.ts (batch 41 p2): first-screen chunks and bytes,
// the biggest groups (packages / source folders) on the first screen, and the lazy chunks.
import { readFileSync } from "node:fs";

const file = process.argv[2];
if (!file) {
  console.error("usage: bundle-report-show.mjs <report.json> [--top N] [--modules <group substring>] [--why <module substring>]");
  process.exit(2);
}
const top = Number(process.argv[process.argv.indexOf("--top") + 1]) || 30;
const only = process.argv.includes("--modules") ? process.argv[process.argv.indexOf("--modules") + 1] : null;
const r = JSON.parse(readFileSync(file, "utf8"));
const why = process.argv.includes("--why") ? process.argv[process.argv.indexOf("--why") + 1] : null;
if (why) {
  // The shortest static import chain from the entry to a module whose id contains `why`.
  const inInitial = new Set(r.chunks.filter((c) => c.initial).flatMap((c) => Object.keys(c.modules)));
  // Modules in a lazy chunk aren't on the path; re-export-only modules (index.ts) render to nothing and are in no chunk.
  const inLazy = new Set(r.chunks.filter((c) => !c.initial).flatMap((c) => Object.keys(c.modules)));
  const target = [...inInitial].filter((id) => id.includes(why));
  if (!target.length) {
    console.log(`${why}: not on the first screen`);
    process.exit(0);
  }
  const short = (id) => id.replace(/^.*\/(apps|packages)\//, "$1/").replace(/^.*\/node_modules\//, "");
  for (const t of target.slice(0, 3)) {
    const prev = new Map([[t, null]]);
    const queue = [t];
    let root = null;
    while (queue.length && !root) {
      const id = queue.shift();
      const by = r.importers[id] ?? [];
      if (!by.length) root = id;
      for (const b of by) if (!inLazy.has(b) && !prev.has(b)) { prev.set(b, id); queue.push(b); }
    }
    const chain = [];
    for (let id = root; id; id = prev.get(id)) chain.push(short(id));
    console.log(chain.join("\n  → "));
    console.log();
  }
  process.exit(0);
}

function group(id) {
  const clean = id.replace(/^\0/, "").replace(/\?.*$/, "");
  const nm = clean.lastIndexOf("/node_modules/");
  if (nm >= 0) {
    const rest = clean.slice(nm + 14).split("/");
    return rest[0].startsWith("@") ? `${rest[0]}/${rest[1]}` : rest[0];
  }
  const m = /\/((?:apps|packages)\/.*)$/.exec(clean);
  if (!m) return clean;
  const parts = m[1].split("/");
  const src = parts.indexOf("src");
  return src >= 0 ? parts.slice(0, Math.min(parts.length - 1, src + 2)).join("/") : parts.slice(0, -1).join("/");
}
const kb = (n) => `${(n / 1024).toFixed(1)} KiB`;
const initial = r.chunks.filter((c) => c.initial);
const lazy = r.chunks.filter((c) => !c.initial);
console.log(`first screen: ${initial.length} chunks, ${kb(initial.reduce((n, c) => n + c.bytes, 0))} JS`);
for (const c of initial.sort((a, b) => b.bytes - a.bytes)) console.log(`  ${kb(c.bytes).padStart(12)}  ${c.file}`);
const groups = new Map();
for (const c of initial) for (const [id, n] of Object.entries(c.modules)) {
  if (only && !group(id).includes(only)) continue;
  const g = only ? id.replace(/^.*\/(apps|packages)\//, "$1/") : group(id);
  groups.set(g, (groups.get(g) ?? 0) + n);
}
console.log(`\nbiggest on the first screen (rendered bytes, before minification)${only ? ` in ${only}` : ""}:`);
for (const [g, n] of [...groups].sort((a, b) => b[1] - a[1]).slice(0, top)) console.log(`  ${kb(n).padStart(12)}  ${g}`);
console.log(`\nlazy: ${lazy.length} chunks, ${kb(lazy.reduce((n, c) => n + c.bytes, 0))} JS`);
for (const c of lazy.sort((a, b) => b.bytes - a.bytes).slice(0, top)) console.log(`  ${kb(c.bytes).padStart(12)}  ${c.file}`);
