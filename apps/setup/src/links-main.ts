#!/usr/bin/env node
/**
 * The Windows build's step for folder links (Qixi Q0049, batch 39 n5; core/links.ts): take every link out of a tree
 * and write the list Setup reads when it installs.
 *   node apps/setup/src/links-main.ts collect <tree> <out.json> [--prefix <path inside the app folder>]
 */
import { writeFileSync } from "node:fs";
import { collectLinks } from "./core/links.ts";

const [cmd, tree, out, flag, prefix] = process.argv.slice(2);
if (cmd !== "collect" || !tree || !out || (flag !== undefined && flag !== "--prefix")) {
  console.error("usage: links-main.ts collect <tree> <out.json> [--prefix <path>]");
  process.exit(2);
}
const list = collectLinks(tree, prefix ?? "");
writeFileSync(out, JSON.stringify(list, null, 1) + "\n");
console.log(`links: ${list.links.length} folder links taken out of ${tree} and listed in ${out}`);
