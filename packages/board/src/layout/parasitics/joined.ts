/**
 * Shapes joined into one outline, and checked (D0535). Where two outlines run within a nanometre of one another, `unionAll`
 * can leave a ring open and close it straight through the copper. Seen on KiCad's StickHub, where a third of a net's
 * copper on one layer went missing. A resistance or capacitance from that would be wrong without a word, so here each edge
 * of the result must lie on an edge that went in, and what went in must be inside the result. Portable (D0019).
 */
import { type Feature, featureDistance, featurePolys, pointSegDist2, type Polys, type Pt, unionAll } from "../poly.ts";

/** Thrown when the shapes can't be joined. */
export const UNJOINED = new Error("the outlines of its copper couldn't be joined into one");

/** How far rounding may move an outline, nm: whole nanometres, a few times over. */
const ROUNDING = 10;

/** The edges of outlines in rows, so that a point looks at few of them. */
class Rows {
  private readonly rows: [Pt, Pt][][];
  private readonly y0: number;
  private readonly high: number;
  constructor(list: readonly Polys[]) {
    let y0 = Infinity, y1 = -Infinity, n = 0;
    for (const s of list) for (const r of s) for (const p of r) (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y)), n++;
    this.rows = Array.from({ length: Math.max(1, Math.min(2_000, Math.ceil(n / 8))) }, () => []);
    this.y0 = y0;
    this.high = Math.max(1, (y1 - y0) / this.rows.length);
    for (const s of list) for (const r of s) for (let i = 0; i < r.length; i++) {
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      for (let k = this.row(Math.min(a.y, b.y) - ROUNDING), end = this.row(Math.max(a.y, b.y) + ROUNDING); k <= end; k++) this.rows[k]!.push([a, b]);
    }
  }
  private row(y: number): number {
    return Math.max(0, Math.min(this.rows.length - 1, Math.floor((y - this.y0) / this.high)));
  }
  on(p: Pt): boolean {
    return this.rows[this.row(p.y)]!.some(([a, b]) => Math.min(a.x, b.x) - ROUNDING <= p.x && Math.max(a.x, b.x) + ROUNDING >= p.x && pointSegDist2(p, a, b) <= ROUNDING ** 2);
  }
  /** Inside, by the non-zero rule. */
  has(p: Pt): boolean {
    let turns = 0;
    for (const [a, b] of this.rows[this.row(p.y)]!) if (a.y <= p.y !== b.y <= p.y) {
      const s = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
      if (b.y > a.y ? s > 0 : s < 0) turns += b.y > a.y ? 1 : -1;
    }
    return turns !== 0;
  }
}

/** Points along an outline's edges, moved to their left by `aside`. */
function* along(polys: Polys, aside: number): Generator<Pt> {
  for (const r of polys) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!, d = Math.hypot(b.x - a.x, b.y - a.y);
    if (d < 4 * ROUNDING) continue;
    for (const t of [0.25, 0.5, 0.75]) yield { x: a.x + (b.x - a.x) * t - ((b.y - a.y) / d) * aside, y: a.y + (b.y - a.y) * t + ((b.x - a.x) / d) * aside };
  }
}

/** Whether `all` is what `list` covers together, no less and no more. */
export function covers(all: Polys, list: readonly Polys[]): boolean {
  if (!all.length) return list.every((p) => !p.length);
  const parts = new Rows(list), whole = new Rows([all]);
  for (const p of along(all, 0)) if (!parts.on(p)) return false;
  // On both sides of every edge: in one of them is in the whole, in none of them isn't.
  for (const polys of list) for (const side of [1_000, -1_000]) for (const p of along(polys, side)) if (parts.has(p) !== whole.has(p) && !parts.on(p)) return false;
  return true;
}

/** The shapes, each moved by up to 3 nm its own way: far under what a board is made to, and edges that all but coincide no longer do. */
const moved = (list: readonly Polys[], seed: number): Polys[] => list.map((s, i) => {
  const k = (i + 1) * (2 * seed + 5), x = (k % 7) - 3, y = (Math.floor(k / 7) % 7) - 3;
  return s.map((r) => r.map((p) => ({ x: p.x + x, y: p.y + y })));
});

/** The union; where that comes out wrong, in another order or with the shapes moved a few nanometres. */
export function joined(list: readonly Polys[]): Polys {
  const some = list.filter((p) => p.length);
  for (const l of [() => some, () => [...some].reverse(), () => moved(some, 1), () => moved(some, 2), () => moved(some, 3)]) {
    const all = unionAll(l());
    if (covers(all, some)) return all;
  }
  throw UNJOINED;
}

const kept = new WeakMap<Feature, Map<number, Polys>>();
/** A feature's outline, checked against the feature itself: its rounding is a union too. */
export function outline(f: Feature, tol: number): Polys {
  const before = kept.get(f)?.get(tol);
  if (before) return before;
  const polys = featurePolys(f, tol);
  if (f.rings?.length && !(f.r > 0) && !f.segs?.length && !covers(polys, [f.rings])) throw UNJOINED;
  if ((f.rings?.length && f.r > 0) || (f.segs?.length ?? 0) > 1) for (const p of along(polys, 0)) {
    if (Math.abs(featureDistance({ segs: [[p, p]], r: 0 }, f).d) > tol + ROUNDING) throw UNJOINED;
  }
  (kept.get(f) ?? kept.set(f, new Map()).get(f)!).set(tol, polys);
  return polys;
}
