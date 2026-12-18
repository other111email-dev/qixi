/**
 * The session's python.* methods (Zhinü D0503, batch 30 e9): run a computed
 * trace's script on a plot's signals, in the person's own Python when there is
 * one (contained where the computer allows it), else in Pyodide, the backup.
 * Never needed (D0009): a plot without computed traces doesn't touch Python.
 * Portable (D0019).
 */
import type { ComputeAnswer } from "./plot-compute.ts";

/** Settings → Python (a person's preference, `prefs.python`). */
export interface PythonPrefs {
  /** The Python to use (a path); default: Qixi's own venv if made, else `python3` / `python` on the path. */
  path?: string;
  /** "auto" (default): the person's Python, Pyodide as the backup; "pyodide": always Pyodide; "native": never Pyodide. */
  engine?: "auto" | "pyodide" | "native";
  /** Where the person's Python can't be contained (no bubblewrap / namespaces / sandbox-exec): let agents' scripts run in it anyway. */
  allowUncontained?: boolean;
  /** Memory cap per script run, MB (default 1536). */
  memoryMb?: number;
  /** Time limit per script run, seconds (default 20). */
  timeoutS?: number;
}

export const PYTHON_DEFAULTS = { engine: "auto" as const, memoryMb: 1536, timeoutS: 20 };

export interface PythonStatus {
  native: {
    found: boolean;
    path?: string;
    version?: string;
    numpy?: string;
    scipy?: string;
    /** How it's contained: "bubblewrap" or "sandbox-exec" hold agents' scripts; "unshare" (network only) and "none" don't, so agents' scripts go to Pyodide. */
    contained: "bubblewrap" | "unshare" | "sandbox-exec" | "none";
    /** Qixi's own venv (made by python.install), when there is one. */
    venv?: string;
    why?: string;
  };
  pyodide: {
    /** Pyodide's runtime is in the app (an npm dependency). */
    available: boolean;
    version?: string;
    /** numpy and scipy are downloaded (once, with the person's OK), so it works offline. */
    fetched: boolean;
    cache: string;
    /** About how much the download is. */
    downloadMb: number;
    /** Pyodide runs in a memory-capped scope (systemd-run --user on Linux); otherwise only WebAssembly's own 4 GB bounds it. */
    memoryCap: boolean;
  };
  /** Where each kind of script runs now. */
  runs: { person: "native" | "pyodide" | "none"; agent: "native" | "pyodide" | "none" };
  /** Warm workers running now. */
  warm: ("native" | "pyodide")[];
  prefs: PythonPrefs;
}

/** The signals of a plot that isn't a run (an imported CSV, a capture): sent by the window. */
export interface PythonData {
  x: number[];
  xName?: string;
  xUnit?: string;
  signals: { name: string; unit?: string; y: number[]; x?: number[]; aliases?: string[] }[];
}

export interface PythonMethods {
  /** Which Python is there, how it's contained, and whether Pyodide is ready (`fresh`: look again). Never downloads anything. */
  "python.status": { params: { fresh?: boolean }; result: PythonStatus };
  /**
   * Run a script on a simulation run's plot (`run`: its id or "latest", `plot`) or on `data` the
   * window sends, and get the result back (a waveform, an (x, y) result, or a number). Read-only:
   * nothing is kept (plot ops `compute` keep a computed trace). `engine` forces one.
   */
  "python.evaluate": { params: { code: string; run?: string; plot?: number; data?: PythonData; /** A plot file in the knowledge base by its file id or path (D0505: the run the person's Plot window shows). */ file?: string; engine?: "native" | "pyodide"; why?: string }; result: ComputeAnswer & { x?: (number | null)[] } };
  /** Start the workers ahead of time (a Plot window opened): the next script doesn't wait for Python to start. */
  "python.warm": { params: Record<string, never>; result: { warming: ("native" | "pyodide")[] } };
  /** Download Pyodide's numpy and scipy into the cache (about 17 MB), once; a person only, after they said yes. */
  "python.fetchPyodide": { params: Record<string, never>; result: { ok: boolean; message: string } };
  /**
   * Make Qixi's own Python environment (a venv in Zhinü's config folder, from the person's Python) and
   * install numpy and scipy into it with pip (a download); a person only, after they said yes. The
   * system Python is never changed.
   */
  "python.install": { params: { packages?: string[] }; result: { ok: boolean; message: string; path?: string } };
}

/** Check Settings → Python from a client; "" or null clears a field (back to its default). Throws a plain message. */
export function checkPythonPrefs(raw: unknown): PythonPrefs & { [K in keyof PythonPrefs]?: PythonPrefs[K] | null } {
  if (!raw || typeof raw !== "object") throw new Error("python is { path?, engine?, allowUncontained?, memoryMb?, timeoutS? }");
  const r = raw as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const k of Object.keys(r)) if (!["path", "engine", "allowUncontained", "memoryMb", "timeoutS"].includes(k)) throw new Error(`python.${k} isn't a setting (path, engine, allowUncontained, memoryMb, timeoutS)`);
  const clear = (v: unknown) => v === null || v === "";
  if (r["path"] !== undefined) {
    if (clear(r["path"])) out["path"] = null;
    else if (typeof r["path"] !== "string" || r["path"].length > 1000 || /[\0\n]/.test(r["path"])) throw new Error("python.path is the path of a Python program");
    else out["path"] = r["path"].trim();
  }
  if (r["engine"] !== undefined) {
    if (clear(r["engine"])) out["engine"] = null;
    else if (!["auto", "pyodide", "native"].includes(r["engine"] as string)) throw new Error('python.engine is "auto", "pyodide" or "native"');
    else out["engine"] = r["engine"];
  }
  if (r["allowUncontained"] !== undefined) {
    if (clear(r["allowUncontained"])) out["allowUncontained"] = null;
    else if (typeof r["allowUncontained"] !== "boolean") throw new Error("python.allowUncontained is true or false");
    else out["allowUncontained"] = r["allowUncontained"];
  }
  for (const [k, lo, hi] of [["memoryMb", 256, 16384], ["timeoutS", 1, 600]] as const) {
    if (r[k] === undefined) continue;
    if (clear(r[k])) {
      out[k] = null;
      continue;
    }
    const n = Number(r[k]);
    if (!Number.isInteger(n) || n < lo || n > hi) throw new Error(`python.${k} is a whole number from ${lo} to ${hi}`);
    out[k] = n;
  }
  return out as PythonPrefs;
}

/** A change to Settings → Python merged into the current one (null clears a field). */
export function mergePythonPrefs(cur: PythonPrefs | undefined, patch: PythonPrefs): PythonPrefs {
  const next: Record<string, unknown> = { ...cur };
  for (const [k, v] of Object.entries(patch as Record<string, unknown>)) {
    if (v === null) delete next[k];
    else next[k] = v;
  }
  return next as PythonPrefs;
}
