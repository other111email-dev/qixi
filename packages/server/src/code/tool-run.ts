/**
 * Running the compiler's programs on someone else's source (D0528, after the security review of 2026-12-24):
 *  - on Linux with bubblewrap they see the system's libraries, the toolchain and the build's own folder, nothing else: no
 *    home, no /proc, no network. Elsewhere the checks in build.ts stand alone;
 *  - limits on memory, processor time and the size of a file (POSIX `ulimit`; macOS has none on memory);
 *  - each in a process group of its own, killed whole when its time is up or it prints too much. gcc is a driver: its
 *    compiler proper went on when only the driver was killed.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Limits, chosen with room to spare: the example's largest step (linking) runs in well under half of them. */
const MEMORY_KB = 1024 * 1024;
const CPU_S = 60;
const FILE_KB = 64 * 1024;
const OUTPUT_MAX = 4 << 20;

export interface Ran { code: number; out: string; err: string; stopped: boolean }
export interface Tools {
  /** The folder it works in, the only one it can write. */
  cwd: string;
  /** Folders and files it may read besides the system's own. */
  reads: string[];
  /** `performance.now()` by which everything must be over, and the most one program may take (ms). */
  deadline: number;
  stepMs: number;
  /** Without the fence, for the tests of what stands behind it. */
  fence?: boolean;
}

/** Bubblewrap where the system has it, by its full path: never one that a changed PATH names. */
const BWRAP = ["/usr/bin/bwrap", "/bin/bwrap", "/usr/local/bin/bwrap", "/run/current-system/sw/bin/bwrap"].find((p) => existsSync(p));
const system = () => ["/usr", "/bin", "/sbin", "/lib", "/lib32", "/lib64", "/etc/ld.so.cache", "/nix/store"].filter(existsSync).flatMap((p) => ["--ro-bind", p, p]);
let works: boolean | undefined;
/** Whether the fence works here: tried once, since a service or a container may not be allowed one. */
export function fenced(): boolean {
  const said = process.env["ZHINU_PYTHON_CONTAIN"]; // tests: pretend a computer can't (python/native.ts)
  if (process.platform !== "linux" || !BWRAP || (said && said !== "bubblewrap")) return false;
  return (works ??= spawnSync(BWRAP, ["--tmpfs", "/tmp", ...system(), "--unshare-all", "--die-with-parent", "--new-session", "/bin/sh", "-c", "exit 0"], { timeout: 5000, stdio: "ignore" }).status === 0);
}

function command(file: string, args: string[], o: Tools): [string, string[]] {
  if (process.platform === "win32") return [file, args];
  const limited = ["/bin/sh", "-c", `ulimit -c 0; ulimit -v ${MEMORY_KB} 2>/dev/null; ulimit -t ${CPU_S} && ulimit -f ${FILE_KB * 2} && exec "$@"`, "sh", file, ...args];
  if (o.fence === false || !fenced()) return [limited[0]!, limited.slice(1)];
  return [BWRAP!, ["--tmpfs", "/tmp", ...system(), ...o.reads.flatMap((p) => ["--ro-bind", p, p]), "--dir", "/dev", "--dev-bind", "/dev/null", "/dev/null", "--bind", o.cwd, o.cwd, "--unshare-all", "--die-with-parent", "--new-session", "--chdir", o.cwd, ...limited]];
}

export function runTool(file: string, args: string[], o: Tools): Promise<Ran> {
  const ms = Math.min(o.stepMs, o.deadline - performance.now());
  const late = `${basename(file)} was stopped: it took too long or printed too much`;
  if (ms <= 0) return Promise.resolve({ code: 1, out: "", err: late, stopped: true });
  const root = process.env["SystemRoot"];
  // A path for gcc's own helpers and a folder for its temporary files; nothing of the server's environment.
  const env: NodeJS.ProcessEnv = { PATH: process.platform === "win32" ? dirname(file) : `${dirname(file)}:/usr/bin:/bin`, TMPDIR: o.cwd, TEMP: o.cwd, TMP: o.cwd, LC_ALL: "C", ...(root ? { SystemRoot: root } : {}) };
  const [cmd, argv] = command(file, args, o);
  return new Promise((done) => {
    const out: Buffer[] = [], err: Buffer[] = [];
    let size = 0, stopped = false, over = false;
    const p = spawn(cmd, argv, { cwd: o.cwd, env, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
    const kill = () => {
      try {
        if (process.platform !== "win32" && p.pid) process.kill(-p.pid, "SIGKILL");
        else if (p.pid && root) spawn(join(root, "System32", "taskkill.exe"), ["/PID", String(p.pid), "/T", "/F"], { stdio: "ignore", windowsHide: true }).on("error", () => p.kill("SIGKILL"));
        else p.kill("SIGKILL");
      } catch {
        // gone already
      }
    };
    const stop = () => {
      stopped = true;
      kill();
    };
    const take = (to: Buffer[]) => (d: Buffer) => {
      if (stopped) return;
      if ((size += d.length) > OUTPUT_MAX) stop();
      else to.push(d);
    };
    p.stdout.on("data", take(out));
    p.stderr.on("data", take(err));
    const t = setTimeout(stop, ms);
    const end = (code: number, more = "") => {
      if (over) return;
      over = true;
      clearTimeout(t);
      const text = Buffer.concat(err).toString("utf8");
      done({ code, out: Buffer.concat(out).toString("utf8"), err: stopped ? `${text}\n${late}` : text || more, stopped });
    };
    p.once("error", (e) => end(1, e.message));
    // Whatever it left behind goes with it.
    p.once("exit", () => process.platform !== "win32" && kill());
    p.once("close", (code) => end(stopped ? 1 : (code ?? 1)));
  });
}
