/**
 * What one net's copper and everything near it look like to FasterCap (D0535): flat panels on every copper face and on
 * every boundary between two dielectrics.
 *
 * Zhinü cuts the panels itself, small at the net's edges and growing with the distance from it, and tells FasterCap to
 * cut no finer: its own refinement goes wild where a dielectric's boundary meets a track (the report, batch 46 item 17).
 *
 * A net too large for one run is worked out in pieces (`inPieces`), and copper farther off is taken by its share of
 * each cell (`shares`): on ordinary two-layer boards that was nearly all of the panels (batch 47 E).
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
const edgesOf = (polys: Polys, but?: (a: Pt, b: Pt) => boolean): Float64Array => {
  const v: number[] = [];
  for (const r of polys) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    if (!but?.(a, b)) v.push(a.x, a.y, b.x - a.x, b.y - a.y);
  }
  return Float64Array.from(v);
};

const wall = (ax: number, ay: number, bx: number, by: number, z0: number, z1: number): P3[] => [[ax, ay, z0], [bx, by, z0], [bx, by, z1], [ax, ay, z1]];

/** A box in the board's plane; a side may lie at infinity. */
interface Box { x0: number; y0: number; x1: number; y1: number }

export interface MeshOptions {
  /** The smallest panel (nm), how far from the net to look, and the most panels. */
  finest: number;
  reach: number;
  /** The distance to the nearest other copper layer: sets the size the problem is written in. */
  height: number;
  names: string[];
  /**
   * Only the net's copper in this box is conductor 0; the rest of it is one more conductor, after `names`. No corner of
   * the copper may lie on the box's sides: an edge there is a cut, not an edge of the copper.
   */
  piece?: Box;
  /** Give up (undefined) as soon as there are more panels than this. */
  most?: number;
  /** Every outline as it is, however far away. */
  exact?: boolean;
}

/** A panel's size over its distance to the nearest edge of copper. */
const GRADE = 0.8;
/**
 * From this many times `height` away (and at least FAR_LEAST) copper is taken by its share of a cell instead of its
 * outline, in cells of up to FAR_CELL times the distance: from there only how much of each conductor there is and about
 * where matters, not its corners. On ordinary boards more than nine panels in ten were such corners. Nearer it isn't
 * exact enough: from 0.5 mm on, a header's next pin came out 8 % high, from 0.9 mm on 2 % (pic_programmer, P2 pad 15 to 16,
 * whole; docs/batch-47-reports/E.md).
 */
const FAR = 0.7, FAR_CELL = 0.55;
const FAR_LEAST = 900_000;
/** The widest panels a per cent was measured with, of the track's width. */
const WIDEST = 1.001;
const roughFrom = (height: number) => Math.max(FAR_LEAST, FAR * height);

const all4 = [[0, 0], [1, 0], [0, 1], [1, 1]] as const;
/** The edges of a list that come within `by` of a box. */
function edgesNear(e: Float64Array, x0: number, y0: number, x1: number, y1: number, by: number): Float64Array {
  const keep: number[] = [];
  for (let i = 0; i < e.length; i += 4) {
    const ax = e[i]!, ay = e[i + 1]!, bx = ax + e[i + 2]!, cy = ay + e[i + 3]!;
    if (Math.min(ax, bx) <= x1 + by && Math.max(ax, bx) >= x0 - by && Math.min(ay, cy) <= y1 + by && Math.max(ay, cy) >= y0 - by) keep.push(ax, ay, e[i + 2]!, e[i + 3]!);
  }
  return keep.length === e.length ? e : Float64Array.from(keep);
}

/** Cuts the layers into panels. */
export function meshLayers(input: readonly CapLayer[], o: MeshOptions): CapMesh | undefined {
  const cut = o.piece, REST = o.names.length;
  /** Whether an edge of the net is where it was cut, not an edge of its copper. Only asked of the net itself: a neighbour is never cut. */
  const isCut = (a: Pt, b: Pt) => !!cut && ((a.x === b.x && (a.x === cut.x0 || a.x === cut.x1)) || (a.y === b.y && (a.y === cut.y0 || a.y === cut.y1)));
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const own = input.map((l) => {
    const polys = l.copper.get(0) ?? [], here = cut ? clip(polys, cut.x0, cut.y0, cut.x1, cut.y1) : polys;
    for (const r of here) for (const p of r) (x0 = Math.min(x0, p.x)), (x1 = Math.max(x1, p.x)), (y0 = Math.min(y0, p.y)), (y1 = Math.max(y1, p.y));
    return here;
  });
  if (x0 > x1) return { problem: { conductors: [] }, scale: 1, panels: 0, finest: o.finest };
  x0 -= o.reach; y0 -= o.reach; x1 += o.reach; y1 += o.reach;
  const root = o.finest * 2 ** Math.ceil(Math.log2(Math.max(o.reach, o.finest) / o.finest));
  // Every cell that counts lies in here.
  const w = { x0: Math.floor(x0 - root), y0: Math.floor(y0 - root), x1: Math.ceil(x1 + root), y1: Math.ceil(y1 + root) };
  const layers = input.map((l, i): CapLayer => {
    const copper = new Map<number, Polys>();
    if (own[i]!.length) copper.set(0, own[i]!);
    for (const [who, polys] of l.copper) if (who) {
      const c = clip(polys, w.x0, w.y0, w.x1, w.y1);
      if (c.length) copper.set(who, c);
    }
    if (cut) {
      const net = clip(l.copper.get(0) ?? [], w.x0, w.y0, w.x1, w.y1);
      const on = [
        ...clip(net, w.x0, w.y0, cut.x0, w.y1), ...clip(net, cut.x1, w.y0, w.x1, w.y1),
        ...clip(net, cut.x0, w.y0, cut.x1, cut.y0), ...clip(net, cut.x0, cut.y1, cut.x1, w.y1),
      ];
      if (on.length) copper.set(REST, on);
    }
    return { ...l, copper };
  });
  const mine = layers.flatMap((l) => {
    const polys = l.copper.get(0);
    return polys?.length ? [{ z: (l.top + l.bottom) / 2, half: (l.top - l.bottom) / 2 + 1, edges: edgesOf(polys), sides: edgesOf(polys, isCut) }] : [];
  });
  const theirs = layers.map((l) => Float64Array.from([...l.copper].flatMap(([who, polys]) => (who ? [...edgesOf(polys, who === REST ? isCut : undefined)] : []))));
  /** How far a point is from the net's copper (0 on it). */
  const far = (p: Pt, z: number): number => {
    let best = Infinity;
    for (const m of mine) best = Math.min(best, Math.hypot(inside(p, m.edges) ? 0 : toOutline(p, m.edges), Math.abs(z - m.z)));
    return best;
  };
  /**
   * How large a panel may be at p. Charge gathers at the edges of copper, so panels get small towards the net's own
   * edges, on both sides of them, and (less) towards the edges of what is beside it. With panels all of one size, a
   * quarter of a track's width, a track came out 5 % low, 7 % with a second one beside it, and the two's coupling 10 % high.
   */
  const sizeAt = (p: Pt, z: number, others: Float64Array, d: number): number => {
    let edge = Infinity;
    for (const e of mine) {
      const dz = Math.abs(z - e.z);
      edge = Math.min(edge, dz <= e.half ? toOutline(p, e.sides) : inside(p, e.edges) ? dz : Math.hypot(toOutline(p, e.edges), dz));
    }
    if (others.length && edge > d / 4) edge = Math.min(edge, Math.max(toOutline(p, others), Math.min(edge, d) / 4));
    return Math.max(o.finest, GRADE * edge);
  };
  const farFrom = o.exact ? Infinity : roughFrom(o.height);

  const surfaces = [...o.names, ...(cut ? [REST_OF_NET] : [])].map(() => new Map<number, Panel[]>());
  const boundaries: NonNullable<CapProblem["boundaries"]> = [];
  let panels = 0;
  const m = 1e-9, most = o.most ?? Infinity;
  const put = (who: number, er: number, points: P3[]) => {
    (surfaces[who]!.get(er) ?? surfaces[who]!.set(er, []).get(er)!).push({ points });
    panels++;
  };
  const erOf = (l: CapLayer) => (l.over === 1 ? 1 : l.under === 1 ? 1 : l.over); // the sides of a track: in air on the outside
  const FREE = -1;
  for (const [n, l] of layers.entries()) {
    const sets = [...l.copper].map(([who, polys]) => ({ who, polys })), mid = (l.top + l.bottom) / 2;
    // Where there is no copper the two dielectrics meet: the box less every set. On the board's own side of the copper: its other faces are in air.
    const meet = l.faces === "both" && l.over !== l.under, zFree = l.under === 1 ? l.top : l.bottom, found: Panel[] = [];
    if (meet) {
      const sign = Math.sign(sets.reduce((s, c) => s + area(c.polys), 0)) || 1;
      const box: Pt[] = [{ x: w.x0, y: w.y0 }, { x: w.x1, y: w.y0 }, { x: w.x1, y: w.y1 }, { x: w.x0, y: w.y1 }];
      sets.push({ who: FREE, polys: [sign > 0 ? box : box.slice().reverse(), ...sets.flatMap((c) => c.polys.map((r) => r.slice().reverse()))] });
    }
    const flat = (who: number, c: readonly Pt[]) => {
      const at = (z: number) => c.map((p): P3 => [(p.x - x0) * m, (p.y - y0) * m, z * m]);
      if (who === FREE) return void (found.push({ points: at(zFree) }), panels++);
      if (l.faces !== "bottom") put(who, l.over, at(l.top));
      if (l.faces !== "top") put(who, l.under, at(l.bottom));
    };
    /** Every cell of the grid, as small as it must be there, with what of each set lies in it. */
    const visit = (x: number, y: number, s: number, here: typeof sets, others: Float64Array) => {
      if (panels > most) return;
      const c = { x: x + s / 2, y: y + s / 2 }, d = far(c, mid);
      if (d - s * Math.SQRT1_2 > o.reach) return;
      const parts = here.flatMap(({ who, polys }) => {
        const q = clip(polys, x, y, x + s, y + s);
        return q.length ? [{ who, polys: q }] : [];
      });
      if (!parts.length) return;
      const away = d - s * Math.SQRT1_2 > farFrom;
      if (away ? s > FAR_CELL * d : s > o.finest * 1.01) {
        const near = away ? others : edgesNear(others, x, y, x + s, y + s, (2 * s) / GRADE);
        if (away || s > sizeAt(c, mid, near, d)) {
          const h = s / 2;
          for (const [i, j] of all4) visit(x + i * h, y + j * h, h, parts, near);
          return;
        }
      }
      if (away) return shares(x, y, s, parts, flat);
      for (const { who, polys } of parts) for (const t of trapezoids(polys)) {
        // A sliver holds next to no charge, and FasterCap cuts it into thousands of pieces to make them square.
        const q = corners(t, 0.03 * s);
        if (q.length) flat(who, q);
      }
    };
    for (let x = x0; x < x1; x += root) for (let y = y0; y < y1; y += root) visit(x, y, root, sets, theirs[n]!);
    if (panels > most) return undefined;
    if (l.faces !== "both") continue;
    for (const { who, polys } of sets) if (who !== FREE) for (const r of polys) for (let i = 0; i < r.length; i++) {
      const side = (a: Pt, b: Pt): void => {
        const len = Math.hypot(b.x - a.x, b.y - a.y), c = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
        const d = far(c, mid);
        if (d - len / 2 > Math.min(o.reach, farFrom) || len < 0.1 * (l.top - l.bottom)) return;
        if (len > 2 * sizeAt(c, mid, theirs[n]!, d)) {
          side(a, c);
          side(c, b);
          return;
        }
        put(who, erOf(l), wall((a.x - x0) * m, (a.y - y0) * m, (b.x - x0) * m, (b.y - y0) * m, l.bottom * m, l.top * m));
      };
      const a = r[i]!, b = r[(i + 1) % r.length]!;
      if (panels <= most && !((!who || who === REST) && isCut(a, b)) && !onWindow(a, b, w)) side(a, b);
    }
    if (meet) boundaries.push({ erAbove: l.over, erBelow: l.under, above: [0, 0, zFree * m + 1], panels: found });
  }
  if (panels > most) return undefined;
  return {
    problem: { conductors: surfaces.map((f, i) => ({ name: o.names[i] ?? REST_OF_NET, surfaces: [...f].map(([er, p]) => ({ er, panels: p })) })), ...(boundaries.length ? { boundaries } : {}) },
    scale: 1 / (o.height * m), panels, finest: o.finest,
  };
}
const REST_OF_NET = "(the rest of the net)";
const onWindow = (a: Pt, b: Pt, w: Box) => (a.x === b.x && (a.x === w.x0 || a.x === w.x1)) || (a.y === b.y && (a.y === w.y0 || a.y === w.y1));

/**
 * A far cell in a few panels: each conductor a rectangle where it lies, as large as its copper in the cell. Where those
 * would overlap, or the copper runs aslant, each is a strip through the cell instead, in the order they lie in.
 */
function shares(x: number, y: number, s: number, parts: readonly { who: number; polys: Polys }[], flat: (who: number, c: readonly Pt[]) => void): void {
  let along = 0, across = 0;
  const open = parts.some((p) => p.who < 0), copper = parts.flatMap(({ who, polys }) => {
    if (who < 0) return [];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const r of polys) for (let i = 0; i < r.length; i++) {
      const p = r[i]!, q = r[(i + 1) % r.length]!;
      along += Math.abs(q.x - p.x); across += Math.abs(q.y - p.y);
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x); y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
    const a = Math.abs(area(polys)), full = a / ((x1 - x0) * (y1 - y0) || 1);
    // The box around it, made smaller towards the side of the cell it touches, or its middle, until the area is right.
    const shrink = (lo: number, hi: number, from: number) => {
      const l = (hi - lo) * Math.sqrt(full), low = lo - from < 0.01 * s, high = from + s - hi < 0.01 * s;
      return low === high ? [(lo + hi - l) / 2, (lo + hi + l) / 2] as const : low ? [lo, lo + l] as const : [hi - l, hi] as const;
    };
    const [a0, a1] = shrink(x0, x1, x), [b0, b1] = shrink(y0, y1, y);
    return a > 0 ? [{ who, a, full, x: (x0 + x1) / 2, y: (y0 + y1) / 2, box: { x0: a0, x1: a1, y0: b0, y1: b1 } }] : [];
  });
  const quad = (b: Box): Pt[] => [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }];
  const least = 0.03 * s, cell: Box = { x0: x, y0: y, x1: x + s, y1: y + s };
  if (copper.every((c, i) => c.full > 0.6 && copper.every((d, k) => k <= i || !boxesTouch(c.box, d.box)))) {
    for (const { who, box: b } of copper) if (Math.min(b.x1 - b.x0, b.y1 - b.y0) > least) flat(who, quad(b));
    if (open) for (const t of trapezoids([quad(cell), ...copper.map((c) => quad(c.box).reverse())])) {
      const q = corners(t, least);
      if (q.length) flat(-1, q);
    }
    return;
  }
  const lying = along > across, strips = copper.map((c) => ({ who: c.who, wide: Math.min(s, c.a / s), at: lying ? c.y : c.x })).sort((p, q) => p.at - q.at);
  const gap = Math.max(0, s - strips.reduce((q, c) => q + c.wide, 0)) / strips.length;
  const strip = (who: number, a: number, b: number) => {
    if (b - a >= least) flat(who, quad(lying ? { ...cell, y0: y + a, y1: y + b } : { ...cell, x0: x + a, x1: x + b }));
  };
  let at = 0;
  for (const c of strips) {
    if (open) strip(-1, at, at + gap / 2);
    strip(c.who, at + gap / 2, at + gap / 2 + c.wide);
    if (open) strip(-1, at + gap / 2 + c.wide, at + gap + c.wide);
    at += gap + c.wide;
  }
}

export interface CapPart {
  /** The smallest panel over the width of the net's narrowest track: how well the edges are followed, which sets the error. */
  panel: number;
  mesh: CapMesh;
  /** The conductors in order: the net itself, its neighbours, and the rest taken together when `rest` is set. */
  nets: string[];
  rest: boolean;
  /** Only a piece of the net is worked out here: the last conductor of the mesh, after `nets`, is the net's other copper. */
  piece: boolean;
  /** Whether `capacitanceError` holds: it was measured on whole tracks over a plane with every outline as it is, and panels up to as wide as the track. */
  measured: boolean;
  /** From how far away copper is taken by its share, nm; not at all without it. */
  rough?: number;
  /** The layers looked at. */
  layers: string[];
  reach: number;
}

/** The most in one run: FasterCap needs about 800 MB and a minute for this many (measured on a busy 4-core laptop). */
const MOST_PANELS = 5_000;
/** Not worth cutting smaller. */
const SMALL = 1_000;
/**
 * The most of all of a net's pieces together, in panels squared, which FasterCap's time and memory go with (5,000 took 41
 * to 103 s on a 4-core laptop, by how busy it was; measured 2026-12-25). About ten minutes, twice that when busy.
 */
const MOST_WORK = 12 * MOST_PANELS ** 2;
const MOST_NEIGHBOURS = 8;
/** How much of what lies over or under a net a plane must cover to end the problem there. */
const PLANE_COVER = 0.9;

const TOO_MUCH = "it has too much copper, or too much close around it, to work out in about ten minutes even in pieces; look at the other nets to see what each has to it";

/**
 * The whole net with every outline as it is, where that fits in one run for each of its spaces: what `capacitanceError`
 * was measured with, so it comes first. Panels as fine as fit, from an eighth of the width on.
 */
export function wholeNet(spaces: readonly CapSpace[], width: number): { space: number; mesh: CapMesh; piece: boolean }[] | undefined {
  const at = ({ layers, o }: CapSpace, finest: number, most: number) => meshLayers(layers, { ...o, finest, most, exact: true });
  const done: { space: number; mesh: CapMesh; piece: boolean }[] = [];
  for (const [space, s] of spaces.entries()) {
    const least = Math.max(width / 8, s.o.height / 20), sizes = [least];
    while (sizes.at(-1)! < width) sizes.push(Math.min(width, sizes.at(-1)! * 1.35));
    // The coarsest first: where that is too much, the finer ones are too.
    const coarse = at(s, sizes.pop()!, 1.5 * MOST_PANELS);
    if (!coarse) return undefined;
    let mesh: CapMesh | undefined;
    for (const f of sizes) if ((mesh = at(s, f, MOST_PANELS))) break;
    if ((mesh ??= coarse).panels) done.push({ space, mesh, piece: false });
  }
  return done.reduce((q, d) => q + d.mesh.panels ** 2, 0) <= MOST_WORK ? done : undefined;
}

/** What is worked out apart: the net's copper between two planes, or on a board without them. */
export interface CapSpace { layers: readonly CapLayer[]; o: Omit<MeshOptions, "finest" | "piece" | "most"> }

/**
 * The net's copper in as many pieces as it takes, each with everything within reach of it, as fine as the budget allows;
 * the budget is for all its spaces together. The charge on a net is the sum of the charge on its pieces, as long as the
 * rest of the net is there at the net's own voltage: so nothing is lost by cutting, and what the pieces have to a
 * neighbour adds up to what the whole has.
 */
export function inPieces(spaces: readonly CapSpace[], width: number, all = MOST_WORK, most = MOST_PANELS): { space: number; mesh: CapMesh; piece: boolean }[] | undefined {
  const everything: Box = { x0: -Infinity, y0: -Infinity, x1: Infinity, y1: Infinity };
  const length = spaces.reduce((q, s) => q + lengthIn(s.layers, everything), 0);
  const cost = (m: CapMesh | undefined) => (m ? m.panels ** 2 : Infinity);
  // The finest only when that is quick: a quarter of the width has the same stated error (see `capacitanceError`).
  // On a thick board no panel is smaller than a twentieth of it, so steps can be the same: each is tried once.
  const steps = ([[1 / 8, all / 8], [1 / 4, all], [1 / 2, all], [Math.SQRT1_2, all], [1, all]] as const)
    .map(([k, budget]) => ({ budget, finest: spaces.map((s) => Math.max(width * k, s.o.height / 20)) }))
    .filter((s, i, list) => !list[i + 1] || s.finest.some((f, k) => f !== list[i + 1]!.finest[k]));
  let skip = false;
  for (const [step, { budget, finest }] of steps.entries()) {
    if (skip && step < steps.length - 1) { skip = false; continue; }
    const done: { space: number; mesh: CapMesh; piece: boolean }[] = [];
    const cut = (space: number, b: Box, up = most) => ({ space, b, mesh: meshLayers(spaces[space]!.layers, { ...spaces[space]!.o, finest: finest[space]!, most: up, ...(b === everything ? {} : { piece: b }) }) });
    let work = 0, seen = 0, whole = SMALL;
    const todo = spaces.map((_, i) => cut(i, everything));
    // What is worked out so far says what the rest will take: known after a tenth of the net, not at its end.
    for (let t = todo.pop(); t && work <= budget && !(seen > 0.1 * length && work / seen > (1.5 * budget) / length); t = todo.pop()) {
      const { space, b } = t, { layers } = spaces[space]!;
      if (t.mesh && !t.mesh.panels) continue; // no copper of the net in it
      // A net that fits in one run stays whole. Beyond that, time goes with the square of the panels: two halves are quicker
      // as long as what is around both isn't most of it.
      const box = !t.mesh || (b !== everything && t.mesh.panels > whole) ? halves(layers, b, 2 * finest[space]!) : undefined, two = box?.map((q) => cut(space, q));
      if (two && (!t.mesh || cost(two[0]!.mesh) + cost(two[1]!.mesh) < 0.85 * cost(t.mesh))) todo.push(...two);
      else {
        if (two) whole = Math.max(whole, t.mesh!.panels);
        // Too small to cut again, as at a via on eight layers: half as many panels more may do.
        const mesh = t.mesh ?? cut(space, b, 1.5 * most).mesh;
        work += cost(mesh);
        seen += lengthIn(layers, b);
        if (mesh) done.push({ space, mesh, piece: b !== everything });
      }
    }
    if (work <= budget && seen > 0.999 * length) return done;
    // Panels twice as large save a factor of about two, seldom three: a step that can't be enough isn't tried.
    skip = budget === all && Number.isFinite(work) && seen > 0 && (work * length) / seen > 6 * budget;
  }
  return undefined;
}

/** How much edge the net's copper has in a box, nm. */
const lengthIn = (layers: readonly CapLayer[], b: Box): number => layers.reduce((s, l) => s + clip(l.copper.get(0) ?? [], b.x0, b.y0, b.x1, b.y1).reduce((q, r) => q + r.reduce((v, p, i) => {
  const n = r[(i + 1) % r.length]!;
  return (p.x === n.x && (p.x === b.x0 || p.x === b.x1)) || (p.y === n.y && (p.y === b.y0 || p.y === b.y1)) ? v : v + Math.hypot(n.x - p.x, n.y - p.y);
}, 0), 0), 0);

/** A box cut in two across the longer side of the copper in it, where no corner lies; undefined when that would leave less than `least`. */
function halves(layers: readonly CapLayer[], b: Box, least: number): [Box, Box] | undefined {
  const here = layers.flatMap((l) => clip(l.copper.get(0) ?? [], b.x0, b.y0, b.x1, b.y1)).flat();
  const span = (k: "x" | "y") => here.reduce(([lo, hi], p) => [Math.min(lo, p[k]), Math.max(hi, p[k])] as const, [Infinity, -Infinity] as const);
  const x = span("x"), y = span("y"), k = x[1] - x[0] >= y[1] - y[0] ? "x" : "y", [lo, hi] = k === "x" ? x : y;
  if (!(hi - lo > 2 * least)) return undefined;
  const taken = new Set(layers.flatMap((l) => (l.copper.get(0) ?? []).flatMap((r) => r.map((p) => p[k]))));
  let at = Math.round((lo + hi) / 2);
  while (taken.has(at)) at++;
  return k === "x" ? [{ ...b, x1: at }, { ...b, x0: at }] : [{ ...b, y1: at }, { ...b, y0: at }];
}

/** The net's surroundings as one problem for each space between planes, or why there is none. */
export function capacitanceSetup(items: readonly DrcItem[], stack: BoardStack, net: string): CapPart[] | { why: string } {
  try {
    return setup(items, stack, net);
  } catch (e) {
    if (e === UNJOINED) return { why: UNJOINED.message };
    throw e;
  }
}
/**
 * From this size on (mm², our choice) a zone makes its net a pour. Smaller ones are parts of an ordinary net: KiCad keeps the teardrops where a track meets a pad as zones too, 1 to 3 mm² each, and taking those
 * for pours refused most nets with a track on two of KiCad's demo boards (docs/batch-47-reports/E.md).
 */
const POUR_MM2 = 10;
const pours = new WeakMap<readonly DrcItem[], Set<string>>();
/** The nets of a layout that are pours. */
export function pourNets(items: readonly DrcItem[]): ReadonlySet<string> {
  const known = pours.get(items);
  if (known) return known;
  const found = new Set(items.flatMap((i) => (i.kind === "zone" && i.net && Math.abs(area(i.feature.rings ?? [])) >= POUR_MM2 * 1e12 ? [i.net] : [])));
  pours.set(items, found);
  return found;
}

/** Why a net's capacitance can't be worked out, as far as that shows at a glance: said before anyone starts it. */
export function capacitanceCannot(items: readonly DrcItem[], stack: BoardStack, net: string): string | undefined {
  if (stack.noEr) return stack.noEr;
  if (pourNets(items).has(net)) return "it is a pour; look at the other nets to see what each has to it";
  return undefined;
}
function setup(items: readonly DrcItem[], stack: BoardStack, net: string): CapPart[] | { why: string } {
  const cannot = capacitanceCannot(items, stack, net);
  if (cannot) return { why: cannot };
  const order = stack.copper;
  const copper = items.filter((i) => i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || i.kind === "shape");
  const own = copper.filter((i) => i.net === net);
  if (!own.length) return { why: "it has no copper on the layout" };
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
    for (const i of copper) if (i.layer === l.id && i.kind === "zone" && i.net && i.net !== net) (by.get(i.net) ?? by.set(i.net, []).get(i.net)!).push(outline(i.feature, tol));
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

  const parts: CapPart[] = [], spaces: (CapSpace & { names: string[]; rest: boolean; ids: string[] })[] = [];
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
        if (i.kind === "zone" && pourNets(items).has(i.net ?? "")) w = Infinity;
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
      spaces.push({ layers, o: { reach, height, names }, names, rest, ids: order.slice(from, to + 1).map((x) => x.id) });
    }
    k = next;
  }
  if (!spaces.length) return { why: "it has no copper outside the planes" };
  const whole = wholeNet(spaces, width), overPlane = spaces.every((q) => q.layers.some((l) => l.faces !== "both"));
  // Without a plane no per cent was measured, and there the size of the panels counts for more than the far copper: a pad
  // of KiCad's pic_programmer had 11 % less with panels as wide as its copper than with a quarter of that, and 0.6 % more
  // with far copper by its share (batch 47 E). So there the finer of the two is taken.
  const size = (list: typeof whole) => Math.max(...(list ?? []).map((q) => q.mesh.finest)) / width;
  const shared = whole && (size(whole) <= (overPlane ? WIDEST : 0.27)) ? undefined : inPieces(spaces, width);
  const exact = whole && (!shared || size(whole) <= size(shared)) ? whole : undefined, pieces = exact ?? shared;
  if (!pieces) return { why: TOO_MUCH };
  for (const { space, mesh, piece } of pieces) {
    const { names, rest, ids, o, layers } = spaces[space]!;
    // Copper within the box but out of reach has no panels, and is no conductor of the problem.
    const has = mesh.problem.conductors.map((c) => c.surfaces.some((f) => f.panels.length));
    mesh.problem.conductors = mesh.problem.conductors.filter((_, i) => has[i]);
    parts.push({ mesh, nets: names.filter((_, i) => has[i]), rest: rest && has[names.length - 1]!, piece: piece && has[names.length]!, measured: !!exact && layers.some((l) => l.faces !== "both") && mesh.finest <= WIDEST * width, ...(exact ? {} : { rough: roughFrom(o.height) }), layers: ids, reach: o.reach, panel: mesh.finest / width });
  }
  return parts;
}

/**
 * How far off the capacitances were against exact values for one track and for two side by side over a plane (35 µm copper,
 * 0.2 mm wide, high and apart, εr 4.4), by how fine the smallest panels are; measured 2026-12-24. Per cent, rounded up: to the plane, and between
 * tracks. Panels of 1/8 and 1/4 of the width were up to 4.2 % off, 1/2: 5.8 and 13.2 %, the whole width: 11.4 and 22.2 %.
 */
export const capacitanceError = (panel: number): { plane: number; between: number } => (panel <= 0.27 ? { plane: 5, between: 5 } : panel <= 0.55 ? { plane: 10, between: 15 } : { plane: 15, between: 25 });

/** Said in place of a per cent where none was measured. */
export const ERROR_UNKNOWN = "how far off isn't measured for a net like this";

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
export function capacitanceOf(parts: readonly { nets: string[]; rest: boolean; piece?: boolean; c: number[][]; apart: number[][] }[]): NetCapacitance {
  const by = new Map<string, { f: number; apart: number }>();
  let rest = 0, total = 0;
  for (const p of parts) {
    // With the rest of the net at the same voltage: a piece alone also has what it has to the copper it was cut from.
    const own = p.c[0]![0]! + (p.piece ? p.c[0]![p.nets.length]! : 0);
    if (!(own > 0)) throw new Error("it gave a capacitance that isn't above zero");
    p.nets.forEach((n, i) => {
      if (!i) return;
      const f = -p.c[0]![i]!, apart = p.apart[0]![i]!;
      // Between two conductors Maxwell's coefficient is never above zero; a little over is the solver's error.
      if (f < 0 && -f > apart + 0.01 * p.c[0]![0]!) throw new Error(`its answer for ${n} has the wrong sign`);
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
