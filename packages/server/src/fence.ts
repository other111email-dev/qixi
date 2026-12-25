/**
 * What a program in bubblewrap sees (Qixi Q0065): an empty machine, the system's own programs and libraries, and what
 * the caller names. Everything else isn't there: the home folder, Qixi's settings with their keys, a server's backups,
 * `/run` with its sockets, other disks. So it doesn't matter by which other name a folder can be reached (a server's
 * folders on a second disk are bind mounts, and lie under that disk's own path too).
 *
 * For an editor's Python (python/native.ts) and a simulation with Verilog (sim/verilog.ts). Compiling Verilog and
 * building firmware have narrower ones of their own (sim/verilog.ts `compileBox`, code/tool-run.ts).
 */
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join } from "node:path";
import { isInside } from "@zhinu/kb-host";
import { backupFolder } from "./backups/folder.ts";

/** Programs, libraries, and the few files of /etc they look at: which library stands for another, fonts, the time zone. */
const SYSTEM = ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/ld.so.cache", "/etc/alternatives", "/etc/fonts", "/etc/localtime", "/nix/store"];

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

/** Folders with secrets, for the one case that somebody keeps them inside a folder that is shown. */
function secrets(): string[] {
  return [process.env["ZHINU_CONFIG_DIR"] ?? join(homedir(), ".config", "zhinu"), backupFolder()].map((p) => p && real(p)).filter((p): p is string => !!p);
}

/** bubblewrap's arguments up to the command. `reads`: shown, read only, those that exist and are absolute paths; `writes`: the one folder it may write. */
export function fenceArgs(o: { reads: string[]; writes?: string; chdir: string }): string[] {
  const args = SYSTEM.filter(existsSync).flatMap((p) => ["--ro-bind", p, p]);
  args.push("--dev", "/dev", "--proc", "/proc", "--tmpfs", "/tmp", "--tmpfs", "/var/tmp", "--dir", "/run");
  const shown = SYSTEM.map(real).filter((p): p is string => !!p), home = real(homedir());
  const seen = (p: string) => shown.some((s) => s === p || isInside(p, s));
  // Folders before what is in them; first where things really are, then the other names they are asked for by.
  const asked = [...new Set(o.reads)].filter((p) => isAbsolute(p)).map((name) => ({ name, at: real(name) })).filter((x): x is { name: string; at: string } => !!x.at && x.at !== "/" && !(home && (x.at === home || isInside(home, x.at))));
  for (const { at } of [...asked].sort((a, b) => a.at.length - b.at.length)) if (!seen(at)) { args.push("--ro-bind", at, at); shown.push(at); }
  for (const s of secrets()) if (shown.some((p) => isInside(s, p)) && !shown.some((p) => p === s || isInside(p, s))) args.push("--tmpfs", s);
  for (const { name, at } of asked.sort((a, b) => a.name.length - b.name.length)) if (!seen(name)) { args.push("--ro-bind", at, name); shown.push(name); }
  if (o.writes) args.push("--bind", o.writes, o.writes);
  args.push("--remount-ro", "/", "--unshare-all", "--die-with-parent", "--new-session", "--chdir", o.chdir);
  return args;
}
