/**
 * Triangles whose edges follow outlines (D0535): what a net's resistance is solved on.
 *
 * A constrained Delaunay triangulation: the corners go in one by one (Lawson 1977: a corner splits the triangle it lies
 * in, then edges are flipped until every triangle's circle is empty), the outlines' edges are made by flipping what
 * crosses them (Sloan 1993), and `refine` cuts a triangle by the middle of its circle, or an outline's edge at its
 * middle where that lies too near or beyond one (Ruppert 1995). Which side of a line a point lies on is decided exactly,
 * so no triangle ever turns over. Portable (D0019).
 */
import type { Polys } from "../poly.ts";

/** Coordinates are whole sixteenths of a nanometre, so the exact test below can use whole numbers. */
const FINE = 16;

export class Mesh {
  readonly x: number[] = [];
  readonly y: number[] = [];
  /** Three corners a triangle, counter-clockwise; `near` the triangle across the edge opposite each corner (-1: none). */
  readonly tri: number[] = [];
  readonly near: number[] = [];
  /** 1 where that edge is part of an outline, 2 where it may not be cut either (`hold`). */
  readonly line: number[] = [];
  /** What each triangle is: 0 outside, 1 copper, 2 and up a contact (`classify`). */
  readonly kind: number[] = [];
  /** A triangle at each corner. */
  private readonly at: number[] = [];
  private last = 0;
  private readonly x0: number;
  private readonly y0: number;

  /** `outlines`: closed rings; they may cross and overlap one another. */
  constructor(outlines: readonly Polys[]) {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const s of outlines) for (const r of s) for (const p of r) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
    if (!(x1 > x0) || !(y1 > y0)) throw new Error("there is no copper to cut up");
    this.x0 = Math.round((x0 + x1) / 2);
    this.y0 = Math.round((y0 + y1) / 2);
    const d = 20 * Math.max(x1 - x0, y1 - y0) * FINE;
    // One triangle around everything.
    this.x.push(-d, d, 0);
    this.y.push(-d, -d, d);
    this.tri.push(0, 1, 2);
    this.near.push(-1, -1, -1);
    this.line.push(0, 0, 0);
    this.kind.push(0);
    this.at.push(0, 0, 0);
    // Corners in rows, to and fro, so each lies near the one before.
    const pts = new Map<string, { x: number; y: number; v: number }>();
    const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
    for (const s of outlines) for (const r of s) for (const p of r) if (!pts.has(key(p))) pts.set(key(p), { x: (p.x - this.x0) * FINE, y: (p.y - this.y0) * FINE, v: -1 });
    const rows = Math.max(1, Math.ceil(Math.sqrt(pts.size) / 2)), high = ((y1 - y0) * FINE) / rows || 1, low = (y0 - this.y0) * FINE;
    const row = (p: { y: number }) => Math.min(rows - 1, Math.floor((p.y - low) / high));
    const order = [...pts.values()].sort((p, q) => row(p) - row(q) || (row(p) % 2 ? q.x - p.x : p.x - q.x) || p.y - q.y);
    for (const p of order) p.v = this.insert(p.x, p.y);
    for (const s of outlines) for (const r of s) for (let i = 0; i < r.length; i++) this.force(pts.get(key(r[i]!))!.v, pts.get(key(r[(i + 1) % r.length]!))!.v, 0);
  }

  get count(): number {
    return this.tri.length / 3;
  }
  /** A corner in the layout's nanometres. */
  px(v: number): number {
    return this.x[v]! / FINE + this.x0;
  }
  py(v: number): number {
    return this.y[v]! / FINE + this.y0;
  }

  /** > 0 when c lies left of a→b, 0 exactly on it. */
  private side(a: number, b: number, cx: number, cy: number): number {
    const ax = this.x[a]!, ay = this.y[a]!, bx = this.x[b]!, by = this.y[b]!;
    const p = (bx - ax) * (cy - ay), q = (by - ay) * (cx - ax), d = p - q;
    if (Math.abs(d) > 1e-15 * (Math.abs(p) + Math.abs(q))) return d;
    const e = BigInt(bx - ax) * BigInt(cy - ay) - BigInt(by - ay) * BigInt(cx - ax);
    return e > 0n ? 1 : e < 0n ? -1 : 0;
  }
  private inCircle(a: number, b: number, c: number, d: number): boolean {
    const dx = this.x[d]!, dy = this.y[d]!;
    const ax = this.x[a]! - dx, ay = this.y[a]! - dy, bx = this.x[b]! - dx, by = this.y[b]! - dy, cx = this.x[c]! - dx, cy = this.y[c]! - dy;
    const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const p = bx * cy, q = by * cx, r = ax * cy, s = ay * cx, t = ax * by, u = ay * bx;
    // Only when it is so beyond rounding, or two triangles could be flipped to and fro for ever.
    return a2 * (p - q) - b2 * (r - s) + c2 * (t - u) > 1e-14 * (a2 * (Math.abs(p) + Math.abs(q)) + b2 * (Math.abs(r) + Math.abs(s)) + c2 * (Math.abs(t) + Math.abs(u)));
  }

  private set(t: number, a: number, b: number, c: number, na: number, nb: number, nc: number, la: number, lb: number, lc: number) {
    const k = 3 * t;
    this.tri[k] = a; this.tri[k + 1] = b; this.tri[k + 2] = c;
    this.near[k] = na; this.near[k + 1] = nb; this.near[k + 2] = nc;
    this.line[k] = la; this.line[k + 1] = lb; this.line[k + 2] = lc;
    this.at[a] = this.at[b] = this.at[c] = t;
  }
  private relink(t: number, from: number, to: number) {
    if (t < 0) return;
    for (let i = 0; i < 3; i++) if (this.near[3 * t + i] === from) {
      this.near[3 * t + i] = to;
      return;
    }
  }
  /** The corner of t opposite its neighbour u. */
  private facing(t: number, u: number): number {
    return this.near[3 * t] === u ? 0 : this.near[3 * t + 1] === u ? 1 : 2;
  }

  /** Turns the edge opposite corner i of t the other way; the four corners must make a convex shape. */
  private flip(t: number, i: number): number {
    const u = this.near[3 * t + i]!, j = this.facing(u, t), n = (k: number) => (k + 1) % 3;
    const a = this.tri[3 * t + i]!, b = this.tri[3 * t + n(i)]!, c = this.tri[3 * t + n(n(i))]!, d = this.tri[3 * u + j]!;
    const ab = this.near[3 * t + n(n(i))]!, ca = this.near[3 * t + n(i)]!, bd = this.near[3 * u + n(j)]!, dc = this.near[3 * u + n(n(j))]!;
    const lab = this.line[3 * t + n(n(i))]!, lca = this.line[3 * t + n(i)]!, lbd = this.line[3 * u + n(j)]!, ldc = this.line[3 * u + n(n(j))]!;
    // t = (a, b, d), u = (a, d, c)
    this.set(t, a, b, d, bd, u, ab, lbd, 0, lab);
    this.set(u, a, d, c, dc, ca, t, ldc, lca, 0);
    this.relink(bd, u, t);
    this.relink(ca, t, u);
    return u;
  }
  private convex(t: number, i: number): boolean {
    const u = this.near[3 * t + i]!, j = this.facing(u, t);
    const a = this.tri[3 * t + i]!, b = this.tri[3 * t + ((i + 1) % 3)]!, c = this.tri[3 * t + ((i + 2) % 3)]!, d = this.tri[3 * u + j]!;
    return this.side(a, b, this.x[d]!, this.y[d]!) > 0 && this.side(a, d, this.x[c]!, this.y[c]!) > 0;
  }
  /** Flips around a new corner v until every circle is empty. */
  private settle(v: number, todo: number[]) {
    for (let t = todo.pop(); t !== undefined; t = todo.pop()) {
      const i = this.tri[3 * t] === v ? 0 : this.tri[3 * t + 1] === v ? 1 : 2;
      const u = this.near[3 * t + i]!;
      if (this.tri[3 * t + i] !== v || u < 0 || this.line[3 * t + i]) continue;
      const d = this.tri[3 * u + this.facing(u, t)]!;
      if (!this.inCircle(this.tri[3 * t]!, this.tri[3 * t + 1]!, this.tri[3 * t + 2]!, d) || !this.convex(t, i)) continue;
      todo.push(t, this.flip(t, i));
    }
  }

  /** The triangle a point lies in, walking from `from`; stops at an outline when `stop`, giving the edge as [t, i]. */
  private find(px: number, py: number, from: number, stop: boolean): { t: number; wall?: number } {
    let t = from;
    for (let step = 0, most = 4 * this.count + 100; step < most; step++) {
      let next = -1;
      // Starting at another corner each time, so it can't go round in circles.
      for (let k = 0; k < 3; k++) {
        const i = (k + step) % 3;
        if (this.side(this.tri[3 * t + ((i + 1) % 3)]!, this.tri[3 * t + ((i + 2) % 3)]!, px, py) < 0) {
          if (stop && this.line[3 * t + i]) return { t, wall: i };
          next = this.near[3 * t + i]!;
          if (next < 0) throw new Error("a point lies outside the mesh");
          break;
        }
      }
      if (next < 0) return { t };
      t = next;
    }
    throw new Error("the mesh couldn't be searched");
  }

  private insert(px: number, py: number): number {
    const { t } = this.find(px, py, this.last, false);
    for (let i = 0; i < 3; i++) if (this.x[this.tri[3 * t + i]!] === px && this.y[this.tri[3 * t + i]!] === py) return this.tri[3 * t + i]!;
    for (let i = 0; i < 3; i++) if (this.side(this.tri[3 * t + ((i + 1) % 3)]!, this.tri[3 * t + ((i + 2) % 3)]!, px, py) === 0) return this.splitEdge(t, i, px, py)!;
    return this.splitTriangle(t, px, py);
  }
  private corner(px: number, py: number): number {
    this.x.push(px);
    this.y.push(py);
    return this.at.push(0) - 1;
  }
  private splitTriangle(t: number, px: number, py: number): number {
    const v = this.corner(px, py), k = 3 * t;
    const [a, b, c] = [this.tri[k]!, this.tri[k + 1]!, this.tri[k + 2]!], [na, nb, nc] = [this.near[k]!, this.near[k + 1]!, this.near[k + 2]!], [la, lb, lc] = [this.line[k]!, this.line[k + 1]!, this.line[k + 2]!];
    const u = this.count, w = u + 1;
    this.kind[u] = this.kind[w] = this.kind[t]!;
    this.set(t, v, b, c, na, u, w, la, 0, 0);
    this.set(u, v, c, a, nb, w, t, lb, 0, 0);
    this.set(w, v, a, b, nc, t, u, lc, 0, 0);
    this.relink(nb, t, u);
    this.relink(nc, t, w);
    this.last = t;
    this.settle(v, [t, u, w]);
    return v;
  }
  /** Cuts the edge opposite corner i of t at a point on it or next to it; undefined where a triangle would turn over. */
  private splitEdge(t: number, i: number, px: number, py: number): number | undefined {
    const n = (k: number) => (k + 1) % 3, u = this.near[3 * t + i]!;
    const a = this.tri[3 * t + i]!, b = this.tri[3 * t + n(i)]!, c = this.tri[3 * t + n(n(i))]!;
    if (u < 0 || !(this.side(a, b, px, py) > 0) || !(this.side(c, a, px, py) > 0)) return undefined;
    const j = this.facing(u, t), d = this.tri[3 * u + j]!;
    if (!(this.side(d, c, px, py) > 0) || !(this.side(b, d, px, py) > 0)) return undefined;
    const v = this.corner(px, py), l = this.line[3 * t + i]!;
    const nca = this.near[3 * t + n(i)]!, lca = this.line[3 * t + n(i)]!, nab = this.near[3 * t + n(n(i))]!, lab = this.line[3 * t + n(n(i))]!;
    // u is (d, c, b) from corner j.
    const nbd = this.near[3 * u + n(j)]!, lbd = this.line[3 * u + n(j)]!, ndc = this.near[3 * u + n(n(j))]!, ldc = this.line[3 * u + n(n(j))]!;
    const p = this.count, q = p + 1;
    this.kind[p] = this.kind[t]!;
    this.kind[q] = this.kind[u]!;
    this.set(t, v, a, b, nab, q, p, lab, l, 0);
    this.set(p, v, c, a, nca, t, u, lca, 0, l);
    this.set(u, v, d, c, ndc, p, q, ldc, l, 0);
    this.set(q, v, b, d, nbd, u, t, lbd, 0, l);
    this.relink(nca, t, p);
    this.relink(nbd, u, q);
    this.last = t;
    this.settle(v, [t, p, u, q]);
    return v;
  }

  /** Makes a–b an edge of the mesh (more than one where it meets a corner or another outline). */
  private force(a: number, b: number, depth: number): void {
    if (a === b) return;
    if (depth > 200) throw new Error("its outline couldn't be cut into triangles");
    const bx = this.x[b]!, by = this.y[b]!;
    // Around a: the edge itself, or the triangle the line leaves through.
    let t = this.at[a]!, out = -1, i = 0;
    for (let turn = 0, first = t; ; turn++) {
      i = this.tri[3 * t] === a ? 0 : this.tri[3 * t + 1] === a ? 1 : 2;
      const p = this.tri[3 * t + ((i + 1) % 3)]!, q = this.tri[3 * t + ((i + 2) % 3)]!;
      if (p === b || q === b) return this.mark(t, p === b ? (i + 2) % 3 : (i + 1) % 3);
      const sp = this.side(a, b, this.x[p]!, this.y[p]!), sq = this.side(a, b, this.x[q]!, this.y[q]!);
      const ahead = (v: number) => (this.x[v]! - this.x[a]!) * (bx - this.x[a]!) + (this.y[v]! - this.y[a]!) * (by - this.y[a]!) > 0;
      if (sp === 0 && ahead(p)) return this.force(a, p, depth + 1), this.force(p, b, depth + 1);
      if (sq === 0 && ahead(q)) return this.force(a, q, depth + 1), this.force(q, b, depth + 1);
      if (sp < 0 && sq > 0) { out = t; break; }
      t = this.near[3 * t + ((i + 1) % 3)]!;
      if (t === first || t < 0 || turn > this.count) throw new Error("its outline couldn't be cut into triangles");
    }
    // The edges it crosses, as pairs of corners.
    const crossed: [number, number][] = [];
    for (let guard = 0; ; guard++) {
      if (guard > this.count) throw new Error("its outline couldn't be cut into triangles");
      const p = this.tri[3 * out + ((i + 1) % 3)]!, q = this.tri[3 * out + ((i + 2) % 3)]!;
      if (this.line[3 * out + i]) {
        // Another outline is in the way: both get a corner where they cross.
        const m = this.cross(a, b, p, q);
        const v = m && this.splitEdge(out, i, m[0], m[1]);
        const w = v ?? (Math.hypot(this.x[p]! - (m?.[0] ?? 0), this.y[p]! - (m?.[1] ?? 0)) < Math.hypot(this.x[q]! - (m?.[0] ?? 0), this.y[q]! - (m?.[1] ?? 0)) ? p : q);
        return this.force(a, w, depth + 1), this.force(w, b, depth + 1);
      }
      crossed.push([p, q]);
      const u = this.near[3 * out + i]!, j = this.facing(u, out), d = this.tri[3 * u + j]!;
      if (d === b) break;
      const s = this.side(a, b, this.x[d]!, this.y[d]!);
      if (s === 0) return this.force(a, d, depth + 1), this.force(d, b, depth + 1);
      // Out through the edge whose ends lie on both sides: d left goes on through (p, d), else through (d, q).
      out = u;
      i = s > 0 ? this.cornerOf(u, q) : this.cornerOf(u, p);
    }
    const made: [number, number][] = [];
    for (let guard = 0; crossed.length; guard++) {
      if (guard > 200_000) throw new Error("its outline couldn't be cut into triangles");
      const [p, q] = crossed.shift()!, e = this.edge(p, q)!;
      if (!this.convex(e.t, e.i)) { crossed.push([p, q]); continue; }
      const c = this.tri[3 * e.t + e.i]!, d = this.tri[3 * this.near[3 * e.t + e.i]! + this.facing(this.near[3 * e.t + e.i]!, e.t)]!;
      this.flip(e.t, e.i);
      if ((c === a && d === b) || (c === b && d === a)) continue;
      const sc = this.side(a, b, this.x[c]!, this.y[c]!), sd = this.side(a, b, this.x[d]!, this.y[d]!);
      if (c !== a && c !== b && d !== a && d !== b && sc < 0 !== sd < 0) crossed.push([c, d]);
      else made.push([c, d]);
    }
    const own = this.edge(a, b);
    if (!own) throw new Error("its outline couldn't be cut into triangles");
    this.mark(own.t, own.i);
    // What was flipped away may leave circles that aren't empty.
    for (let pass = 0, again = true; again && pass < 20; pass++) {
      again = false;
      for (const m of made) {
        const e = this.edge(m[0], m[1]);
        if (!e || this.line[3 * e.t + e.i] || this.near[3 * e.t + e.i]! < 0) continue;
        const u = this.near[3 * e.t + e.i]!, c = this.tri[3 * e.t + e.i]!, d = this.tri[3 * u + this.facing(u, e.t)]!;
        if (this.inCircle(this.tri[3 * e.t]!, this.tri[3 * e.t + 1]!, this.tri[3 * e.t + 2]!, d) && this.convex(e.t, e.i)) {
          this.flip(e.t, e.i);
          m[0] = c; m[1] = d;
          again = true;
        }
      }
    }
  }
  private cornerOf(t: number, v: number): number {
    return this.tri[3 * t] === v ? 0 : this.tri[3 * t + 1] === v ? 1 : 2;
  }
  private mark(t: number, i: number) {
    this.line[3 * t + i] = 1;
    const u = this.near[3 * t + i]!;
    if (u >= 0) this.line[3 * u + this.facing(u, t)] = 1;
  }
  /** The edge between two corners, from either side. */
  private edge(p: number, q: number): { t: number; i: number } | undefined {
    // Around one of the three outermost corners there is no whole turn.
    if (p < 3) [p, q] = [q, p];
    const first = this.at[p]!;
    let t = first;
    for (let guard = 0; guard <= this.count; guard++) {
      const i = this.cornerOf(t, p), r = this.tri[3 * t + ((i + 1) % 3)]!, s = this.tri[3 * t + ((i + 2) % 3)]!;
      if (r === q) return { t, i: (i + 2) % 3 };
      if (s === q) return { t, i: (i + 1) % 3 };
      t = this.near[3 * t + ((i + 1) % 3)]!;
      if (t < 0 || t === first) return undefined;
    }
    return undefined;
  }
  /** Where lines a–b and p–q cross, on the fine grid. */
  private cross(a: number, b: number, p: number, q: number): [number, number] | undefined {
    const dx = this.x[b]! - this.x[a]!, dy = this.y[b]! - this.y[a]!, ex = this.x[q]! - this.x[p]!, ey = this.y[q]! - this.y[p]!, den = dx * ey - dy * ex;
    if (!den) return undefined;
    const t = ((this.x[a]! - this.x[p]!) * dy - (this.y[a]! - this.y[p]!) * dx) / (ex * dy - ey * dx);
    return [Math.round(this.x[p]! + ex * t), Math.round(this.y[p]! + ey * t)];
  }

  /** Says what each piece between outlines is, by a point inside it. */
  classify(of: (x: number, y: number) => number) {
    const seen = new Uint8Array(this.count);
    for (let s = 0; s < this.count; s++) {
      if (seen[s]) continue;
      const list = [s];
      seen[s] = 1;
      let best = s, most = -1, rim = false;
      for (let k = 0; k < list.length; k++) {
        const t = list[k]!, a = this.area(t);
        if (a > most) (most = a), (best = t);
        for (let i = 0; i < 3; i++) {
          const u = this.near[3 * t + i]!;
          if (u < 0) rim = true;
          else if (!this.line[3 * t + i] && !seen[u]) (seen[u] = 1), list.push(u);
        }
      }
      const c = (f: (v: number) => number) => (f(this.tri[3 * best]!) + f(this.tri[3 * best + 1]!) + f(this.tri[3 * best + 2]!)) / 3;
      const kind = rim ? 0 : of(c((v) => this.px(v)), c((v) => this.py(v)));
      for (const t of list) this.kind[t] = kind;
    }
  }
  /** Keeps the edges around the pieces `of` names as they are. */
  hold(of: (kind: number) => boolean) {
    for (let t = 0; t < this.count; t++) if (of(this.kind[t]!)) for (let i = 0; i < 3; i++) if (this.line[3 * t + i]) {
      const u = this.near[3 * t + i]!;
      this.line[3 * t + i] = 2;
      if (u >= 0) this.line[3 * u + this.facing(u, t)] = 2;
    }
  }
  /** nm². */
  area(t: number): number {
    const a = this.tri[3 * t]!, b = this.tri[3 * t + 1]!, c = this.tri[3 * t + 2]!;
    return ((this.x[b]! - this.x[a]!) * (this.y[c]! - this.y[a]!) - (this.y[b]! - this.y[a]!) * (this.x[c]! - this.x[a]!)) / 2 / FINE ** 2;
  }

  /** Cuts triangle t finer; false when it is as fine as it gets. */
  refine(t: number): boolean {
    const [a, b, c] = [this.tri[3 * t]!, this.tri[3 * t + 1]!, this.tri[3 * t + 2]!];
    const bx = this.x[b]! - this.x[a]!, by = this.y[b]! - this.y[a]!, cx = this.x[c]! - this.x[a]!, cy = this.y[c]! - this.y[a]!, d = 2 * (bx * cy - by * cx);
    const b2 = bx * bx + by * by, c2 = cx * cx + cy * cy;
    const px = Math.round(this.x[a]! + (cy * b2 - by * c2) / d), py = Math.round(this.y[a]! + (bx * c2 - cx * b2) / d);
    if (Number.isFinite(px) && Number.isFinite(py)) {
      const f = this.find(px, py, t, true);
      if (f.wall !== undefined) {
        if (this.halve(f.t, f.wall)) return true;
      } else {
        for (let i = 0; i < 3; i++) if (this.line[3 * f.t + i]) {
          const p = this.tri[3 * f.t + ((i + 1) % 3)]!, q = this.tri[3 * f.t + ((i + 2) % 3)]!;
          if ((this.x[p]! - px) * (this.x[q]! - px) + (this.y[p]! - py) * (this.y[q]! - py) < 0 && this.halve(f.t, i)) return true;
        }
        const s = [0, 1, 2].map((i) => this.side(this.tri[3 * f.t + ((i + 1) % 3)]!, this.tri[3 * f.t + ((i + 2) % 3)]!, px, py));
        if (s.every((v) => v > 0)) return this.splitTriangle(f.t, px, py), true;
        const on = s.findIndex((v) => v === 0);
        if (s.filter((v) => v === 0).length === 1 && this.splitEdge(f.t, on, px, py) !== undefined) return true;
      }
    }
    // At an edge that stays: a corner in the triangle's middle, while that is far enough from everything.
    if ([0, 1, 2].some((i) => this.line[3 * t + i] === 2)) {
      const mx = Math.round((this.x[a]! + this.x[b]! + this.x[c]!) / 3), my = Math.round((this.y[a]! + this.y[b]! + this.y[c]!) / 3);
      if (Math.abs(d) / 2 / Math.sqrt(Math.max(b2, c2)) < 300 * FINE || [0, 1, 2].some((i) => !(this.side(this.tri[3 * t + i]!, this.tri[3 * t + ((i + 1) % 3)]!, mx, my) > 0))) return false;
      return this.splitTriangle(t, mx, my), true;
    }
    const len = [0, 1, 2].map((i) => Math.hypot(this.x[this.tri[3 * t + ((i + 1) % 3)]!]! - this.x[this.tri[3 * t + ((i + 2) % 3)]!]!, this.y[this.tri[3 * t + ((i + 1) % 3)]!]! - this.y[this.tri[3 * t + ((i + 2) % 3)]!]!));
    return this.halve(t, len.indexOf(Math.max(...len)));
  }
  private halve(t: number, i: number): boolean {
    if (this.line[3 * t + i] === 2) return false;
    const p = this.tri[3 * t + ((i + 1) % 3)]!, q = this.tri[3 * t + ((i + 2) % 3)]!;
    // 50 nm: far under anything on a board.
    if (Math.hypot(this.x[p]! - this.x[q]!, this.y[p]! - this.y[q]!) < 100 * FINE) return false;
    return this.splitEdge(t, i, Math.round((this.x[p]! + this.x[q]!) / 2), Math.round((this.y[p]! + this.y[q]!) / 2)) !== undefined;
  }
}
