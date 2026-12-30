/**
 * Nothing left in the person's Codex folder (Qixi Q0330). To cover up a name inside the wall, something of that name has to be there
 * outside, else a program inside could make it. What is missing is made, empty, while Codex runs in there, and taken away
 * again after its end: only what was made here and is still as it was made, so never anything of the person's.
 *
 * It may only go when nobody is left inside: with the name gone its cover is gone too, and could be written in the real folder. So one
 * process of Qixi Connect at a time may have it open, and the end of the one inside is looked for, not taken for granted.
 */
import { createHash } from "node:crypto";
import { closeSync, constants, linkSync, type Stats, lstatSync, mkdirSync, openSync, readFileSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync, writeSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { join } from "node:path";

interface Made {
  name: string;
  dev: number;
  ino: number;
  /** A file's own: anything written since shows in one of the two. */
  size?: number;
  mtimeMs?: number;
}
interface Record_ {
  folder: string;
  made: Made[];
  /** Who was in there, with the time they began: a number alone may be somebody else's by now. */
  inside: { pid: number; began: string }[];
}
export interface Hold {
  /** Somebody is inside now. */
  inside(pid: number): void;
  release(): Promise<void>;
}

const RECORD = "placeholders.json";
/** When a process began, in the kernel's own ticks; undefined: it is gone, or dead and only not yet cleared away. */
export function began(pid: number): string | undefined {
  try {
    const after = readFileSync(`/proc/${pid}/stat`, "utf8").replace(/^.*\) /s, "").split(" ");
    return after[0] === "Z" || after[0] === "X" ? undefined : after[19];
  } catch {
    return undefined;
  }
}
const wait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

class Folder {
  private readonly folder: string;
  private readonly own: string;
  private users = 0;
  private lock: Server | undefined;
  private last: Promise<unknown> = Promise.resolve();
  private now: Record_;
  constructor(folder: string, own: string) {
    this.folder = folder;
    this.own = own;
    this.now = { folder, made: [], inside: [] };
  }
  /** One after the other. */
  private turn<T>(f: () => Promise<T>): Promise<T> {
    const r = this.last.then(f);
    this.last = r.catch(() => {});
    return r;
  }
  hold(files: Record<string, string>, folders: readonly string[]): Promise<Hold> {
    return this.turn(async () => {
      if (!this.users) {
        this.lock = await onlyOne(this.folder);
        this.now = this.read();
      }
      this.users++;
      try {
        this.make(files, folders);
      } catch (e) {
        await this.leave();
        throw e;
      }
      let over = false;
      return {
        inside: (pid) => {
          const at = began(pid);
          if (at) this.now.inside.push({ pid, began: at }), this.write();
        },
        release: async () => {
          if (over) return;
          over = true;
          await this.turn(() => this.leave());
        },
      };
    });
  }
  private make(files: Record<string, string>, folders: readonly string[]) {
    const made = (name: string, s: Stats, file: boolean) => {
      this.now.made.push({ name, dev: s.dev, ino: s.ino, ...(file && { size: s.size, mtimeMs: s.mtimeMs }) });
      this.write();
    };
    for (const [name, what] of Object.entries(files)) {
      const p = join(this.folder, name);
      try {
        // Only when nothing of that name is there, a link neither.
        const fd = openSync(p, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
        writeSync(fd, what);
        closeSync(fd);
      } catch (e) {
        if ((e as NodeJS.ErrnoException).code === "EEXIST") continue;
        throw e;
      }
      made(name, lstatSync(p), true);
    }
    for (const name of folders) {
      const p = join(this.folder, name);
      if (lstatSync(p, { throwIfNoEntry: false })) continue;
      mkdirSync(p, { mode: 0o700 });
      made(name, lstatSync(p), false);
    }
  }
  private async leave() {
    if (--this.users) return;
    // The end of bubblewrap ends everything inside; this is for the case that it didn't.
    const left = () => (this.now.inside = this.now.inside.filter((i) => began(i.pid) === i.began)).length;
    for (let i = 0; i < 40 && left(); i++) await wait(50);
    // Somebody is still in there: all stays covered, and the next one to come here looks again.
    if (left()) this.write();
    else this.clear();
    const lock = this.lock;
    this.lock = undefined;
    if (lock) await new Promise<void>((r) => lock.close(() => r()));
  }
  /**
   * A look and a removal are two steps, and the person's own Codex may save its settings between them (a new file, given the old name).
   * So a file is first moved aside and looked at there: one that isn't ours any more goes back under its name. What is lost
   * then is only what a program writes into our very file, held open, in the moment between the last look and the removal.
   */
  private clear() {
    for (const m of this.now.made) {
      const p = join(this.folder, m.name), aside = join(this.folder, `.qixi-connect-${m.name}`);
      const at = (path: string) => lstatSync(path, { throwIfNoEntry: false });
      const ours = (s: Stats | undefined) => !!s && s.dev === m.dev && s.ino === m.ino && (m.size === undefined || (s.size === m.size && s.mtimeMs === m.mtimeMs));
      try {
        if (m.size === undefined) {
          if (ours(at(p))) rmdirSync(p); // Linux itself refuses when something is in it.
          continue;
        }
        // One aside already is from a time that was cut off right here.
        if (!at(aside)) {
          if (!ours(at(p))) continue;
          renameSync(p, aside);
        }
        // `link` never replaces: when there is a newer one by now, both stay.
        if (!ours(at(aside))) linkSync(aside, p);
        unlinkSync(aside);
      } catch {
        /* in use as the person's own now: it stays */
      }
    }
    this.now = { folder: this.folder, made: [], inside: [] };
    rmSync(join(this.own, RECORD), { force: true });
  }
  /** What a run that was cut off (the power, a kill) left: taken over, and cleared with the rest. */
  private read(): Record_ {
    try {
      const r = JSON.parse(readFileSync(join(this.own, RECORD), "utf8")) as Record_;
      if (r.folder === this.folder && Array.isArray(r.made) && Array.isArray(r.inside)) return r;
    } catch {
      /* none */
    }
    return { folder: this.folder, made: [], inside: [] };
  }
  private write() {
    const p = join(this.own, RECORD);
    writeFileSync(`${p}.new`, JSON.stringify(this.now), { mode: 0o600 });
    renameSync(`${p}.new`, p);
  }
}

/**
 * One process at a time, by a name that Linux keeps while the process lives and drops when it ends, however it ends (an abstract
 * socket: no file). Another one waits: a look takes a second or two, an answer may take minutes.
 */
async function onlyOne(folder: string): Promise<Server> {
  const path = `\0qixi-connect-${process.getuid?.() ?? 0}-${createHash("sha256").update(folder).digest("hex").slice(0, 24)}`;
  for (let i = 0; ; i++) {
    const s = await new Promise<Server | undefined>((r, no) => {
      const s = createServer((c) => c.destroy());
      s.once("error", (e: NodeJS.ErrnoException) => (e.code === "EADDRINUSE" ? r(undefined) : no(e))).listen({ path }, () => r(s));
    });
    if (s) return s.unref();
    if (i >= 100) throw new Error("Qixi Connect works in another window just now. Try again when it has finished");
    await wait(100);
  }
}

const all = new Map<string, Folder>();
/** `folder`: its real place. `own`: Qixi Connect's, where it notes what it made. */
export function holdPlaces(folder: string, own: string, files: Record<string, string>, folders: readonly string[]): Promise<Hold> {
  let f = all.get(folder);
  if (!f) all.set(folder, (f = new Folder(folder, own)));
  return f.hold(files, folders);
}
