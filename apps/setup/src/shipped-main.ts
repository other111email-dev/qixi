#!/usr/bin/env node
/**
 * The build's steps for what ships in the Qixi app (Qixi Q0049 point 12, batch 40 q5; core/shipped.ts):
 *   node apps/setup/src/shipped-main.ts prune <tree>            drop files Qixi never loads from its node_modules
 *   node apps/setup/src/shipped-main.ts list <dir> <out.txt>    every file of <dir> (the payload's file list)
 *   node apps/setup/src/shipped-main.ts paths [--limit 250] [--user 20] [--unpack <name>] --stage <where>|<dir>[|<under>] …
 *        <where>: portable (Setup unpacked in %TEMP%), staging (Setup's copy before the swap), installed (the app)
 *        Exit 1 when a file's full Windows path is over the limit; the longest are named.
 */
import { writeFileSync } from "node:fs";
import { DEFAULT_PATH_LIMIT, DEFAULT_USER_LENGTH, listFiles, pathReport, pruneTree, type Stage, windowsPrefixes } from "./core/shipped.ts";

const [cmd, ...rest] = process.argv.slice(2);
const usage = () => {
  console.error("usage: shipped-main.ts prune <tree> | list <dir> <out.txt> | paths [--limit N] [--user N] [--unpack name] --stage <portable|staging|installed>|<dir>[|<under>] …");
  process.exit(2);
};

if (cmd === "prune") {
  const [tree] = rest;
  if (!tree) usage();
  const r = pruneTree(tree!);
  if (r.broken.length) {
    console.error(`prune: ${r.broken.length} import(s) of a file the pruning would drop; nothing was removed:`);
    for (const b of r.broken.slice(0, 10)) console.error(`  ${b.from}: "${b.spec}" -> ${b.to}`);
    process.exit(1);
  }
  const mb = (r.bytes / 1024 / 1024).toFixed(1);
  console.log(`prune: removed ${r.removed.length} files (${mb} MB) Qixi never loads from ${tree}'s node_modules (type declarations, source maps, TypeScript sources, unused examples/)`);
  for (const d of r.keptDirs) console.log(`prune: kept ${d} (imported)`);
} else if (cmd === "list") {
  const [dir, out] = rest;
  if (!dir || !out) usage();
  const files = listFiles(dir!);
  writeFileSync(out!, files.join("\n") + "\n");
  console.log(`list: ${files.length} files of ${dir} in ${out}`);
} else if (cmd === "paths") {
  let limit = DEFAULT_PATH_LIMIT, user = DEFAULT_USER_LENGTH, unpack: string | undefined;
  const stages: Stage[] = [];
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i], v = rest[i + 1];
    if (v === undefined) usage();
    i++;
    if (a === "--limit") limit = Number(v);
    else if (a === "--user") user = Number(v);
    else if (a === "--unpack") unpack = v;
    else if (a === "--stage") {
      const [where, dir, under] = v!.split("|");
      const prefixes = windowsPrefixes(user, unpack);
      if (!dir || !(where! in prefixes)) usage();
      stages.push({ name: where!, prefix: prefixes[where as keyof typeof prefixes], dir: dir!, ...(under ? { under } : {}) });
    } else usage();
  }
  if (!stages.length || !Number.isFinite(limit) || !Number.isFinite(user)) usage();
  let over = 0;
  console.log(`paths: full Windows paths for a ${user}-character user name, limit ${limit} (MAX_PATH 260 with its NUL)`);
  for (const r of pathReport(stages, limit)) {
    const top = r.longest[0];
    console.log(`paths: ${r.name.padEnd(9)} prefix ${String(r.prefix.length).padStart(3)}  ${String(r.files).padStart(6)} files  longest ${top?.length ?? 0}${top ? `  ${top.path}` : ""}`);
    for (const x of r.over.slice(0, 10)) console.error(`paths: OVER ${limit}: ${x.length} ${x.path}`);
    if (r.over.length > 10) console.error(`paths: … and ${r.over.length - 10} more over ${limit} in ${r.name}`);
    over += r.over.length;
  }
  if (over) {
    console.error(`paths: ${over} shipped file(s) would land deeper than ${limit} characters on Windows: shorten the tree's paths (Q0049 point 12)`);
    process.exit(1);
  }
} else usage();
