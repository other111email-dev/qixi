/**
 * The person's own Python for computed traces (Zhinü D0503): find it, see
 * which libraries it has, and contain it.
 *
 * Containment, without asking, where the computer allows it (Ben, 2026-12-08:
 * "is it possible just make small sandbox for it to run stuff?"):
 * - Linux with bubblewrap: no network (every namespace unshared), the system
 *   read-only, the home folder, /tmp and /run/user hidden (only Python's own
 *   folders and this one are shown back, read-only).
 * - Linux without bubblewrap but with user namespaces: `unshare -rn` (no
 *   network); files are guarded by the worker's audit hook only, which a script
 *   can switch off, so agents' scripts don't run here (runner.ts `strong`).
 * - macOS: `sandbox-exec` (no network, no writes, the home folder unreadable
 *   except Python's folders).
 * - Otherwise (Windows): none; agents' scripts go to Pyodide unless the
 *   person allows it in Settings → Python.
 * In every case worker.py adds a memory cap and the audit hook.
 */
import { spawnSync } from "node:child_process";
import { existsSync, realpathSync, statSync } from "node:fs";
import { homedir, platform } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { privateFolders } from "../backups/folder.ts";

export const PYTHON_DIR = dirname(fileURLToPath(import.meta.url));

export type Containment = "bubblewrap" | "unshare" | "sandbox-exec" | "none";

export interface NativePython {
  path: string;
  version: string;
  numpy?: string;
  scipy?: string;
  /** Folders Python reads from (its prefix, its site-packages): shown back inside the sandbox. */
  dirs: string[];
}

const PROBE = String.raw`
import sys, json, importlib.util, os
v = {"version": sys.version.split()[0], "dirs": sorted({os.path.realpath(p) for p in [sys.prefix, sys.base_prefix, sys.exec_prefix, os.path.dirname(os.path.realpath(sys.executable))] + sys.path if p and os.path.isabs(p) and os.path.exists(p)})}
for m in ("numpy", "scipy"):
    if importlib.util.find_spec(m):
        try:
            from importlib.metadata import version
            v[m] = version(m)
        except Exception:
            v[m] = "?"
print(json.dumps(v))
`;

const onPath = (name: string): string | undefined => {
  for (const d of (process.env.PATH ?? "").split(delimiter)) {
    for (const ext of platform() === "win32" ? [".exe", ""] : [""]) {
      const p = join(d, name + ext);
      try {
        if (statSync(p).isFile()) return p;
      } catch {
        // not here
      }
    }
  }
  return undefined;
};

const probed = new Map<string, { at: number; py?: NativePython; why?: string }>();

/** What a Python is (version, numpy, scipy), or why it can't be used. Cached for a minute unless `fresh`. */
export function probePython(path: string, fresh = false): { py?: NativePython; why?: string } {
  const hit = probed.get(path);
  if (hit && !fresh && Date.now() - hit.at < 60_000) return hit;
  let out: { py?: NativePython; why?: string };
  const r = spawnSync(path, ["-I", "-c", PROBE], { encoding: "utf8", timeout: 15_000, env: { PATH: process.env.PATH ?? "" } });
  if (r.error || r.status !== 0) out = { why: `${path} didn't run: ${(r.error?.message ?? r.stderr ?? "").trim().split("\n").pop()}` };
  else {
    try {
      const v = JSON.parse(r.stdout.trim().split("\n").pop()!) as Omit<NativePython, "path">;
      const [maj, min] = v.version.split(".").map(Number);
      if ((maj ?? 0) < 3 || (maj === 3 && (min ?? 0) < 8)) out = { why: `${path} is Python ${v.version}; computed traces need 3.8 or newer` };
      else out = { py: { path, ...v } };
    } catch {
      out = { why: `${path} didn't answer like Python` };
    }
  }
  probed.set(path, { at: Date.now(), ...out });
  return out;
}

/** Qixi's own venv (python.install makes it), in Zhinü's config folder. */
export const venvDir = (configDir: string) => join(configDir, "python");
export const venvPython = (configDir: string) => join(venvDir(configDir), platform() === "win32" ? "Scripts/python.exe" : "bin/python");

/** The Python to use: the one set in Settings, else Qixi's venv, else python3 / python on the path. */
export function findPython(opts: { path?: string; configDir: string; fresh?: boolean }): { py?: NativePython; why?: string; candidates: string[] } {
  const candidates: string[] = [];
  if (opts.path) candidates.push(opts.path);
  else {
    const v = venvPython(opts.configDir);
    if (existsSync(v)) candidates.push(v);
    for (const n of ["python3", "python"]) {
      const p = onPath(n);
      if (p && !candidates.includes(p)) candidates.push(p);
    }
  }
  let why = candidates.length ? undefined : "No Python found (python3 isn't on the path)";
  for (const c of candidates) {
    const r = probePython(c, opts.fresh);
    if (r.py) return { py: r.py, candidates };
    why ??= r.why;
  }
  return { why, candidates };
}

let containment: Containment | undefined;

/** How this computer can contain a script (checked once, by running a trivial command each way). */
export function detectContainment(fresh = false): Containment {
  if (containment && !fresh) return containment;
  const ok = (cmd: string, args: string[]) => {
    const r = spawnSync(cmd, args, { timeout: 5000, stdio: "ignore" });
    return !r.error && r.status === 0;
  };
  const forced = process.env.ZHINU_PYTHON_CONTAIN as Containment | undefined; // tests: pretend a computer can't
  if (forced && ["bubblewrap", "unshare", "sandbox-exec", "none"].includes(forced)) return (containment = forced);
  if (platform() === "linux") {
    if (onPath("bwrap") && ok("bwrap", ["--ro-bind", "/", "/", "--unshare-all", "--die-with-parent", "--dev", "/dev", "true"])) return (containment = "bubblewrap");
    if (onPath("unshare") && ok("unshare", ["-rn", "true"])) return (containment = "unshare");
  }
  if (platform() === "darwin" && existsSync("/usr/bin/sandbox-exec") && ok("/usr/bin/sandbox-exec", ["-p", "(version 1)(allow default)", "/usr/bin/true"])) return (containment = "sandbox-exec");
  return (containment = "none");
}

const real = (p: string) => {
  try {
    return realpathSync(p);
  } catch {
    return undefined;
  }
};

/**
 * The command that runs `argv` (a program and its arguments) contained.
 * `show`: folders to show back read-only (Python's own, this folder, Node's
 * for Pyodide); `how`: the containment to use.
 */
export function containedCommand(argv: string[], show: string[], how: Containment): { cmd: string; args: string[] } {
  const shown = [...new Set(show.map(real).filter((p): p is string => !!p))];
  if (how === "bubblewrap") {
    // /run and /var/run too (D0503 review fix 5): docker.sock, the system D-Bus and snapd's socket live there.
    const hide = [homedir(), "/tmp", "/var/tmp", "/run", "/var/run", "/media", "/mnt"].map(real).filter((p): p is string => !!p && p !== "/");
    // On a server Qixi's settings and its backups are outside the home folder (Q0065).
    hide.push(...privateFolders(hide));
    const args = ["--ro-bind", "/", "/", "--dev", "/dev", "--proc", "/proc"];
    for (const h of [...new Set(hide)]) args.push("--tmpfs", h);
    for (const s of shown) if (hide.some((h) => s === h || s.startsWith(`${h}/`))) args.push("--ro-bind", s, s);
    args.push("--unshare-all", "--die-with-parent", "--new-session", "--chdir", "/", ...argv);
    return { cmd: "bwrap", args };
  }
  if (how === "unshare") return { cmd: "unshare", args: ["-rn", ...argv] };
  if (how === "sandbox-exec") {
    const allowRead = shown.map((s) => `(subpath ${JSON.stringify(s)})`).join(" ");
    const profile = `(version 1)(allow default)(deny network*)(deny file-write* (require-not (literal "/dev/null")))(deny file-read* (require-all (subpath ${JSON.stringify(homedir())}) (require-not (require-any ${allowRead || '(literal "/")'}))))`;
    return { cmd: "/usr/bin/sandbox-exec", args: ["-p", profile, ...argv] };
  }
  return { cmd: argv[0]!, args: argv.slice(1) };
}

/** The worker command for a Python: its folders shown, the memory cap given. */
export function nativeWorkerCommand(py: NativePython, opts: { memoryMb: number; how: Containment }): { cmd: string; args: string[] } {
  const argv = [py.path, "-I", "-B", "-u", join(PYTHON_DIR, "worker.py"), "--mem", String(opts.memoryMb), "--dir", PYTHON_DIR];
  return containedCommand(argv, [...py.dirs, dirname(py.path), PYTHON_DIR], opts.how);
}
