/**
 * The server's backups as Qixi sees them (Qixi Q0065). scripts/server-setup.sh makes, checks and deletes them, as root;
 * Qixi's own user may read them and change nothing. All it can do besides is ask for a new one: it writes the time into
 * a file of its own home folder, which systemd watches (qixi-backup-asked.path). Root never reads that file.
 *
 * Beside each good backup is its checksum (`<name>.sha256`); `last.json` says how the last try went.
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { BackupFile, BackupKind, BackupsState } from "@zhinu/core";

/** Where scripts/server-setup.sh puts them. */
const SERVER_FOLDER = "/var/backups/qixi";
/** As server-setup.sh's OLD: a nightly backup missed twice. */
export const OLD_MS = 2 * 86_400_000;
/** As server-setup.sh's ASKED_EVERY: a choice, so that asking can't keep Qixi stopped. */
export const ASKED_EVERY_MS = 5 * 60_000;
/** Nothing came of asking within this: the server isn't listening. A choice, longer than any copy we have seen. */
export const ASKED_GIVE_UP_MS = 30 * 60_000;

const KINDS: Record<string, BackupKind> = { nightly: "nightly", asked: "asked", qixi: "hand", before: "update" };
const NAME = /^(nightly|asked|qixi|before)-\d{8}-\d{6}[\w-]*\.tar\.gz(\.damaged)?$/;

/** The folder of this Qixi's backups: a server's (Q0059), or the one $QIXI_BACKUPS names. None: it makes no backups. */
export function backupFolder(env: NodeJS.ProcessEnv = process.env): string | undefined {
  return env["QIXI_BACKUPS"] || (env["QIXI_SERVER"] === "1" ? SERVER_FOLDER : undefined);
}
/** Whether this Qixi has backups to show, for `access.me`: a server's, where people sign in. */
export const hasBackups = (signIn: boolean): boolean => signIn && !!backupFolder();
export const askFile = () => join(homedir(), "ask-backup");

const NOT_READY = "Qixi can't look at this server's backups yet. On the server, once: sudo qixi-server backup";

interface Last {
  schemaVersion: 1;
  at: string;
  kind: string;
  ok: boolean;
  why?: string;
}

function last(dir: string): BackupsState["last"] {
  try {
    const l = JSON.parse(readFileSync(join(dir, "last.json"), "utf8")) as Last;
    if (l.schemaVersion !== 1 || Number.isNaN(Date.parse(l.at))) return undefined;
    return { at: l.at, kind: KINDS[l.kind] ?? "hand", ok: l.ok === true, ...(l.why ? { why: String(l.why) } : {}) };
  } catch {
    return undefined;
  }
}

/** When someone asked and nothing has come of it yet. */
function asked(l: BackupsState["last"], now: number): string | undefined {
  try {
    const at = statSync(askFile()).mtimeMs;
    // last.json is written in whole seconds.
    // A time still to come was written while the clock was wrong.
    return now - at < ASKED_GIVE_UP_MS && now - at > -60_000 && !(l && Date.parse(l.at) + 1000 > at) ? new Date(at).toISOString() : undefined;
  } catch {
    return undefined;
  }
}

/** What its checksum file says, when it is a checksum: an empty or cut one says nothing about the backup. */
function checksum(dir: string, name: string): string | undefined {
  try {
    return /^([0-9a-f]{64}) {2}[^\n]+\n$/.exec(readFileSync(join(dir, `${name}.sha256`), "utf8"))?.[1];
  } catch {
    return undefined;
  }
}

export function backupsState(dir: string, now = Date.now()): BackupsState {
  let names: string[];
  try {
    names = readdirSync(dir);
  } catch {
    return { problem: NOT_READY, backups: [], old: true };
  }
  const backups: BackupFile[] = [];
  let unfinished: BackupsState["unfinished"];
  for (const name of names) {
    if (/\.tar\.gz\.part$/.test(name)) {
      const s = statSync(join(dir, name), { throwIfNoEntry: false });
      // A younger one is most likely being made or checked.
      if (s && now - s.mtimeMs > ASKED_GIVE_UP_MS) unfinished = { at: s.mtime.toISOString(), bytes: s.size + (unfinished?.bytes ?? 0) };
    }
    const m = NAME.exec(name);
    if (!m) continue;
    try {
      const s = statSync(join(dir, name));
      if (s.isFile()) backups.push({ name, kind: KINDS[m[1]!]!, at: s.mtime.toISOString(), bytes: s.size, state: m[2] ? "damaged" : checksum(dir, name) ? "checked" : "unchecked" });
    } catch {
      // Deleted since the folder was read.
    }
  }
  backups.sort((a, b) => b.at.localeCompare(a.at));
  const l = last(dir), good = backups.find((b) => b.state === "checked")?.at, waiting = asked(l, now);
  return { backups, ...(l ? { last: l } : {}), ...(good ? { lastGood: good } : {}), old: !good || now - Date.parse(good) > OLD_MS, ...(unfinished ? { unfinished } : {}), ...(waiting ? { asked: waiting } : {}) };
}

/** A backup that may be downloaded, by the name `backups.list` gave: its path, and its checksum when it was checked. */
export function backupFile(dir: string, name: string): { path: string; at: string; sha256?: string } {
  const b = backupsState(dir).backups.find((x) => x.name === name);
  if (!b) throw new Error("That backup isn't there any more");
  if (b.state === "damaged") throw new Error("That backup is damaged: take another one");
  const path = join(dir, name);
  if (b.state === "unchecked") return { path, at: b.at };
  const sha256 = checksum(dir, name);
  if (!sha256) throw new Error("That backup's checksum can't be read: take another one");
  return { path, at: b.at, sha256 };
}

/** Ask the server for one now. Throws, in words, when one is on its way or was just made. */
export function askForBackup(dir: string, now = Date.now()): void {
  const s = backupsState(dir, now);
  if (s.problem) throw new Error(s.problem);
  if (s.asked) throw new Error("A backup is being made already");
  // Root's own mark of the last time (server-setup.sh, too_soon), which it goes by.
  const since = now - Math.floor(statSync(join(dir, ".asked"), { throwIfNoEntry: false })?.mtimeMs ?? 0);
  if (since >= 0 && since < ASKED_EVERY_MS)
    throw new Error("One was asked for less than five minutes ago. Qixi stops for each, so wait a little before the next");
  writeFileSync(askFile(), `${new Date(now).toISOString()}\n`, { mode: 0o600 });
}
