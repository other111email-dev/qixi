/**
 * The lines a program has sent, for a run that goes back and on again. After going back the lines further on are kept, out
 * of sight: a jump forward lands on a kept state of the run, and doesn't send again what came before it. When the run goes
 * another way, its lines take their places one by one.
 */
export interface SerialLine { t: number; bytes: number[] }

export class SerialLines {
  private all: SerialLine[] = [];
  /** How many of the oldest were let go. */
  private dropped = 0;
  /** How many were sent up to where the run is. */
  private sent = 0;
  private readonly most: number;
  constructor(most: number) { this.most = most; }

  push(l: SerialLine): void {
    // Back before what was let go, and on again: these were let go already, so they are only counted.
    if (this.sent < this.dropped) return void this.sent++;
    this.all[this.sent++ - this.dropped] = l;
    if (this.sent - this.dropped > this.most) this.dropped += this.all.splice(0, this.most / 4).length;
  }
  get count(): number { return this.sent; }
  /** The run is where this many were sent. */
  goTo(count: number): void { this.sent = Math.max(0, Math.min(count, this.dropped + this.all.length)); }
  newest(count: number): SerialLine[] {
    const n = Math.max(0, this.sent - this.dropped);
    return this.all.slice(Math.max(0, n - count), n);
  }
  /** As they are now; what is given back puts them there again. */
  keep(): () => void {
    const all = [...this.all], { dropped, sent } = this;
    return () => { this.all = all; this.dropped = dropped; this.sent = sent; };
  }
}
