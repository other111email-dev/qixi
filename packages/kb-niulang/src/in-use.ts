/**
 * When Niulang's helpers run (Qixi Q0055, batch 41 s3): the OCCT engine worker (a process, ~150–190 MB) and the read
 * worker thread (s2, Q0054; ~150–200 MB of the server's PSS with its kept knowledge base) start when Niulang is first
 * used, not when the server starts, and stop after a long idle with nothing of Niulang's open.
 *
 * "Used": a Niulang page asked for (GET /niulang/, before its first call) or any `niulang.*` call (a page or an agent).
 * Each use wakes them (in the background: the engine loads OCCT, the read worker its modules) and restarts the idle
 * clock. When it runs out: if a connection that used Niulang is still open, the clock starts again (an open page keeps
 * them, so its next edit doesn't wait for OCCT); otherwise they stop and their memory goes back to the system. A busy
 * engine (a build still running) is never stopped; the clock starts again.
 *
 * One timer, reset per use, unref'd: nothing wakes the server at rest (p1). NIULANG_IDLE_MS (default 10 min, a choice
 * like the read worker's: switching apps within minutes keeps them warm, a Zhinü-only day gives the memory back);
 * `0` never stops them. NIULANG_ENGINE_WARM=0 (D0113) still turns the engine's warm start off.
 */
export interface InUseOptions {
  idleMs?: number;
  /** Start the helpers (called once per wake; must not throw). */
  wake: () => void;
  /** Stop them; false if they're busy (then the clock starts again). */
  sleep: () => boolean | Promise<boolean>;
}

export const DEFAULT_IDLE_MS = 10 * 60_000;

export function idleMsFromEnv(env: NodeJS.ProcessEnv = process.env): number {
  const v = env["NIULANG_IDLE_MS"];
  if (v === undefined || v === "") return DEFAULT_IDLE_MS;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : DEFAULT_IDLE_MS;
}

export class InUse {
  readonly idleMs: number;
  private readonly opts: InUseOptions;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private readonly users = new Set<string>();
  /** Whether the helpers were woken and not put to sleep since. */
  awake = false;
  /** How often they woke and slept (tests, the session map). */
  wakes = 0;
  sleeps = 0;

  constructor(opts: InUseOptions) {
    this.opts = opts;
    this.idleMs = opts.idleMs ?? idleMsFromEnv();
  }

  /** Niulang is being used (by `connection`, if a session connection). */
  touch(connection?: string): void {
    if (connection) this.users.add(connection);
    if (!this.awake) this.wakeNow();
    this.arm();
  }

  /** A connection closed: it no longer keeps the helpers. */
  closed(connection: string): void {
    this.users.delete(connection);
  }

  private arm(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
    if (!this.idleMs) return;
    this.timer = setTimeout(() => void this.expire(), this.idleMs);
    this.timer.unref?.();
  }

  private async expire(): Promise<void> {
    this.timer = undefined;
    if (!this.awake) return;
    if (this.users.size) return this.arm();
    let stopped: boolean;
    try {
      stopped = await this.opts.sleep();
    } catch {
      stopped = true;
    }
    if (!stopped) {
      // Busy: try again after another idle time (unless a use meanwhile already armed the clock).
      if (!this.timer) this.arm();
      return;
    }
    this.awake = false;
    this.sleeps++;
    // Used again while they were stopping (the stop awaits): that touch saw them awake and didn't start them, so start
    // them now; its clock is already armed (batch 41 review rs: else a page opened then got no warm engine).
    if (this.timer) this.wakeNow();
  }

  private wakeNow(): void {
    this.awake = true;
    this.wakes++;
    try {
      this.opts.wake();
    } catch {
      /* the first real call reports it */
    }
  }

  stop(): void {
    clearTimeout(this.timer);
    this.timer = undefined;
  }
}
