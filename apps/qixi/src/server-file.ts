/**
 * The running Qixi's port file (Q0051): `server.json` in Qixi's config folder ($ZHINU_CONFIG_DIR, else
 * ~/.config/zhinu, the folder that also holds kb.json and features.json). The installed Qixi writes it once its
 * server listens and removes it on quit, so an AI app's bridge (batch 40 c2) and a browser tab find Qixi when
 * 5173 was taken and it listens elsewhere.
 *
 *   { "serverFileVersion": 2, "port": 5173, "pid": 12345, "workspace": "/home/x/Documents/Qixi", "startedAt": "2026-12-18T01:02:03.000Z", "token": "…" }
 *
 * Version 2 (Q0058) adds `token`, when sign-in is on: what a program of this account (the AI app's bridge) shows the
 * server instead of a person's cookie. New at every start, and the file is 0600, so another account can't read it.
 * A version 1 file (an older Qixi, or sign-in off) has none and reads as before.
 *
 * A file whose process is gone (a crash) is stale: readers check `pid` (`isAlive`) and ignore it.
 */
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export const SERVER_FILE_VERSION = 2;

export interface ServerFile {
  serverFileVersion: number;
  port: number;
  pid: number;
  workspace: string;
  startedAt: string;
  /** For programs of this account, when sign-in is on (Q0058). */
  token?: string;
}

export const qixiConfigDir = (): string => process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu");
export const serverFilePath = (configDir = qixiConfigDir()): string => join(configDir, "server.json");

/** Write it (atomically: a reader never sees half a file). */
export function writeServerFile(info: Omit<ServerFile, "serverFileVersion" | "startedAt"> & { startedAt?: string }, configDir = qixiConfigDir()): ServerFile {
  const f: ServerFile = { serverFileVersion: SERVER_FILE_VERSION, port: info.port, pid: info.pid, workspace: info.workspace, startedAt: info.startedAt ?? new Date().toISOString(), ...(info.token ? { token: info.token } : {}) };
  mkdirSync(configDir, { recursive: true });
  const path = serverFilePath(configDir);
  const tmp = `${path}.${process.pid}.tmp`;
  // A new file, never through whatever is at the temporary name (a leftover, or a link planted there): `wx` (review rq).
  rmSync(tmp, { force: true });
  writeFileSync(tmp, JSON.stringify(f, null, 2) + "\n", { mode: 0o600, flag: "wx" });
  renameOver(tmp, path);
  return f;
}

/**
 * Rename over an existing file. On Windows that fails with EPERM / EBUSY / EACCES while another program has the old
 * file open for a moment (a reader, a virus scanner): a few tries over about a second, then the error (batch 40 q4).
 */
export function renameOver(from: string, to: string, tries = 10, rename: (a: string, b: string) => void = renameSync): void {
  for (let n = 1; ; n++) {
    try {
      rename(from, to);
      return;
    } catch (e) {
      const code = (e as NodeJS.ErrnoException).code;
      if (n >= tries || !(code === "EPERM" || code === "EBUSY" || code === "EACCES")) {
        rmSync(from, { force: true });
        throw e;
      }
      // A short pause without timers (this runs synchronously, also in Electron's main process).
      for (const until = Date.now() + 100; Date.now() < until; );
    }
  }
}

/** The file as written, or undefined (missing, unreadable, or not a port file). Doesn't check the process. */
export function readServerFile(configDir = qixiConfigDir()): ServerFile | undefined {
  try {
    const f = JSON.parse(readFileSync(serverFilePath(configDir), "utf8")) as Partial<ServerFile>;
    if (typeof f.port !== "number" || !Number.isInteger(f.port) || f.port <= 0 || f.port > 65535 || typeof f.pid !== "number") return undefined;
    return { serverFileVersion: f.serverFileVersion ?? 1, port: f.port, pid: f.pid, workspace: String(f.workspace ?? ""), startedAt: String(f.startedAt ?? ""), ...(typeof f.token === "string" ? { token: f.token } : {}) };
  } catch {
    return undefined;
  }
}

/** Whether a process with this id is running (signal 0 checks without sending anything). */
export function isAlive(pid: number): boolean {
  // A process we may not signal (EPERM) is another user's: a reused pid, not this person's Qixi (batch 40 review rq).
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

/** Remove it on quit, only when it is this process's own (a second Qixi's file is left alone). */
export function removeServerFile(pid = process.pid, configDir = qixiConfigDir()): boolean {
  const f = readServerFile(configDir);
  if (!f || f.pid !== pid) return false;
  rmSync(serverFilePath(configDir), { force: true });
  return true;
}
