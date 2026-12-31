/**
 * An AI's surroundings on macOS and Windows (Qixi Q0480). Nothing can be covered up there as on Linux, only refused. So the AI's program gets a folder of
 * ours in place of its own, new for each run, in which nothing of the person's lies but the sign-in: reached by a link on a Mac, lent as a copy on Windows (signin.ts).
 */
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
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
  /** The file beside it that the program holds while it renews the sign-in: on a Mac the person's own, so that this one and theirs wait for each other. */
  lock?: string;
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
const forget = (dir: string) => {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  } catch {
    /* in use; the next start deletes it (`clearUpAway`) */
  }
};

/**
 * A folder that is kept from run to run, at exactly this place. The AI may write in it, so it may have put a link in its stead, to have the next run's wall
 * opened where that leads: then nothing is started any more, and nothing is followed or repaired.
 */
export function keptFolder(at: string): string {
  if (!lstatSync(at, { throwIfNoEntry: false })) mkdirSync(at, { recursive: true, mode: 0o700 });
  if (!lstatSync(at).isDirectory() || realpathSync.native(at) !== at) throw new Error("Qixi Connect's own folder for this AI was changed into a link to another place, so the AI isn't started. The AI itself may have done that. \"qixi-connect remove\" deletes the folder.");
  return at;
}

/** Runs whose renewed sign-in couldn't be brought back yet, by AI. Until it is, that AI isn't started: the person's own sign-in may be used up. */
const unsettled = new Map<Asked["who"], Set<string>>();
const NAMES = { codex: "Codex", claude: "Claude Code" } as const;
export const unsettledSays = (who: Asked["who"]) => `${NAMES[who]} renewed its sign-in while it answered, and the new one couldn't be put back where ${NAMES[who]} keeps it. Open ${NAMES[who]} on this computer and sign in there again if it asks. Until then Qixi Connect doesn't start it.`;
function settle(who: Asked["who"], dir: string): boolean {
  const all = unsettled.get(who) ?? new Set();
  unsettled.set(who, all);
  if (!bringBack(dir)) return all.add(dir), false;
  all.delete(dir);
  forget(dir);
  return true;
}

export function away(host: Host, a: Asked): Away {
  if ([...(unsettled.get(a.who) ?? [])].map((d) => settle(a.who, d)).includes(false)) throw new Error(unsettledSays(a.who));
  mkdirSync(runsOf(host.own, a.who), { recursive: true, mode: 0o700 });
  // By its real name throughout: what the wall is told and what the program is told must be the same.
  const own = realpathSync.native(host.own), run = mkdtempSync(join(runsOf(own, a.who), "run-")), at = (n: string) => join(run, n), kept = (n: string) => join(own, "ai", a.who, n);
  try {
    for (const n of ["home", "person", "nothing", "given"]) mkdirSync(at(n), { mode: 0o700 });
    for (const n of [a.kept, ...(a.states ?? [])]) keptFolder(kept(n));
    for (const [n, text] of Object.entries(a.files ?? {})) writeFileSync(join(at("given"), n), text, { mode: 0o600 });
    symlinkSync(kept(a.kept), join(at("home"), a.kept), ON_WINDOWS ? "junction" : "dir");
    const places: Place[] = [
      ...["nothing", "given"].map((n): Place => ({ type: "read", from: at(n), at: at(n) })), ...["home", "person"].map((n): Place => ({ type: "write", from: at(n), at: at(n) })),
      ...[a.kept, ...(a.states ?? [])].map((n): Place => ({ type: "write", from: kept(n), at: kept(n) })),
      ...[...(a.reads ?? []), ...(host.standIn?.reads ?? [])].map((p) => realpathSync.native(p)).map((p): Place => ({ type: "read", from: p, at: p })),
    ];
    let program = a.program, first: string[] = [];
    // The trials' stand-in is a script; Node runs it, from where the wall lets it be read.
    if (host.standIn) {
      const script = join(at("given"), "stand-in.cjs");
      copyFileSync(a.program, script);
      first = ["--preserve-symlinks", "--preserve-symlinks-main", script];
      program = process.execPath;
    }
    // On a Mac the wall lets it write that file, so also put a link there, by which the next run would open another program's.
    if (!ON_WINDOWS && !lstatSync(a.signIn).isFile()) throw new Error(`${basename(a.signIn)}, where ${NAMES[a.who]} keeps its sign-in, is a link to another file. Qixi Connect doesn't follow it, so the AI isn't started.`);
    const real = realpathSync.native(a.signIn), inside = join(at("home"), basename(a.signIn));
    let back = () => true;
    if (ON_WINDOWS) {
      if (!mayCopy()) throw new Error("a sign-in may not be copied");
      back = lend(real, inside, run);
    } else {
      symlinkSync(real, inside);
      if (a.lock) symlinkSync(join(dirname(real), a.lock), join(at("home"), a.lock));
    }
    const person = at("person"), wall: Wall = {
      home: person, places, chdir: at("nothing"),
      elsewhere: { who: a.who, own, ...(a.helpers?.length && { programs: a.helpers }), ...(!ON_WINDOWS && { names: [...a.beside, ...(a.lock ? [a.lock] : [])].map((begin) => ({ in: dirname(real), begin })) }) },
    };
    return {
      wall, run: [program, ...first], home: at("home"), empty: at("nothing"), given: at("given"),
      env: agentEnv(person, ON_WINDOWS ? { USERPROFILE: person, APPDATA: person, LOCALAPPDATA: person, TEMP: person, TMP: person } : { TMPDIR: person }),
      leave: async () => {
        for (let i = 0; i < 5; i++) {
          if (back()) return forget(run);
          await new Promise((r) => setTimeout(r, 200));
        }
        if (!settle(a.who, run)) host.tell?.(unsettledSays(a.who));
      },
    };
  } catch (e) {
    forget(run);
    throw e;
  }
}
/** What runs that were cut off left. Only while no other goes on. False: a renewed sign-in is among it and can't be brought back now, so it is still there. */
export function clearUpAway(host: Host, who: Asked["who"]): boolean {
  let all: string[] = [];
  try {
    all = readdirSync(runsOf(host.own, who));
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "ENOENT";
  }
  return !all.map((n) => settle(who, join(runsOf(host.own, who), n))).includes(false);
}
