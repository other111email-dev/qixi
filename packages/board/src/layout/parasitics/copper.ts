/**
 * One net's copper taken apart (D0535): its pads and vias, and its tracks as straight bars along their centre lines.
 *
 * - `items`, `spots`, `spotLinks`: the shapes a resistance is worked out from (resistance.ts), and which pads and vias
 *   touch one another.
 * - `nodes`, `bars`, `links`: the centre lines, for the inductance (inductance.ts). A track is a bar, cut where another
 *   track, a pad or a via joins it; a pad is one point on every layer it is on; a via is a point on each layer, joined by
 *   the copper on its hole's wall. `links` join points that are one electrically (a track's end inside a pad).
 *
 * Portable (D0019).
 */
import { type DrcItem } from "../drc.ts";
import { type Feature, featureBox, featureDistance, featurePolys, fracture, type Polys, type Pt } from "../poly.ts";
import { type BoardStack, COPPER_SIGMA, PLATING_NM } from "./stack.ts";

export interface CopperNode { layer: string; x: number; y: number }
export interface CopperBar {
  a: number;
  b: number;
  kind: "track" | "via";
  layer: string;
  /** nm: length, width across, thickness (a via: its wall's cross-section as width × 1 nm). */
  length: number;
  width: number;
  thickness: number;
  obj?: string;
}
/**
 * Where a pin's or a via's one voltage begins on a layer: the hole's wall, or a pad the solder covers. A via's ring and an
 * inner layer's ring around a pin's hole are ordinary copper: in a plane most of the voltage is lost just there.
 */
export interface CopperContact { layer: string; feature: Feature; node: number; hole?: true }
/** A pad or a via on one layer. */
export interface CopperSpot { layer: string; feature: Feature; polys: Polys; node: number }
export interface NetCopper {
  net: string;
  /** Pads that belong to a part, "R1.2", with their node. Two pads of one pin number are two entries. */
  pins: { pin: string; node: number }[];
  items: DrcItem[];
  spots: CopperSpot[];
  contacts: CopperContact[];
  /** Contacts that touch one another (a via's hole in a pad), as pairs of nodes. */
  contactLinks: [number, number][];
  /** Pads and vias that touch one another, as pairs of nodes. */
  spotLinks: [number, number][];
  /** Pours and other areas belong to it. */
  areas: boolean;
  nodes: CopperNode[];
  bars: CopperBar[];
  links: [number, number][];
}

const ARC_TOL = 5_000;
/** Ends of tracks this near are one point, nm (KiCad's own arcs and imports round to a few). */
const SAME = 1_000;

/** Where each row or column of a grid lies inside a set of polygons: intervals along the line, non-zero winding. */
function spans(polys: Polys, at: number, axis: "x" | "y"): [number, number][] {
  const hits: { v: number; up: number }[] = [];
  const u = axis === "x" ? "x" : "y", w = axis === "x" ? "y" : "x";
  for (const r of polys) for (let i = 0, n = r.length; i < n; i++) {
    const a = r[i]!, b = r[(i + 1) % n]!;
    if (a[w] > at === b[w] > at) continue;
    hits.push({ v: a[u] + ((at - a[w]) * (b[u] - a[u])) / (b[w] - a[w]), up: b[w] > a[w] ? 1 : -1 });
  }
  hits.sort((p, q) => p.v - q.v);
  const out: [number, number][] = [];
  let wind = 0, start = 0;
  for (const h of hits) {
    const before = wind;
    wind += h.up;
    if (before === 0 && wind !== 0) start = h.v;
    else if (before !== 0 && wind === 0 && h.v > start) out.push([start, h.v]);
  }
  return out;
}

/** The parts of segment a–b inside a set of polygons, as fractions of its length. */
export function insideParts(a: Pt, b: Pt, polys: Polys): [number, number][] {
  const dx = b.x - a.x, dy = b.y - a.y, len = Math.hypot(dx, dy);
  if (!len) return [];
  // Turn so the segment lies along x, then read one row.
  const c = dx / len, s = dy / len;
  const turned = polys.map((r) => r.map((p) => ({ x: (p.x - a.x) * c + (p.y - a.y) * s, y: -(p.x - a.x) * s + (p.y - a.y) * c })));
  return spans(turned, 1e-3, "x").flatMap(([p, q]): [number, number][] => {
    const u = Math.max(0, p / len), v = Math.min(1, q / len);
    return v > u ? [[u, v]] : [];
  });
}

const nearestT = (p: Pt, a: Pt, b: Pt) => {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  return l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
};
const at = (a: Pt, b: Pt, t: number): Pt => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const boxesNear = (f: Feature, g: Feature, gap: number) => {
  const p = featureBox(f), q = featureBox(g);
  return p.x0 - gap <= q.x1 && q.x0 - gap <= p.x1 && p.y0 - gap <= q.y1 && q.y0 - gap <= p.y1;
};
const centre = (f: Feature): Pt => {
  const b = featureBox(f);
  return { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
};

/** The net's copper. `items` are the layout's, flattened (`collectDrcItems`). */
export function netCopper(all: readonly DrcItem[], stack: BoardStack, net: string): NetCopper {
  const cu = new Map(stack.copper.map((l) => [l.id, l]));
  const items = all.filter((i) => i.net === net && cu.has(i.layer) && (i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || i.kind === "shape"));
  const nodes: CopperNode[] = [], bars: CopperBar[] = [], pins: NetCopper["pins"] = [];
  const add = (layer: string, p: Pt) => nodes.push({ layer, x: p.x, y: p.y }) - 1;

  // Pads and vias: points.
  const spots: CopperSpot[] = [], contacts: CopperContact[] = [];
  const holes = new Map(all.filter((i) => i.kind === "hole" && i.plated && i.net === net).map((i) => [i.node, i.feature]));
  const wall = (f: Feature): Feature => ({ ...f, r: f.r + PLATING_NM });
  const outer = new Set([stack.copper[0]?.id, stack.copper.at(-1)?.id]);
  const padNode = new Map<string, number>();
  const viaLayers = new Map<string, { layer: string; node: number; item: DrcItem }[]>();
  for (const i of items) {
    if (i.kind === "pad") {
      let n = padNode.get(i.node);
      if (n === undefined) {
        padNode.set(i.node, (n = add(i.layer, centre(i.feature))));
        if (i.owner && i.pad?.number) pins.push({ pin: `${i.owner}.${i.pad.number}`, node: n });
      }
      spots.push({ layer: i.layer, feature: i.feature, polys: featurePolys(i.feature, ARC_TOL), node: n });
      const hole = outer.has(i.layer) ? undefined : holes.get(i.node);
      contacts.push({ layer: i.layer, ...(hole ? { feature: wall(hole), hole: true } : { feature: i.feature }), node: n });
    } else if (i.kind === "via") {
      const n = add(i.layer, centre(i.feature));
      (viaLayers.get(i.node) ?? viaLayers.set(i.node, []).get(i.node)!).push({ layer: i.layer, node: n, item: i });
      spots.push({ layer: i.layer, feature: i.feature, polys: featurePolys(i.feature, ARC_TOL), node: n });
      const c = centre(i.feature);
      contacts.push({ layer: i.layer, feature: wall({ segs: [[c, c]], r: (i.drill?.w ?? 0) / 2 }), node: n, hole: true });
    }
  }
  const order = new Map(stack.copper.map((l, k) => [l.id, k]));
  for (const list of viaLayers.values()) {
    list.sort((p, q) => order.get(p.layer)! - order.get(q.layer)!);
    for (let k = 0; k + 1 < list.length; k++) {
      const p = list[k]!, q = list[k + 1]!, d = p.item.drill?.w ?? 0;
      const mid = (l: string) => (cu.get(l)!.top + cu.get(l)!.bottom) / 2;
      bars.push({ a: p.node, b: q.node, kind: "via", layer: p.layer, length: mid(p.layer) - mid(q.layer), width: Math.PI * PLATING_NM * (d + PLATING_NM), thickness: 1, ...(p.item.obj ? { obj: p.item.obj } : {}) });
    }
  }
  const touch = (list: readonly CopperContact[]) => {
    const out: [number, number][] = [];
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const p = list[i]!, q = list[j]!;
      if (p.node !== q.node && p.layer === q.layer && boxesNear(p.feature, q.feature, 0) && featureDistance(p.feature, q.feature, 0).d <= 0) out.push([p.node, q.node]);
    }
    return out;
  };
  const spotLinks = touch(spots), contactLinks = touch(contacts);
  const links = [...spotLinks];

  interface Line { a: Pt; b: Pt; r: number; item: DrcItem; cuts: { t: number; node?: number }[]; gone: [number, number][]; ends: [boolean, boolean] }
  const far = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
  const lines: Line[] = [];
  // Wider tracks first: where two lie on one line, what the wider covers isn't counted again.
  const drawn = items.filter((i) => i.kind === "track").flatMap((i) => (i.feature.segs ?? []).filter(([a, b]) => far(a, b) > 0).map(([a, b]) => ({ a, b, item: i, r: i.feature.r }))).sort((p, q) => q.r - p.r);
  for (const d of drawn) {
    let left: [number, number][] = [[0, 1]];
    const len = far(d.a, d.b), dx = (d.b.x - d.a.x) / len, dy = (d.b.y - d.a.y) / len;
    for (const o of lines) {
      if (o.item.layer !== d.item.layer) continue;
      const along = (p: Pt) => ((p.x - d.a.x) * dx + (p.y - d.a.y) * dy) / len, off = (p: Pt) => Math.abs((p.y - d.a.y) * dx - (p.x - d.a.x) * dy);
      if (off(o.a) > SAME || off(o.b) > SAME) continue;
      const [u, v] = [along(o.a), along(o.b)].sort((x, y) => x - y) as [number, number];
      left = left.flatMap(([p, q]): [number, number][] => (v <= p || u >= q ? [[p, q]] : [[p, Math.max(p, u)], [Math.min(q, v), q]])).filter(([p, q]) => (q - p) * len > SAME);
    }
    for (const [u, v] of left) lines.push({ a: u ? at(d.a, d.b, u) : d.a, b: v < 1 ? at(d.a, d.b, v) : d.b, r: d.r, item: d.item, cuts: [{ t: 0 }, { t: 1 }], gone: [], ends: [false, false] });
  }
  // A pad or a via joins the tracks whose centre line runs into it; one that none does joins the nearest track it touches.
  for (const s of spots) {
    let met = false, best: { l: Line; t: number; d: number } | undefined;
    for (const l of lines) {
      const f: Feature = { segs: [[l.a, l.b]], r: l.r };
      if (s.layer !== l.item.layer || !boxesNear(s.feature, f, 0)) continue;
      const inside = insideParts(l.a, l.b, s.polys);
      for (const [u, v] of inside) {
        l.cuts.push({ t: u, node: s.node }, { t: v, node: s.node });
        l.gone.push([u, v]);
        if (u <= 0) l.ends[0] = true;
        if (v >= 1) l.ends[1] = true;
        met = true;
      }
      if (met) continue;
      const c = centre(s.feature), t = nearestT(c, l.a, l.b), d = far(at(l.a, l.b, t), c);
      if (d < (best?.d ?? Infinity) && featureDistance(s.feature, f, 0).d <= 0) best = { l, t, d };
    }
    if (!met && best) best.l.cuts.push({ t: best.t, node: s.node });
  }
  const join = (p: Line, t: number, q: Line, u: number) => {
    const n = add(p.item.layer, at(p.a, p.b, t));
    p.cuts.push({ t, node: n });
    q.cuts.push({ t: u, node: n });
  };
  const pairs: [Line, Line][] = [];
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const p = lines[i]!, q = lines[j]!;
    if (p.item.layer === q.item.layer && boxesNear({ segs: [[p.a, p.b]], r: p.r }, { segs: [[q.a, q.b]], r: q.r }, SAME)) pairs.push([p, q]);
  }
  // Ends at one point first; then centre lines that cross, or an end on another's.
  for (const [p, q] of pairs) {
    let met = false;
    for (const t of [0, 1] as const) for (const u of [0, 1] as const) if (far(t ? p.b : p.a, u ? q.b : q.a) <= SAME) {
      join(p, t, q, u);
      p.ends[t] = q.ends[u] = met = true;
    }
    if (met) continue;
    for (const [k, l] of [[p, q], [q, p]] as const) for (const t of [0, 1] as const) {
      const e = t ? k.b : k.a, u = nearestT(e, l.a, l.b);
      if (far(at(l.a, l.b, u), e) <= SAME) join(k, t, l, u), (k.ends[t] = met = true);
    }
    if (met) continue;
    const dx = p.b.x - p.a.x, dy = p.b.y - p.a.y, ex = q.b.x - q.a.x, ey = q.b.y - q.a.y, den = dx * ey - dy * ex;
    if (den) {
      const t = ((q.a.x - p.a.x) * ey - (q.a.y - p.a.y) * ex) / den, u = ((q.a.x - p.a.x) * dy - (q.a.y - p.a.y) * dx) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1) join(p, t, q, u);
    }
  }
  // An end that is still loose joins the track whose copper it lies on, the nearest one only: a curve's short pieces
  // each lie on the next but one too, and joining those would leave out the piece between.
  for (const p of lines) for (const t of [0, 1] as const) {
    if (p.ends[t]) continue;
    const e = t ? p.b : p.a;
    let best: { q: Line; u: number; d: number } | undefined;
    for (const [k, l] of pairs) {
      const q = k === p ? l : l === p ? k : undefined;
      if (!q) continue;
      const u = nearestT(e, q.a, q.b), d = far(at(q.a, q.b, u), e);
      if (d <= p.r + q.r && d < (best?.d ?? Infinity)) best = { q, u, d };
    }
    if (best) join(p, t, best.q, best.u);
  }
  for (const l of lines) {
    const len = far(l.a, l.b);
    l.cuts.sort((p, q) => p.t - q.t);
    let prev: { t: number; node: number } | undefined;
    for (const c of l.cuts) {
      if (prev && (c.t - prev.t) * len < 1) {
        if (c.node !== undefined && c.node !== prev.node) links.push([prev.node, c.node]);
        continue;
      }
      // Where the cut is, not where what it joins is: a pad's own point may be a millimetre away.
      const n = add(l.item.layer, at(l.a, l.b, c.t));
      if (c.node !== undefined) links.push([n, c.node]);
      if (prev) {
        const mid = (prev.t + c.t) / 2, z = cu.get(l.item.layer)!;
        // Inside a pad or a via the track adds nothing: that copper is one point.
        if (l.gone.some(([u, v]) => u <= mid && mid <= v)) links.push([prev.node, n]);
        else bars.push({ a: prev.node, b: n, kind: "track", layer: l.item.layer, length: (c.t - prev.t) * len, width: 2 * l.r, thickness: z.top - z.bottom, ...(l.item.obj ? { obj: l.item.obj } : {}) });
      }
      prev = { t: c.t, node: n };
    }
  }
  return { net, pins, items, spots, contacts, contactLinks, spotLinks, areas: items.some((i) => i.kind === "zone" || i.kind === "shape"), nodes, bars, links };
}

/** Whether two pads' nodes hang together by shapes that touch, however little. */
export function touching(c: NetCopper, a: number, b: number): boolean {
  const all: { layer: string; feature: Feature; node?: number }[] = [
    ...c.spots,
    ...c.items.flatMap((i): { layer: string; feature: Feature }[] => (i.kind === "track" ? [{ layer: i.layer, feature: i.feature }] : i.kind === "zone" || i.kind === "shape" ? fracture(featurePolys(i.feature, ARC_TOL)).map((r) => ({ layer: i.layer, feature: { rings: [r], r: 0 } })) : [])),
  ];
  const near = new Set([a]), todo = [a], seen = new Set<number>();
  const reach = (n: number) => { if (!near.has(n)) near.add(n), todo.push(n); };
  while (todo.length) {
    const n = todo.pop()!;
    for (const v of c.bars) if (v.kind === "via" && (v.a === n || v.b === n)) reach(v.a), reach(v.b);
    const list = all.flatMap((x, i) => (x.node === n && !seen.has(i) ? (seen.add(i), [i]) : []));
    while (list.length) {
      const x = all[list.pop()!]!;
      all.forEach((y, j) => {
        if (seen.has(j) || y.layer !== x.layer || !boxesNear(x.feature, y.feature, 0) || featureDistance(x.feature, y.feature, 0).d > 0) return;
        seen.add(j);
        list.push(j);
        if (y.node !== undefined) reach(y.node);
      });
    }
  }
  return near.has(b);
}

/** A bar's resistance at direct current, ohms. */
export const barOhms = (b: CopperBar): number => (b.length * 1e-9) / (COPPER_SIGMA * b.width * b.thickness * 1e-18);
