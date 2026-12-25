/**
 * Work that has to wait its turn, shared fairly between people (batch 44 M, Niulang 0253). First come, first served let one
 * person's ten large files stand before another's small one. Here the next turn goes to whoever has had none for longest; one
 * person's own work keeps its order. Whose work it is comes with the call (`asPerson`), so nothing in between has to pass it on.
 */
import { AsyncLocalStorage } from "node:async_hooks";

const person = new AsyncLocalStorage<string>();
/** Run a call for a person: `whose()` is theirs in it and in everything it starts. An agent's work is its person's. */
export const asPerson = <T>(who: string, fn: () => T): T => person.run(who, fn);
/** Whose call this is; "" for the server's own work and pages that only look. */
export const whose = (): string => person.getStore() ?? "";

/**
 * What waits, and who is next. It keeps when each person last had a turn only while something waits, so its size is the
 * number of people who asked since it was last empty.
 */
export class TurnOrder<T> {
  private readonly waiting: { who: string; item: T }[] = [];
  private readonly had = new Map<string, number>();
  private turn = 0;

  push(who: string, item: T): void {
    this.waiting.push({ who, item });
  }
  /** The next one, taken out: the longest waiting of whoever has had no turn for longest. `may`: who can have one now (default: anyone). */
  shift(may: (who: string) => boolean = () => true): { who: string; item: T } | undefined {
    let at = -1, least = Infinity;
    this.waiting.forEach((w, i) => {
      const t = this.had.get(w.who) ?? -1;
      if (t < least && may(w.who)) { least = t; at = i; }
    });
    if (at < 0) return undefined;
    const [w] = this.waiting.splice(at, 1);
    this.took(w!.who);
    return w;
  }
  /** They had a turn without waiting. */
  took(who: string): void {
    this.had.set(who, ++this.turn);
  }
  /** Nothing waits and nothing runs: who had the last turn doesn't matter any more. */
  rest(): void {
    if (!this.waiting.length) this.had.clear();
  }
  get length(): number {
    return this.waiting.length;
  }
  items(who?: string): T[] {
    return this.waiting.filter((w) => who === undefined || w.who === who).map((w) => w.item);
  }
  /** For the test of its bound. */
  get remembered(): number {
    return this.had.size;
  }
}

/** At most `at` pieces of work at once, `each` of one person's; the others wait their turn. */
export class Turns {
  private readonly order = new TurnOrder<() => void>();
  private readonly running = new Map<string, number>();
  private count = 0;
  private readonly at: number;
  private readonly each: number;
  constructor(o: { at?: number; each?: number } = {}) {
    this.at = o.at ?? 1;
    this.each = o.each ?? this.at;
  }
  get waiting(): number {
    return this.order.length;
  }
  private readonly may = (who: string) => (this.running.get(who) ?? 0) < this.each;
  private begin(who: string): void {
    this.count++;
    this.running.set(who, (this.running.get(who) ?? 0) + 1);
  }
  private next(): void {
    while (this.count < this.at) {
      const w = this.order.shift(this.may);
      if (!w) break;
      this.begin(w.who); // here, not when it goes on: nobody else can take the place in between
      w.item();
    }
    if (!this.count) this.order.rest();
  }
  async run<T>(fn: () => Promise<T>, who: string = whose()): Promise<T> {
    if (this.count < this.at && this.may(who)) {
      this.order.took(who);
      this.begin(who);
    } else await new Promise<void>((ok) => this.order.push(who, ok));
    try {
      return await fn();
    } finally {
      const n = this.running.get(who)! - 1;
      if (n) this.running.set(who, n);
      else this.running.delete(who);
      this.count--;
      this.next();
    }
  }
}
