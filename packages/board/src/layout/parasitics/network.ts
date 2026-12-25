/** A network of conductances, solved between a few of its points (D0535). Portable (D0019). */

/** Thrown when rounding has eaten the answer: triangles as thin as a nanometre, where two outlines all but coincide, do that. */
export const UNSETTLED = new Error("the calculation didn't settle");
/** Thrown when the time is over. */
export const LATE = new Error("the time is over");

/**
 * Conductances between points, taken away one at a time until only the pins are left: a point between others is the same
 * as what its conductances make between those (the star-mesh transform, which is Gauss's elimination), the points with
 * the fewest neighbours first, so few new ones appear. Then any number of pins costs little more than one.
 */
export class Net {
  size: number;
  private next: Map<number, number>[] = [];
  private readonly joined: [number, number, number][] = [];
  /** Points taken away, in order: which, its neighbours then, and each one's share. */
  private readonly gone: { k: number; to: number[]; part: number[] }[] = [];
  constructor(size: number) {
    this.size = size;
  }
  join(a: number, b: number, g: number) {
    if (a !== b) this.joined.push([a, b, g]);
  }
  /** Takes away every point but `keep`. */
  done(keep: Iterable<number>, until = Infinity) {
    const n = this.size, next = (this.next = Array.from({ length: n }, () => new Map<number, number>()));
    for (const [a, b, g] of this.joined) next[a]!.set(b, (next[a]!.get(b) ?? 0) + g), next[b]!.set(a, (next[b]!.get(a) ?? 0) + g);
    const stay = new Uint8Array(n), out = new Uint8Array(n);
    for (const k of keep) stay[k] = 1;
    // By how many neighbours each has; one that has changed is entered again.
    const by: number[][] = [];
    const enter = (k: number) => (by[next[k]!.size] ??= []).push(k);
    for (let k = 0; k < n; k++) if (!stay[k]) enter(k);
    for (let d = 0; d < by.length; d++) {
      const k = by[d]?.pop();
      if (k === undefined) continue;
      d--; // the same number of neighbours again
      if (out[k] || next[k]!.size !== d + 1) continue;
      out[k] = 1;
      if (this.gone.length % 256 === 0 && Date.now() > until) throw LATE;
      const to = [...next[k]!.keys()], g = [...next[k]!.values()], all = g.reduce((s, v) => s + v, 0);
      if (!to.length) continue;
      if (!(all > 0)) throw UNSETTLED;
      const part = g.map((v) => v / all);
      this.gone.push({ k, to, part });
      let least = d + 1;
      for (let i = 0; i < to.length; i++) {
        const m = next[to[i]!]!;
        m.delete(k);
        for (let j = 0; j < to.length; j++) if (j !== i) m.set(to[j]!, (m.get(to[j]!) ?? 0) + g[i]! * part[j]!);
        if (!stay[to[i]!]) enter(to[i]!), (least = Math.min(least, m.size));
      }
      d = Math.min(d, least - 1);
      next[k] = new Map();
    }
  }
  /** What is left between the points kept, by their place in the list. */
  among(keep: readonly number[]): [number, number, number][] {
    const at = new Map(keep.map((k, i) => [k, i]));
    return keep.flatMap((k, i) => [...this.next[k]!].flatMap(([l, g]): [number, number, number][] => (at.get(l)! > i ? [[i, at.get(l)!, g]] : [])));
  }
  /** Voltages at `points` for one ampere into each and out of the first, which is at zero; they hang together. */
  between(points: readonly number[]): Float64Array[] {
    const own = [...new Set(points)], n = own.length - 1, a = Array.from({ length: n }, (_, i) => Float64Array.from({ length: 2 * n }, (_, j) => (j === n + i ? 1 : 0)));
    for (let i = 0; i < n; i++) {
      const row = this.next[own[i + 1]!]!;
      let sum = 0;
      for (const g of row.values()) sum += g;
      for (let j = 0; j < n; j++) a[i]![j] = i === j ? sum : -(row.get(own[j + 1]!) ?? 0);
    }
    for (let k = 0; k < n; k++) {
      const p = a[k]![k]!;
      if (!(p > 0)) throw UNSETTLED;
      for (let j = k; j < 2 * n; j++) a[k]![j]! /= p;
      for (let i = 0; i < n; i++) if (i !== k) {
        const f = a[i]![k]!;
        if (f) for (let j = k; j < 2 * n; j++) a[i]![j]! -= f * a[k]![j]!;
      }
    }
    const at = new Map(own.map((p, i) => [p, i - 1]));
    return points.map((p) => Float64Array.from(points, (q) => (at.get(p)! < 0 || at.get(q)! < 0 ? 0 : a[at.get(p)!]![n + at.get(q)!]!)));
  }
  /** Every point's voltage from the pins'; `into`: the currents that go in, against which it is checked. */
  everywhere(pins: readonly [number, number][], into: ReadonlyMap<number, number>): Float64Array {
    const v = new Float64Array(this.size), sum = new Float64Array(this.size), most = new Float64Array(this.size);
    for (const [k, u] of pins) v[k] = u;
    for (let i = this.gone.length - 1; i >= 0; i--) {
      const { k, to, part } = this.gone[i]!;
      let u = 0;
      for (let j = 0; j < to.length; j++) u += part[j]! * v[to[j]!]!;
      v[k] = u;
    }
    for (const [a, b, g] of this.joined) {
      const i = g * (v[a]! - v[b]!);
      sum[a]! += i;
      sum[b]! -= i;
      const w = Math.abs(g) * (Math.abs(v[a]!) + Math.abs(v[b]!));
      most[a]! += w;
      most[b]! += w;
    }
    // No current may get lost at any point, beyond what rounding the voltages loses.
    for (let k = 0; k < this.size; k++) if (Math.abs(sum[k]! - (into.get(k) ?? 0)) > 1e-6 + 1e-12 * most[k]!) throw UNSETTLED;
    return v;
  }
}
