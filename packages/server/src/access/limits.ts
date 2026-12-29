/**
 * What one person may use of a server at a time (Q0059, server mode only): simulations, message size, connections, and
 * the disk. For everyone but owners, whoever makes the call for them (their page, an agent of theirs).
 *
 * The session starts each of their calls inside `during`; code further down (a simulation's points, which go on after
 * the call has answered) asks `asked()` whose it is. Outside server mode, for an owner and for Qixi itself it is
 * undefined and nothing is limited.
 *
 * What is counted is in memory only and goes with the server: per person what they have running and what they wrote
 * today. Its size is bounded by the people with a device (store.ts, MAX_DEVICES), and it is emptied each day.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { readdirSync, statfsSync, statSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { join } from "node:path";
import type { ServerLimits } from "./server-mode.ts";

/** How often a running simulation's folder and the free space are looked at. A choice: a file listing a second costs nothing beside ngspice. */
const WATCH_MS = 1000;
/** How often a full knowledge base is measured again at most. Chosen: listing its files takes the disk a while. */
const MEASURE_MS = 60_000;

const mb = (bytes: number) => (bytes < 10 * 1024 * 1024 ? Math.round((bytes / 1024 / 1024) * 10) / 10 : Math.round(bytes / 1024 / 1024));

/** Bytes of the files in a folder, folders in it included. Links aren't followed; what disappears meanwhile counts as nothing. */
export async function folderBytes(dir: string): Promise<number> {
  let sum = 0;
  const todo = [dir];
  for (let d = todo.pop(); d !== undefined; d = todo.pop()) {
    for (const e of await readdir(d, { withFileTypes: true }).catch(() => [])) {
      const p = join(d, e.name);
      if (e.isDirectory()) todo.push(p);
      else if (e.isFile()) sum += (await stat(p).catch(() => undefined))?.size ?? 0;
    }
  }
  return sum;
}

/** The same for a run's own flat folder, at once. */
function filesBytes(dir: string): number {
  let sum = 0;
  try {
    for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isFile()) sum += statSync(join(dir, e.name)).size;
  } catch {
    /* gone, or a file went while we looked */
  }
  return sum;
}

interface Use {
  /** Simulations going on (calls and runs), and the ngspice programs of them that have a turn now. */
  simulations: number;
  turns: number;
  waiting: (() => void)[];
  /** Long work of theirs (LONG_WORK, methods.ts): the calls waiting behind the one that runs; undefined: none runs. */
  work: (() => void)[] | undefined;
  /** Written today, in bytes. */
  wrote: number;
}

export class Limits {
  readonly settings: ServerLimits;
  private readonly kb: string;
  private readonly now: () => number;
  private readonly freeNow: () => number;
  private people = new Map<string, Use>();
  private day = "";
  /** The knowledge base's size when the server started: what a backup of it needs. */
  private kbBytes = 0;
  /** Resolves when the knowledge base has been measured. */
  readonly measured: Promise<void>;
  /** Written since it was measured, by everybody whom limits hold for; and when that was. */
  private since = 0;
  private measuredAt = 0;

  constructor(settings: ServerLimits, kb: string, o: { now?: () => number; free?: () => number } = {}) {
    this.settings = settings;
    this.kb = kb;
    this.now = o.now ?? Date.now;
    this.freeNow = o.free ?? (() => {
      const s = statfsSync(this.kb);
      return s.bavail * s.bsize;
    });
    // Once at each start: the nightly backup restarts the server, so it is at most a day old.
    this.measured = settings.freeBytes !== undefined && settings.kbBytes === undefined ? Promise.resolve() : this.measure();
  }

  private async measure(): Promise<void> {
    this.measuredAt = this.now();
    this.since = 0;
    this.kbBytes = await folderBytes(this.kb);
  }

  /** Space that stays free: as set, else room for one more copy of the knowledge base (the next backup) and one upload. */
  get floor(): number {
    return this.settings.freeBytes ?? this.kbBytes + this.settings.uploadBytes;
  }

  private use(person: string): Use {
    const today = new Date(this.now()).toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      for (const [p, u] of this.people) {
        u.wrote = 0;
        if (!u.simulations && !u.turns && !u.waiting.length && !u.work) this.people.delete(p);
      }
    }
    let u = this.people.get(person);
    if (!u) this.people.set(person, (u = { simulations: 0, turns: 0, waiting: [], work: undefined, wrote: 0 }));
    return u;
  }

  /** Run a call for a person: `asked()` is theirs in it and in everything it starts. */
  during<T>(person: string, fn: () => T): T {
    return asking.run(new Asked(this, person), fn);
  }

  wrote(person: string, bytes: number): void {
    this.use(person).wrote += bytes;
    this.since += bytes;
  }

  /** Why this person can't write any more, or undefined. `running`: bytes on the disk already but not counted as theirs yet. */
  full(person: string, running = 0, disk = true): string | undefined {
    if (disk && this.freeNow() < this.floor) return "the server's disk is nearly full: the server admin has to make room";
    const most = this.settings.kbBytes;
    if (most !== undefined && this.kbBytes + this.since + running >= most) {
      // What was sent isn't all kept: looked at again, for the next try.
      if (this.now() - this.measuredAt >= MEASURE_MS) void this.measure();
      return `this knowledge base is as large as this server lets one be (${mb(most)} MB): ask whoever runs the server for more room`;
    }
    const day = this.settings.dayBytes;
    if (day !== undefined && this.use(person).wrote + running >= day) return `you have written ${mb(day)} MB today, as much as this server's owner allows in a day (it counts again from 00:00 UTC)`;
    return undefined;
  }

  /** @internal */
  begin(person: string): () => void {
    const u = this.use(person), max = this.settings.simulations;
    if (u.simulations >= max) throw new Error(`You have ${max === 1 ? "a simulation" : `${max} simulations`} running already, as many as this server's owner allows at once: wait for ${max === 1 ? "it" : "one"} to end, or stop ${max === 1 ? "it" : "one"}`);
    u.simulations++;
    let ended = false;
    return () => {
      if (!ended) u.simulations--;
      ended = true;
    };
  }

  /**
   * Long work that isn't a simulation (autorouting, a design check, fabrication files, a rebuild in Niulang): one call of
   * a person's at a time, the next ones in order, so one person can't take every core (batch 43 rs).
   */
  async longWork<T>(person: string, fn: () => Promise<T> | T): Promise<T> {
    const u = this.use(person);
    if (u.work) {
      if (u.work.length >= MAX_WAITING) throw new Error("Your earlier work is still running: wait for it to end, or stop it in the Jobs panel");
      await new Promise<void>((ok) => u.work!.push(ok));
    } else u.work = [];
    try {
      return await fn();
    } finally {
      const next = u.work!.shift();
      if (next) next();
      else u.work = undefined;
    }
  }

  /** @internal One ngspice program of this person's: at most `simulations` at once, the others wait in order. */
  async turn<T>(person: string, fn: () => Promise<T>): Promise<T> {
    const u = this.use(person);
    // A turn is handed over to the one waiting longest, never given up in between, so nobody new can take it.
    if (u.turns >= this.settings.simulations) await new Promise<void>((ok) => u.waiting.push(ok));
    else u.turns++;
    try {
      return await fn();
    } finally {
      const next = u.waiting.shift();
      if (next) next();
      else u.turns--;
    }
  }
}

/** How many calls for long work may wait behind the one that runs. A choice: a page never sends nearly as many. */
const MAX_WAITING = 20;

/** The person a call is for, for the code that does the work. */
export class Asked {
  private readonly limits: Limits;
  readonly person: string;
  constructor(limits: Limits, person: string) {
    this.limits = limits;
    this.person = person;
  }

  /** A simulation starts: refused when they have as many as they may. Call what it returns when it ends. */
  startSimulation(): () => void {
    return this.limits.begin(this.person);
  }

  /** Programs of theirs that may run live at once (code/runs.ts counts them). */
  get liveRuns(): number {
    return this.limits.settings.liveRuns;
  }

  simulationTurn<T>(fn: () => Promise<T>): Promise<T> {
    return this.limits.turn(this.person, fn);
  }

  /** Watch a program write into a folder: `stop(why)` once when it fills the disk or their day. Call what it returns when it ends. */
  /** Free space that has to stay on the disk while they write. */
  get diskFloor(): number {
    return this.limits.floor;
  }

  /** `disk: false`: only for their day; whoever asks looks after the disk itself (sim/box.ts, for all runs together). */
  watchFolder(dir: string, stop: (why: string) => void, o: { disk?: boolean } = {}): () => void {
    let told = false;
    const look = () => {
      if (told) return;
      const why = this.limits.full(this.person, filesBytes(dir), o.disk !== false);
      if (!why) return;
      told = true;
      stop(`Qixi: ${why}`);
    };
    const t = setInterval(look, WATCH_MS);
    return () => {
      clearInterval(t);
      this.limits.wrote(this.person, filesBytes(dir));
    };
  }
}

const asking = new AsyncLocalStorage<Asked>();

/** Whose call this is, when limits hold for them. */
export const asked = (): Asked | undefined => asking.getStore();
