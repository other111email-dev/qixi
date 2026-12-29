/**
 * The kept states of one live run, for going back, within a budget of bytes (Q0160, point 11). A run is a thread of
 * Qixi's own process, and the bytes of typed arrays are outside of what its `resourceLimits` count: without a budget, a
 * program that writes much memory would take the whole server down.
 *
 * Big memories are kept in pages. A page that didn't change is the same object in the next state, so it is counted once.
 */
import type { ChipSnapshot } from "./live-chip.ts";

/** Most that one run keeps, and all runs of this process together (bytes). Chosen, not measured. */
export const SNAPS_ONE = 128 * 2 ** 20, SNAPS_ALL = 512 * 2 ** 20;
/** The part of the computer's memory that all runs' states may take, on one with little. Chosen. */
const OF_MEMORY = 1 / 8;
/** What one run may keep when `runs` go on at once, on a computer with `memory` bytes. */
export const snapsRoom = (runs: number, memory: number): number => Math.min(SNAPS_ONE, Math.min(SNAPS_ALL, memory * OF_MEMORY) / Math.max(1, runs));

/** What a typed array takes beside its bytes, about: its object, its buffer's, and the allocator's part. */
const ARRAY_MORE = 250;
/** At the limit: states newer than this stay as they are (s), older ones are first taken out until this far apart (s). */
const DENSE_S = 0.25, APART_S = 1;

/** About how many bytes plain data takes: arrays, typed arrays, objects and text, each counted where it stands. */
export function bytesOf(x: unknown): number {
  if (typeof x === "string") return 24 + x.length;
  if (typeof x !== "object" || x === null) return 8;
  if (ArrayBuffer.isView(x)) return ARRAY_MORE + x.byteLength;
  let n = 48;
  for (const v of Array.isArray(x) ? x : Object.values(x)) n += 8 + bytesOf(v);
  return n;
}

export class LiveSnaps<S extends ChipSnapshot> {
  /** By `cycles`; never empty after the first `push`. */
  readonly list: S[] = [];
  /** About what they take together. */
  bytes = 0;
  /** States were taken out for the limit, so that going back runs longer. */
  thinned = false;
  /** The oldest were let go: no moment before this cycle can be gone to. */
  from = 0;
  private readonly hz: number;
  private most: number;

  constructor(hz: number, most = SNAPS_ONE) {
    this.hz = hz;
    this.most = most;
  }

  get last(): S { return this.list[this.list.length - 1]!; }

  /** Another limit, from now on. */
  room(most: number): void {
    this.most = most;
    this.fit();
  }
  push(s: S): void {
    this.list.push(s);
    this.bytes += this.alone(this.list.length - 1);
    this.fit();
  }
  /** Those after this cycle go: the run takes another way from here. */
  forget(cycles: number): void {
    while (this.list.length > 1 && this.last.cycles > cycles) this.take(this.list.length - 1);
  }
  /** Those before this cycle stay only `apart` seconds from each other. The first one stays. */
  thin(before: number, apart: number): boolean {
    let some = false;
    for (let i = 1; i < this.list.length - 1 && this.list[i]!.cycles < before;) {
      if (this.list[i + 1]!.cycles - this.list[i - 1]!.cycles > apart * this.hz) { i++; continue; }
      this.take(i);
      some = true;
    }
    return some;
  }

  /** What goes when this one goes: its own, and the pages that neither neighbour has. */
  private alone(i: number): number {
    const s = this.list[i]!, a = this.list[i - 1]?.pages, b = this.list[i + 1]?.pages;
    let n = s.bytes;
    s.pages?.forEach((p, k) => {
      n += 8;
      if (p !== a?.[k] && p !== b?.[k]) n += ARRAY_MORE + p.byteLength;
    });
    return n;
  }
  private take(i: number): void {
    this.bytes -= this.alone(i);
    this.list.splice(i, 1);
  }
  /** Back under the limit: first further apart, then the oldest go. Two always stay: the run goes on from them. */
  private fit(): void {
    if (this.bytes <= this.most || this.list.length <= 2) return;
    if (this.thin(this.last.cycles - DENSE_S * this.hz, APART_S)) this.thinned = true;
    while (this.bytes > this.most && this.list.length > 2) {
      this.take(0);
      this.from = this.list[0]!.cycles;
    }
  }

  /** Said in the run's notes. */
  get notes(): string[] {
    const mb = Math.round(this.most / 2 ** 20);
    if (this.from) return [`This run can go back to ${(this.from / this.hz).toFixed(1)} s and no further: what it needs for earlier moments was let go to save memory (it may keep about ${mb} MB).`];
    return this.thinned ? [`Going back takes longer in this run: to save memory it keeps fewer moments to start from (about ${mb} MB of them).`] : [];
  }
}
