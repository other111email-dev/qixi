/**
 * What a program in bubblewrap sees (Qixi Q0065): an empty machine, the system's own programs and libraries, and what
 * the caller names. Everything else isn't there: the home folder, Qixi's settings with their keys, a server's backups,
 * `/run` with its sockets, other disks. So it doesn't matter by which other name a folder can be reached (a server's
 * folders on a second disk are bind mounts, and lie under that disk's own path too).
 *
 * For an editor's Python (python/native.ts) and every ngspice run (sim/box.ts, Q0095). Compiling Verilog and building
 * firmware have narrower ones of their own (sim/verilog.ts `compileBox`, code/tool-run.ts).
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isInside } from "@zhinu/kb-host";
import { KB_ID_ENV } from "./several.ts";
import { backupFolder } from "./backups/folder.ts";

/** Programs, libraries, and the few files of /etc they look at: which library stands for another, fonts, the time zone. */
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/ld.so.cache", "/etc/alternatives", "/etc/fonts", "/etc/localtime", "/nix/store"];

/** Bubblewrap where the system has it, by its full path: never one that a changed PATH names. */
export const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap", "/run/current-system/sw/bin/bwrap"].find((p) => existsSync(p));

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};

/** The folder a program brings its libraries in: `bin`'s parent, else its own. */
export function programFolder(program: string): string {
  const dir = dirname(real(program) ?? program);
  return basename(dir) === "bin" ? dirname(dir) : dir;
}

/** Folders with secrets (of a server with several knowledge bases also its sign-in's, which isn't this process's own), for the one case that somebody keeps them inside a folder that is shown. */
export function secrets(): string[] {
  const own = process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu");
  // `<settings>/kbs/<id>` is this process's own and the server's are around it (apps/qixi/src/front/kbs.ts). With a Linux user for each (Q0144) it is
  // `settings/<id>`: around it are the others', and around those the knowledge bases themselves.
  const around = !process.env[KB_ID_ENV] ? undefined : basename(dirname(own)) === "kbs" ? dirname(dirname(own)) : dirname(own);
  return [own, around, backupFolder()].map((p) => p && real(p)).filter((p): p is string => !!p);
}

export interface Fence {
  /** Shown, read only: those that exist and are absolute paths. */
  reads: string[];
  /** The one folder it may write; `from`: what is really there (a folder of the box's own), under the names in `at`. */
  writes?: string | { from: string; at: string[] };
  chdir: string;
  /**
   * For a program that runs somebody's own commands (ngspice, Q0095): nothing in it is kept in memory, where no limit
   * would count it. Its temporary files go in this folder, /dev has only null, zero and the random numbers, and what it
   * makes under / is refused.
   */
  tmp?: string;
  /** The list of accounts it sees (/etc/passwd), made up: ngspice's library looks for its user's home there and crashes without. */
  accounts?: string;
}

/** Looked up once: a sweep starts hundreds. */
let system: { name: string; at: string | undefined }[] | undefined;

/** bubblewrap's arguments up to the command. */
export function fenceArgs(o: Fence): string[] {
  system ??= SYSTEM.filter(existsSync).map((name) => ({ name, at: real(name) }));
  const args = system.flatMap(({ name }) => ["--ro-bind", name, name]);
  if (o.tmp) args.push("--dir", "/dev", ...["null", "zero", "random", "urandom"].flatMap((d) => ["--dev-bind", `/dev/${d}`, `/dev/${d}`]), "--bind", o.tmp, "/tmp", "--symlink", "../tmp", "/var/tmp");
  else args.push("--dev", "/dev", "--tmpfs", "/tmp", "--tmpfs", "/var/tmp");
  // No /proc: it names the computer's folders, and inside a systemd service the kernel may refuse a new one (seen on
  // Ubuntu 24.04: "Can't mount proc on /newroot/proc"), so nothing here may need it. Only how much memory is free:
  // ngspice looks for that many times a run, and says so in its log when it can't.
  if (real("/proc/meminfo")) args.push("--dir", "/proc", "--ro-bind", "/proc/meminfo", "/proc/meminfo");
  if (o.accounts) args.push("--ro-bind", o.accounts, "/etc/passwd");
  args.push("--dir", "/run");
  const shown = system.map((x) => x.at).filter((p): p is string => !!p), home = real(homedir());
  const seen = (p: string) => shown.some((s) => s === p || isInside(p, s));
  // Folders before what is in them; first where things really are, then the other names they are asked for by.
  const asked = [...new Set(o.reads)].filter((p) => isAbsolute(p)).map((name) => ({ name, at: real(name) })).filter((x): x is { name: string; at: string } => !!x.at && x.at !== "/" && !(home && (x.at === home || isInside(home, x.at))));
  for (const { at } of [...asked].sort((a, b) => a.at.length - b.at.length)) if (!seen(at)) { args.push("--ro-bind", at, at); shown.push(at); }
  for (const s of secrets()) if (shown.some((p) => isInside(s, p)) && !shown.some((p) => p === s || isInside(p, s))) args.push("--tmpfs", s);
  for (const { name, at } of asked.sort((a, b) => a.name.length - b.name.length)) if (!seen(name)) { args.push("--ro-bind", at, name); shown.push(name); }
  if (typeof o.writes === "string") args.push("--bind", o.writes, o.writes);
  else if (o.writes) for (const at of new Set(o.writes.at)) args.push("--bind", o.writes.from, at);
  args.push("--remount-ro", "/", "--unshare-all", "--die-with-parent", "--new-session", "--chdir", o.chdir);
  return args;
}
