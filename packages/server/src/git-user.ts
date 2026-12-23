/**
 * The person's name from git's user.name, for /api/whoami and a connection's default person (batch 41 z1).
 *
 * Both read it with execFileSync on every request and every hello, which held the server's one thread while git
 * started: three times per Zhinü page load (the page, the plot panel, the command registry's check), and the page
 * waits for it before it connects. Now:
 * - the answer is kept (one string: the bound), and asked again in the background (execFile, not blocking) on each
 *   use, so a changed name shows from the use after;
 * - the first use waits for git without blocking (`gitUserName`); `gitUserNameNow` (for code that can't wait) reads
 *   it once synchronously if nothing is kept yet, as before.
 * Safe to drop (`forgetGitUserName`): memory only.
 */
import { execFile, execFileSync } from "node:child_process";

const ARGS = ["config", "user.name"];
const OPTS = { encoding: "utf8" as const, timeout: 5000, windowsHide: true };
let kept: { name: string } | undefined;
let asking: Promise<string> | undefined;
/** Bumped by forgetGitUserName: an ask still running from before doesn't keep its answer. */
let generation = 0;

function refresh(): Promise<string> {
  const gen = generation;
  return (asking ??= new Promise<string>((ok) => {
    const child = execFile("git", ARGS, OPTS, (err, out) => {
      const name = err ? "" : String(out).trim();
      if (gen === generation) {
        asking = undefined;
        kept = { name };
      }
      ok(name);
    });
    child.stdin?.end();
  }));
}

/** The name ("" without git or a name), kept; asked again in the background. */
export function gitUserName(): Promise<string> {
  const ask = refresh();
  return kept ? Promise.resolve(kept.name) : ask;
}

/** The same, now: read once synchronously if nothing is kept yet. */
export function gitUserNameNow(): string {
  if (kept) {
    void refresh();
    return kept.name;
  }
  try {
    kept = { name: execFileSync("git", ARGS, { ...OPTS, stdio: ["ignore", "pipe", "ignore"] }).trim() };
  } catch {
    kept = { name: "" };
  }
  return kept.name;
}

/** Forget the kept name (tests). */
export const forgetGitUserName = () => {
  kept = undefined;
  asking = undefined;
  generation++;
};
