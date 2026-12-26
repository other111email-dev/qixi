/**
 * Gives each example whose content changed its next number (versions.json), so that a copy added before says that Qixi
 * has a newer one (packages/server/src/example-versions.ts). Run it once for a release's worth of changes: a number that
 * was never handed out needn't go up again (put it back by hand).
 *
 * A change of the file format alone is no newer example, and copies are migrated too: `--same` keeps the numbers.
 *
 *   node fixtures/examples/versions.ts [--same]
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { exampleContents } from "../../packages/server/src/examples.ts";

const file = join(import.meta.dirname, "versions.json");
const had = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as Record<string, { version: number; content: string }>) : {};
const next = Object.fromEntries(Object.entries(exampleContents()).map(([id, content]) => {
  const old = had[id], version = !old ? 1 : old.content === content || process.argv.includes("--same") ? old.version : old.version + 1;
  if (version !== old?.version) console.log(`${id}: ${old?.version ?? "new"} -> ${version}`);
  return [id, { version, content }];
}));
writeFileSync(file, `${JSON.stringify(next, null, 2)}\n`);
