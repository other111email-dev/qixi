/**
 * An AI's surroundings on macOS and Windows (Qixi Q0480). Nothing can be covered up there as on Linux, only refused. So the AI's program gets a folder of
 * ours in place of its own, new for each run, in which nothing of the person's lies but the sign-in: reached by a link on a Mac, lent as a copy on Windows (signin.ts).
 */
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Host } from "./agent.ts";
import { agentEnv } from "./run.ts";
import { bringBack, lend, mayCopy } from "./signin.ts";
import type { Place, Wall } from "./wall.ts";

export const ON_LINUX = process.platform === "linux", ON_WINDOWS = process.platform === "win32";
/** Why an AI that needs its sign-in copied isn't used; undefined: it may be. */
export const noCopy = (name: string): string | undefined => (ON_WINDOWS && !mayCopy() ? `Off: on Windows ${name}'s sign-in would have to be copied for Qixi Connect, and that isn't decided yet.` : undefined);

export interface Away {
  wall: Wall;
  env: Record<string, string>;
  /** The program with what must stand before its own arguments. */
  run: string[];
  /** Its own folder, a folder with nothing in it, and one that it can only read. */
  home: string;
  empty: string;
  given: string;
  leave(): Promise<void>;
}
export interface Asked {
  who: "codex" | "claude";
  program: string;
  /** What the program may start, beside it. */
  helpers?: string[];
  /** The person's own file with the sign-in, and how the names of what is made beside it begin. */
  signIn: string;
  beside: string[];
  /** Its folder of conversations: ours, kept from run to run. */
  kept: string;
  /** Folders of ours that it may write, by name; kept too. */
  states?: string[];
  /** Files put in the folder that it can only read. */
  files?: Record<string, string>;
  /** The person's organisation's, read only on a Mac. */
  reads?: string[];
}
const runsOf = (own: string, who: string) => join(own, "ai", who, "runs");
const forget = (dir: string) => rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });

export function away(host: Host, a: Asked): Away {
  mkdirSync(runsOf(host.own, a.who), { recursive: true, mode: 0o700 });
  // By its real name throughout: what the wall is told and what the program is told must be the same.
  const own = realpathSync.native(host.own), run = mkdtempSync(join(runsOf(own, a.who), "run-")), at = (n: string) => join(run, n), kept = (n: string) => join(own, "ai", a.who, n);
  try {
    for (const n of ["home", "person", "nothing", "given"]) mkdirSync(at(n), { mode: 0o700 });
    for (const n of [a.kept, ...(a.states ?? [])]) mkdirSync(kept(n), { recursive: true, mode: 0o700 });
    for (const [n, text] of Object.entries(a.files ?? {})) writeFileSync(join(at("given"), n), text, { mode: 0o600 });
    symlinkSync(kept(a.kept), join(at("home"), a.kept), ON_WINDOWS ? "junction" : "dir");
    const places: Place[] = [
      ...["nothing", "given"].map((n): Place => ({ type: "read", from: at(n), at: at(n) })), ...["home", "person"].map((n): Place => ({ type: "write", from: at(n), at: at(n) })),
      ...[a.kept, ...(a.states ?? [])].map((n): Place => ({ type: "write", from: kept(n), at: kept(n) })),
      ...[...(a.reads ?? []), ...(host.standIn?.reads ?? [])].map((p): Place => ({ type: "read", from: p, at: p })),
    ];
    let program = a.program, first: string[] = [];
    // The trials' stand-in is a script; Node runs it, from where the wall lets it be read.
    if (host.standIn) {
      const script = join(at("given"), "stand-in.cjs");
      copyFileSync(a.program, script);
      first = ["--preserve-symlinks", "--preserve-symlinks-main", script];
      program = process.execPath;
    }
    const real = realpathSync.native(a.signIn), inside = join(at("home"), basename(a.signIn));
    let back = () => true;
    if (ON_WINDOWS) {
      if (!mayCopy()) throw new Error("a sign-in may not be copied");
      back = lend(real, inside, run);
    } else symlinkSync(real, inside);
    const person = at("person"), wall: Wall = {
      home: person, places, chdir: at("nothing"),
      elsewhere: { who: a.who, own, ...(a.helpers?.length && { programs: a.helpers }), ...(!ON_WINDOWS && { names: a.beside.map((begin) => ({ in: dirname(real), begin })) }) },
    };
    return {
      wall, run: [program, ...first], home: at("home"), empty: at("nothing"), given: at("given"),
      env: agentEnv(person, ON_WINDOWS ? { USERPROFILE: person, APPDATA: person, LOCALAPPDATA: person, TEMP: person, TMP: person } : { TMPDIR: person }),
      leave: async () => {
        const all = back();
        // What came of a renewal is still there then, for the next start (`clearUpAway`).
        if (all) forget(run);
      },
    };
  } catch (e) {
    forget(run);
    throw e;
  }
}
/** What runs that were cut off left. Only while no other goes on. */
export function clearUpAway(host: Host, who: Asked["who"], signIn: string): void {
  let all: string[] = [];
  try {
    all = readdirSync(runsOf(host.own, who));
  } catch {
    return;
  }
  for (const n of all) {
    const dir = join(runsOf(host.own, who), n);
    if (ON_WINDOWS && mayCopy()) try { bringBack(dir, realpathSync.native(signIn)); } catch { /* the person's own is signed out, or in use */ }
    forget(dir);
  }
}
