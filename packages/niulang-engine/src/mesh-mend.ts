/**
 * Mending a triangle mesh, and measuring how far one lies from another (Niulang 0249). Runs in the mesh thread
 * (mesh-worker.ts); no wasm, no files. `mendMesh` says all it found, what it did, and what is left open and where; it never
 * shuts a hole wider than it was told to.
 */
import { MeshBvh, trianglesCross } from "@niulang/core";
import type { MeshFound, Triangles } from "./mesh-edit.ts";

type V = [number, number, number];
const sub = (a: V, b: V): V => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: V, b: V) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: V, b: V): V => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V) => Math.hypot(a[0], a[1], a[2]);

/** The most sides a hole may have to be filled: the work grows with the cube. */
export const HOLE_SIDES = 400;
/** How many places are named in an answer; the rest are counted. */
const PLACES = 20;

/** The points nearer than `tol` to an earlier one, taken as that one (only those `on` says). */
function joinNear(P: Float64Array, on: (i: number) => boolean, tol: number): { of: Uint32Array; joined: number; moved: number } {
  const n = P.length / 3, of = Uint32Array.from({ length: n }, (_, i) => i), cells = new Map<string, number[]>(), cell = Math.max(tol, 1e-9);
  let joined = 0, moved = 0;
  for (let i = 0; i < n; i++) {
    if (!on(i)) continue;
    const c = [0, 1, 2].map((k) => Math.floor(P[3 * i + k]! / cell));
    let best = -1, near = tol;
    for (let x = -1; x <= 1; x++) for (let y = -1; y <= 1; y++) for (let z = -1; z <= 1; z++) for (const j of cells.get(`${c[0]! + x},${c[1]! + y},${c[2]! + z}`) ?? []) {
      const d = Math.hypot(P[3 * j]! - P[3 * i]!, P[3 * j + 1]! - P[3 * i + 1]!, P[3 * j + 2]! - P[3 * i + 2]!);
      if (d <= near) { near = d; best = j; }
    }
    if (best >= 0) { of[i] = best; joined++; moved = Math.max(moved, near); continue; }
    const key = c.join();
    const l = cells.get(key);
    if (l) l.push(i); else cells.set(key, [i]);
  }
  return { of, joined, moved };
}

/** Every side of the triangles: undirected key → the triangles on it (3 × triangle + corner it starts at). */
function sidesOf(T: readonly number[][], n: number): Map<number, number[]> {
  const m = new Map<number, number[]>();
  T.forEach((t, i) => { for (let k = 0; k < 3; k++) { const a = t[k]!, b = t[(k + 1) % 3]!, key = a < b ? a * n + b : b * n + a, l = m.get(key); if (l) l.push(3 * i + k); else m.set(key, [3 * i + k]); } });
  return m;
}

/** The triangles that hang together over sides only two share. */
function patches(T: readonly number[][], sides: ReadonlyMap<number, number[]>): Int32Array {
  const next = Array.from(T, () => [] as number[]), of = new Int32Array(T.length).fill(-1);
  for (const l of sides.values()) if (l.length === 2) { const a = Math.floor(l[0]! / 3), b = Math.floor(l[1]! / 3); next[a]!.push(b); next[b]!.push(a); }
  let k = 0;
  for (let s = 0; s < T.length; s++) {
    if (of[s]! >= 0) continue;
    const todo = [s];
    of[s] = k;
    while (todo.length) for (const u of next[todo.pop()!]!) if (of[u]! < 0) { of[u] = k; todo.push(u); }
    k++;
  }
  return of;
}

/** A size to three figures, rounded up: typed back as the limit, it is enough. */
export const sizeUp = (x: number): number => { if (!(x > 0)) return 0; const p = 10 ** (Math.floor(Math.log10(x)) - 2); return +(Math.ceil(x / p - 1e-6) * p).toPrecision(3); };

/** The way to close a ring of points with triangles of the least area (Barequet and Sharir 1995), using no side the mesh has already. Undefined: none. */
function closeRing(ring: readonly number[], at: (i: number) => V, has: (a: number, b: number) => boolean): { tris: number[][]; area: number } | undefined {
  const n = ring.length, p = ring.map(at), W = new Float64Array(n * n), K = new Int32Array(n * n).fill(-1);
  const wide = Math.max(...p.map((x) => len(sub(x, p[0]!)))) || 1;
  // Of equal areas (a flat hole has many), the one with short sides: a millionth of their squares.
  const cost = (i: number, j: number, k: number) => { const a = sub(p[j]!, p[i]!), b = sub(p[k]!, p[i]!), c = sub(p[k]!, p[j]!); return len(cross(a, b)) / 2 + 1e-6 * (dot(a, a) + dot(b, b) + dot(c, c)); };
  for (let span = 2; span < n; span++) for (let i = 0; i + span < n; i++) {
    const k = i + span;
    let best = Infinity, by = -1;
    if (span === n - 1 || !has(ring[i]!, ring[k]!)) for (let j = i + 1; j < k; j++) {
      const w = W[i * n + j]! + W[j * n + k]!;
      if (w >= best) continue;
      const c = w + cost(i, j, k);
      if (c < best) { best = c; by = j; }
    }
    W[i * n + k] = best;
    K[i * n + k] = by;
  }
  if (!Number.isFinite(W[n - 1]!) || wide === 0) return undefined;
  const tris: number[][] = [], todo: [number, number][] = [[0, n - 1]];
  let area = 0;
  while (todo.length) {
    const [i, k] = todo.pop()!;
    if (k - i < 2) continue;
    const j = K[i * n + k]!;
    if (j < 0) return undefined;
    tris.push([ring[i]!, ring[j]!, ring[k]!]);
    area += len(cross(sub(p[j]!, p[i]!), sub(p[k]!, p[i]!))) / 2;
    todo.push([i, j], [j, k]);
  }
  return { tris, area };
}

/** For each closed piece of surface, the others it lies in: three of its points asked, two agreeing. */
function holders(P: Float64Array, T: readonly number[][], pieces: readonly { g: readonly number[]; lo: V; hi: V }[]): number[][] {
  const trees = new Map<number, MeshBvh>(), order = pieces.map((_, i) => i).sort((a, b) => pieces[a]!.lo[0] - pieces[b]!.lo[0]);
  const corners = (t: number) => T[t]!.map((i) => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!] as V) as [V, V, V];
  return pieces.map((x, i) => {
    const out: number[] = [];
    let ask: V[] | undefined;
    for (const j of order) {
      const y = pieces[j]!;
      if (y.lo[0] > x.lo[0]) break;
      if (j === i || y.lo[1] > x.lo[1] || y.lo[2] > x.lo[2] || y.hi[0] < x.hi[0] || y.hi[1] < x.hi[1] || y.hi[2] < x.hi[2]) continue;
      ask ??= [x.g[0]!, x.g[x.g.length >> 1]!, x.g.at(-1)!].map((t) => { const [a, b, c] = corners(t); return [0, 1, 2].map((k) => 0.3137 * a[k]! + 0.2719 * b[k]! + 0.4144 * c[k]!) as V; });
      let tree = trees.get(j);
      if (!tree) trees.set(j, (tree = new MeshBvh({ position: y.g.flatMap((t) => corners(t).flat()), index: Array.from({ length: 3 * y.g.length }, (_, k) => k) })));
      if (ask.filter((p) => tree.inside(p)).length > 1) out.push(j);
    }
    return out;
  });
}

export function mendMesh(t: Triangles, o: { hole: number; join?: number | undefined }): { mesh: { position: Float64Array; index: Uint32Array }; found: MeshFound } {
  const P = Float64Array.from(t.position), n = P.length / 3;
  let far = 0;
  for (const i of t.index as ArrayLike<number> & Iterable<number>) for (let k = 0; k < 3; k++) far = Math.max(far, Math.abs(P[3 * i + k]!));
  const rounding = Math.max(1e-5 * far, 1e-9), at = (i: number): V => [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!]; // as the reader takes a file's points (Niulang 0242)
  const spot = (...i: number[]): V => { const s: V = [0, 0, 0]; for (const x of i) for (let k = 0; k < 3; k++) s[k]! += P[3 * x + k]! / i.length; return s.map((x) => +x.toFixed(3)) as V; };
  const found: MeshFound = { triangles: t.index.length / 3, joined: 0, broken: 0, doubled: 0, flaps: 0, turned: 0, cracks: 0, filled: 0, holes: [], left: [], leftMore: 0, closed: false };
  const left = (what: string, where: V) => { if (found.left.length < PLACES) found.left.push({ what, at: where }); else found.leftMore++; };
  const area = (x: readonly number[]) => len(cross(sub(at(x[1]!), at(x[0]!)), sub(at(x[2]!), at(x[0]!)))) / 2;
  const whole = (T: number[][]) => T.filter((x) => { const ok = x[0] !== x[1] && x[1] !== x[2] && x[0] !== x[2]; if (!ok) found.broken++; return ok; });

  // An STL's triangles each have points of their own: the same place is the same point, and nothing to speak of.
  const first = new Map<string, number>(), one = Uint32Array.from({ length: n }, (_, i) => { const k = `${P[3 * i]! + 0},${P[3 * i + 1]! + 0},${P[3 * i + 2]! + 0}`, j = first.get(k); if (j === undefined) first.set(k, i); return j ?? i; });
  let T: number[][] = [];
  for (let i = 0; i + 2 < t.index.length; i += 3) T.push([one[t.index[i]!]!, one[t.index[i + 1]!]!, one[t.index[i + 2]!]!]);
  T = whole(T);
  // Points of open sides that lie nearly on each other: one point.
  const rims = new Uint8Array(n);
  for (const l of sidesOf(T, n).values()) if (l.length === 1) { const h = l[0]!, x = T[Math.floor(h / 3)]!; rims[x[h % 3]!] = 1; rims[x[(h + 1) % 3]!] = 1; }
  const near = joinNear(P, (i) => rims[i] === 1, Math.max(o.join ?? 0, rounding));
  let detail: V | undefined;
  if (near.joined) {
    found.joined = near.joined;
    const were = T, gone = whole(T.map((x) => x.map((i) => near.of[i]!)));
    if (near.moved > rounding) {
      found.moved = near.moved;
      // A distance as large as the part's own detail there welds a thin wall or a slot shut: triangles would vanish (Niulang 0249).
      const id = (x: readonly number[]) => [...x].sort((a, b) => a - b).join(), before = new Map<string, string>();
      for (const x of were) {
        const y = x.map((i) => near.of[i]!);
        if (y[0] === y[1] || y[1] === y[2] || y[0] === y[2]) { detail = spot(...x); break; }
        const k = id(y), o = before.get(k);
        if (o !== undefined && o !== id(x)) { detail = spot(...x); break; }
        before.set(k, id(x));
      }
      // Nor are two walls that look opposite ways one crack (the two rims of a tube's open end, a slot's two sides).
      const by = new Map<number, V[]>();
      for (const i of near.of.keys()) if (near.of[i] !== i) { by.set(i, []); by.set(near.of[i]!, []); }
      for (const x of were) for (const i of x) { const l = by.get(i); if (l && l.length < 32) { const n = cross(sub(at(x[1]!), at(x[0]!)), sub(at(x[2]!), at(x[0]!))), s = len(n); if (s > 0) l.push(n.map((v) => v / s) as V); } }
      if (!detail) for (const [i, l] of by) {
        const j = near.of[i]!, d = j === i ? [] : l.flatMap((m) => by.get(j)!.map((n) => dot(m, n)));
        if (d.some((v) => v < -0.9) && !d.some((v) => v > 0.5) && len(sub(at(i), at(j))) > rounding) { detail = spot(i, j); break; }
      }
    }
    T = gone;
  }
  if (detail) left("the distance to join is as large as the part's own detail (a thin wall, a slot, small triangles), which would vanish: give a smaller one", detail);

  // The same three corners more than once: one stays; as many facing each way enclose nothing, and none stays.
  const same = new Map<string, number[]>();
  T.forEach((x, i) => { const k = [...x].sort((a, b) => a - b).join(), l = same.get(k); if (l) l.push(i); else same.set(k, [i]); });
  const out = new Set<number>();
  for (const l of same.values()) {
    if (l.length < 2) continue;
    const way = (i: number) => { const x = T[i]!, m = x.indexOf(Math.min(...x)); return x[(m + 1) % 3]! < x[(m + 2) % 3]! ? 1 : -1; };
    const net = l.reduce((s, i) => s + way(i), 0), keep = net === 0 ? -1 : l.find((i) => way(i) === Math.sign(net))!;
    for (const i of l) if (i !== keep) out.add(i);
  }
  found.doubled = out.size;
  if (out.size) T = T.filter((_, i) => !out.has(i));

  // A flap: a piece of surface with a free edge, standing on a side where the rest is whole without it.
  {
    const sides = sidesOf(T, n), of = patches(T, sides), open = new Set<number>(), onto = new Set<number>(), not = new Set<number>();
    for (const l of sides.values()) {
      const p = l.map((h) => of[Math.floor(h / 3)]!);
      if (l.length === 1) open.add(p[0]!);
      else if (l.length > 3) for (const x of p) not.add(x);
      else if (l.length === 3) for (const x of p) { const rest = p.filter((y) => y !== x); if (rest.length === 2 && rest[0] === rest[1]) onto.add(x); else not.add(x); }
    }
    const flaps = [...onto].filter((x) => open.has(x) && !not.has(x));
    if (flaps.length) { const gone = new Set(flaps), before = T.length; T = T.filter((_, i) => !gone.has(of[i]!)); found.flaps = before - T.length; }
  }

  // Each piece of surface facing one way: the way most of its area faces.
  const orient = () => {
    const sides = sidesOf(T, n), flip = new Int8Array(T.length), next = Array.from(T, () => [] as [number, number][]);
    for (const l of sides.values()) if (l.length === 2) {
      const [g, h] = l as [number, number], a = Math.floor(g / 3), b = Math.floor(h / 3), s = T[a]![g % 3] === T[b]![h % 3] ? -1 : 1; // both run the same way: one faces in
      next[a]!.push([b, s]); next[b]!.push([a, s]);
    }
    const groups: number[][] = [];
    for (let s = 0; s < T.length; s++) {
      if (flip[s]) continue;
      flip[s] = 1;
      const all = [s];
      let twisted = false;
      for (let i = 0; i < all.length; i++) for (const [u, w] of next[all[i]!]!) { const want = flip[all[i]!]! * w; if (!flip[u]) { flip[u] = want; all.push(u); } else if (flip[u] !== want) twisted = true; }
      if (twisted) { left("a surface that twists into itself, so it has no inside", spot(...T[s]!)); continue; }
      const back = all.filter((i) => flip[i] === -1), sum = (l: number[]) => l.reduce((x, i) => x + area(T[i]!), 0), wrong = sum(back) > sum(all) / 2 ? all.filter((i) => flip[i] === 1) : back;
      for (const i of wrong) { const x = T[i]!; T[i] = [x[0]!, x[2]!, x[1]!]; found.turned++; }
      groups.push(all);
    }
    return groups;
  };
  orient();

  // The rings of open sides, closed when no wider than asked, or when what is missing is only a crack.
  {
    const sides = sidesOf(T, n), from = new Map<number, number[]>();
    for (const l of sides.values()) if (l.length === 1) { const h = l[0]!, x = T[Math.floor(h / 3)]!, a = x[h % 3]!, b = x[(h + 1) % 3]!, m = from.get(b); if (m) m.push(a); else from.set(b, [a]); }
    const rings: number[][] = [];
    for (const start of from.keys()) while (from.get(start)?.length) {
      const path: number[] = [], where = new Map<number, number>();
      let x = start;
      for (;;) {
        const seen = where.get(x);
        if (seen !== undefined) { const r = path.splice(seen); for (const y of r) where.delete(y); rings.push(r); }
        where.set(x, path.length);
        path.push(x);
        const to = from.get(x)?.pop();
        if (to === undefined) break;
        x = to;
      }
      if (path.length > 1) left("an open edge that doesn't come round", spot(path[0]!, path[1]!));
    }
    let bvh: MeshBvh | undefined;
    const has = (a: number, b: number) => sides.has(a < b ? a * n + b : b * n + a), added: number[][] = [], from2: MeshFound["holes"][number][] = [];
    for (const r of rings) {
      const pts = r.map(at);
      let size = 0;
      if (r.length <= 2000) { for (let i = 0; i < pts.length; i++) for (let j = i + 1; j < pts.length; j++) size = Math.max(size, len(sub(pts[i]!, pts[j]!))); } else size = len([0, 1, 2].map((k) => { let lo = Infinity, hi = -Infinity; for (const q of pts) { lo = Math.min(lo, q[k]!); hi = Math.max(hi, q[k]!); } return hi - lo; }) as V);
      // Whatever closes a ring has at least the area the ring encloses: more than a crack's, and too wide, needs no closing worked out.
      let round: V = [0, 0, 0];
      for (let i = 1; i + 1 < pts.length; i++) { const x = cross(sub(pts[i]!, pts[0]!), sub(pts[i + 1]!, pts[0]!)); round = [round[0] + x[0], round[1] + x[1], round[2] + x[2]]; }
      const wide = size > o.hole && len(round) / 2 > 2 * rounding * size, c = r.length <= HOLE_SIDES && !wide ? closeRing(r, at, has) : undefined, crack = !!c && c.area <= 2 * rounding * size;
      const hole: MeshFound["holes"][number] = { size, sides: r.length, area: c?.area, at: spot(...r), filled: false };
      if (!crack && size > o.hole) hole.why = "wider than the largest hole to fill";
      else if (r.length > HOLE_SIDES) hole.why = `it has ${r.length} sides, the most is ${HOLE_SIDES}`;
      else if (!c) hole.why = "no way was found to close it";
      else {
        bvh ??= new MeshBvh({ position: P, index: T.flat() });
        const mine = new Set(r), hits = !crack && c.tris.some((x) => {
          const facing = cross(sub(at(x[1]!), at(x[0]!)), sub(at(x[2]!), at(x[0]!)));
          const y = x.map(at) as [V, V, V], min = [0, 1, 2].map((k) => Math.min(...y.map((q) => q[k]!))) as V, max = [0, 1, 2].map((k) => Math.max(...y.map((q) => q[k]!))) as V;
          return bvh!.query({ min, max }, rounding).some((u) => {
            const z = bvh!.tri(u);
            if (trianglesCross(y, z, rounding)) return true;
            // Lying flat on it: another opening's rim inside this one (a tube's end), or folded back over the triangle beside it.
            if (T[u]!.some((i) => !mine.has(i) && toTriangle(at(i), ...y) <= rounding && r.every((a, k) => toTriangle(at(i), at(a), at(r[(k + 1) % r.length]!), at(a)) > rounding))) return true;
            if (T[u]!.filter((i) => x.includes(i)).length < 2) return false;
            const n = cross(sub(z[1], z[0]), sub(z[2], z[0])), l = len(n) * len(facing);
            return l > 0 && dot(n, facing) / l < -0.999999;
          });
        });
        if (hits) hole.why = "closing it would run into the part";
        else {
          hole.filled = true;
          for (const x of c.tris) { added.push(x); from2.push(hole); for (let k = 0; k < 3; k++) { const a = x[k]!, b = x[(k + 1) % 3]!; sides.set(a < b ? a * n + b : b * n + a, [0]); } }
        }
      }
      if (crack && hole.filled) found.cracks++;
      else { found.holes.push(hole); if (hole.filled) found.filled++; }
      if (!hole.filled) left(`a hole ${sizeUp(size)} mm across: ${hole.why}`, hole.at);
    }
    // Two fillings through each other.
    if (new Set(from2).size > 1) {
      const all = new MeshBvh({ position: P, index: added.flat() });
      added.forEach((_, i) => {
        const h = from2[i]!, y = all.tri(i);
        if (h.filled && all.query(boxed(y), 0).some((u) => from2[u] !== h && from2[u]!.filled && trianglesCross(y, all.tri(u), rounding))) { h.filled = false; h.why = "closing it would run into the filling of another"; found.filled--; left(`a hole ${sizeUp(h.size)} mm across: ${h.why}`, h.at); }
      });
    }
    for (const x of added) T.push(x);
    found.holes = found.holes.sort((a, b) => b.size - a.size).slice(0, 200);
  }

  // Closed pieces: one in no other faces out; one inside a piece that had to be turned is its hollow, and faces in; one inside another
  // that faced out already is left as the file has it, a hollow or a solid, and a solid is said.
  {
    const groups = orient().map((g) => {
      const lo: V = [Infinity, Infinity, Infinity], hi: V = [-Infinity, -Infinity, -Infinity];
      let v = 0;
      for (const i of g) for (const x of T[i]!) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k]!, P[3 * x + k]!); hi[k] = Math.max(hi[k]!, P[3 * x + k]!); }
      for (const i of g) { const [a, b, c] = T[i]!.map((x) => sub(at(x), lo)) as [V, V, V]; v += dot(a, cross(b, c)) / 6; }
      return { g, v, lo, hi };
    });
    if (!found.left.length) {
      const within = holders(P, T, groups), sign = groups.map((x) => (x.v < 0 ? -1 : 1)), turned = groups.map(() => false);
      for (const i of groups.map((_, k) => k).sort((x, y) => within[x]!.length - within[y]!.length)) {
        const around = within[i]!.reduce((s, y) => s + sign[y]!, 0), want = around <= 0 ? 1 : within[i]!.some((y) => turned[y]) ? -1 : sign[i]!;
        if (around > 0 && want > 0) found.inside = (found.inside ?? 0) + 1;
        if (want === sign[i]) continue;
        const x = groups[i]!;
        for (const j of x.g) { const y = T[j]!; T[j] = [y[0]!, y[2]!, y[1]!]; }
        found.turned += x.g.length;
        x.v = -x.v; sign[i] = want; turned[i] = true;
      }
    }
    for (const x of found.left.length ? [] : groups) if (Math.abs(x.v) <= 1e-9 * Math.hypot(...sub(x.hi, x.lo)) ** 3) left("a flat piece: closed, it has no inside", [0, 1, 2].map((k) => (x.lo[k]! + x.hi[k]!) / 2) as V);
  }
  for (const l of sidesOf(T, n).values()) if (l.length > 2) { const h = l[0]!, x = T[Math.floor(h / 3)]!; left(`an edge where ${l.length} triangles meet, so which of them is the outside can't be told`, spot(x[h % 3]!, x[(h + 1) % 3]!)); }
  found.closed = !found.left.length && T.length > 0;
  return { mesh: { position: P, index: Uint32Array.from(T.flat()) }, found };
}

// ── How far one surface lies from another ────────────────────────────────

/** Distance of a point from a triangle (Ericson, Real-Time Collision Detection, 5.1.5). */
function toTriangle(p: V, a: V, b: V, c: V): number {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a), d1 = dot(ab, ap), d2 = dot(ac, ap);
  const on = (o: V, d: V, s: number) => Math.hypot(p[0] - o[0] - d[0] * s, p[1] - o[1] - d[1] * s, p[2] - o[2] - d[2] * s);
  if (d1 <= 0 && d2 <= 0) return on(a, ab, 0);
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return on(b, ab, 0);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return on(a, ab, d1 / (d1 - d3 || 1));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return on(c, ab, 0);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return on(a, ac, d2 / (d2 - d6 || 1));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return on(b, sub(c, b), (d4 - d3) / (d4 - d3 + d5 - d6 || 1));
  const s = 1 / (va + vb + vc), v = vb * s, w = vc * s;
  return Math.hypot(ap[0] - ab[0] * v - ac[0] * w, ap[1] - ab[1] * v - ac[1] * w, ap[2] - ab[2] * v - ac[2] * w);
}

function boxed(l: readonly V[]): { min: V; max: V } {
  const min: V = [Infinity, Infinity, Infinity], max: V = [-Infinity, -Infinity, -Infinity];
  for (const q of l) for (let k = 0; k < 3; k++) { if (q[k]! < min[k]!) min[k] = q[k]!; if (q[k]! > max[k]!) max[k] = q[k]!; }
  return { min, max };
}

/** A flat convex piece cut by a line in its plane (through `o`, inwards `d`): the part inside, and the part outside. */
function parted(q: readonly V[], o: V, d: V): [V[], V[]] {
  const s = q.map((p) => dot(sub(p, o), d)), a: V[] = [], b: V[] = [];
  q.forEach((p, i) => {
    const j = (i + 1) % q.length, r = q[j]!;
    if (s[i]! >= 0) a.push(p);
    if (s[i]! <= 0) b.push(p);
    if (s[i]! * s[j]! < 0) { const t = s[i]! / (s[i]! - s[j]!), x: V = [p[0] + (r[0] - p[0]) * t, p[1] + (r[1] - p[1]) * t, p[2] + (r[2] - p[2]) * t]; a.push(x); b.push(x); }
  });
  return [a, b];
}
/** Cut across the middle of its longest side. */
function halved(q: readonly V[]): V[][] {
  let i = 0, long = -1;
  q.forEach((p, k) => { const s = len(sub(q[(k + 1) % q.length]!, p)); if (s > long) { long = s; i = k; } });
  const p = q[i]!, r = q[(i + 1) % q.length]!, mid = p.map((v, k) => (v + r[k]!) / 2) as V;
  return parted(q, mid, sub(r, p)).filter((h) => h.length > 2);
}
const longest = (q: readonly V[]) => q.reduce((m, p, k) => Math.max(m, len(sub(q[(k + 1) % q.length]!, p))), 0);
/** Whether a triangle's own box meets another, grown by `pad` (the tree answers by the handful). */
const meets = ([a, b, c]: [V, V, V], { min, max }: { min: V; max: V }, pad: number) => {
  for (let k = 0; k < 3; k++) if (Math.min(a[k]!, b[k]!, c[k]!) > max[k]! + pad || Math.max(a[k]!, b[k]!, c[k]!) < min[k]! - pad) return false;
  return true;
};
/** So many pieces asked about and no more: past it the result counts as not shown. */
const MOST_ASKS = 3_000_000;
/** Thinner than this (mm) a leftover piece is rounding. */
const NOTHING = 1e-7;
const thin = (q: readonly V[]) => {
  if (q.length < 3) return true;
  let two: V = [0, 0, 0], long = 0;
  for (let i = 1; i + 1 < q.length; i++) { const c = cross(sub(q[i]!, q[0]!), sub(q[i + 1]!, q[0]!)); two = [two[0] + c[0], two[1] + c[1], two[2] + c[2]]; }
  for (let i = 0; i < q.length; i++) long = Math.max(long, len(sub(q[(i + 1) % q.length]!, q[i]!)));
  return !(long > 0) || len(two) / long < NOTHING;
};

/**
 * The most any point of `a`'s surface lies from `b`'s, never said too small: every triangle of `a` is laid over `b`'s near it, and where
 * one covers it the gap is largest at a corner of the part covered. What none covers (along an edge) goes by the nearest triangle that holds
 * all its corners, as distance from one triangle is largest at a corner too; halved until it does. Infinity: more than `limit`.
 */
function atMost(a: Triangles, b: MeshBvh, limit: number, known = 0): number {
  let most = known, asks = 0;
  const P = a.position, I = a.index, count = I.length / 3, step = count % 7919 ? 7919 : 1; // not in order: a large distance is met early, and spares the rest most of the work
  for (let j = 0; j < count; j++) {
    const t = 3 * ((j * step) % count), todo: V[][] = [[0, 1, 2].map((k) => { const i = I[t + k]!; return [P[3 * i]!, P[3 * i + 1]!, P[3 * i + 2]!] as V; })];
    while (todo.length) {
      const q = todo.pop()!, box = boxed(q);
      if (++asks > MOST_ASKS) return Infinity;
      // Those as near as the most known so far, and only when they don't do, all within the limit.
      let d = Infinity, large = false;
      for (const pad of 1.5 * most + 0.02 * limit < limit ? [1.5 * most + 0.02 * limit, limit] : [limit]) {
        const near: [V, V, V][] = [], few = longest(q) <= 0.25 * limit;
        let one = false;
        for (const u of b.query(box, pad * 1.001)) {
          const s = b.tri(u);
          if (!meets(s, box, pad * 1.001)) continue;
          if (q.every((p) => toTriangle(p, ...s) <= most)) { one = true; break; }
          near.push(s);
          if (!few && near.length > 160) break; // to be halved whatever the rest are
        }
        if (one) { d = most; break; }
        // A large one over many small ones: halved first, so that each part has few to be laid over.
        if (near.length > 32) { if (!few) { large = true; break; } d = held(q, near, most); } else if (near.length) d = laid(q, near, pad, most);
        if (d <= Math.max(most, pad)) break;
      }
      if (large) { todo.push(...halved(q)); continue; }
      if (!(d <= limit)) return Infinity;
      most = Math.max(most, d);
    }
  }
  return most;
}

/** The most a flat piece's corners lie from one triangle, for the triangle where that is least (or the first where it is `enough`). */
function held(q: readonly V[], near: readonly [V, V, V][], enough: number): number {
  let best = Infinity;
  for (const s of near) { let m = 0; for (const p of q) { m = Math.max(m, toTriangle(p, ...s)); if (m >= best) break; } if (m < best) best = m; if (best <= enough) break; }
  return best;
}

/** `atMost` for one flat piece, over the few triangles near it. */
function laid(tri: V[], near: readonly [V, V, V][], limit: number, most: number): number {
  const one = held(tri, near, most);
  const x = tri.length > 2 ? cross(sub(tri[1]!, tri[0]!), sub(tri[2]!, tri[0]!)) : ([0, 0, 0] as V), l = len(x);
  let mine = 0, pieces: V[][] = [tri];
  if (l > 0) {
    const n = x.map((v) => v / l) as V;
    for (const s of near) {
      if (!pieces.length) break;
      const m = cross(sub(s[1], s[0]), sub(s[2], s[0])), ml = len(m), c = ml > 0 ? dot(m, n) / ml : 0;
      if (c < 0.2) continue;
      const rest: V[][] = [], edges = [0, 1, 2].map((k) => cross(n, sub(s[(k + 1) % 3]!, s[k]!)));
      for (const q of pieces) {
        if (edges.some((d, k) => q.every((p) => (p[0] - s[k]![0]) * d[0] + (p[1] - s[k]![1]) * d[1] + (p[2] - s[k]![2]) * d[2] <= 0))) { rest.push(q); continue; } // beside it
        let inside: V[] = [...q];
        const outside: V[][] = [];
        for (let k = 0; k < 3 && inside.length > 2; k++) { const r = parted(inside, s[k]!, edges[k]!); inside = r[0]; if (!thin(r[1])) outside.push(r[1]); }
        if (inside.length < 3 || thin(inside)) { rest.push(q); continue; }
        const gap = Math.max(...inside.map((p) => Math.abs(dot(sub(p, s[0]), m)) / ml / c));
        if (gap > limit) { rest.push(q); continue; }
        mine = Math.max(mine, gap);
        rest.push(...outside);
      }
      pieces = rest;
    }
  }
  const todo = pieces.map((q) => ({ q, deep: 0 }));
  while (todo.length) {
    const { q, deep } = todo.pop()!, d = held(q, near, Math.max(mine, most));
    if (d <= limit && (deep > 6 || d <= Math.max(mine, most, 0.1 * limit))) { mine = Math.max(mine, d); continue; }
    if (deep >= 16) { if (d <= limit) { mine = Math.max(mine, d); continue; } return Infinity; }
    for (const h of halved(q)) todo.push({ q: h, deep: deep + 1 });
  }
  return Math.min(mine, one);
}

/** The largest distance between two surfaces, both ways, never said too small; Infinity when it can't be shown to be within `limit`. */
export function apart(was: Triangles, now: Triangles, limit: number): number {
  const there = atMost(was, new MeshBvh(now), limit);
  return Number.isFinite(there) ? atMost(now, new MeshBvh(was), limit, there) : Infinity;
}
