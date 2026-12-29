/**
 * Gmsh and CalculiX as separate programs (Niulang 0251; both GPL, so found on this computer, never linked or shipped):
 * where they are, and running one with a time limit, a memory limit and a stop that ends all of it.
 *
 * Found in this order: `NIULANG_GMSH` / `NIULANG_CCX`, the PATH, a normally installed FreeCAD's own folder, FreeCAD's
 * Flatpak. The Flatpak sees the home folder but not /tmp (tried 2026-12-23, FreeCAD 26.3.0), so work folders are under
 * the home folder's cache; each run is given only its own work folder, no network and no screen.
 */
import { execFile, spawn } from "node:child_process";
import { accessSync, constants, existsSync, readdirSync } from "node:fs";
import { availableParallelism, freemem, homedir } from "node:os";
import { delimiter, join } from "node:path";

export type Program = "gmsh" | "ccx";
export interface Found { program: Program; how: "set" | "path" | "freecad" | "flatpak"; cmd: string }
export type Programs = { gmsh?: Found; ccx?: Found };

export const FLATPAK_ID = "org.freecad.FreeCAD";
const WIN = process.platform === "win32";

const runs = (p: string) => {
  try {
    accessSync(p, WIN ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
/** CalculiX is packaged as `ccx`, or with its version (`ccx_2.21`). */
const isName = (file: string, p: Program) => (p === "gmsh" ? /^gmsh(\.exe)?$/i : /^ccx(_\d+\.\d+)?(\.exe)?$/i).test(file);
function inFolder(dir: string, p: Program): string | undefined {
  if (!dir) return undefined;
  try {
    return readdirSync(dir).filter((f) => isName(f, p)).sort().map((f) => join(dir, f)).find(runs);
  } catch {
    return undefined;
  }
}
/** Where a FreeCAD installed the usual way keeps the programs it brings. */
function freecadFolders(): string[] {
  if (WIN) return [process.env["ProgramFiles"], process.env["LOCALAPPDATA"] && join(process.env["LOCALAPPDATA"], "Programs")].flatMap((base) => {
    try {
      return base ? readdirSync(base).filter((d) => /^FreeCAD/i.test(d)).sort().reverse().map((d) => join(base, d, "bin")) : [];
    } catch {
      return [];
    }
  });
  if (process.platform === "darwin") return ["/Applications", join(homedir(), "Applications")].map((a) => join(a, "FreeCAD.app/Contents/Resources/bin"));
  return ["/usr/lib/freecad/bin", "/opt/freecad/bin", "/opt/freecad/usr/bin"];
}
const flatpakThere = () => new Promise<boolean>((ok) => {
  if (process.platform !== "linux") return ok(false);
  execFile("flatpak", ["info", FLATPAK_ID], { timeout: 10_000 }, (e) => ok(!e));
});

let kept: { at: number; key: string; found: Promise<Programs> } | undefined;
/** The two programs, looked for again after a minute (a person may have just installed them). */
export function findPrograms(): Promise<Programs> {
  const env = process.env;
  const key = JSON.stringify([env["NIULANG_GMSH"] ?? null, env["NIULANG_CCX"] ?? null, env["PATH"], env["NIULANG_NO_FLATPAK"]]); // null: not set, unlike set to nothing
  if (kept && kept.key === key && Date.now() - kept.at < 60_000) return kept.found;
  const found = (async () => {
    const out: Programs = {};
    for (const p of ["gmsh", "ccx"] as const) {
      const own = env[p === "gmsh" ? "NIULANG_GMSH" : "NIULANG_CCX"];
      if (own !== undefined) {
        // Set to something that isn't there (or to nothing): not there, rather than quietly another one.
        if (own && existsSync(own)) out[p] = { program: p, how: "set", cmd: own };
        continue;
      }
      const path = (env["PATH"] ?? "").split(delimiter).map((d) => inFolder(d, p)).find(Boolean);
      const fc = path ? undefined : freecadFolders().map((d) => inFolder(d, p)).find(Boolean);
      if (path) out[p] = { program: p, how: "path", cmd: path };
      else if (fc) out[p] = { program: p, how: "freecad", cmd: fc };
      else if (env["NIULANG_NO_FLATPAK"] !== "1" && (await flatpakThere())) out[p] = { program: p, how: "flatpak", cmd: "flatpak" };
    }
    return out;
  })();
  kept = { at: Date.now(), key, found };
  return found;
}

/** What to do without them, in words; undefined when both are there. */
export function missingWords(f: Programs): string | undefined {
  const no = [...(f.gmsh ? [] : ["Gmsh"]), ...(f.ccx ? [] : ["CalculiX"])];
  if (!no.length) return undefined;
  const get = process.platform === "linux" ? "install FreeCAD (its Flatpak org.freecad.FreeCAD brings both), or your system's packages gmsh and calculix-ccx" : "install FreeCAD, which brings both (freecad.org/downloads)";
  return `A simulation of a part needs two free programs, Gmsh (the mesh) and CalculiX (the solution). ${no.join(" and ")} ${no.length > 1 ? "aren't" : "isn't"} on this computer: ${get}. Everything else in Niulang works without them.`;
}

export interface RunLimits {
  ms: number;
  /** Bytes of address space each process may take (Linux). */
  memory: number;
  /** Ended when the whole computer has less than this left, bytes: something else needs it now. */
  leave?: number;
}
export class Stopped extends Error {
  constructor() { super("stopped"); }
}
export class TookTooLong extends Error {}
/** The rest of the computer ran short while it ran. */
export class ShortOfMemory extends Error {}

export const threads = () => Math.max(1, Math.floor(availableParallelism() / 2));
/** The most of a program's own words kept (its end, where the error is). */
const SAID = 64 * 1024;

/** Runs one program in `dir`; `stop` ends it and everything it started, and so does the time limit. Gives what it said and its exit code. */
export function runProgram(f: Found, args: string[], dir: string, limits: RunLimits, stop: AbortSignal, onText?: (t: string) => void): Promise<{ code: number | null; said: string }> {
  return new Promise((resolve, reject) => {
    if (stop.aborted) return reject(new Stopped());
    const env = { OMP_NUM_THREADS: String(threads()), CCX_NPROC_STIFFNESS: String(threads()) };
    const [cmd, all] = f.how === "flatpak"
      ? ["flatpak", ["run", "--die-with-parent", "--unshare=network", "--nosocket=x11", "--nofilesystem=host", `--filesystem=${dir}`, `--cwd=${dir}`, ...Object.entries(env).map(([k, v]) => `--env=${k}=${v}`), `--command=${f.program}`, FLATPAK_ID, ...args]]
      : [f.cmd, args];
    // The memory limit is the shell's own (`ulimit -v`, kilobytes), then the shell becomes the program. The numbers and
    // paths are arguments, never part of the script. macOS has no such limit, Windows neither: there the mesh's size is the bound.
    const [file, argv] = process.platform === "linux" ? ["/bin/sh", ["-c", 'ulimit -c 0; ulimit -v "$1" || exit 126; shift; exec "$@"', "sh", String(Math.floor(limits.memory / 1024)), cmd, ...all]] : [cmd, all];
    const child = spawn(file, argv, { cwd: dir, env: { ...process.env, ...env }, stdio: ["ignore", "pipe", "pipe"], detached: !WIN, windowsHide: true });
    let said = "", over = false, short = false;
    const kill = () => {
      if (child.pid === undefined || child.exitCode !== null) return;
      if (WIN) return void execFile("taskkill", ["/pid", String(child.pid), "/t", "/f"], () => undefined);
      try {
        process.kill(-child.pid, "SIGKILL"); // its whole group: the Flatpak's sandbox and what runs in it
      } catch {
        /* gone already */
      }
    };
    const timer = setTimeout(() => { over = true; kill(); }, limits.ms);
    // The limit above was right when it started; what other programs take since then only shows here.
    const watch = limits.leave ? setInterval(() => { if (freemem() < limits.leave!) { short = true; kill(); } }, 500) : undefined;
    // Not left running when this server ends.
    process.once("exit", kill);
    stop.addEventListener("abort", kill, { once: true });
    const end = (fn: () => void) => {
      clearTimeout(timer);
      clearInterval(watch);
      process.removeListener("exit", kill);
      stop.removeEventListener("abort", kill);
      fn();
    };
    for (const s of [child.stdout!, child.stderr!]) s.setEncoding("utf8").on("data", (t: string) => {
      said = (said + t).slice(-SAID);
      onText?.(t);
    });
    child.on("error", (e) => end(() => reject(new Error(`${f.program} didn't start: ${e.message}`))));
    child.on("close", (code) => end(() => {
      if (stop.aborted) reject(new Stopped());
      else if (short) reject(new ShortOfMemory("the computer ran short of memory, so it was stopped"));
      else if (over) reject(new TookTooLong(`${f.program === "gmsh" ? "making the mesh" : "solving"} took over ${Math.round(limits.ms / 60_000)} min and was stopped`));
      else resolve({ code, said });
    }));
  });
}
