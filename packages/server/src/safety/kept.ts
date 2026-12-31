/**
 * What people said once and their reports (Qixi Q0420), and whose account is being deleted (Q0400), back from where scripts/server-setup.sh (`for_newer`) put them when the server went back to a
 * version that doesn't know them. Only from there, the server's own folder: what such a version moved into a knowledge base's folder may have been
 * changed by that knowledge base's process, so it isn't believed.
 */
import { existsSync, readdirSync, renameSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { LEAVE_DAYS } from "@zhinu/core";
import { writeSecret } from "../access/accounts.ts";
import { LeavingFile } from "../access/leaving.ts";

/** A name that every version leaves with the server's own files. The same in scripts/server-setup.sh. */
export const FOR_NEWER = "access.json.for-a-newer-version";

/** Before the stores read. What is there already stays: then the other one is left where it is, and said. */
export function backFromOlder(config: string, now = Date.now()): string[] {
  const from = join(config, FOR_NEWER), back: string[] = [];
  if (!existsSync(from)) return back;
  // reports.json last: with it there and its files not yet, a file would seem lost.
  for (const f of ["safety.json", "reports", "reports.json", "leaving.json"]) {
    if (!existsSync(join(from, f))) continue;
    if (existsSync(join(config, f))) console.error(`Qixi: ${f} is there twice: the one from before an older version ran stays in ${from}`);
    else {
      if (f === "leaving.json") daysAgain(from, now);
      renameSync(join(from, f), join(config, f));
      back.push(f);
    }
  }
  if (!readdirSync(from).length) rmdirSync(from);
  return back;
}

/** The older version told nobody that their account goes, and had no way to keep it: who still waited has all their days again. Before the file is back. */
function daysAgain(from: string, now: number): void {
  let all: ReturnType<LeavingFile["read"]>;
  try {
    all = new LeavingFile(from).read();
  } catch {
    return; // one that can't be read deletes nobody, and says so where it is read
  }
  const date = (ms: number) => new Date(ms).toISOString();
  writeSecret(join(from, "leaving.json"), { schemaVersion: 1, leaving: all.map(({ wait, ...l }) => (l.gone ? { ...l, ...(wait ? { wait } : {}) } : { ...l, until: date(now + LEAVE_DAYS * 86_400_000), seen: date(now) })) });
}
