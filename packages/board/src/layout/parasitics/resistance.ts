/**
 * Resistance at direct current between a net's pins (D0535), from the copper's own shapes.
 *
 * On each layer the net's tracks, pads, vias and pours are joined into one outline and cut into triangles that follow
 * it (mesh.ts). One voltage are: a pad on the outside of the board, which solder covers, and a hole's wall. A via's ring,
 * and a pin's ring on an inner layer, are copper like the rest. Layers are joined by the copper on the vias' walls. Two pins are joined when the shapes are.
 *
 * It is solved twice on the same triangles, once always too low and once always too high:
 * - voltages at the corners, straight in between (Dirichlet's principle: any other voltages than the true ones lose
 *   more, so conductance comes out too high);
 * - currents that leave each triangle only into the next one (Thomson's principle: any other currents than the true ones
 *   lose more, so resistance comes out too high). Marini 1985 (SIAM J. Numer. Anal. 22, 493): those currents are the
 *   slopes of voltages set at the edges' middles, so they cost no more to work out than the first.
 * The true value lies between the two, whatever the triangles look like. Where they are far apart the triangles are
 * where the two disagree, so those are cut finer, until they agree. Where they can't be made to, there is no number.
 * Portable (D0019).
 */
import type { DrcItem } from "../drc.ts";
import { type Box, boxesTouch, featurePolys, pointInPolys, type Polys, polysBox, unionAll } from "../poly.ts";
import { barOhms, type CopperContact, type NetCopper, netCopper, touching } from "./copper.ts";
import { Mesh } from "./mesh.ts";
import { type BoardStack, COPPER_SIGMA } from "./stack.ts";

export interface PinResistance {
  /** The net's pins in order, and between each two the resistance in ohms; null where no copper joins them. */
  pins: string[];
  ohms: (number | null)[][];
  /** How far each can be from the exact value for these shapes, per cent (half the distance between the two answers). */
  within: number;
}
export interface ResistanceOptions {
  /** Finer until every value is known to within this, per cent. */
  goal?: number;
  /** Further apart than this, and there is no number. */
  worst?: number;
  /** The most triangles. */
  most?: number;
}

/** Corners of a round hole's outline here. */
const CORNERS = 16;
/** A contact's outline. A round hole's has the circle's area: then it takes the current from a sheet as the circle does, but for the second order. */
function contactPolys({ feature: f, hole }: CopperContact): Polys {
  const s = f.segs?.[0];
  // A small pad's outline follows its curve closer: 2 µm would be 2 % of a pad of 0.2 mm.
  if (!hole) return featurePolys(f, f.r > 0 ? Math.min(ROUND, f.r / 200) : ROUND);
  if (f.rings?.length || f.segs?.length !== 1 || s![0].x !== s![1].x || s![0].y !== s![1].y || f.r <= 0) return featurePolys(f, ROUND);
  const r = f.r * Math.sqrt((2 * Math.PI) / (CORNERS * Math.sin((2 * Math.PI) / CORNERS)));
  return [Array.from({ length: CORNERS }, (_, i) => ({ x: Math.round(s![0].x + r * Math.cos((2 * Math.PI * i) / CORNERS)), y: Math.round(s![0].y + r * Math.sin((2 * Math.PI * i) / CORNERS)) }))];
}

/** The pins' pads: one entry for each pad that isn't one with another of the same number ("U1.2, pad 1 of 2"). */
function padRows(c: NetCopper, root: (i: number) => number): [string, number][] {
  const by = new Map<string, number[]>();
  for (const p of c.pins) {
    const l = by.get(p.pin) ?? by.set(p.pin, []).get(p.pin)!;
    if (!l.some((n) => root(n) === root(p.node))) l.push(p.node);
  }
  return [...by].flatMap(([pin, l]) => l.map((n, i): [string, number] => [l.length > 1 ? `${pin}, pad ${i + 1} of ${l.length}` : pin, n]));
}

/** How far a round outline's straight pieces may lie from it, nm. */
const ROUND = 2_000;

/** The net's resistance, or why there is none to give. */
export function netResistance(items: readonly DrcItem[], stack: BoardStack, net: string, opts: ResistanceOptions = {}): PinResistance | { why: string } {
  const goal = opts.goal ?? 1, worst = opts.worst ?? 5, most = opts.most ?? 80_000;
  const c = netCopper(items, stack, net);
  // Contacts that touch are one: a via's hole in a pad.
  const up = c.nodes.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  for (const [a, b] of c.contactLinks) up[root(a)] = root(b);
  const pins = padRows(c, root);
  if (pins.length < 2) return { why: "it has fewer than two separate pads on the layout" };
  const vias = c.bars.filter((b) => b.kind === "via").map((b) => ({ a: root(b.a), b: root(b.b), g: 1 / barOhms(b) }));

  const sheets: { mesh: Mesh; g: number; contacts: number[] }[] = [];
  try {
    for (const l of stack.copper) {
      const mine = c.items.filter((i) => i.layer === l.id && i.kind !== "pad" && i.kind !== "via"), spots = c.contacts.filter((s) => s.layer === l.id);
      let rings = c.spots.filter((s) => s.layer === l.id);
      if (!mine.length) {
        // Nothing but pads and rings: only those that touch one another can carry a current.
        const met = new Set(c.spotLinks.flat());
        rings = rings.filter((s) => met.has(s.node));
        if (!rings.length) continue;
      }
      const by = new Map<number, Polys[]>();
      for (const s of spots) (by.get(root(s.node)) ?? by.set(root(s.node), []).get(root(s.node))!).push(contactPolys(s));
      const contacts = [...by.keys()], shapes = [...by.values()].map(unionAll), copper = unionAll([...[...mine, ...rings].map((i) => featurePolys(i.feature, ROUND)), ...shapes]);
      const mesh = new Mesh([copper, ...shapes]);
      const boxes: Box[] = shapes.map(polysBox);
      mesh.classify((x, y) => {
        const p = { x, y };
        const k = shapes.findIndex((s, i) => boxesTouch(boxes[i]!, { x0: x, y0: y, x1: x, y1: y }) && pointInPolys(s, p));
        return k >= 0 ? k + 2 : pointInPolys(copper, p) ? 1 : 0;
      });
      // Conductance of a square of this layer's copper.
      sheets.push({ mesh, g: COPPER_SIGMA * (l.top - l.bottom) * 1e-9, contacts });
    }
  } catch (e) {
    return { why: (e as Error).message };
  }

  const at = pins.map(([, n]) => root(n));
  for (let round = 0; ; round++) {
    const size = sheets.reduce((s, x) => s + x.mesh.count, 0);
    // Only the triangles that hang together with a pin carry current.
    const start: number[] = [];
    let n = 0;
    for (const s of sheets) start.push(n), (n += s.mesh.count);
    const piece = Int32Array.from({ length: n + c.nodes.length }, (_, i) => i);
    const top = (i: number): number => {
      while (piece[i] !== i) i = piece[i] = piece[piece[i]!]!;
      return i;
    };
    const spot = (k: number) => n + k;
    sheets.forEach(({ mesh, contacts }, s) => {
      for (let t = 0; t < mesh.count; t++) if (mesh.kind[t] === 1) for (let i = 0; i < 3; i++) {
        const u = mesh.near[3 * t + i]!, k = mesh.kind[u]!;
        if (k === 1) piece[top(start[s]! + t)] = top(start[s]! + u);
        else if (k > 1) piece[top(start[s]! + t)] = top(spot(contacts[k - 2]!));
      }
    });
    for (const v of vias) piece[top(spot(v.a))] = top(spot(v.b));
    const own = at.map((k) => top(spot(k))), live = new Set(own);

    // The two sets of unknowns: contacts first, then corners (one for each side where copper only touches itself), or edges.
    const nodes = c.nodes.length;
    const low = new Net(nodes), high = new Net(nodes);
    let apart = true;
    const elements: { s: number; t: number; v: number[]; e: number[] }[] = [];
    sheets.forEach(({ mesh, g, contacts }, s) => {
      const m = mesh.count, corner = Int32Array.from({ length: 3 * m }, (_, i) => i);
      const same = (i: number): number => {
        while (corner[i] !== i) i = corner[i] = corner[corner[i]!]!;
        return i;
      };
      const held = new Map<number, number>();
      const used = (t: number) => mesh.kind[t] === 1 && live.has(top(start[s]! + t));
      for (let t = 0; t < m; t++) if (used(t)) for (let i = 0; i < 3; i++) {
        const u = mesh.near[3 * t + i]!;
        if (mesh.kind[u] !== 1 || u < t) continue;
        for (const j of [(i + 1) % 3, (i + 2) % 3]) {
          const w = [0, 1, 2].find((q) => mesh.tri[3 * u + q] === mesh.tri[3 * t + j])!;
          corner[same(3 * t + j)] = same(3 * u + w);
        }
      }
      for (let t = 0; t < m; t++) if (used(t)) for (let i = 0; i < 3; i++) {
        const k = mesh.kind[mesh.near[3 * t + i]!]!;
        if (k > 1) for (const j of [(i + 1) % 3, (i + 2) % 3]) {
          const r = same(3 * t + j), now = held.get(r), next = root(contacts[k - 2]!);
          // One corner at two contacts would make them one voltage, which they aren't.
          if (now !== undefined && now !== next) apart = false;
          held.set(r, next);
        }
      }
      const vid = new Map<number, number>(), eid = new Map<number, number>();
      for (let t = 0; t < m; t++) if (used(t)) {
        const v: number[] = [], e: number[] = [];
        for (let i = 0; i < 3; i++) {
          const r = same(3 * t + i);
          v.push(held.get(r) ?? vid.get(r) ?? (vid.set(r, low.size), low.size++));
          const u = mesh.near[3 * t + i]!, k = mesh.kind[u]!;
          const key = k === 1 && u < t ? 3 * u + [0, 1, 2].find((q) => mesh.near[3 * u + q] === t)! : 3 * t + i;
          e.push(k > 1 ? contacts[k - 2]! : eid.get(key) ?? (eid.set(key, high.size), high.size++));
        }
        elements.push({ s, t, v, e });
        const w = weights(mesh, t);
        for (let i = 0; i < 3; i++) {
          const p = (i + 1) % 3, q = (i + 2) % 3;
          low.join(v[p]!, v[q]!, g * w[i]!);
          high.join(e[p]!, e[q]!, 4 * g * w[i]!);
        }
      }
    });
    if (!apart) return { why: "two of its pads or holes only just touch, so its resistance can't be told" };
    for (const v of vias) if (live.has(top(spot(v.a)))) low.join(v.a, v.b, v.g), high.join(v.a, v.b, v.g);
    // One ampere into each pin and out of the first of its piece.
    const groups = new Map<number, number[]>();
    own.forEach((p, k) => (groups.get(p) ?? groups.set(p, []).get(p)!).push(k));
    const gap = new Float64Array(elements.length), ohms: (number | null)[][] = pins.map(() => pins.map(() => null));
    let within = 0;
    try {
      low.done(at);
      high.done(at);
      for (const g of groups.values()) {
        const points = g.map((k) => at[k]!), lo = low.between(points), hi = high.between(points);
        g.forEach((p, i) => g.forEach((q, j) => {
          const r = (z: Float64Array[]) => z[i]![i]! + z[j]![j]! - z[i]![j]! - z[j]![i]!;
          const a = points[i] === points[j] ? 0 : r(lo), b = points[i] === points[j] ? 0 : r(hi);
          if (b < a * (1 - 1e-6)) throw new Error("its two answers contradict each other");
          ohms[p]![q] = Math.max(0, (a + b) / 2);
          if (b > 0) within = Math.max(within, (100 * (b - a)) / (b + a));
        }));
        // Where the two disagree, for the pairs of pins known least well (six at most, each pin once).
        const n = g.length, loose: { i: number; j: number; by: number }[] = [];
        for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) if (points[i] !== points[j]) {
          const r = (z: Float64Array[]) => z[i]![i]! + z[j]![j]! - z[i]![j]! - z[j]![i]!, a = r(lo), b = r(hi);
          if (100 * (b - a) > 0.8 * goal * (b + a)) loose.push({ i, j, by: (b - a) / (b + a) });
        }
        loose.sort((p, q) => q.by - p.by);
        const drives: typeof loose = [], taken = new Set<number>();
        for (const d of loose) if (drives.length < 6 && !(taken.has(d.i) && taken.has(d.j))) drives.push(d), taken.add(d.i).add(d.j);
        for (const { i, j } of drives) {
          const into = new Map([[points[i]!, 1], [points[j]!, -1]]);
          const volts = (z: Float64Array[]) => points.map((p, k): [number, number] => [p, z[k]![i]! - z[k]![j]!]);
          const a = low.everywhere(volts(lo), into), b = high.everywhere(volts(hi), into);
          const all = [...into].reduce((s, [k, i]) => s + i * b[k]!, 0) || 1;
          elements.forEach(({ s, t, v, e }, q) => {
            // The two answers' slopes in this triangle, and what their difference loses.
            const { mesh, g: sq } = sheets[s]!, w = weights(mesh, t);
            const x = (i: number) => a[v[i]!]! + 2 * b[e[i]!]!; // corners' voltages are minus twice the edges' in slope
            let r = 0;
            for (let i = 0; i < 3; i++) r += sq * w[i]! * (x((i + 1) % 3) - x((i + 2) % 3)) ** 2;
            gap[q]! += r / all;
          });
        }
      }
    } catch (e) {
      return { why: (e as Error).message };
    }
    const total = gap.reduce((s, v) => s + v, 0);
    if (within <= goal || size >= 0.97 * most || round >= 60 || !(total > 0)) {
      if (within > worst) return { why: `it couldn't be worked out closely enough: up to ${Math.ceil(within)} % either way` };
      // Copper the triangles find apart, though the shapes touch: too thin a touch to say how well it conducts.
      for (let i = 0; i < pins.length; i++) for (let j = i + 1; j < pins.length; j++) if (ohms[i]![j] === null && touching(c, pins[i]![1], pins[j]![1])) {
        return { why: `the copper between ${pins[i]![0]} and ${pins[j]![0]} only just touches somewhere, so its resistance can't be told` };
      }
      return { pins: pins.map(([p]) => p), ohms, within };
    }
    // Cut finer where most of the difference is: the worst triangles that make up most of it, and a good part of them each time, or a large pour takes many rounds.
    const order = Array.from(gap.keys()).sort((p, q) => gap[q]! - gap[p]!);
    let got = 0, cut = 0;
    const left = most - size;
    const marked: typeof elements = [];
    for (const q of order) {
      if (gap[q]! <= 0 || (got >= 0.7 * total && marked.length > 0.12 * size) || marked.length * 2 >= left) break;
      got += gap[q]!;
      marked.push(elements[q]!);
    }
    const was = marked.map(({ s, t }) => sheets[s]!.mesh.tri.slice(3 * t, 3 * t + 3).join());
    marked.forEach(({ s, t }, i) => {
      // A triangle an earlier cut has already changed waits for the next round.
      if (sheets[s]!.mesh.tri.slice(3 * t, 3 * t + 3).join() === was[i] && sheets[s]!.mesh.refine(t)) cut++;
    });
    if (!cut) return { why: "it couldn't be worked out closely enough" };
  }
}

/** The same between the pins from the centre lines alone (`bars` and `links`): only to check them against the shapes. */
export function barResistance(c: NetCopper): { pins: string[]; ohms: (number | null)[][] } {
  const up = c.nodes.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  for (const [a, b] of c.links) up[root(a)] = root(b);
  const net = new Net(c.nodes.length), bars = c.bars.map((b) => ({ a: root(b.a), b: root(b.b), g: 1 / barOhms(b) }));
  for (const b of bars) net.join(b.a, b.b, b.g);
  const point = c.nodes.map((_, i) => root(i)); // before the bars join the pieces
  for (const b of bars) up[root(b.a)] = root(b.b);
  const pins = [...new Map(c.pins.map((p) => [p.pin, p.node] as const).reverse())].reverse();
  net.done(pins.map(([, n]) => point[n]!));
  return { pins: pins.map(([p]) => p), ohms: pins.map(([, a], i) => pins.map(([, b], j) => {
    if (root(a) !== root(b)) return null;
    const p = point[a]!, q = point[b]!;
    if (i === j || p === q) return 0;
    const own = [q, ...pins.map(([, n]) => n).filter((n) => root(n) === root(a)).map((n) => point[n]!)];
    const at = own.lastIndexOf(p);
    return net.between(own)[at]![at]!;
  })) };
}

/** For each corner, the conductance between the other two of a square's worth of copper: half the cotangent of its angle. */
function weights(m: Mesh, t: number): [number, number, number] {
  const a = m.tri[3 * t]!, b = m.tri[3 * t + 1]!, c = m.tri[3 * t + 2]!;
  const ux = m.x[b]! - m.x[a]!, uy = m.y[b]! - m.y[a]!, vx = m.x[c]! - m.x[a]!, vy = m.y[c]! - m.y[a]!;
  const two = ux * vy - uy * vx, uu = ux * ux + uy * uy, vv = vx * vx + vy * vy, uv = ux * vx + uy * vy;
  return [uv / two / 2, (uu - uv) / two / 2, (vv - uv) / two / 2];
}

/**
 * Conductances between points, taken away one at a time until only the pins are left: a point between others is the same
 * as what its conductances make between those (the star-mesh transform, which is Gauss's elimination), the points with
 * the fewest neighbours first, so few new ones appear. Then any number of pins costs little more than one.
 */
class Net {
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
  done(keep: Iterable<number>) {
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
      const to = [...next[k]!.keys()], g = [...next[k]!.values()], all = g.reduce((s, v) => s + v, 0);
      if (!to.length) continue;
      if (!(all > 0)) throw new Error("the calculation didn't settle");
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
      if (!(p > 0)) throw new Error("the calculation didn't settle");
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
    for (let k = 0; k < this.size; k++) if (Math.abs(sum[k]! - (into.get(k) ?? 0)) > 1e-6 + 1e-12 * most[k]!) throw new Error("the calculation didn't settle");
    return v;
  }
}
