/**
 * The main thread's budget (Qixi Q0054, batch 41 s2): the server has one JavaScript thread, and every window, agent,
 * page file and `/kb-file` request waits while it runs something synchronous. This watches for synchronous stretches
 * longer than the budget and says what was running:
 *
 *  - **a call's own first stretch:** a handler runs synchronously until its first `await`; `slice()` times it, so the
 *    log names the method ("item.get ran 812 ms before it first waited");
 *  - **any stretch while calls are in flight** (and for a short while after the last one, where saves and indexing
 *    run): a timer that should fire every `tick` ms notices when it fired late. Late by more than the budget means the
 *    thread was busy that long; the log names what was in flight.
 *
 * The timer runs only while there is work (no wake-ups at rest, F19). Budget: $QIXI_STALL_MS (default 50 ms,
 * the planner's proposal in batch 41's plan; 0 turns the watch off). Logs go to stderr as `Qixi: main thread busy …`.
 * Kept: the last {@link KEEP} stretches (a bounded list, for tests and the bench), and totals.
 */
import { performance } from "node:perf_hooks";

/** How many recent stretches are kept (a ring, so memory stays bounded however long the server runs). */
export const KEEP = 100;

export interface Stall {
  /** When it ended (ms since the epoch). */
  at: number;
  ms: number;
  /** "slice": a handler's own first stretch; "late": the timer fired late (whatever ran). */
  kind: "slice" | "late";
  /** The method (slice) or what was in flight (late). */
  what: string[];
}

export class StallWatch {
  readonly budget: number;
  private readonly tick: number;
  private readonly after: number;
  private readonly inflight = new Map<number, string>();
  /** What was in flight at any time since the last tick (a call that ended during a stretch is named for it). */
  private seen = new Set<string>();
  private next = 1;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private expected = 0;
  private quietUntil = 0;
  private lastSlice: { end: number; ms: number } | undefined;
  readonly recent: Stall[] = [];
  count = 0;
  totalMs = 0;
  maxMs = 0;
  private readonly log: (line: string) => void;

  constructor(opts: { budgetMs?: number; tickMs?: number; afterMs?: number; log?: (line: string) => void } = {}) {
    const env = process.env["QIXI_STALL_MS"];
    this.budget = opts.budgetMs ?? (env && Number.isFinite(Number(env)) ? Number(env) : 50);
    this.tick = opts.tickMs ?? 10;
    this.after = opts.afterMs ?? 2000;
    this.log = opts.log ?? ((l) => console.warn(l));
  }

  get on(): boolean {
    return this.budget > 0;
  }

  /** A call starts (its label: the method). Returns the token for `end`. */
  begin(label: string): number {
    if (!this.on) return 0;
    const t = this.next++;
    this.inflight.set(t, label);
    this.seen.add(label);
    this.arm();
    return t;
  }

  end(token: number): void {
    if (!token) return;
    this.inflight.delete(token);
    this.quietUntil = performance.now() + this.after;
  }

  /** Runs `f` (a handler's synchronous start) and records it if it took longer than the budget. */
  slice<T>(label: string, f: () => T): T {
    if (!this.on) return f();
    const t0 = performance.now();
    try {
      return f();
    } finally {
      const ms = performance.now() - t0;
      if (ms > this.budget) {
        this.lastSlice = { end: performance.now(), ms };
        this.record({ at: Date.now(), ms: Math.round(ms), kind: "slice", what: [label] }, `${label} ran ${Math.round(ms)} ms before it first waited`);
      }
    }
  }

  private record(s: Stall, line: string) {
    this.count++;
    this.totalMs += s.ms;
    this.maxMs = Math.max(this.maxMs, s.ms);
    this.recent.push(s);
    if (this.recent.length > KEEP) this.recent.splice(0, this.recent.length - KEEP);
    this.log(`Qixi: main thread busy ${line} (budget ${this.budget} ms, Q0054)`);
  }

  private arm() {
    if (this.timer) return;
    this.expected = performance.now() + this.tick;
    this.timer = setTimeout(() => this.check(), this.tick);
    this.timer.unref?.();
  }

  private check() {
    this.timer = undefined;
    const now = performance.now();
    const late = now - this.expected;
    if (late > this.budget) {
      // A stretch already recorded as a handler's slice that ended just now isn't counted twice.
      const s = this.lastSlice;
      const same = s && now - s.end < this.tick + 5 && Math.abs(late - s.ms) < late * 0.5 + this.tick;
      if (!same) {
        const what = [...this.seen];
        this.record({ at: Date.now(), ms: Math.round(late), kind: "late", what }, `${Math.round(late)} ms${what.length ? ` while ${what.join(", ")} ran` : " (after the last call: saves, indexing)"}`);
      }
    }
    this.seen = new Set(this.inflight.values());
    if (this.inflight.size || now < this.quietUntil) this.arm();
  }

  /** Stop the timer (the server closes). */
  close() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = undefined;
    this.inflight.clear();
    this.seen.clear();
  }

  /** Totals and the recent stretches (newest last), for the session map and the bench. */
  summary(): { budgetMs: number; count: number; totalMs: number; maxMs: number; recent: Stall[] } {
    return { budgetMs: this.budget, count: this.count, totalMs: Math.round(this.totalMs), maxMs: this.maxMs, recent: [...this.recent] };
  }
}
