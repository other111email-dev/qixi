/**
 * Extras through the person's own package manager (Qixi Q0049; the installer plan, point 5), each on the person's
 * click, its command shown first. Ben, 2026-12-16: "option to install python, numpy, scipy, etc." and "extras like
 * python are handled by installer, and that's through their own package manager, so no need bundle the extras".
 *
 * - Python 3: winget on Windows; Homebrew on macOS when it's there (else python.org's page); apt or dnf on Linux, in
 *   a terminal because they ask for the person's password (Setup never runs sudo itself).
 * - numpy and scipy: pip into Qixi's own environment (`~/.config/zhinu/python`, the one Qixi already looks for first,
 *   packages/server/src/python/native.ts), never into the system Python.
 */
import { existsSync } from "node:fs";
import { type Runner, showCommand } from "./files.ts";
import { pathFor, qixiVenv, qixiVenvPython, type SetupEnv } from "./platform.ts";

export type ExtraId = "python" | "numpy-scipy";

export interface Step {
  cmd: string;
  args: string[];
  /** Shown to the person before it runs. */
  shown: string;
  /** Runs in a terminal window (it asks for the person's password). */
  terminal?: boolean;
}

export interface ExtraState {
  id: ExtraId;
  name: string;
  what: string;
  /** Found on this computer, with its version. */
  found?: string;
  /** How Setup would install it (commands shown before they run), or a page to open instead. */
  steps: Step[];
  link?: string;
  /** Why it can't be installed from here yet (e.g. numpy needs Python first). */
  blocked?: string;
}

/** Look for a program on the PATH (no shell). */
export function onPath(e: SetupEnv, name: string): string | undefined {
  const p = pathFor(e);
  const dirs = (e.env.PATH ?? e.env.Path ?? "").split(e.platform === "win32" ? ";" : ":");
  for (const d of dirs) {
    if (!d) continue;
    for (const ext of e.platform === "win32" ? [".exe", ".cmd", ""] : [""]) {
      const f = p.join(d, name + ext);
      if (existsSync(f)) return f;
    }
  }
  return undefined;
}

/** Python 3 on this computer: Qixi's own environment, else `py -3` (Windows) or python3 / python on the PATH. */
export async function findPython(e: SetupEnv, run: Runner): Promise<{ path: string; args: string[]; version: string } | undefined> {
  const cands: { path: string; args: string[] }[] = [];
  const venv = qixiVenvPython(e);
  if (existsSync(venv)) cands.push({ path: venv, args: [] });
  if (e.platform === "win32") {
    const py = onPath(e, "py");
    if (py) cands.push({ path: py, args: ["-3"] });
  }
  for (const n of ["python3", "python"]) {
    const f = onPath(e, n);
    // Windows' "python" in WindowsApps is the Store's stand-in that opens the Store: not a Python.
    if (f && !(e.platform === "win32" && /WindowsApps/i.test(f))) cands.push({ path: f, args: [] });
  }
  for (const c of cands) {
    const r = await run(c.path, [...c.args, "--version"], { timeoutMs: 15_000 });
    const v = /Python (3\.\d+(?:\.\d+)?)/.exec(`${r.stdout} ${r.stderr}`)?.[1];
    if (r.code === 0 && v) return { ...c, version: v };
  }
  return undefined;
}

/** numpy and scipy in Qixi's own environment, with their versions. */
async function venvModules(e: SetupEnv, run: Runner): Promise<string | undefined> {
  const py = qixiVenvPython(e);
  if (!existsSync(py)) return undefined;
  const r = await run(py, ["-I", "-c", "import numpy, scipy; print('numpy', numpy.__version__, 'scipy', scipy.__version__)"], { timeoutMs: 30_000 });
  return r.code === 0 ? r.stdout.trim() : undefined;
}

const step = (cmd: string, args: string[], terminal?: boolean): Step => ({ cmd, args, shown: showCommand(cmd, args), ...(terminal ? { terminal } : {}) });

/** How Python 3 would be installed here, through the system's own package manager. */
export function pythonSteps(e: SetupEnv): { steps: Step[]; link?: string; blocked?: string } {
  if (e.platform === "win32") {
    if (!onPath(e, "winget")) return { steps: [], link: "https://www.python.org/downloads/windows/", blocked: "winget (Windows' App Installer) wasn't found: get Python from python.org instead." };
    return { steps: [step("winget", ["install", "--exact", "--id", "Python.Python.3.12", "--scope", "user"])] };
  }
  if (e.platform === "darwin") {
    const brew = onPath(e, "brew") ?? ["/opt/homebrew/bin/brew", "/usr/local/bin/brew"].find((b) => existsSync(b));
    if (!brew) return { steps: [], link: "https://www.python.org/downloads/macos/", blocked: "Homebrew isn't installed: get Python's installer from python.org instead." };
    return { steps: [step(brew, ["install", "python"])] };
  }
  if (onPath(e, "apt-get")) return { steps: [step("sudo", ["apt-get", "install", "-y", "python3", "python3-venv"], true)] };
  if (onPath(e, "dnf")) return { steps: [step("sudo", ["dnf", "install", "-y", "python3"], true)] };
  return { steps: [], blocked: "Neither apt nor dnf was found: install Python 3 with your system's package manager." };
}

/** numpy and scipy: a venv in Qixi's settings folder from the person's Python, then pip from PyPI. */
export function numpySteps(e: SetupEnv, python?: { path: string; args: string[] }): { steps: Step[]; blocked?: string } {
  if (!python) return { steps: [], blocked: "Install Python 3 first." };
  const venvPy = qixiVenvPython(e);
  const steps: Step[] = [];
  if (!existsSync(venvPy)) steps.push(step(python.path, [...python.args, "-m", "venv", qixiVenv(e)]));
  steps.push(step(venvPy, ["-m", "pip", "install", "--disable-pip-version-check", "numpy", "scipy"]));
  return { steps };
}

export async function extrasState(e: SetupEnv, run: Runner): Promise<ExtraState[]> {
  const py = await findPython(e, run);
  const mods = await venvModules(e, run);
  const ps = pythonSteps(e);
  const ns = numpySteps(e, py);
  return [
    {
      id: "python", name: "Python 3",
      what: "Lets Qixi compute traces and plots with your own Python (Qixi works without it, using its built-in Python in the browser).",
      ...(py ? { found: `Python ${py.version} (${py.path})` } : {}),
      steps: ps.steps, ...(ps.link ? { link: ps.link } : {}), ...(ps.blocked ? { blocked: ps.blocked } : {}),
    },
    {
      id: "numpy-scipy", name: "numpy and scipy",
      what: `Maths libraries for computed traces, installed from PyPI into Qixi's own environment (${qixiVenv(e)}); your system Python isn't changed.`,
      ...(mods ? { found: mods } : {}),
      steps: ns.steps, ...(ns.blocked ? { blocked: ns.blocked } : {}),
    },
  ];
}

/** Terminals Setup knows how to open with a command (Linux): the first one found is used. */
const TERMINALS: { name: string; prefix: string[] }[] = [
  { name: "x-terminal-emulator", prefix: ["-e"] },
  { name: "gnome-terminal", prefix: ["--"] },
  { name: "konsole", prefix: ["-e"] },
  { name: "xfce4-terminal", prefix: ["-x"] },
  { name: "xterm", prefix: ["-e"] },
];

/** How a step runs: directly, or (sudo) inside a terminal so the person types their password there. */
export function stepCommand(e: SetupEnv, s: Step): { cmd: string; args: string[] } | { error: string } {
  if (!s.terminal) return { cmd: s.cmd, args: s.args };
  for (const t of TERMINALS) {
    const f = onPath(e, t.name);
    if (f) return { cmd: f, args: [...t.prefix, s.cmd, ...s.args] };
  }
  return { error: `No terminal program was found to run this in. Open a terminal and run: ${s.shown}` };
}

/** Run an extra's steps in order (the person's click). Stops at the first that fails. */
export async function runExtra(e: SetupEnv, id: ExtraId, run: Runner, onOutput?: (chunk: string) => void): Promise<{ ok: boolean; message: string }> {
  const st = (await extrasState(e, run)).find((x) => x.id === id);
  if (!st) return { ok: false, message: `No extra "${id}"` };
  if (st.blocked) return { ok: false, message: st.blocked };
  for (const s of st.steps) {
    const c = stepCommand(e, s);
    if ("error" in c) return { ok: false, message: c.error };
    onOutput?.(`$ ${s.shown}\n`);
    const r = await run(c.cmd, c.args, { timeoutMs: 30 * 60_000, ...(onOutput ? { onOutput } : {}) });
    if (r.code !== 0) return { ok: false, message: `"${s.shown}" didn't finish (exit ${r.code}): ${(r.stderr || r.stdout).trim().split("\n").pop() ?? ""}` };
  }
  const terminal = st.steps.some((s) => s.terminal);
  return { ok: true, message: terminal ? `${st.name}: the terminal window has the install; check again when it's done.` : `${st.name} installed.` };
}
