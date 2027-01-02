/**
 * The server's settings folder has what the front alone reads (Q0144): who may sign in and with what, and which knowledge bases there are. Until
 * there were several, the shared one's settings (AI keys, preferences, rooms) lay among them. They get a folder of their own, `kbs/shared`, like
 * every other one's, before the front starts its process.
 *
 * Only ever out of the front's folder. The way back (scripts/server-setup.sh, `one_folder`, for a version that knows one folder only) leaves out
 * every name in FRONT_FILES: a process writes in its own folder, and a list of people that it made up there must not become the server's.
 */
import { existsSync, mkdirSync, readdirSync, renameSync } from "node:fs";
import { join } from "node:path";
import { SHARED } from "./kbs.ts";

/** What stays with the front. A new file of the front's goes here and in scripts/server-setup.sh (a test compares them). */
export const FRONT_FILES = ["access.json", "access-ids.json", "leaving.json", "accounts.json", "account-pictures", "asks.json", "notices.json", "sign-in-with.json", "knowledge-bases.json", "started.json", "own-keys-left", "carrying", "discord", "safety.json", "reports.json", "reports", "kbs"] as const;
/** Half-written ones and locks: `access.json.lock`, `accounts.json.1234.tmp`, `started.json.new`. */
const isFronts = (name: string) => FRONT_FILES.some((f) => name === f || name.startsWith(`${f}.`));

/** Moves what is the shared one's. Cut off in the middle, the next start does the rest. Answers what it moved. */
export function sharedSettingsApart(config: string, now = new Date()): string[] {
  const to = join(config, "kbs", SHARED), moved: string[] = [];
  mkdirSync(to, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(config)) {
    if (isFronts(name)) continue;
    // Both: an older version ran here since, and what it used is the newer one. The other stays beside it.
    if (existsSync(join(to, name))) renameSync(join(to, name), join(to, `${name}.before-${now.toISOString().replace(/\D/g, "").slice(0, 14)}`));
    renameSync(join(config, name), join(to, name));
    moved.push(name);
  }
  return moved;
}
