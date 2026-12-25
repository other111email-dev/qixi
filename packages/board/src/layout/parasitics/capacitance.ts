/**
 * What one net's copper and everything near it look like to FasterCap (D0535): flat panels on every copper face and on
 * every boundary between two dielectrics.
 *
 * Zhinü cuts the panels itself, small at the net's edges and growing with the distance from it, and tells FasterCap to
 * cut no finer: its own refinement goes wild where a dielectric's boundary meets a track (the report, batch 46 item 17).
 *
 * A plane that covers nearly everything ends the problem: what lies behind it is not seen. A net on both sides of a
 * plane is therefore two problems, and the answers add. Copper farther than `reach` isn't looked at. Not counted:
 * the wall of a via, the solder mask, the parts. Portable (D0019).
 */
import type { DrcItem } from "../drc.ts";
import { boxesTouch, featureBox, type Polys, type Pt } from "../poly.ts";
import { joined, outline, UNJOINED } from "./joined.ts";
import type { CapProblem, P3, Panel } from "./solver-io.ts";
import type { BoardStack } from "./stack.ts";
import { corners, simpler, trapezoids } from "./trapezoids.ts";

/** One copper layer of a problem, z up, nm. */
export interface CapLayer {
  top: number;
  bottom: number;
  /** The dielectric over and under it (1 = air). */
  over: number;
  under: number;
  /** Which faces are looked at: a plane that ends the problem shows only one. */
  faces: "both" | "top" | "bottom";
  /** Copper of each conductor, by its number; 0 is the net itself. Unions: no two rings overlap. */
  copper: Map<number, Polys>;
}

export interface CapMesh {
  problem: CapProblem;
  /** The shapes are written so that this many metres are 1 (see `writePanels`). */
  scale: number;
  panels: number;
  /** The smallest panel, nm. */
  finest: number;
}

const area = (polys: Polys): number => {
  let s = 0;
  for (const r of polys) for (let i = 0; i < r.length; i++) s += r[i]!.x * r[(i + 1) % r.length]!.y - r[(i + 1) % r.length]!.x * r[i]!.y;
  return s / 2;
};

/** The part of a set inside a box (Sutherland & Hodgman 1974); bridges it leaves along the box have no area. */
function clip(polys: Polys, x0: number, y0: number, x1: number, y1: number): Polys {
  const out: Polys = [];
  for (const ring of polys) {
    let r: Pt[] = ring;
    for (const [k, v, more] of [["x", x0, true], ["x", x1, false], ["y", y0, true], ["y", y1, false]] as const) {
      const inside = (p: Pt) => (more ? p[k] >= v : p[k] <= v);
      if (r.every(inside)) continue;
      const next: Pt[] = [];
      for (let i = 0; i < r.length; i++) {
        const a = r[i]!, b = r[(i + 1) % r.length]!, p = inside(a), q = inside(b);
        if (p) next.push(a);
        if (p !== q) {
          const t = (v - a[k]) / (b[k] - a[k]);
          // Whole nanometres, as the unions need them.
          next.push(k === "x" ? { x: v, y: Math.round(a.y + (b.y - a.y) * t) } : { x: Math.round(a.x + (b.x - a.x) * t), y: v });
        }
      }
      r = next;
      if (r.length < 3) break;
    }
    if (r.length >= 3) out.push(r);
  }
  return out;
}

/** Distance from a point to a set's outline, and whether it is inside. */
function toOutline(p: Pt, edges: Float64Array): number {
  let best = Infinity;
  for (let i = 0; i < edges.length; i += 4) {
    const ax = edges[i]!, ay = edges[i + 1]!, dx = edges[i + 2]!, dy = edges[i + 3]!;
    const t = Math.max(0, Math.min(1, ((p.x - ax) * dx + (p.y - ay) * dy) / (dx * dx + dy * dy || 1)));
    const ex = ax + t * dx - p.x, ey = ay + t * dy - p.y, d = ex * ex + ey * ey;
    if (d < best) best = d;
  }
  return Math.sqrt(best);
}
const inside = (p: Pt, edges: Float64Array): boolean => {
  let w = 0;
  for (let i = 0; i < edges.length; i += 4) {
    const ax = edges[i]!, ay = edges[i + 1]!, dx = edges[i + 2]!, dy = edges[i + 3]!, up = ay > p.y;
    if (up === ay + dy > p.y) continue;
    if (ax + ((p.y - ay) / dy) * dx > p.x) w += up ? -1 : 1;
  }
  return w !== 0;
};
const edgesOf = (polys: Polys): Float64Array => {
  const v: number[] = [];
  for (const r of polys) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    v.push(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  return Float64Array.from(v);
};

const wall = (ax: number, ay: number, bx: number, by: number, z0: number, z1: number): P3[] => [[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]];

export interface MeshOptions {
  /** The smallest panel (nm), how far from the net to look, and the most panels. */
  finest: number;
  reach: number;
  /** The distance to the nearest other copper layer: sets the size the problem is written in. */
  height: number;
  names: string[];
}

/** A panel's size over its distance to the nearest edge of copper. */
const GRADE = 0.8;

/** Cuts the layers into panels. */
export function meshLayers(layers: readonly CapLayer[], o: MeshOptions): CapMesh {
  const mine = layers.flatMap((l) => {
    const polys = l.copper.get(0);
    return polys?.length ? [{ z: (l.top + l.bottom) / 2, half: (l.top - l.bottom) / 2 + 1, edges: edgesOf(polys) }] : [];
  });
  const theirs = layers.map((l) => ({ z: (l.top + l.bottom) / 2, half: (l.top - l.bottom) / 2 + 1, edges: edgesOf([...l.copper].flatMap(([who, polys]) => (who ? polys : []))) }));
  const far = (p: Pt, z: number): number => {
    let best = Infinity;
    for (const m of mine) {
      const dz = Math.abs(z - m.z);
      let d = toOutline(p, m.edges);
      if (dz > 0 && inside(p, m.edges)) d = 0;
      best = Math.min(best, Math.hypot(d, dz));
    }
    return best;
  };
  /**
   * How large a panel may be at p. Charge gathers at the edges of copper, so panels get small towards the net's own
   * edges, on both sides of them, and (less) towards the edges of what is beside it. With panels all of one size, a
   * quarter of a track's width, a track came out 5 % low, 7 % with a second one beside it, and the two's coupling 10 % high.
   */
  const sizeAt = (p: Pt, z: number): number => {
    let net = Infinity;
    for (const e of mine) {
      const dz = Math.abs(z - e.z), d = toOutline(p, e.edges);
      net = Math.min(net, dz <= e.half ? d : inside(p, e.edges) ? dz : Math.hypot(d, dz));
    }
    let edge = net;
    for (const e of theirs) if (e.edges.length && Math.abs(z - e.z) <= e.half) edge = Math.min(edge, Math.max(toOutline(p, e.edges), net / 4));
    return Math.max(o.finest, GRADE * edge);
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const m of mine) for (let i = 0; i < m.edges.length; i += 4) (x0 = Math.min(x0, m.edges[i]!)), (x1 = Math.max(x1, m.edges[i]!)), (y0 = Math.min(y0, m.edges[i + 1]!)), (y1 = Math.max(y1, m.edges[i + 1]!));
  x0 -= o.reach; y0 -= o.reach; x1 += o.reach; y1 += o.reach;
  const root = o.finest * 2 ** Math.ceil(Math.log2(Math.max(o.reach, o.finest) / o.finest));

  const surfaces = o.names.map(() => new Map<number, Panel[]>());
  const boundaries: NonNullable<CapProblem["boundaries"]> = [];
  let panels = 0;
  const m = 1e-9;
  const put = (who: number, er: number, points: P3[]) => {
    (surfaces[who]!.get(er) ?? surfaces[who]!.set(er, []).get(er)!).push({ points });
    panels++;
  };
  /** Every cell of the grid at height z, as small as it must be there, with what of each set lies in it. */
  const cells = (z: number, sets: { who: number; polys: Polys }[], emit: (who: number, points: P3[]) => void) => {
    const visit = (x: number, y: number, s: number, here: { who: number; polys: Polys }[]) => {
      const parts = here.flatMap(({ who, polys }) => {
        const c = clip(polys, x, y, x + s, y + s);
        return c.length ? [{ who, polys: c }] : [];
      });
      if (!parts.length) return;
      const d = far({ x: x + s / 2, y: y + s / 2 }, z);
      if (d - s * Math.SQRT1_2 > o.reach) return;
      if (s > o.finest * 1.01 && s > sizeAt({ x: x + s / 2, y: y + s / 2 }, z)) {
        const h = s / 2;
        for (const [i, j] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) visit(x + i * h, y + j * h, h, parts);
        return;
      }
      for (const { who, polys } of parts) for (const t of trapezoids(polys)) {
        // A sliver holds next to no charge, and FasterCap cuts it into thousands of pieces to make them square.
        const c = corners(t, 0.03 * s);
        if (c.length) emit(who, c.map((p): P3 => [(p.x - x0) * m, (p.y - y0) * m, z * m]));
      }
    };
    for (let x = x0; x < x1; x += root) for (let y = y0; y < y1; y += root) visit(x, y, root, sets);
  };
  const erOf = (l: CapLayer) => (l.over === 1 ? 1 : l.under === 1 ? 1 : l.over); // the sides of a track: in air on the outside
  for (const l of layers) {
    const sets = [...l.copper].map(([who, polys]) => ({ who, polys }));
    if (l.faces !== "bottom") cells(l.top, sets, (who, p) => put(who, l.over, p));
    if (l.faces !== "top") cells(l.bottom, sets, (who, p) => put(who, l.under, p));
    if (l.faces !== "both") continue;
    for (const { who, polys } of sets) for (const r of polys) for (let i = 0; i < r.length; i++) {
      const side = (a: Pt, b: Pt): void => {
        const len = Math.hypot(b.x - a.x, b.y - a.y), mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const d = far(mid, (l.top + l.bottom) / 2);
        if (d - len / 2 > o.reach || len < 0.1 * (l.top - l.bottom)) return;
        if (len > 2 * sizeAt(mid, (l.top + l.bottom) / 2)) {
          side(a, mid);
          side(mid, b);
          return;
        }
        put(who, erOf(l), wall((a.x - x0) * m, (a.y - y0) * m, (b.x - x0) * m, (b.y - y0) * m, l.bottom * m, l.top * m));
      };
      side(r[i]!, r[(i + 1) % r.length]!);
    }
    if (l.over === l.under) continue;
    // Where there is no copper the two dielectrics meet: the box less every set.
    const sign = Math.sign(sets.reduce((s, c) => s + area(c.polys), 0)) || 1;
    const box: Pt[] = [{ x: x0 - root, y: y0 - root }, { x: x1 + root, y: y0 - root }, { x: x1 + root, y: y1 + root }, { x: x0 - root, y: y1 + root }];
    const free: Polys = [sign > 0 ? box : box.slice().reverse(), ...sets.flatMap((c) => c.polys.map((r) => r.slice().reverse()))];
    // On the board's own side of the copper: its other faces are in air.
    const z = l.under === 1 ? l.top : l.bottom, found: Panel[] = [];
    cells(z, [{ who: 0, polys: free }], (_, points) => (found.push({ points }), panels++));
    boundaries.push({ erAbove: l.over, erBelow: l.under, above: [0, 0, z * m + 1], panels: found });
  }
  return {
    problem: { conductors: o.names.map((name, i) => ({ name, surfaces: [...surfaces[i]!].map(([er, p]) => ({ er, panels: p })) })), ...(boundaries.length ? { boundaries } : {}) },
    scale: 1 / (o.height * m), panels, finest: o.finest,
  };
}

export interface CapPart {
  /** The smallest panel over the width of the net's narrowest track: how well the edges are followed, which sets the error. */
  panel: number;
  mesh: CapMesh;
  /** The conductors in order: the net itself, its neighbours, and the rest taken together when `rest` is set. */
  nets: string[];
  rest: boolean;
  /** The layers looked at. */
  layers: string[];
  reach: number;
}

/** FasterCap needs about 800 MB and a minute for this many (measured on a busy 4-core laptop). */
const MOST_PANELS = 5_000;
const MOST_NEIGHBOURS = 8;
/** How much of what lies over or under a net a plane must cover to end the problem there. */
const PLANE_COVER = 0.9;

/** The net's surroundings as one problem for each space between planes, or why there is none. */
export function capacitanceSetup(items: readonly DrcItem[], stack: BoardStack, net: string): CapPart[] | { why: string } {
  try {
    return setup(items, stack, net);
  } catch (e) {
    if (e === UNJOINED) return { why: UNJOINED.message };
    throw e;
  }
}
function setup(items: readonly DrcItem[], stack: BoardStack, net: string): CapPart[] | { why: string } {
  if (stack.noEr) return { why: stack.noEr };
  const order = stack.copper;
  const copper = items.filter((i) => i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || i.kind === "shape");
  const own = copper.filter((i) => i.net === net);
  if (!own.length) return { why: "it has no copper on the layout" };
  if (own.some((i) => i.kind === "zone")) return { why: "it is a pour; look at the other nets to see what each has to it" };
  const tol = 3_000;
  const at = (l: number) => order[l]!;
  const layerOf = new Map(order.map((l, i) => [l.id, i]));
  const mineOn = order.map((l) => joined(own.filter((i) => i.layer === l.id).map((i) => outline(i.feature, tol))));
  const real = new Set(own.filter((i) => i.kind !== "via").map((i) => layerOf.get(i.layer)).filter((i) => i !== undefined));
  const line = new Set(own.filter((i) => i.kind === "track").map((i) => layerOf.get(i.layer)).filter((i) => i !== undefined));
  const box = (polys: Polys, by: number) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of polys) for (const p of r) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
    return { x0: Math.floor(x0 - by), y0: Math.floor(y0 - by), x1: Math.ceil(x1 + by), y1: Math.ceil(y1 + by) };
  };
  // A layer that is a plane for this net: one pour covers nearly all that lies over or under the net's copper.
  const all = joined(mineOn), about = 200_000;
  const planeNet = order.map((l, k): string | undefined => {
    if (line.has(k)) return undefined;
    const by = new Map<string, Polys[]>();
    for (const i of copper) if (i.layer === l.id && i.kind === "zone" && i.net) (by.get(i.net) ?? by.set(i.net, []).get(i.net)!).push(outline(i.feature, tol));
    const b = box(all, about);
    // Points on a grid over the net's own surroundings.
    const near = edgesOf(all), n = 60, sx = (b.x1 - b.x0) / n, sy = (b.y1 - b.y0) / n;
    const points: Pt[] = [];
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const p = { x: b.x0 + (i + 0.5) * sx, y: b.y0 + (j + 0.5) * sy };
      if (toOutline(p, near) <= about || inside(p, near)) points.push(p);
    }
    for (const [name, list] of by) {
      const e = edgesOf(joined(list));
      if (points.length && points.filter((p) => inside(p, e)).length >= PLANE_COVER * points.length) return name;
    }
    return undefined;
  });
  const width = Math.min(...own.map((i) => (i.kind === "track" ? i.width ?? 2 * i.feature.r : Infinity)), ...own.filter((i) => i.kind === "pad").map((i) => { const b = box(outline(i.feature, tol), 0); return Math.min(b.x1 - b.x0, b.y1 - b.y0); }));

  const parts: CapPart[] = [];
  for (let k = 0; k < order.length;) {
    if (planeNet[k] !== undefined) { k++; continue; }
    let end = k;
    while (end + 1 < order.length && planeNet[end + 1] === undefined) end++;
    const from = planeNet[k - 1] !== undefined ? k - 1 : k, to = planeNet[end + 1] !== undefined ? end + 1 : end;
    const inner = Array.from({ length: end - k + 1 }, (_, i) => k + i);
    const next = end + 1;
    if (inner.some((i) => real.has(i))) {
      const gap = (i: number) => at(i).bottom - at(i + 1).top;
      const heights = inner.filter((i) => real.has(i)).flatMap((i) => [...(i > from ? [gap(i - 1)] : []), ...(i < to ? [gap(i)] : [])]);
      const height = heights.length ? Math.min(...heights) : width;
      const reach = Math.max(500_000, Math.min(8_000_000, 5 * height));
      const b = box(joined(inner.map((i) => mineOn[i]!)), reach * 1.2);
      // Copper of every other net near it, by net; how near and how much decides who gets a row of its own.
      const ownEdges = edgesOf(joined(inner.map((i) => mineOn[i]!)));
      const nets = new Map<string, { weight: number }>();
      const by: Map<string, Polys[]>[] = order.map(() => new Map());
      for (const i of copper) {
        const l = layerOf.get(i.layer);
        if (l === undefined || l < from || l > to || i.net === net || !boxesTouch(featureBox(i.feature), b)) continue;
        const polys = clip(outline(i.feature, tol), b.x0, b.y0, b.x1, b.y1);
        if (!polys.length) continue;
        const name = i.net ?? "";
        (by[l]!.get(name) ?? by[l]!.set(name, []).get(name)!).push(polys);
        let w = 0;
        for (const r of polys) for (let q = 0; q < r.length; q++) {
          const a = r[q]!, c = r[(q + 1) % r.length]!, len = Math.hypot(c.x - a.x, c.y - a.y), steps = Math.min(50, Math.ceil(len / (height + 50_000)));
          for (let t = 0; t < steps; t++) w += len / steps / (50_000 + toOutline({ x: a.x + ((c.x - a.x) * (t + 0.5)) / steps, y: a.y + ((c.y - a.y) * (t + 0.5)) / steps }, ownEdges)) ** 2;
        }
        if (i.kind === "zone") w = Infinity;
        (nets.get(name) ?? nets.set(name, { weight: 0 }).get(name)!).weight += w;
      }
      const named = [...nets].filter(([n]) => n).sort((p, q) => q[1].weight - p[1].weight).map(([n]) => n);
      const chosen = named.slice(0, MOST_NEIGHBOURS), rest = nets.size > chosen.length;
      const names = [net, ...chosen, ...(rest ? ["(the rest)"] : [])];
      const index = (n: string) => { const i = chosen.indexOf(n); return i < 0 ? names.length - 1 : i + 1; };
      // Dielectrics that hardly differ are taken as one: a boundary costs many panels for next to nothing.
      const between = stack.dielectrics.slice(from, to), ers = between.map((d) => d.er!), alike = Math.max(...ers) < 1.07 * Math.min(...ers);
      const mean = between.reduce((q, d) => q + d.er! * (d.top - d.bottom), 0) / between.reduce((q, d) => q + d.top - d.bottom, 0);
      const er = (i: number) => (i < 0 || i >= stack.dielectrics.length ? 1 : alike && i >= from && i < to ? mean : stack.dielectrics[i]!.er!);
      const layers: CapLayer[] = [];
      for (let l = from; l <= to; l++) {
        const sets = new Map<number, Polys[]>();
        if (mineOn[l]!.length && planeNet[l] === undefined) sets.set(0, [mineOn[l]!]);
        for (const [n, list] of by[l]!) (sets.get(index(n)) ?? sets.set(index(n), []).get(index(n))!).push(...list);
        const over = er(l - 1), under = er(l);
        layers.push({ top: at(l).top, bottom: at(l).bottom, over, under, faces: planeNet[l] === undefined ? "both" : l < k ? "bottom" : "top", copper: new Map([...sets].map(([i, list]) => [i, simpler(joined(list), tol)])) });
      }
      let finest = Math.max(width / 8, height / 20), mesh = meshLayers(layers, { finest, reach, height, names });
      while (mesh.panels > MOST_PANELS && finest < width) mesh = meshLayers(layers, { finest: (finest *= 1.35), reach, height, names });
      if (mesh.panels > MOST_PANELS * 1.5) return { why: `it has too much copper to work out at once (${mesh.panels} panels)` };
      // Copper within the box but out of reach has no panels, and is no conductor of the problem.
      const has = mesh.problem.conductors.map((c) => c.surfaces.some((f) => f.panels.length));
      mesh.problem.conductors = mesh.problem.conductors.filter((_, i) => has[i]);
      parts.push({ mesh, nets: names.filter((_, i) => has[i]), rest: rest && has.at(-1)!, layers: order.slice(from, to + 1).map((x) => x.id), reach, panel: mesh.finest / width });
    }
    k = next;
  }
  return parts.length ? parts : { why: "it has no copper outside the planes" };
}

/**
 * How far off the capacitances were against exact values for one track and for two side by side over a plane (35 µm copper,
 * 0.2 mm wide, high and apart, εr 4.4), by how fine the smallest panels are; measured 2026-12-24. Per cent, rounded up: to the plane, and between
 * tracks. Panels of 1/8 and 1/4 of the width were up to 4.2 % off, 1/2: 5.8 and 13.2 %, the whole width: 11.4 and 22.2 %.
 */
export const capacitanceError = (panel: number): { plane: number; between: number } => (panel <= 0.27 ? { plane: 5, between: 5 } : panel <= 0.55 ? { plane: 10, between: 15 } : { plane: 15, between: 25 });

export interface NetCapacitance {
  /** To every other net, farads, largest first, and how far apart the solver's two answers were; `rest` is what the nets not named have together. */
  to: { net: string; farads: number; apart: number }[];
  /** Nets near it whose share is smaller than the solver's own two answers differ by: named, not given as zero. */
  small: { net: string; under: number }[];
  rest: number;
  total: number;
}

/** Where FasterCap's two answers for a neighbour differ by more than this share of it, it is named as "under" and gets no value. */
const UNSURE = 0.5;

/** Adds the answers for each space between planes. Throws when an answer can't be right, rather than leave a neighbour out. */
export function capacitanceOf(parts: readonly { nets: string[]; rest: boolean; c: number[][]; apart: number[][] }[]): NetCapacitance {
  const by = new Map<string, { f: number; apart: number }>();
  let rest = 0, total = 0;
  for (const p of parts) {
    const own = p.c[0]![0]!;
    if (!(own > 0)) throw new Error("it gave a capacitance that isn't above zero");
    p.nets.forEach((n, i) => {
      if (!i) return;
      const f = -p.c[0]![i]!, apart = p.apart[0]![i]!;
      // Between two conductors Maxwell's coefficient is never above zero; a little over is the solver's error.
      if (f < 0 && -f > apart + 0.01 * own) throw new Error(`its answer for ${n} has the wrong sign`);
      if (p.rest && i === p.nets.length - 1) rest += Math.max(0, f);
      else {
        const e = by.get(n) ?? { f: 0, apart: 0 };
        by.set(n, { f: e.f + f, apart: e.apart + apart });
      }
      total += Math.max(0, f);
    });
  }
  const all = [...by].map(([net, e]) => ({ net, ...e })).sort((p, q) => q.f - p.f);
  return {
    to: all.filter((e) => e.apart < UNSURE * e.f).map(({ net, f, apart }) => ({ net, farads: f, apart })),
    small: all.filter((e) => !(e.apart < UNSURE * e.f)).map(({ net, f, apart }) => ({ net, under: Math.max(0, f) + apart })),
    rest, total,
  };
}
