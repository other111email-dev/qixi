/**
 * What a Plot window needs of a long signal (D0587; Ben, 2027-01-01: "sample it so when zoomed out can display only what
 * we need? only load more when zoom in"): per piece of the width, a pixel or less, the lowest and the highest sample, and
 * every sample where the view is zoomed in far enough. They are the run's own samples with their own x, never averages,
 * so a short pulse is there at any zoom, and what is read off a dot is what was simulated.
 */

/** The part of x a view shows. */
export type XRange = [number, number];

const risings = new WeakMap<ArrayLike<number> & object, boolean>();
/** Does x only go up (a transient, a frequency sweep)? A sweep down or back and forth has no part "between x0 and x1". */
export function rises(x: ArrayLike<number> & object): boolean {
  let r = risings.get(x);
  if (r === undefined) {
    r = true;
    for (let i = 1; i < x.length && r; i++) if (!(x[i]! >= x[i - 1]!)) r = false;
    risings.set(x, r);
  }
  return r;
}

/** The first place in x (which rises) at or after `at`. */
function placeOf(x: ArrayLike<number>, at: number): number {
  let lo = 0, hi = x.length;
  while (lo < hi) {
    const m = (lo + hi) >> 1;
    if (x[m]! < at) lo = m + 1;
    else hi = m;
  }
  return lo;
}

/** Places of the samples that show `y` between `from` and `to` in `pieces` pieces, in order; all of them when that is hardly more. */
function part(x: ArrayLike<number>, y: ArrayLike<number>, from: number, to: number, pieces: number, by: (i: number) => number): number[] {
  const out: number[] = [];
  if (to - from <= 2 * pieces) {
    for (let i = from; i < to; i++) out.push(i);
    return out;
  }
  let now = NaN, lo = -1, hi = -1;
  const put = () => {
    if (lo < 0) return;
    out.push(Math.min(lo, hi));
    if (lo !== hi) out.push(Math.max(lo, hi));
  };
  for (let i = from; i < to; i++) {
    const p = by(i);
    if (p !== now) (put(), (lo = hi = -1), (now = p));
    const v = y[i]!;
    if (v !== v) continue;
    if (lo < 0 || v < y[lo]!) lo = i;
    if (hi < 0 || v > y[hi]!) hi = i;
  }
  put();
  // Where the signal begins and ends, whatever it does there.
  if (out[0] !== from) out.unshift(from);
  if (out[out.length - 1] !== to - 1) out.push(to - 1);
  return out;
}

/**
 * Places of the samples of one signal for a window: the whole run in `pieces` pieces, and the part `range` shows in as
 * many again. x in equal steps, or equal ratios on a log axis. `all`: every sample of that part (or of the run) is there.
 */
export function viewSamples(x: ArrayLike<number> & object, y: ArrayLike<number>, pieces: number, range?: XRange, log = false): { at: number[]; all: boolean } {
  const n = Math.min(x.length, y.length);
  const inPart = (from: number, to: number) => {
    if (!rises(x)) return part(x, y, from, to, pieces, (i) => Math.floor(((i - from) * pieces) / (to - from)));
    const f = log && x[from]! > 0 ? Math.log : (v: number) => v, a = f(x[from]!), w = (f(x[to - 1]!) - a) / pieces;
    return part(x, y, from, to, pieces, (i) => Math.floor((f(x[i]!) - a) / w));
  };
  if (!n) return { at: [], all: true };
  const all = inPart(0, n);
  if (!range || all.length === n) return { at: all, all: all.length === n };
  // One more on each side, so a line goes on to the frame.
  let first = 0, last = -1;
  if (rises(x)) [first, last] = [placeOf(x, range[0]), placeOf(x, range[1])];
  else for (let i = 0; i < n; i++) if (x[i]! >= range[0] && x[i]! <= range[1]) (last < 0 && (first = i), (last = i)); // a sweep down, or back and forth: from the first to the last in it
  const from = Math.max(0, first - 1), to = last < 0 ? 0 : Math.min(n, last + 2);
  const near = to > from ? inPart(from, to) : [], out: number[] = [];
  for (let i = 0, j = 0; i < all.length || j < near.length; ) {
    const a = all[i] ?? Infinity, b = near[j] ?? Infinity;
    out.push(Math.min(a, b));
    if (a <= b) i++;
    if (b <= a) j++;
  }
  return { at: out, all: near.length === Math.max(0, to - from) };
}

/** The part of a signal a window has in detail; `all`: with every sample. No range: of the whole signal. */
export interface ViewPart {
  range?: XRange;
  all?: boolean;
}

/**
 * The part to have in detail next, for a window that shows `want` of a signal from `whole[0]` to `whole[1]` and has
 * `have`; none when that is enough. Half a width more on each side, to pan into.
 */
export function nextPart(want: XRange, whole: XRange, have: ViewPart, log = false): XRange | undefined {
  if (have.all && !have.range) return undefined;
  const on = log && want[0] > 0 && whole[0] > 0, f = (v: number) => (on ? Math.log(v) : v), back = (v: number) => (on ? Math.exp(v) : v);
  const [a, b, first, last] = [f(want[0]), f(want[1]), f(whole[0]), f(whole[1])], wide = b - a;
  // Most of it in view: what came first shows it.
  if (!(wide > 0) || wide >= (last - first) / 2) return undefined;
  if (have.range && (!on || have.range[0] > 0)) {
    const from = f(have.range[0]), to = f(have.range[1]);
    if (from <= Math.max(a, first) && to >= Math.min(b, last) && (have.all || wide >= (to - from) / 4)) return undefined;
  }
  return [back(a - wide / 2), back(b + wide / 2)];
}
