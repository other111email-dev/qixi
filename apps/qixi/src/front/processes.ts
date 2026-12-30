/**
 * The Qixi processes behind the front (Q0112), one for each knowledge base that somebody uses.
 *
 *  - Started when it is asked for. Everybody who asks meanwhile waits for the same one, so there are never two over one
 *    folder; one that is just stopping has ended before the next one starts.
 *  - Stopped when nobody had a page open, asked for anything or had work going on in it for a while. It is stopped as a
 *    server always is, by SIGTERM: it saves, then ends.
 *  - One that ends by itself is started again when somebody asks, each time later: at once, then after a pause that
 *    grows. Nothing is started because something ended, so there is no loop without somebody there.
 *  - There is room for so many at once. Places are given in the order they were asked for, each at once when there is one, and
 *    who waits for somebody else's process to answer or to end holds nobody else back. The shared one always has its place, and
 *    one person has at most half of the others: those they have open, wait for, or left work going on in. Who came here through somebody counts with them.
 *  - None is left behind: a process ends, saving, when its line to the front breaks, however the front ended.
 */
import { type KbEntry, SHARED } from "./kbs.ts";

/** A process that runs and answers. */
export interface Running {
  port: number;
  /** What the front shows it on every request. */
  key: string;
  /**
   * `work`: something goes on that would be lost (a simulation, a chat's answer). `waits`: a program is connected and asks nothing
   * now (somebody's Claude Code): it isn't put to sleep for that, but it gives its place to who needs one.
   */
  busy(): Promise<Busy>;
  /** Ask it to save and end. */
  stop(): void;
  /** End it as it is. */
  kill(): void;
  /** Settles when it has ended. */
  ended: Promise<void>;
}
/** `whose`: the ids of who started the work, as far as it is known; `unsaid`: some has nobody's name, or there was no answer. */
export interface Busy { work: boolean; waits: boolean; whose?: string[]; unsaid?: true }
/** Starts one; throws when it can't run, with why, and then nothing of it is left. `stop`: it isn't wanted any more. */
export type Start = (kb: KbEntry, stop: AbortSignal) => Promise<Running>;

/** A knowledge base that can't be used now, and why, in words for the person. */
export class KbAway extends Error {
  readonly retryAfter: number;
  /** Waiting is all it needs: a page asks again by itself. Not for one that can't start: nobody may be there to see it. */
  readonly again: boolean;
  constructor(why: string, retryAfter: number, again = false) {
    super(why);
    this.retryAfter = retryAfter;
    this.again = again;
  }
}

export interface Lease {
  running: Running;
  /** Over: called once for each lease. */
  done(): void;
}

/** The pause before it is started again, by how often it ended in the last ten minutes. Chosen, not measured. */
export const PAUSES_S = [0, 5, 30, 120];
const FORGET_MS = 10 * 60_000;
/** One that hasn't ended this long after it was asked to is ended by force (systemd's own limit is 90 s). Chosen. */
export const STOP_MS = 60_000;
/** When the server stops: how long one that is just starting may go on, so that what it changes is whole; and by when all is over. Chosen. */
const START_ENDS_MS = 20_000, CLOSE_MORE_MS = 15_000;
/** One that needs longer than this to end isn't counted on any more: who waits gets another one's place. Chosen. */
const SLOW_MS = 2_000;

interface Entry {
  kb: KbEntry;
  /** Requests and open pages. */
  users: number;
  /** The same, for each person. */
  by: Map<string, number>;
  /** Who had it open since it runs: only their work can go on in it. */
  had: Set<string>;
  /** Moves of a project that use it (carry.ts): see `use`. */
  moves: number;
  /** It is asked whether something goes on in it. */
  asking?: boolean;
  /** It takes long to end. */
  slow?: boolean;
  /** It has a place, before it runs. */
  placed?: boolean;
  abort?: AbortController;
  lastUsed: number;
  running?: Running;
  starting?: Promise<Running>;
  stopping?: Promise<void>;
  /** When it ended by itself or couldn't start, and what it said last. */
  failed: number[];
  why?: string;
}

/** Who waits for a place, and what the processes said since: each is asked once for them, or again when somebody used it meanwhile. */
interface Waiting { e: Entry; knows: Map<Entry, { said: Busy; used: number }>; ok(): void; no(e: Error): void }

export class Processes {
  /** `through`: whom a person counts with: whom an owner let in, for who came through them. */
  private readonly o: { start: Start; sleepMs: number; max: number; through?: (person: string) => string; stopMs?: number; now?: () => number; log?: (line: string) => void };
  private readonly entries = new Map<string, Entry>();
  private closing = false;

  constructor(o: Processes["o"]) {
    this.o = o;
  }
  private now = () => (this.o.now ?? Date.now)();
  private log(line: string) {
    (this.o.log ?? console.log)(`Qixi: ${line}`);
  }

  private through = (person: string): string => this.o.through?.(person) ?? person;

  /**
   * The process of a knowledge base, started if need be, and kept awake until `done`. `by`: for whom. `move`: for a move from one to another,
   * which needs two while a page is open in the first. There is one move at a time on the whole server, so it may take one place more than
   * the person has, and counts for them like any other.
   */
  async use(kb: KbEntry, person?: string, move = false): Promise<Lease> {
    const by = person === undefined ? undefined : this.through(person);
    let e = this.entries.get(kb.id);
    if (!e) this.entries.set(kb.id, (e = { kb, users: 0, by: new Map(), had: new Set(), moves: 0, lastUsed: this.now(), failed: [] }));
    const entry = e;
    entry.users++;
    if (move) entry.moves++;
    if (by !== undefined) (entry.by.set(by, (entry.by.get(by) ?? 0) + 1), entry.had.add(by));
    let over = false;
    const done = () => {
      if (over) return;
      over = true;
      entry.users--;
      if (move) entry.moves--;
      if (by !== undefined) {
        const n = entry.by.get(by)! - 1;
        if (n) entry.by.set(by, n);
        else entry.by.delete(by);
      }
      entry.lastUsed = this.now();
      this.give(); // somebody may wait for it
    };
    try {
      return { running: entry.running ?? (await (entry.starting ??= this.start(entry).finally(() => delete entry.starting))), done };
    } catch (err) {
      done();
      if (!entry.users && !entry.failed.length && !entry.running && !entry.starting && !entry.stopping) this.entries.delete(kb.id); // as if it was never asked for
      throw err;
    }
  }

  /** Places beside the shared one's, and how many of them one person may hold. Half is chosen: nobody shuts all the others out alone. */
  private get places(): number {
    return Math.max(1, this.o.max - 1);
  }
  private get each(): number {
    return Math.max(1, Math.floor(this.places / 2));
  }
  /** Those that have a place, the shared one aside. */
  private there(): Entry[] {
    return [...this.entries.values()].filter((x) => x.kb.id !== SHARED && (x.running || x.placed || x.stopping));
  }
  /** No process is over its folders now, nor about to be. */
  asleep(id: string): boolean {
    const e = this.entries.get(id);
    return !e || !(e.running || e.starting || e.stopping);
  }

  /** Those that run now. */
  awake(): { kb: KbEntry; running: Running; users: number }[] {
    return [...this.entries.values()].flatMap((e) => (e.running ? [{ kb: e.kb, running: e.running, users: e.users }] : []));
  }

  private async start(e: Entry): Promise<Running> {
    await e.stopping;
    if (this.closing) throw new KbAway("Qixi is stopping", 10, true);
    e.failed = e.failed.filter((t) => this.now() - t < FORGET_MS);
    const last = e.failed.at(-1), pause = last === undefined ? 0 : last + PAUSES_S[Math.min(e.failed.length, PAUSES_S.length) - 1]! * 1000 - this.now();
    if (pause > 0) throw new KbAway(e.why ?? "It stopped unexpectedly", Math.ceil(pause / 1000));
    if (e.kb.id !== SHARED) {
      await new Promise<void>((ok, no) => {
        this.waiting.push({ e, knows: new Map(), ok, no });
        this.give();
      });
    }
    if (this.closing) {
      this.left(e);
      throw new KbAway("Qixi is stopping", 10, true);
    }
    const began = this.now();
    let r: Running;
    try {
      r = await this.o.start(e.kb, (e.abort = new AbortController()).signal);
    } catch (err) {
      this.left(e);
      this.failure(e, (err as Error).message);
      throw new KbAway(e.why!, PAUSES_S[Math.min(e.failed.length, PAUSES_S.length) - 1]! || 1);
    }
    e.running = r;
    delete e.placed;
    this.log(`${e.kb.id} is awake after ${((this.now() - began) / 1000).toFixed(1)} s`);
    void r.ended.then(() => {
      if (e.running !== r) return; // it was asked to
      delete e.running;
      this.failure(e, "It stopped unexpectedly");
      this.log(`${e.kb.id} ended by itself (${e.failed.length} in the last ten minutes)`);
      this.left(e);
    });
    // Asked to stop while it was starting: the one who waited finds it gone, and nothing is left behind.
    if (this.closing) {
      await this.stop(e);
      throw new KbAway("Qixi is stopping", 10, true);
    }
    return r;
  }

  private failure(e: Entry, why: string) {
    e.failed.push(this.now());
    e.why = why;
  }

  /** It has no place any more: the next who waits may have it. */
  private left(e: Entry): void {
    delete e.placed;
    e.had = new Set(e.by.keys());
    this.give();
  }

  /** Who waits for a place, in the order they came. */
  private waiting: Waiting[] = [];
  /**
   * Gives places to who waits, says no to who can't have one, and starts what the others wait for: asking a process whether it works, or
   * ending one that nobody uses. Called whenever one of these is over; it never waits itself, so nobody waits for what concerns others only.
   */
  private give(): void {
    if (this.giving) return void (this.giveAgain = true);
    this.giving = true;
    do {
      this.giveAgain = false;
      // Places that are about to be free, one for each who waits before the next.
      let soon = this.there().filter((x) => x.stopping && !x.slow).length;
      for (const w of [...this.waiting]) {
        const over = (f: () => void) => (this.waiting.splice(this.waiting.indexOf(w), 1), f());
        if (this.closing) {
          over(w.ok); // `start` says it
          continue;
        }
        const many = this.tooMany(w);
        if (many === "asked") continue;
        if (many) {
          over(() => w.no(new KbAway(`You have ${this.each} knowledge base${this.each === 1 ? "" : "s"} open beside the shared one, or work going on in ${this.each === 1 ? "it" : "them"}: as many as one person may on this server, together with whom they brought here. Close the pages of ${this.each === 1 ? "that one" : "one of them"} first, or let its work end`, 10, true)));
          continue;
        }
        if (this.there().length < this.places) {
          w.e.placed = true;
          over(w.ok);
          continue;
        }
        if (soon > 0) {
          soon--;
          continue;
        }
        // The one unused for longest gives way, never one that somebody uses or that works; one that is slow to answer is passed over.
        const idle = this.there().filter((x) => x.running && !x.users).sort((a, b) => a.lastUsed - b.lastUsed);
        const free = idle.find((x) => this.said(w, x)?.work === false);
        if (free) {
          void this.stop(free);
          continue;
        }
        const unknown = idle.filter((x) => !this.said(w, x));
        for (const x of unknown) this.ask(x);
        if (!unknown.length && !this.there().some((x) => x.stopping)) over(() => w.no(new KbAway(`This server has room for ${this.places} open knowledge base${this.places === 1 ? "" : "s"} at a time beside the shared one, and all are in use`, 30, true)));
      }
    } while (this.giveAgain);
    this.giving = false;
  }
  private giving = false;
  private giveAgain = false;

  /** Whether everybody who waits for this one has as many as they may: open ones, those they got a place for, and those they left work in. */
  private tooMany(w: Waiting): boolean | "asked" {
    let asked = false;
    const most = this.each + (w.e.moves ? 1 : 0);
    // Without a person it is the server's own doing.
    const all = [...w.e.by.keys()].map((p) => {
      const others = this.there().filter((x) => x !== w.e), open = others.filter((x) => x.by.has(p) || (x.placed && x.had.has(p))).length; // also one they asked for and didn't wait for
      if (open >= most) return true;
      const left = others.filter((x) => x.running && !x.by.has(p) && (x.had.has(p) || this.maker(x) === p));
      if (open + left.length < most) return false;
      if (open + left.filter((x) => this.worksFor(x, p, this.said(w, x))).length >= most) return true;
      const unknown = left.filter((x) => !this.said(w, x));
      for (const x of unknown) this.ask(x);
      if (unknown.length) asked = true;
      return false;
    });
    return asked ? "asked" : all.length > 0 && all.every(Boolean);
  }
  private maker = (x: Entry) => (x.kb.by === undefined ? undefined : this.through(x.kb.by));
  /** Work that goes on in it is this person's. What has nobody's name is its maker's, never somebody's who only looked in. */
  private worksFor = (x: Entry, p: string, b: Busy | undefined): boolean => !!b?.work && (!!b.whose?.some((i) => this.through(i) === p) || ((b.unsaid || !b.whose) && this.maker(x) === p));
  private said(w: Waiting, x: Entry): Busy | undefined {
    const k = w.knows.get(x);
    return k && k.used === x.lastUsed ? k.said : undefined;
  }
  private ask(x: Entry): void {
    const r = x.running;
    if (x.asking || !r) return;
    x.asking = true;
    const used = x.lastUsed;
    void r.busy().catch(() => ({ work: false, waits: false })).then((said) => {
      x.asking = false;
      if (x.running === r) for (const w of this.waiting) w.knows.set(x, { said, used });
      this.give();
    });
  }

  /** Puts to sleep what nobody used for a while. The front calls it now and then. */
  async tidy(): Promise<void> {
    // Each by itself: one that doesn't answer keeps no other awake.
    await Promise.all([...this.entries.values()].map(async (e) => {
      if (e.running && !e.users && this.now() - e.lastUsed >= this.o.sleepMs && (await this.sleep(e))) this.log(`${e.kb.id} sleeps`);
    }));
  }

  /** Stops it unless it has work going on or somebody came meanwhile. */
  private async sleep(e: Entry): Promise<boolean> {
    const r = e.running, since = e.lastUsed;
    if (!r) return false;
    const b = await r.busy().catch(() => ({ work: false, waits: false }));
    if (b.work || b.waits) {
      e.lastUsed = this.now(); // the work was use of it: its while begins when that is over
      return false;
    }
    if (e.running !== r || e.users || e.lastUsed !== since) return false;
    await this.stop(e);
    return true;
  }

  private stop(e: Entry): Promise<void> {
    const r = e.running;
    if (!r) return e.stopping ?? Promise.resolve();
    delete e.running; // who asks from now on waits for the end, then for a new one
    return (e.stopping = (async () => {
      const late = setTimeout(() => {
        this.log(`${e.kb.id} didn't end when asked, so it is ended by force`);
        r.kill();
      }, this.o.stopMs ?? STOP_MS);
      const long = setTimeout(() => {
        e.slow = true;
        this.give();
      }, SLOW_MS);
      r.stop();
      await r.ended;
      clearTimeout(late);
      clearTimeout(long);
      delete e.stopping;
      delete e.slow;
      this.left(e);
    })());
  }

  /** One that is deleted: it saves and ends, and is forgotten. */
  async end(id: string): Promise<void> {
    const e = this.entries.get(id);
    if (!e) return;
    await e.starting?.catch(() => undefined);
    await this.stop(e);
    if (!e.running && !e.starting && !e.users) this.entries.delete(id);
  }

  /** The server stops: every process saves and ends, and none starts any more. It doesn't wait for ever: one that is left ends when its line to the front breaks. */
  async close(): Promise<void> {
    this.closing = true;
    this.give();
    const stopMs = this.o.stopMs ?? STOP_MS;
    const all = Promise.all([...this.entries.values()].map(async (e) => {
      const late = e.starting && setTimeout(() => e.abort?.abort(), Math.min(START_ENDS_MS, stopMs));
      await e.starting?.catch(() => undefined);
      clearTimeout(late);
      await this.stop(e);
    }));
    let over: NodeJS.Timeout | undefined;
    await Promise.race([all, new Promise<void>((ok) => (over = setTimeout(() => (this.log("not everything ended in time"), ok()), stopMs + CLOSE_MORE_MS)))]);
    clearTimeout(over);
  }
}
