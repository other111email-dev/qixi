/**
 * Which live runs there are, whose they are, who sees which and who may work them (D0532). No timers of a run itself
 * here (live-worker.ts), and no methods (handlers.ts).
 *
 * One run per person and cell. An agent counts as the person it works for. Everyone on a cell sees a run: their own
 * there, else the newest one. Only its person works it, unless they let the others.
 */
import { cpus } from "node:os";
import type { Actor, LiveDetail, LiveState } from "@zhinu/core";
import { samePerson } from "../access/store.ts";
import type { LiveWorker } from "./live-host.ts";

/** Who a connection is, for the runs. */
export interface RunClient { actor: Actor }
export interface Who {
  /** The person, or the one the agent works for; undefined: an agent that works for nobody in particular. */
  person?: string;
  /** An owner of this Qixi: may stop any run. */
  owner: boolean;
  /** May change things at all (an editor or owner). */
  edits: boolean;
}

export interface Run {
  readonly worker: LiveWorker;
  /** Its cell's id; follows a cell that gets another one (`rename`). */
  cell: string | undefined;
  readonly cellName: string;
  readonly dir: string;
  /** The sources its build was made from. */
  readonly sourceHash?: string;
  /** Whose breakpoints it stops at (CodeHost.breaksFor). */
  readonly breaksOf?: string;
  /** Whose it is. */
  readonly by: string;
  /** Other editors on the cell may work it. */
  others: boolean;
  last: LiveState | null;
  /** Stretches run again in full SPICE (detail.ts), added to every state. */
  readonly details: LiveDetail[];
  /** Ends a stretch's simulation, by its id. They all end with the worker. */
  readonly detailStops: Map<string, AbortController>;
  /** When it was started. */
  readonly since?: string;
  /** Who else watched when it was last looked at. */
  watchers?: string;
  /** When it last played or was worked (ms). */
  used?: number;
  /** Which connection set a servo's `arm` or `draw` last, and when (ms), by "M1 arm". */
  readonly given?: Map<string, { by: RunClient; at: number }>;
  /** When nobody was seen to watch it first (ms), undefined while someone does. */
  alone?: number;
  /** An agent that works for nobody in particular started it: there is no person to wait for. */
  readonly nobodys?: boolean;
  /** An agent's last call about it (ms): without a window, that is how it watches. */
  asked: number;
}

export interface RunsEnv {
  /** Connections with a window on this cell (people's; not the agents'). */
  windows(cell: string | undefined): readonly RunClient[];
  who(c: RunClient): Who;
  /** This person has a connection anywhere here. */
  here(person: string): boolean;
  /** This connection is closed. */
  gone(c: RunClient): boolean;
  send(c: RunClient, state: LiveState | null): void;
}

export interface RunLimits {
  /** Runs of this process at once: on a server, of one knowledge base. Each fills up to one core; one is left for everything else. */
  total: number;
  /** How long a run stays, paused, after the last one watching it left (ms). A choice: long enough for a reload or a look at another cell. */
  graceMs: number;
}
/** ZHINU_LIVE_RUNS: another total than the cores less one (docs/server.md). */
export const RUN_LIMITS = (): RunLimits => ({ total: Number(process.env["ZHINU_LIVE_RUNS"]) || Math.max(1, cpus().length - 1), graceMs: Number(process.env["ZHINU_LIVE_GRACE_MS"]) || 5 * 60_000 });
/** How often it looks whether anyone still watches. */
const LOOK_MS = 1000;
/** An agent without a window is taken to watch this long after its last call (ms). A choice: it may be thinking. */
const AGENT_MS = 60_000;
/** A run that has stood still this long, unworked, gives its place to who needs one, though a window is on it. A choice. */
const STILL_MS = 10 * 60_000;
/** What another simulation set on a servo is handed back after this long without a new value, while the run plays (ms). A choice. */
export const GIVEN_MS = 10_000;

const things = (n: number, one: string, many: string) => (n === 1 ? one : `${n} ${many}`);

export class Runs {
  private readonly env: RunsEnv;
  private readonly limits: RunLimits;
  /** Oldest first. */
  private all: Run[] = [];
  private timer: ReturnType<typeof setInterval> | undefined;

  constructor(env: RunsEnv, limits: RunLimits = RUN_LIMITS()) {
    this.env = env;
    this.limits = limits;
  }

  /** The cell got its id (Qixi Q0084): its programs go on, and its windows hear under which name. */
  rename(from: string, to: string): void {
    for (const r of this.all) {
      if (r.cell !== from) continue;
      r.cell = to;
      if (r.last) this.publish(r);
    }
  }

  get list(): readonly Run[] {
    return this.all;
  }

  /** The run this one sees on a cell: their own, else the newest. */
  seen(c: RunClient, cell: string | undefined): Run | undefined {
    const here = this.all.filter((r) => r.cell === cell), { person } = this.env.who(c);
    return (person === undefined ? undefined : here.find((r) => samePerson(r.by, person))) ?? here.at(-1);
  }

  may(c: RunClient, r: Run): "own" | "steer" | "watch" {
    const w = this.env.who(c);
    if (!w.edits) return "watch";
    if (w.person !== undefined && samePerson(w.person, r.by)) return "own";
    return r.others ? "steer" : "watch";
  }

  /**
   * The run this one means: `id`, or without it their own. Never what they happen to see by now: when their own has just
   * ended, that is someone else's. With an id it may be any on the cell.
   */
  private meant(c: RunClient, cell: string | undefined, id: string | undefined, end: boolean): Run {
    const r = id === undefined ? this.seen(c, cell) : this.named(c, cell, id);
    if (!r) throw new Error("No program is running: start one first");
    const may = this.may(c, r);
    if (may === "watch" && !(end && this.env.who(c).owner)) throw new Error(`This is ${r.by}'s run: you can watch it. Start one of your own, or ask ${r.by} to let others work it`);
    if (may !== "own" && id === undefined) throw new Error(`This is ${r.by}'s run, not yours: say that you mean it, with its id (run: "${r.worker.job.id}")`);
    return r;
  }
  /** The run with this id on the cell, to look at. */
  named(c: RunClient, cell: string | undefined, id: string): Run {
    const r = this.all.find((x) => x.cell === cell && x.worker.job.id === id);
    if (r) return r;
    const now = this.seen(c, cell);
    throw new Error(`That run has ended${now && this.may(c, now) !== "own" ? `; what runs here now is ${now.by}'s` : ""}`);
  }
  /** The run this one works, or why they can't. */
  worked(c: RunClient, cell: string | undefined, id?: string): Run {
    return this.meant(c, cell, id, false);
  }
  /** The run this one ends: whoever works it may, and an owner. */
  ended(c: RunClient, cell: string | undefined, id?: string): Run {
    return this.meant(c, cell, id, true);
  }

  /** The state as one connection gets it. */
  view(c: RunClient, r: Run, s: LiveState): LiveState {
    const may = this.may(c, r), watching = may === "own" ? this.watchers(r) : [];
    return { ...s, ...(r.cell === undefined ? {} : { cell: r.cell }), ...(r.sourceHash === undefined ? {} : { sourceHash: r.sourceHash }), detail: [...r.details], by: r.by, may, others: r.others, mayStop: may !== "watch" || this.env.who(c).owner, ...(watching.length ? { watching } : {}) };
  }

  private watchers(r: Run): string[] {
    return [...new Set(this.env.windows(r.cell).filter((c) => this.seen(c, r.cell) === r).flatMap((c) => this.env.who(c).person ?? []))].filter((p) => !samePerson(p, r.by)).sort();
  }

  publish(r: Run, s: LiveState = r.last!): void {
    r.last = s;
    for (const c of this.env.windows(r.cell)) if (this.seen(c, r.cell) === r) this.env.send(c, this.view(c, r, s));
  }

  /**
   * Room for one more of `by`'s on `cell`, or an error in words. Takes away their run on this cell, and at a limit those
   * that failed, then those nobody watches, then (for the whole computer's limit) those that stood still for long. `each`: runs of one person at once, where that is limited (Q0059).
   */
  room(by: string, cell: string | undefined, each: number | undefined): void {
    const gone: Run[] = [];
    const alone = (r: Run) => r.alone !== undefined;
    const left = () => this.all.filter((r) => !gone.includes(r));
    const own = this.all.find((r) => r.cell === cell && samePerson(r.by, by));
    if (own) gone.push(own);
    const failed = (r: Run) => r.last?.status === "error", now = Date.now();
    const still = (r: Run) => r.last?.status === "paused" && r.used !== undefined && now - r.used >= STILL_MS && !r.details.some((d) => d.state === "running");
    const free = (of: (r: Run) => boolean, most: number, ways: ((r: Run) => boolean)[]): Run[] => {
      for (const gives of ways) for (const r of left().filter((x) => of(x) && gives(x))) if (left().filter(of).length >= most) gone.push(r);
      const rest = left().filter(of);
      return rest.length >= most ? rest : [];
    };
    const mine = each === undefined ? [] : free((r) => samePerson(r.by, by), each, [failed, alone]);
    if (mine.length) throw new Error(`You have ${things(mine.length, "a program", "programs")} running live already (${mine.map((r) => r.cellName).join(", ")}), as many as this server's owner allows at once: stop ${mine.length === 1 ? "it" : "one"} first`);
    const all = free(() => true, this.limits.total, [failed, alone, still]);
    if (all.length) throw new Error(`This computer runs ${things(all.length, "one program", "programs")} live at a time, and ${all.length === 1 ? "it is" : "all are"} taken (${all.map((r) => `${r.by} in ${r.cellName}`).join(", ")}): wait until one is stopped, or ask them`);
    // Its person sees why it is gone, and a failed one keeps its own reason.
    for (const r of gone) void this.end(r, r !== own, failed(r) ? r.last! : r.last && still(r) && r.alone === undefined ? { ...r.last, status: "error", error: `Ended: it had stood still for over ${STILL_MS / 60_000} minutes, and someone else needed its place` } : undefined);
  }

  add(r: Run): void {
    this.all.push(r);
    // Unref'd: a server asked to stop isn't kept by it. It ends with the last run.
    this.timer ??= setInterval(() => this.look(), LOOK_MS);
    this.timer.unref?.();
  }

  /** Ends a run and tells those who saw it: they see the cell's next run, or none. `failed`: its last state, with the error. */
  async end(r: Run, tell = true, failed?: LiveState): Promise<void> {
    if (!this.all.includes(r)) return;
    const saw = this.env.windows(r.cell).filter((c) => this.seen(c, r.cell) === r);
    this.all = this.all.filter((x) => x !== r);
    if (!this.all.length) {
      clearInterval(this.timer);
      this.timer = undefined;
    }
    if (tell) for (const c of saw) {
      const next = this.seen(c, r.cell);
      // Its own person is told why it failed, whatever else runs there.
      const own = failed && this.may(c, r) === "own";
      this.env.send(c, next?.last && !own ? this.view(c, next, next.last) : failed ? this.view(c, r, failed) : null);
    }
    await r.worker.stop();
  }

  /** A run nobody watches waits, and after a while is ended. Called each second, and when a window goes. */
  look(now = Date.now()): void {
    for (const r of [...this.all]) {
      if (r.last?.status === "playing") r.used = now;
      this.handBack(r, now);
      const watched = (r.nobodys || this.env.here(r.by)) && this.env.windows(r.cell).some((c) => this.seen(c, r.cell) === r);
      if (watched || now - r.asked < AGENT_MS) {
        delete r.alone;
        // Someone came or went while it stands still: its person is told.
        const w = this.watchers(r).join("\n");
        if (w !== (r.watchers ?? "") && r.last) this.publish(r);
        r.watchers = w;
        continue;
      }
      if (r.last?.status === "playing") r.worker.ask({ ask: "pause" }).catch(() => undefined);
      r.alone ??= now;
      if (now - r.alone >= this.limits.graceMs) void this.end(r);
    }
  }

  /** What another simulation set on a servo stays only as long as that simulation does. */
  private handBack(r: Run, now: number): void {
    for (const [ref, p] of Object.entries(r.last?.parts ?? {})) for (const kind of p.servo?.set ?? []) {
      const g = r.given?.get(`${ref} ${kind}`);
      const playing = r.last!.status === "playing";
      // A paused run asks nothing of anyone: the wait begins when it goes on.
      if (g && !playing) g.at = now;
      if (playing && (!g || this.env.gone(g.by) || now - g.at >= GIVEN_MS)) r.worker.ask({ ask: "input", ref, input: { kind, value: null }, newest: true }).catch(() => undefined);
    }
  }

  close(): void {
    clearInterval(this.timer);
    this.timer = undefined;
    for (const r of this.all) void r.worker.stop();
    this.all = [];
  }
}
