/**
 * Where a computed trace's script runs (Zhinü D0503). Ben, 2026-12-08: "i
 * don't like slowness. can the sandbox python be the backup, default to just
 * running your python if detect it?"
 *
 * - The person's Python first (Settings → Python, else Qixi's venv, else
 *   python3 on the path), contained where the computer allows it (native.ts),
 *   in a warm worker with a memory cap and a time limit.
 * - Pyodide as the backup: when there's no usable Python, when the script
 *   needs a library the person's Python lacks (the answer says which, so the
 *   agent can ask to install it), or for an agent's script where the person's
 *   Python can't be contained (unless Settings → Python allows it).
 * - The same script runs in both (qixi_compute.py); the answer says which ran.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { homedir, platform } from "node:os";
import { dirname, join } from "node:path";
import { type ComputeAnswer, PYTHON_DEFAULTS, type PythonPrefs, type PythonStatus } from "@zhinu/core";
import { type Containment, containedCommand, detectContainment, findPython, type NativePython, nativeWorkerCommand, PYTHON_DIR, venvDir, venvPython } from "./native.ts";
import { WarmWorker } from "./worker.ts";

export type Engine = "native" | "pyodide";
/** Who wrote the script: an agent's needs containing (or Pyodide); the person's own may run in their Python as is. */
export type Author = "person" | "agent";

export interface ComputeRequest {
  code: string;
  x: number[];
  xName?: string;
  xUnit?: string;
  signals: { name: string; unit?: string; y: number[]; x?: number[]; aliases?: string[] }[];
}

const PYODIDE_PACKAGES = ["numpy", "scipy"];
const PYODIDE_DOWNLOAD_MB = 17;
/** Pyodide starts in a few seconds on a fast computer, ~20 s on a slow one: its first answer may take this long. */
const PYODIDE_START_MS = 90_000;
const NATIVE_START_MS = 30_000;
const IDLE_MS = 15 * 60_000;

export const pyodideCacheDir = () => process.env.ZHINU_PYODIDE_CACHE ?? join(homedir(), ".cache", "zhinu", "pyodide");

function pyodideDir(): string | undefined {
  try {
    return realpathSync(dirname(createRequire(import.meta.url).resolve("pyodide/package.json")));
  } catch {
    return undefined;
  }
}

const pyodideVersion = (dir: string) => {
  try {
    return (JSON.parse(readFileSync(join(dir, "package.json"), "utf8")) as { version?: string }).version;
  } catch {
    return undefined;
  }
};

const fetched = (cache: string) => {
  try {
    const files = readdirSync(cache);
    return PYODIDE_PACKAGES.every((p) => files.some((f) => f.startsWith(`${p}-`) && f.endsWith(".whl")));
  } catch {
    return false;
  }
};

/** Can systemd put a process in a memory-capped scope (as scripts/safe-run.sh does)? Checked once. */
let scopes: boolean | undefined;
const canScope = () => {
  if (scopes === undefined) {
    if (platform() !== "linux" || process.env.ZHINU_PYTHON_NO_SCOPE) scopes = false;
    else {
      const r = spawnSync("systemd-run", ["--user", "--scope", "-q", "-p", "MemoryMax=64M", "true"], { timeout: 5000, stdio: "ignore" });
      scopes = !r.error && r.status === 0;
    }
  }
  return scopes;
};

export class PythonRunner {
  private native?: WarmWorker;
  private nativeKey = "";
  private pyodide?: WarmWorker;
  private pyodideKey = "";

  private opts: { configDir: string; prefs: () => PythonPrefs };
  constructor(opts: { configDir: string; prefs: () => PythonPrefs }) {
    this.opts = opts;
  }

  // Settings → Python of the person a request is for, passed with every call (D0503 review fix 7: never a shared field
  // that another actor's request could change during an await); the constructor's are the default (tests).
  private settings(prefs?: PythonPrefs) {
    const p = prefs ?? this.opts.prefs();
    return { ...PYTHON_DEFAULTS, ...p, memoryMb: p.memoryMb ?? PYTHON_DEFAULTS.memoryMb, timeoutS: p.timeoutS ?? PYTHON_DEFAULTS.timeoutS };
  }

  private python(fresh = false, prefs?: PythonPrefs) {
    const s = this.settings(prefs);
    return findPython({ ...(s.path ? { path: s.path } : {}), configDir: this.opts.configDir, fresh });
  }

  /** Which engine runs a script by this author (none: neither can). */
  choose(author: Author, fresh = false, prefs?: PythonPrefs): { engine?: Engine; py?: NativePython; how: Containment; why?: string } {
    const s = this.settings(prefs);
    const how = detectContainment(fresh);
    const pyo = !!pyodideDir();
    if (s.engine === "pyodide") return pyo ? { engine: "pyodide", how } : { how, why: "Settings → Python says Pyodide, but it isn't in this app" };
    const { py, why } = this.python(fresh, prefs);
    // Only bubblewrap and sandbox-exec contain an agent's script: with `unshare` alone the files are guarded by Python's
    // audit hook, which a script can switch off (D0503 review fix 1), so that counts as not contained.
    const nativeOk = !!py?.numpy && (strong(how) || author === "person" || !!s.allowUncontained);
    if (py && nativeOk) return { engine: "native", py, how };
    if (s.engine === "native") return { how, ...(py ? { py } : {}), why: py ? (py.numpy ? "This computer can't contain your Python for an agent's script (Settings → Python can allow it)" : `${py.path} has no numpy`) : why };
    if (pyo) return { engine: "pyodide", how, ...(py ? { py } : {}), why: py ? (py.numpy ? "an agent's script, and your Python can't be contained here" : `${py.path} has no numpy`) : why };
    return { how, ...(py ? { py } : {}), why: why ?? "No Python with numpy, and Pyodide isn't in this app" };
  }

  status(fresh = false, prefs?: PythonPrefs): PythonStatus {
    const how = detectContainment(fresh);
    const { py, why } = this.python(fresh, prefs);
    const dir = pyodideDir();
    const cache = pyodideCacheDir();
    const venv = venvPython(this.opts.configDir);
    const runs = (a: Author) => {
      const c = this.choose(a, false, prefs);
      return c.engine === "pyodide" && !fetched(cache) && !c.py?.numpy ? "none" : (c.engine ?? "none");
    };
    return {
      native: {
        found: !!py, ...(py ? { path: py.path, version: py.version, ...(py.numpy ? { numpy: py.numpy } : {}), ...(py.scipy ? { scipy: py.scipy } : {}) } : {}),
        contained: how, ...(existsSync(venv) ? { venv: venvDir(this.opts.configDir) } : {}), ...(why ? { why } : {}),
      },
      pyodide: { available: !!dir, ...(dir ? { version: pyodideVersion(dir) } : {}), fetched: fetched(cache), cache, downloadMb: PYODIDE_DOWNLOAD_MB, memoryCap: canScope() },
      runs: { person: runs("person"), agent: runs("agent") },
      warm: [...(this.native?.running ? ["native" as const] : []), ...(this.pyodide?.running ? ["pyodide" as const] : [])],
      prefs: prefs ?? this.opts.prefs(),
    };
  }

  private nativeWorker(py: NativePython, how: Containment, prefs?: PythonPrefs): WarmWorker {
    const s = this.settings(prefs);
    const key = `${py.path}|${how}|${s.memoryMb}`;
    if (!this.native || this.nativeKey !== key) {
      this.native?.stop();
      this.nativeKey = key;
      this.native = new WarmWorker("Python", () => nativeWorkerCommand(py, { memoryMb: s.memoryMb, how }), { startMs: NATIVE_START_MS, idleMs: IDLE_MS });
    }
    return this.native;
  }

  private pyodideWorker(prefs?: PythonPrefs): WarmWorker | undefined {
    const dir = pyodideDir();
    if (!dir) return undefined;
    const s = this.settings(prefs);
    const how = detectContainment();
    const cache = pyodideCacheDir();
    const key = `${dir}|${how}|${s.memoryMb}|${cache}`;
    if (!this.pyodide || this.pyodideKey !== key) {
      this.pyodide?.stop();
      this.pyodideKey = key;
      this.pyodide = new WarmWorker("Pyodide", () => pyodideCommand(dir, cache, s.memoryMb, how), { startMs: PYODIDE_START_MS, idleMs: IDLE_MS });
    }
    return this.pyodide;
  }

  /** Start the workers ahead of time (a Plot window opened). */
  warm(prefs?: PythonPrefs): Engine[] {
    const out: Engine[] = [];
    const c = this.choose("agent", false, prefs);
    if (c.engine === "native" && c.py) {
      void this.nativeWorker(c.py, c.how, prefs).start();
      out.push("native");
    }
    // Pyodide preloads in the background when it may be needed: no usable Python, or one without scipy.
    if ((c.engine === "pyodide" || !c.py?.scipy) && fetched(pyodideCacheDir())) {
      const w = this.pyodideWorker(prefs);
      if (w) {
        void w.start();
        out.push("pyodide");
      }
    }
    return out;
  }

  /** Run a script; never throws (the answer says what went wrong). */
  async run(req: ComputeRequest, author: Author, force?: Engine, prefs?: PythonPrefs): Promise<ComputeAnswer> {
    const s = this.settings(prefs);
    const limit = s.timeoutS * 1000;
    // The worker stops a script at the limit itself (each runs in its own child); the host's kill is the backstop.
    const backstop = limit + 5000;
    const c = force ? { ...this.choose(author, false, prefs), engine: force } : this.choose(author, false, prefs);
    const t0 = Date.now();
    const viaPyodide = async (note?: string, missing?: string[]): Promise<ComputeAnswer> => {
      const w = this.pyodideWorker(prefs);
      if (!w) return { ok: false, error: "Pyodide isn't in this app", ...(missing ? { missing } : {}) };
      if (!fetched(pyodideCacheDir())) return { ok: false, error: `${note ? `${note}. ` : ""}Pyodide (the backup) needs numpy and scipy downloaded once (about ${PYODIDE_DOWNLOAD_MB} MB): Settings → Python → Download`, ...(missing ? { missing } : {}) };
      const a = (await w.request({ ...req, timeoutMs: limit }, limit)) as ComputeAnswer;
      return { ...a, engine: "pyodide", ...(w.info?.["python"] ? { python: String(w.info["python"]) } : {}), contained: "pyodide", ms: Date.now() - t0, ...(note ? { notes: [...(a.notes ?? []), note] } : {}), ...(missing ? { missing } : {}) };
    };
    if (c.engine === "pyodide") return viaPyodide(c.why);
    if (c.engine !== "native" || !c.py) return { ok: false, error: c.why ?? "No Python to run it" };
    if (force === "native" && author === "agent" && !strong(c.how) && !s.allowUncontained) return { ok: false, error: "This computer can't contain your Python for an agent's script (Settings → Python can allow it)" };
    const w = this.nativeWorker(c.py, c.how, prefs);
    const a = (await w.request({ ...req, timeoutMs: limit }, backstop)) as ComputeAnswer;
    const missing = missingModules(a, c.py);
    if (missing.length && !force) {
      // The person's Python lacks a library the script needs: Pyodide has it (the answer still says what's missing).
      const p = await viaPyodide(`your Python (${c.py.path}) has no ${missing.join(", ")}; ran in Pyodide`, missing);
      if (p.ok) return p;
      return { ...a, missing, engine: "native", python: c.py.version, contained: c.how, ms: Date.now() - t0, error: `${a.error}. ${c.py.path} has no ${missing.join(", ")}: ask the person before installing (python.install makes Qixi's own environment; the system Python isn't changed)${p.error ? `; Pyodide: ${p.error}` : ""}` };
    }
    return { ...a, ...(missing.length ? { missing } : {}), engine: "native", python: c.py.version, contained: c.how, ms: Date.now() - t0 };
  }

  /** Download Pyodide's packages into the cache (network; the caller has the person's yes). */
  fetchPyodide(): Promise<{ ok: boolean; message: string }> {
    const dir = pyodideDir();
    if (!dir) return Promise.resolve({ ok: false, message: "Pyodide isn't in this app" });
    const cache = pyodideCacheDir();
    mkdirSync(cache, { recursive: true });
    return new Promise((resolve) => {
      const p = spawn(process.execPath, [join(PYTHON_DIR, "pyodide-host.ts"), "--cache", cache, "--index", dir, "--fetch"], { stdio: ["ignore", "pipe", "pipe"], ...(process.versions.electron ? { env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" } } : {}) });
      let out = "";
      p.stdout.on("data", (d: Buffer) => (out += d.toString()));
      p.stderr.on("data", (d: Buffer) => (out += d.toString()));
      const t = setTimeout(() => p.kill("SIGKILL"), 10 * 60_000);
      p.on("exit", (code) => {
        clearTimeout(t);
        this.pyodide?.stop();
        resolve(code === 0 && fetched(cache) ? { ok: true, message: `Pyodide's numpy and scipy are downloaded to ${cache}; it works offline now.` } : { ok: false, message: `The download didn't finish: ${out.trim().split("\n").pop() ?? `exit ${code}`}` });
      });
    });
  }

  /** Make Qixi's venv from the person's Python and pip install packages into it (network; the caller has the person's yes). */
  install(packages: string[] = ["numpy", "scipy"], prefs?: PythonPrefs): Promise<{ ok: boolean; message: string; path?: string }> {
    const base = this.python(true, prefs).py;
    if (!base) return Promise.resolve({ ok: false, message: "No Python to make the environment from: install Python 3 first, or use Pyodide (Settings → Python)" });
    const bad = packages.find((p) => !/^[A-Za-z0-9][A-Za-z0-9._-]{0,60}$/.test(p));
    if (bad) return Promise.resolve({ ok: false, message: `"${bad}" isn't a package name` });
    const dir = venvDir(this.opts.configDir);
    const py = venvPython(this.opts.configDir);
    const sh = (cmd: string, args: string[]) => new Promise<{ code: number | null; out: string }>((res) => {
      const p = spawn(cmd, args, { stdio: ["ignore", "pipe", "pipe"] });
      let out = "";
      p.stdout.on("data", (d: Buffer) => (out = (out + d.toString()).slice(-4000)));
      p.stderr.on("data", (d: Buffer) => (out = (out + d.toString()).slice(-4000)));
      const t = setTimeout(() => p.kill("SIGKILL"), 15 * 60_000);
      p.on("error", (e) => res({ code: -1, out: e.message }));
      p.on("exit", (code) => {
        clearTimeout(t);
        res({ code, out });
      });
    });
    return (async () => {
      if (!existsSync(py)) {
        const v = await sh(base.path, ["-m", "venv", dir]);
        if (v.code !== 0) return { ok: false, message: `Couldn't make the environment (${base.path} -m venv): ${v.out.trim().split("\n").pop()}` };
      }
      const r = await sh(py, ["-m", "pip", "install", "--disable-pip-version-check", ...packages]);
      this.native?.stop();
      if (r.code !== 0) return { ok: false, message: `pip didn't install ${packages.join(", ")}: ${r.out.trim().split("\n").pop()}` };
      return { ok: true, message: `Installed ${packages.join(", ")} into Qixi's own environment (${dir}); your system Python is unchanged.`, path: py };
    })();
  }

  stop() {
    this.native?.stop();
    this.pyodide?.stop();
  }
}

/** A containment that holds for an agent's script: the OS keeps it off the network and out of the person's files. */
export const strong = (how: Containment) => how === "bubblewrap" || how === "sandbox-exec";

/** Libraries a script asked for that this Python doesn't have. */
function missingModules(a: ComputeAnswer, py: NativePython): string[] {
  if (a.ok || !a.error) return [];
  const m = a.error.match(/No module named '([\w]+)/);
  if (m) return [m[1]!];
  if (!py.scipy && /NameError: name '(hilbert|signal|scipy)'/.test(a.error)) return ["scipy"];
  return [];
}

/** The Pyodide host, contained: Node's permission model, bubblewrap when there is one, a memory-capped scope on Linux. */
export function pyodideCommand(dir: string, cache: string, memoryMb: number, how: Containment): { cmd: string; args: string[]; env?: Record<string, string> } {
  const reads = [dir, cache, PYTHON_DIR];
  const argv = [process.execPath, "--permission", ...reads.map((r) => `--allow-fs-read=${r}`), `--max-old-space-size=${Math.min(1024, Math.max(128, Math.round(memoryMb / 3)))}`, join(PYTHON_DIR, "pyodide-host.ts"), "--cache", cache, "--index", dir];
  const inner = how !== "none" ? containedCommand(argv, [...reads, dirname(dirname(process.execPath))], how) : { cmd: argv[0]!, args: argv.slice(1) };
  // systemd-run talks to the person's systemd over D-Bus: it needs their session's address (nothing else of the environment goes in).
  const bus = Object.fromEntries(["XDG_RUNTIME_DIR", "DBUS_SESSION_BUS_ADDRESS"].flatMap((k) => (process.env[k] ? [[k, process.env[k]!]] : [])));
  // Inside the desktop app (the installed Qixi) process.execPath is Qixi's Electron: run it as Node (batch 40 c2), or it
  // would start a second Qixi instead of the host. Electron's Node keeps --permission (checked on the built app).
  const asNode: Record<string, string> = process.versions.electron ? { ELECTRON_RUN_AS_NODE: "1" } : {};
  const base = { PATH: process.env.PATH ?? "", LANG: process.env.LANG ?? "C.UTF-8", ...asNode };
  if (canScope()) return { cmd: "systemd-run", args: ["--user", "--scope", "-q", "-p", `MemoryMax=${memoryMb}M`, "-p", "MemorySwapMax=0", inner.cmd, ...inner.args], env: { ...base, ...bus } };
  return process.versions.electron ? { ...inner, env: base } : inner;
}
