// One-process cases (batch 41 b1): a command run to its end under GNU time, which reports the process's own
// wall, user and system time and its peak RSS from the kernel (getrusage of its children), so nothing is polled.
// Peak RSS, not PSS: a short process can't be sampled at its end without polling it; RSS counts shared libraries
// in full, so it's a little above the head-to-head's sampled PSS for the same command.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { load } from "./proc.mjs";

const TIME = "/usr/bin/time";

export const haveTime = () => existsSync(TIME);

/** Runs `cmd args` (env added, cwd) once; gives wall s, CPU-s (user+sys of it and its children), peak RSS MB, exit. */
export function timed(cmd, args, { env = {}, cwd, tmp } = {}) {
  const dir = mkdtempSync(join(tmp, "time-"));
  const out = join(dir, "t");
  const l = load();
  const r = spawnSync(TIME, ["-f", "%e %U %S %M", "-o", out, cmd, ...args], { env: { ...process.env, ...env }, cwd, encoding: "utf8", maxBuffer: 64 << 20 });
  const [e, u, s, m] = readFileSync(out, "utf8").trim().split("\n").at(-1).split(" ").map(Number);
  rmSync(dir, { recursive: true, force: true });
  return { ...l, wallS: e, cpuS: +(u + s).toFixed(2), peakRssMb: Math.round(m / 1024), exit: r.status, ...(r.status ? { stderr: (r.stderr ?? "").slice(-400) } : {}) };
}

/** Node's own start, the floor any Node program pays (the target table's `node -e 0`). */
export const nodeFloor = (ctx) => timed(process.execPath, ["-e", "0"], { tmp: ctx.tmp });

/** The `zhinu` CLI of the measured checkout, as `pnpm zhinu` runs it (`node packages/cli/src/main.ts`). */
export const zhinu = (ctx, args) => timed(process.execPath, [join(ctx.repo, "packages/cli/src/main.ts"), ...args], { env: ctx.env, cwd: ctx.repo, tmp: ctx.tmp });

/** kicad-cli with a throwaway config home (it writes its working folder into kicad_common.json, F23). */
export const kicadCli = (ctx, args) => timed("kicad-cli", args, { env: { KICAD_CONFIG_HOME: ctx.env.KICAD_CONFIG_HOME, XDG_CONFIG_HOME: ctx.env.XDG_CONFIG_HOME }, cwd: ctx.tmp, tmp: ctx.tmp });

export function haveKicadCli() {
  try {
    return /^\d/.test(execFileSync("bash", ["-c", "command -v kicad-cli >/dev/null && echo 9"], { encoding: "utf8" }));
  } catch {
    return false;
  }
}
