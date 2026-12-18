/**
 * The `qixi` git merge driver (Qixi Q0011): what `zhinu kb git-setup` registers in a clone's `.git/config` as
 * `merge.qixi.driver`, called by git as `kb-merge-driver.ts %O %A %B %P` (base, ours, theirs, the path). The same as
 * `zhinu kb merge-driver`, without loading the rest of the CLI (git runs it once per merged file).
 *
 * Merges a view or knowledge `.jsonl` object by object, field by field; a real conflict becomes a conflict record in
 * the file (shown in the app as Before / After), never `<<<<<<<`. A file it can't read as `.jsonl` gets git's own
 * line merge. Exit 0: merged; 1: git's line merge left conflict markers.
 */
import { pathToFileURL } from "node:url";
import { runMergeDriver } from "@zhinu/kb-host";

export function mergeDriverMain(args: string[]): number {
  const [base, ours, theirs, path] = args;
  if (!base || !ours || !theirs) {
    console.error("usage: kb-merge-driver <base> <ours> <theirs> [<path>]   (git: %O %A %B %P)");
    return 2;
  }
  const by = process.env.GIT_AUTHOR_NAME || undefined;
  const r = runMergeDriver(base, ours, theirs, path ?? ours, by ? { by } : {});
  if (r.conflicts && r.how === "objects") console.error(`qixi merge: ${path ?? ours}: ${r.conflicts} conflict(s) kept as records; choose Before or After in the app`);
  return r.code;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = mergeDriverMain(process.argv.slice(2));
