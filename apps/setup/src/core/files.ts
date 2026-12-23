/**
 * Small file helpers for Setup (Qixi Q0049): atomic writes that keep the file's mode, backups before any change to a
 * file Setup doesn't own, and a runner that never goes through a shell (every command is a program and a list of
 * arguments, so nothing the person or a payload names is ever parsed as shell text).
 */
import { execFile, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative, resolve, sep } from "node:path";

export const sha256 = (s: string | Buffer) => createHash("sha256").update(s).digest("hex");

/** Is `child` strictly inside `parent` (host paths)? */
export function isInside(parent: string, child: string): boolean {
  const r = relative(resolve(parent), resolve(child));
  return r !== "" && r !== ".." && !r.startsWith(`..${sep}`) && !r.startsWith(sep) && !/^[A-Za-z]:/.test(r);
}

export function readText(path: string): string | undefined {
  try {
    return readFileSync(path, "utf8");
  } catch {
    return undefined;
  }
}

export function readJson<T>(path: string): T | undefined {
  const t = readText(path);
  if (t === undefined) return undefined;
  try {
    return JSON.parse(t) as T;
  } catch {
    return undefined;
  }
}

/** Write through a temporary file and rename, so a crash leaves the old file or the new one, never half of one. */
export function writeAtomic(target: string, text: string, mode?: number, opts: { followLink?: boolean } = {}): void {
  // followLink (another app's config): a linked file (a dotfiles folder's ~/.claude.json, say) is written where the
  // link points, so the link stays a link; renaming over it would have replaced it with a plain file (fixS). Setup's
  // own files (install.json, the menu entry) are never written through a link.
  let path = target;
  try {
    if (opts.followLink && lstatSync(target).isSymbolicLink()) path = realpathSync(target);
  } catch {
    /* not there yet, or a dangling link: written in place */
  }
  mkdirSync(dirname(path), { recursive: true });
  let keep = mode;
  if (keep === undefined && existsSync(path)) keep = statSync(path).mode & 0o777;
  const tmp = join(dirname(path), `.${basename(path)}.qixi-setup-${process.pid}-${Date.now()}.tmp`);
  writeFileSync(tmp, text, keep === undefined ? {} : { mode: keep });
  renameSync(tmp, path);
}

const stamp = (d: Date) => d.toISOString().replace(/[:.]/g, "-");

/** Copy `file` into `backupDir` (named by time and file name) before it is changed; returns the backup's path. */
export function backupFile(file: string, backupDir: string, now = new Date()): string | undefined {
  if (!existsSync(file)) return undefined;
  mkdirSync(backupDir, { recursive: true });
  const to = join(backupDir, `${stamp(now)}-${basename(file)}`);
  copyFileSync(file, to);
  return to;
}

export interface RunResult {
  code: number | null;
  stdout: string;
  stderr: string;
}

/** Runs one program with its arguments: never a shell. Tests pass a fake that records the calls. */
export type Runner = (cmd: string, args: string[], opts?: { env?: Record<string, string | undefined>; timeoutMs?: number; onOutput?: (chunk: string) => void }) => Promise<RunResult>;

export const realRunner: Runner = (cmd, args, opts = {}) =>
  new Promise((resolve) => {
    if (!opts.onOutput) {
      execFile(cmd, args, { env: opts.env ? { ...process.env, ...opts.env } : process.env, timeout: opts.timeoutMs ?? 60_000, windowsHide: true, maxBuffer: 8 << 20 }, (err, stdout, stderr) => {
        const code = err ? (typeof (err as { code?: unknown }).code === "number" ? (err as { code: number }).code : -1) : 0;
        resolve({ code, stdout: String(stdout), stderr: String(stderr || (err && code === -1 ? err.message : "")) });
      });
      return;
    }
    const p = spawn(cmd, args, { env: opts.env ? { ...process.env, ...opts.env } : process.env, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    const t = setTimeout(() => p.kill(), opts.timeoutMs ?? 30 * 60_000);
    p.stdout.on("data", (d: Buffer) => {
      stdout = (stdout + d).slice(-20_000);
      opts.onOutput?.(String(d));
    });
    p.stderr.on("data", (d: Buffer) => {
      stderr = (stderr + d).slice(-20_000);
      opts.onOutput?.(String(d));
    });
    p.on("error", (e) => {
      clearTimeout(t);
      resolve({ code: -1, stdout, stderr: stderr + e.message });
    });
    p.on("exit", (code) => {
      clearTimeout(t);
      resolve({ code, stdout, stderr });
    });
  });

/** How a command is shown to the person before it runs: each argument quoted only where it needs it. */
export function showCommand(cmd: string, args: string[]): string {
  const q = (a: string) => (/^[\w@%+=:,./\\-]+$/.test(a) ? a : `"${a.replace(/(["\\$`])/g, "\\$1")}"`);
  return [cmd, ...args].map(q).join(" ");
}
