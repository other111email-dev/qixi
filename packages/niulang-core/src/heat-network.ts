/**
 * A place's temperature over time as a small network (batch 49 item 5): CalculiX's curve for 1 W, taken as a sum of a few
 * exponentials, which a live run can step in no time and to any time. In the thermal world this is a Foster network; the
 * parts of a true one are all positive, but only where the heat goes in: at another place the temperature starts later, and
 * the sum needs negative parts. So these are numbers of a curve, not resistors and capacitors of the part.
 *
 * **Why it can be that good**: the part's heat equation is linear, so its answer to a watt switched on is exactly a sum of
 * k (1 − e^(−t/τ)), with more terms than anyone needs. CalculiX steps it in time (backward Euler: each step of length d
 * takes 1/(1 + d/τ) of a term's way that is left, where the true answer takes e^(−d/τ)). The terms are therefore fitted to
 * CalculiX's curve as *it* steps, and then stepped exactly: the network is free of the error of CalculiX's steps.
 *
 * Portable (Zhinü D0019).
 */

/** Of the terms' times, how many for each factor of ten (a choice: closer ones can't be told apart). */
const PER_DECADE = 4;

/** Which part of its way a term of time `tau` has gone after each of CalculiX's steps. */
export function euler(times: readonly number[], tau: number): number[] {
  let left = 1, t0 = 0;
  return times.map((t) => { left /= 1 + (t - t0) / tau; t0 = t; return 1 - left; });
}

/** Least squares by Householder reflections: the x that makes |Ax − b| least; `a` by rows. */
export function leastSquares(a: number[][], b: number[]): number[] {
  const m = a.length, n = a[0]?.length ?? 0, r = a.map((x) => [...x]), y = [...b];
  for (let j = 0; j < n; j++) {
    let s = 0;
    for (let i = j; i < m; i++) s += r[i]![j]! ** 2;
    const d = r[j]![j]! > 0 ? -Math.sqrt(s) : Math.sqrt(s);
    if (d === 0) continue;
    const v = Array.from({ length: m - j }, (_, i) => r[i + j]![j]! - (i ? 0 : d)), vv = v.reduce((x, z) => x + z * z, 0);
    if (vv === 0) continue;
    const flip = (get: (i: number) => number, put: (i: number, x: number) => void) => {
      let p = 0;
      for (let i = 0; i < v.length; i++) p += v[i]! * get(i + j);
      p = (2 * p) / vv;
      for (let i = 0; i < v.length; i++) put(i + j, get(i + j) - p * v[i]!);
    };
    for (let c = j; c < n; c++) flip((i) => r[i]![c]!, (i, x) => { r[i]![c] = x; });
    flip((i) => y[i]!, (i, x) => { y[i] = x; });
  }
  const x = new Array<number>(n).fill(0);
  for (let j = n - 1; j >= 0; j--) {
    let s = y[j]!;
    for (let c = j + 1; c < n; c++) s -= r[j]![c]! * x[c]!;
    x[j] = Math.abs(r[j]![j]!) > 1e-14 ? s / r[j]![j]! : 0;
  }
  return x;
}

export interface Network { /** s. */ tau: number[]; /** K per watt; they add up to the steady value. */ k: number[]; /** About how much it is off at the worst moment, as a share of the curve's largest: at the steps from the curve it was made from, and between them from other terms that fit the steps as well. An estimate, not a bound; the mesh's own error comes on top. */ off: number }

/**
 * The network of a curve: `y` at the end of each of CalculiX's steps (`times`), then the steady value. The times of the
 * terms are given, evenly spread over what the steps can show, and only their sizes are fitted, so there is one answer.
 *
 * What happens between two steps, and above all before the first, the curve doesn't show: a first step longer than the
 * whole warming up is met by almost any terms. So other terms are fitted too, half a place along and from a tenth of the
 * first step on, and where the two differ between the steps nobody knows which is right. On exact curves with steps far too
 * long that difference is about what the network is really off (heat-network.test.ts). It is an estimate: of 305 random curves a
 * review tried, 17 were really further off, by up to some 15 % of it with a held face (12.6 % said, 14.5 % real). And it is
 * against the curve given, so what the mesh does to that curve comes on top.
 */
export function networkOf(times: readonly number[], y: readonly number[]): Network {
  const most = Math.max(...y.map(Math.abs));
  if (!(most > 0)) return { tau: [], k: [], off: 0 };
  const first = times[0]!, last = times[times.length - 1]!, one = fit(times, y, most, first, 0), two = fit(times, y, most, first / 10, 0.5);
  let off = one.off;
  for (let t = first / 100; t < last; t *= 1.1) off = Math.max(off, Math.abs(networkAt(one, t) - networkAt(two, t)) / most);
  return { ...one, off };
}
function fit(times: readonly number[], y: readonly number[], most: number, first: number, along: number): Network {
  const end = y[y.length - 1]!, last = times[times.length - 1]!;
  const n = Math.ceil(Math.log10(last / first) * PER_DECADE), tau = Array.from({ length: n }, (_, i) => first * (last / first) ** ((i - along) / (n - 1)));
  // In terms of what is left to go: y(end) − y(t) = Σ k·left(t), and Σ k = y(end) as one more row, held tightly.
  const left = tau.map((x) => euler(times, x).map((g) => 1 - g)), RIDGE = 1e-5, TIGHT = 1e3;
  const rows = times.map((_, i) => left.map((l) => l[i]!)), b = times.map((_, i) => (end - y[i]!) / most);
  rows.push(tau.map(() => TIGHT));
  b.push((TIGHT * end) / most);
  // A little pull to small terms: two that nearly cancel say nothing about the part.
  for (let j = 0; j < n; j++) { rows.push(tau.map((_, c) => (c === j ? RIDGE : 0))); b.push(0); }
  const raw = leastSquares(rows, b), sum = raw.reduce((s, x) => s + x, 0), rest = end / most - sum;
  const big = raw.reduce((s, x) => s + Math.abs(x), 0) || 1, k = raw.map((x) => (x + (rest * Math.abs(x)) / big) * most);
  let off = 0;
  times.forEach((_, i) => { off = Math.max(off, Math.abs(end - k.reduce((s, x, j) => s + x * left[j]![i]!, 0) - y[i]!)); });
  // Terms too small to matter go; what they held goes to the largest.
  const keep = k.map((x, i) => ({ x, i })).filter(({ x }) => Math.abs(x) > 1e-6 * most), lost = end - keep.reduce((s, { x }) => s + x, 0);
  const top = keep.reduce((p, q) => (Math.abs(q.x) > Math.abs(p.x) ? q : p));
  top.x += lost;
  return { tau: keep.map(({ i }) => tau[i]!), k: keep.map(({ x }) => x), off: off / most };
}

/** K per watt, `t` s after a watt went on and stayed on. */
export const networkAt = (n: Pick<Network, "tau" | "k">, t: number): number => n.k.reduce((s, k, i) => s + k * -Math.expm1(-t / n.tau[i]!), 0);
/** How far off a network may be estimated to be and still be used (a choice). */
export const NETWORK_OFF = 0.02;
