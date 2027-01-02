/**
 * fasterhenry (MIT) and FasterCap (LGPL) as separate programs (D0535): found on this computer, never linked or shipped.
 * `ZHINU_FASTERHENRY` / `ZHINU_FASTERCAP` name one; else the PATH.
 */
import { execFile } from "node:child_process";
import { accessSync, constants, existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { HELD_BACK } from "@zhinu/board/parasitics";
import { withoutKbEnv } from "@zhinu/core";

export interface FoundProgram { cmd: string; version: string }
export interface SolverPrograms { fasterhenry?: FoundProgram; fastercap?: FoundProgram }

const WIN = process.platform === "win32";
const runs = (p: string) => {
  try {
    accessSync(p, WIN ? constants.F_OK : constants.X_OK);
    return true;
  } catch {
    return false;
  }
};
const say = (cmd: string, args: string[]) => new Promise<string>((done) => execFile(cmd, args, { timeout: 10_000, windowsHide: true, env: withoutKbEnv(process.env) }, (_e, out, err) => done(`${out}\n${err}`)));

function where(variable: string, names: string[]): string | undefined {
  const own = process.env[variable];
  // Set to something that isn't there (or to nothing): not there, rather than quietly another one.
  if (own !== undefined) return own && existsSync(own) ? own : undefined;
  for (const d of (process.env["PATH"] ?? "").split(delimiter)) if (d) for (const n of names) if (runs(join(d, n + (WIN ? ".exe" : "")))) return join(d, n + (WIN ? ".exe" : ""));
  return undefined;
}

let kept: { at: number; key: string; found: Promise<SolverPrograms> } | undefined;
/** Both programs, looked for again after a minute (a person may have just installed them). */
export function findSolvers(): Promise<SolverPrograms> {
  const key = JSON.stringify([process.env["ZHINU_FASTERHENRY"] ?? null, process.env["ZHINU_FASTERCAP"] ?? null, process.env["PATH"]]);
  if (kept?.key === key && Date.now() - kept.at < 60_000) return kept.found;
  const found = (async () => {
    const out: SolverPrograms = {};
    const h = where("ZHINU_FASTERHENRY", ["fasterhenry"]), c = where("ZHINU_FASTERCAP", ["FasterCap", "fastercap"]);
    // What answers must be the program itself, not another one of that name.
    const hv = h && /fasterhenry\s+(\d[\w.]*)/i.exec(await say(h, ["--version"]))?.[1];
    const cv = c && /version\s+(\d[\w.]*)/i.exec(await say(c, ["-bv"]))?.[1];
    if (h && hv) out.fasterhenry = { cmd: h, version: hv };
    if (c && cv) out.fastercap = { cmd: c, version: cv };
    return out;
  })();
  kept = { at: Date.now(), key, found };
  return found;
}

export const GET_FASTERHENRY = "Inductance needs the free program fasterhenry (MIT licence, github.com/2AMLogic/fasterhenry, version 0.2.0 was tried): build it with Rust (cargo build --release) and put it on the PATH, or name it in ZHINU_FASTERHENRY.";
export const GET_FASTERCAP = "Capacitance needs the free program FasterCap (LGPL licence, github.com/ediloren/FasterCap, version 6.0.7 was tried): build it, or get it from fastfieldsolvers.com, and put it on the PATH, or name it in ZHINU_FASTERCAP.";
/** How to get what isn't there; undefined when nothing is missing that would be used. */
export const missingSolvers = (f: SolverPrograms): string | undefined => [...(f.fasterhenry || HELD_BACK.inductance ? [] : [GET_FASTERHENRY]), ...(f.fastercap ? [] : [GET_FASTERCAP])].join(" ") || undefined;
