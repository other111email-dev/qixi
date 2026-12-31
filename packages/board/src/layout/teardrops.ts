/**
 * Teardrops (D0551): copper that widens a track where it meets a pad, a via or a wider track.
 *
 * The behaviour is KiCad's (version 9.0.8, read and reimplemented, D0023):
 * - settings and their defaults: TEARDROP_PARAMETERS (pcbnew/teardrop/teardrop_parameters.h);
 * - which tracks get one: TEARDROP_MANAGER::UpdateTeardrops and AddTeardropsOnTracks (teardrop.cpp);
 * - the outline: computeTeardropPolygon, findAnchorPointsOnTrack, computeAnchorPoints, computeCurvedForRoundShape and
 *   computeCurvedForRectShape (teardrop_utils.cpp);
 * - how one is kept: a zone of its own on the track's net (createTeardrop), above the pours (setTeardropPriorities).
 *
 * What differs from KiCad, on purpose:
 * - KiCad keeps the settings on every pad and via; here each teardrop keeps them (`teardropShape`), and a pad or via
 *   "has teardrops" while it has at least one.
 * - A new teardrop is filled at once with the pour filler, so it keeps clear of other nets' copper from the start (KiCad
 *   shows the bare outline until the next refill). One with no copper left is not made.
 * - A track that runs across a pad with neither end on it gets none (KiCad makes one, at whichever side it finds first).
 *
 * **They follow what they sit on** (`syncTeardrops`, run at the end of every edit): a pad or via with teardrops whose
 * tracks, place, size or net changed has them made again with the same settings, in the same undo step; without the
 * track or the pad they go. So none is ever left behind.
 *
 * Portable (D0019).
 */
import { expandBlocks } from "./blocks.ts";
import type { LayoutCommand } from "./commands.ts";
import { collectDrcItems, type DrcItem, geomFeature } from "./drc.ts";
import type { Layout, LayoutZone, NmPoint } from "./model.ts";
import { topCell } from "./model.ts";
import { fillZones, zoneLayers } from "./pour.ts";
import { bbox, type Box, boxesTouch, type Feature, featureBox, featureDistance, featurePolys, intersect, pointInPolys, polysBox, type Pt, type Ring, signedArea } from "./poly.ts";
import type { RuleSet } from "./rules.ts";

const mm = (v: number) => Math.round(v * 1e6);
const kr = Math.round;

export type TeardropShape = NonNullable<LayoutZone["teardropShape"]>;

/** KiCad's defaults (TEARDROP_PARAMETERS' constructor), in nm. */
export const TEARDROP_DEFAULTS: TeardropShape = { lengthRatio: 0.5, widthRatio: 1, maxLength: mm(1), maxWidth: mm(2), widthFilter: 0.9, curved: false, twoTracks: true, padsInZones: false };

export interface TeardropScope {
  /** Pads of these parts. */
  parts?: string[];
  /** Pads by name ("R1.2"). */
  pads?: string[];
  /** Vias by their place in the board's list. */
  vias?: number[];
  /** What these tracks end on (ids of the board's tracks). */
  tracks?: string[];
  /** Only on these nets (alone: everything on them). */
  nets?: string[];
}

export interface TeardropOptions extends TeardropScope {
  /** Which pads (default all); KiCad's dialog has the same choices. */
  padKinds?: "all" | "tht" | "smd" | "none";
  /** Vias (default yes). */
  onVias?: boolean;
  /** Where a track meets a wider one (default no, as in KiCad). */
  trackEnds?: boolean;
  /** Round pads and vias only (default no). */
  roundOnly?: boolean;
  settings?: Partial<TeardropShape>;
}

export interface TouchupPlan {
  ops: LayoutCommand[];
  text: string;
  made: number;
  removed: number;
}

// ------------------------------------------------------------------------------------------ what is there

/** One straight or arc piece of a track: what KiCad calls a track. */
interface Seg {
  a: Pt;
  b: Pt;
  /** An arc as points, a to b. */
  arc?: Pt[];
  width: number;
  layer: string;
  net: string;
  shape?: string;
}

/** What a teardrop widens into. */
interface Anchor {
  key: string;
  /** The pad or via itself, whatever the layer: teardrops are its, on every layer it is on (KiCad keeps the settings on it). */
  of: string;
  kind: "pad" | "via" | "track";
  net: string;
  layer: string;
  at: Pt;
  /** The smaller side (GetWidth). */
  width: number;
  round: boolean;
  feature: Feature;
  item?: DrcItem;
}

interface Site {
  anchor: Anchor;
  seg: Seg;
  outline: NmPoint[];
}

interface Board {
  db: Layout;
  items: DrcItem[];
  /** By net and layer. */
  anchors: Map<string, Anchor[]>;
  byKey: Map<string, Anchor>;
  /** Each pad's and via's anchors on its layers. */
  byItem: Map<string, Anchor[]>;
  segs: Map<string, Seg[]>;
  pours: LayoutZone[];
}

const nl = (net: string | null | undefined, layer: string) => `${layer}|${net ?? ""}`;
const push = <T>(m: Map<string, T[]>, k: string, v: T) => void (m.get(k) ?? m.set(k, []).get(k)!).push(v);
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const hits = (f: Feature, p: Pt) => featureDistance({ segs: [[p, p]], r: 0 }, f, 0).d <= 0;

const boards = new WeakMap<Layout, Board>();

function read(db: Layout): Board {
  const had = boards.get(db);
  if (had) return had;
  const items = collectDrcItems(db);
  const top = topCell(db);
  const conductors = new Set(db.technology.layers.filter((l) => l.role === "conductor").map((l) => l.id));
  const b: Board = { db, items, anchors: new Map(), byKey: new Map(), byItem: new Map(), segs: new Map(), pours: (topCell(expandBlocks(db)).zones ?? []).filter((z) => !z.keepout && !z.teardrop) };
  const holeOf = new Map(items.filter((i) => i.kind === "hole").map((h) => [h.node, h]));
  for (const it of items) {
    if (!it.net || (it.kind !== "pad" && it.kind !== "via")) continue;
    let an: Anchor;
    if (it.kind === "via") {
      const at = it.feature.segs![0]![0];
      const of = `via:${it.obj ?? `${at.x},${at.y}`}`;
      an = { key: `${of}@${it.layer}`, of, kind: "via", net: it.net, layer: it.layer, at, width: it.width!, round: true, feature: it.feature, item: it };
    } else {
      const p = it.pad!, hole = holeOf.get(it.node)?.feature.segs?.[0];
      const c = hole ? { x: (hole[0].x + hole[1].x) / 2, y: (hole[0].y + hole[1].y) / 2 } : p.frame!({ x: 0, y: 0 });
      an = {
        key: `${it.node}@${it.layer}`, of: it.node, kind: "pad", net: it.net, layer: it.layer, at: { x: kr(c.x), y: kr(c.y) },
        width: Math.min(p.size.w, p.size.h), round: p.shape === "circle" || (p.shape === "oval" && p.size.w === p.size.h), feature: it.feature, item: it,
      };
    }
    push(b.anchors, nl(an.net, an.layer), an);
    b.byKey.set(an.key, an);
    push(b.byItem, an.of, an);
  }
  // The board's own tracks; those inside a placed cell's layout have their teardrops there.
  for (const s of top.shapes) {
    if (!s.net || !conductors.has(s.layer)) continue;
    const g = s.geom, common = { layer: s.layer, net: s.net, ...(s.id ? { shape: s.id } : {}) };
    if (g.type === "path" && g.width > 0) for (let i = 0; i + 1 < g.points.length; i++) push(b.segs, nl(s.net, s.layer), { a: g.points[i]!, b: g.points[i + 1]!, width: g.width, ...common });
    else if (g.type === "arc") {
      const f = geomFeature(g, db.technology.arcTolerance);
      const pts = f?.segs?.length ? [f.segs[0]![0], ...f.segs.map((x) => x[1])] : [];
      if (pts.length > 1) push(b.segs, nl(s.net, s.layer), { a: g.start, b: g.end, arc: pts, width: g.width, ...common });
    }
  }
  boards.set(db, b);
  return b;
}

// ------------------------------------------------------------------------------------------ the outline

/** ARC_LOW_DEF and ARC_HIGH_DEF (include/base_units.h). */
const LOW_DEF = mm(0.02), HIGH_DEF = mm(0.005);
/** TEARDROP_MANAGER::m_tolerance: how near two track ends must be to be one place. */
const JOIN = mm(0.01);

/** TransformCircleToPolygon (convert_basic_shapes_to_polygon.cpp), inside the circle: the same corners as KiCad's, so the same anchors. */
function circlePoly(c: Pt, r: number, turn = 0): Ring {
  // GetArcToSegmentCount (geometry_utils.cpp).
  const step = LOW_DEF >= r ? Math.PI : 2 * Math.acos(1 - LOW_DEF / r);
  const n = Math.ceil(Math.max(16, Math.round((2 * Math.PI) / step)) / 8) * 8;
  return Array.from({ length: n }, (_, k) => {
    const a = (2 * Math.PI * (k + 0.5)) / n + turn;
    return { x: c.x + kr(r * Math.cos(a)), y: c.y - kr(r * Math.sin(a)) };
  });
}

const outlineOf = (an: Anchor): Ring => {
  if (an.round) return circlePoly(an.at, Math.floor(an.width / 2));
  const f = an.feature;
  if (f.segs?.length === 1 && !f.rings?.length) {
    // TransformOvalToPolygon: the same corners round each end, turned with the pad.
    const [p, q] = f.segs[0]!, turn = -Math.atan2(q.y - p.y, q.x - p.x);
    return hull([...circlePoly(p, f.r, turn), ...circlePoly(q, f.r, turn)]);
  }
  const p = featurePolys(f, LOW_DEF);
  return p.reduce<Ring>((best, r) => (signedArea(r) > (best.length ? signedArea(best) : 0) ? r : best), []);
};

/** Where a line of points first crosses the ring, from its first point on. */
function crossing(ring: Ring, line: Pt[]): Pt | undefined {
  for (let k = 0; k + 1 < line.length; k++) {
    const p = line[k]!, q = line[k + 1]!;
    let best: number | undefined;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
      const den = (q.x - p.x) * (b.y - a.y) - (q.y - p.y) * (b.x - a.x);
      if (!den) continue;
      const t = ((a.x - p.x) * (b.y - a.y) - (a.y - p.y) * (b.x - a.x)) / den, u = ((a.x - p.x) * (q.y - p.y) - (a.y - p.y) * (q.x - p.x)) / den;
      if (t >= 0 && t <= 1 && u >= 0 && u <= 1 && (best === undefined || t < best)) best = t;
    }
    if (best !== undefined) return { x: kr(p.x + (q.x - p.x) * best), y: kr(p.y + (q.y - p.y) * best) };
  }
  return undefined;
}

function hull(pts: Pt[]): Ring {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cr = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Pt[]) => {
    const out: Pt[] = [];
    for (const q of list) {
      while (out.length >= 2 && cr(out[out.length - 2]!, out[out.length - 1]!, q) <= 0) out.pop();
      out.push(q);
    }
    return out.slice(0, -1);
  };
  return [...half(p), ...half(p.reverse())];
}

/** A cubic Bezier as points within `tol` (FITTED: KiCad's BEZIER_POLY places its points otherwise, on the same curve). */
function bezier(p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: number): Pt[] {
  const flat = Math.max(dist({ x: p0.x - 2 * p1.x + p2.x, y: p0.y - 2 * p1.y + p2.y }, { x: 0, y: 0 }), dist({ x: p1.x - 2 * p2.x + p3.x, y: p1.y - 2 * p2.y + p3.y }, { x: 0, y: 0 }));
  const n = Math.max(1, Math.min(64, Math.ceil(Math.sqrt((0.75 * flat) / tol))));
  return Array.from({ length: n + 1 }, (_, k) => {
    const t = k / n, u = 1 - t;
    const f = (a: number, b: number, c: number, d: number) => kr(u * u * u * a + 3 * t * u * u * b + 3 * t * t * u * c + t * t * t * d);
    return { x: f(p0.x, p1.x, p2.x, p3.x), y: f(p0.y, p1.y, p2.y, p3.y) };
  });
}

const lengthOf = (s: Seg) => (s.arc ? s.arc.reduce((n, p, k) => (k ? n + dist(p, s.arc![k - 1]!) : 0), 0) : dist(s.a, s.b));

/** computeTeardropPolygon: the outline from a track into a pad, via or wider track; undefined when none can be built. */
function outline(b: Board, set: TeardropShape, seg0: Seg, an: Anchor, inside: "a" | "b"): NmPoint[] | undefined {
  // findAnchorPointsOnTrack: from the edge of the pad along the track, as long as asked for.
  let seg = seg0;
  let line = seg.arc ?? [seg.a, seg.b];
  if (inside === "b") line = [...line].reverse();
  const shape = outlineOf(an);
  const edge = shape.length ? crossing(shape, line) : undefined;
  if (!edge) return undefined;
  let target = kr(an.width * set.lengthRatio);
  if (set.maxLength > 0) target = Math.min(target, set.maxLength);
  let start = edge, end = line[line.length - 1]!;
  let along = Math.min(target, dist(start, end)), from = edge;
  if (along < target && set.twoTracks) {
    // findTouchingTrack: one more track, the longest where several meet.
    let next: Seg | undefined;
    for (const s of b.segs.get(nl(seg.net, seg.layer)) ?? []) {
      if (s === seg || (dist(s.a, end) > JOIN && dist(s.b, end) > JOIN)) continue;
      if (!next || lengthOf(s) > lengthOf(next)) next = s;
    }
    if (next) {
      line = next.arc ?? [next.a, next.b];
      if (dist(next.a, end) > JOIN) line = [...line].reverse();
      along = Math.min(target - along, lengthOf(next));
      (seg = next), (start = line[0]!), (end = line[line.length - 1]!), (from = start);
    }
  }
  if (seg.arc && line.length > 2) {
    // On an arc: the piece of it at that distance.
    for (let k = line.length - 1; k >= 0; k--) {
      const d = dist(line[k]!, start);
      if (d < along || k === 0) {
        const p = line[k]!;
        if (k < line.length - 1) end = line[k + 1]!;
        along = Math.max(0, along - dist(p, from));
        start = p;
        along = Math.min(along, dist(start, end));
        break;
      }
    }
  }
  const len = dist(start, end);
  if (!len) return undefined;
  const v = { x: (end.x - start.x) / len, y: (end.y - start.y) / len }, half = Math.floor(seg.width / 2);
  const B = { x: start.x + Math.trunc(v.x * along + v.y * half), y: start.y + Math.trunc(v.y * along - v.x * half) };
  const A = { x: start.x + Math.trunc(v.x * along - v.y * half), y: start.y + Math.trunc(v.y * along + v.x * half) };
  if (!an.round && (hits(an.feature, A) || hits(an.feature, B))) return undefined;
  // The pad's centre, a micron further, so the pad's own place is inside.
  const D = { x: an.at.x - Math.trunc(v.x * 1000), y: an.at.y - Math.trunc(v.y * 1000) };

  // computeAnchorPoints: where the sides meet the pad.
  const wanted = kr(an.width * set.widthRatio);
  let pad: Ring = shape;
  if (!an.round || set.widthRatio < 1 || set.maxWidth < wanted) {
    const hw = Math.floor(Math.min(set.maxWidth, wanted) / 2);
    const r0 = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, l = dist(r0, D);
    if (!l) return undefined;
    const u = { x: (D.x - r0.x) / l, y: (D.y - r0.y) / l };
    const at = (x: number, y: number) => ({ x: kr(r0.x + u.x * x - u.y * y), y: kr(r0.y + u.y * x + u.x * y) });
    pad = intersect([shape], [[at(0, -hw), at(l, -hw), at(l, hw), at(0, hw)]]).reduce<Ring>((best, r) => (signedArea(r) > (best.length ? signedArea(best) : 0) ? r : best), []);
    if (pad.length < 3) return undefined;
  }
  const h = hull([A, B, ...pad]);
  const is = (p: Pt, q: Pt) => p.x === q.x && p.y === q.y;
  const ia = h.findIndex((p) => is(p, A)), ib = h.findIndex((p) => is(p, B));
  if (ia < 0 && ib < 0) return undefined;
  const near = (i: number, other: Pt) => (is(h[(i + 1) % h.length]!, other) ? h[(i + h.length - 1) % h.length]! : h[(i + 1) % h.length]!);
  let E = ia >= 0 ? near(ia, B) : h[(ib + h.length - 1) % h.length]!;
  let C = ib >= 0 ? near(ib, A) : h[(ia + h.length - 1) % h.length]!;
  if (Math.abs(signedArea([A, B, C, D, E])) <= Math.abs(signedArea([A, B, E, D, C]))) [C, E] = [E, C];
  if (!set.curved) return [A, B, C, D, E];

  if (an.round) {
    // computeCurvedForRoundShape.
    let pc = set.widthRatio;
    if (set.maxWidth < wanted) pc *= set.maxWidth / wanted;
    const r = Math.max(1, an.width / 2), least = half / r;
    const weak = least >= 1 ? 0 : (pc - least) / (1 - least) / r;
    const bc = 0.5 * dist(B, C), ae = 0.5 * dist(E, A);
    const tc = { x: C.x - (C.y - an.at.y) * bc * weak, y: C.y + (C.x - an.at.x) * bc * weak };
    const te = { x: E.x + (E.y - an.at.y) * ae * weak, y: E.y - (E.x - an.at.x) * ae * weak };
    return [...bezier(B, { x: B.x - v.x * bc, y: B.y - v.y * bc }, tc, C, HIGH_DEF), D, ...bezier(E, te, { x: A.x - v.x * ae, y: A.y - v.y * ae }, A, HIGH_DEF)];
  }
  // computeCurvedForRectShape.
  const mid = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, l = dist(edge, mid) || 1;
  const dir = { x: (edge.x - mid.x) / l, y: (edge.y - mid.y) / l };
  const half2 = (p: Pt) => ({ x: (p.x + edge.x) / 2, y: (p.y + edge.y) / 2 });
  const s1 = dist(B, C) / 4, s2 = dist(E, A) / 4;
  return [...bezier(B, { x: B.x + dir.x * s1, y: B.y + dir.y * s1 }, half2(C), C, HIGH_DEF), D, ...bezier(E, half2(E), { x: A.x + dir.x * s2, y: A.y + dir.y * s2 }, A, HIGH_DEF)];
}

/** areItemsInSameZone: the pad sits in a pour of its net on the track's layer that joins it. */
function inPour(b: Board, an: Anchor): boolean {
  if (an.kind !== "pad" || an.item?.pad?.zoneConnect === "none") return false;
  return b.pours.some((z) => z.net === an.net && zoneLayers(b.db, z).includes(an.layer) && z.connect !== "none" && !!z.outline && pointInPolys([z.outline], an.at) && !(z.holes ?? []).some((h) => pointInPolys([h], an.at, false)));
}

/** UpdateTeardrops for one pad or via: a teardrop per track that ends on it. */
function sitesOf(b: Board, an: Anchor, set: TeardropShape): Site[] {
  if (!set.padsInZones && inPour(b, an)) return [];
  const out: Site[] = [];
  const box = featureBox(an.feature);
  for (const s of b.segs.get(nl(an.net, an.layer)) ?? []) {
    if (s.width >= set.maxWidth || s.width >= an.width * set.widthRatio || s.width >= an.width * set.widthFilter) continue;
    if (!boxesTouch(box, { x0: Math.min(s.a.x, s.b.x), y0: Math.min(s.a.y, s.b.y), x1: Math.max(s.a.x, s.b.x), y1: Math.max(s.a.y, s.b.y) })) continue;
    const a = hits(an.feature, s.a), z = hits(an.feature, s.b);
    if (a === z) continue; // wholly on it, or only passing
    const o = outline(b, set, s, an, a ? "a" : "b");
    if (o) out.push({ anchor: an, seg: s, outline: o });
  }
  return out;
}

/** AddTeardropsOnTracks: where a track of this net and layer ends on the end of a wider one. */
function trackSites(b: Board, key: string, set: TeardropShape): Site[] {
  const segs = [...(b.segs.get(key) ?? [])].sort((p, q) => p.width - q.width), out: Site[] = [];
  const anchors = b.anchors.get(key) ?? [];
  const least = 1 / Math.max(set.widthFilter, 0.1);
  for (const [i, s] of segs.entries()) {
    for (const w of segs.slice(i + 1)) {
      if (kr(s.width * least) >= w.width || lengthOf(s) <= w.width / 2 || s.width >= Math.min(set.maxWidth, w.width * set.widthRatio)) continue;
      const at = [w.a, w.b].find((p) => dist(p, s.a) <= JOIN || dist(p, s.b) <= JOIN);
      if (!at || anchors.some((x) => hits(x.feature, at))) continue; // pads and vias go first
      const an: Anchor = { key: `end:${key}:${at.x},${at.y}`, of: "", kind: "track", net: s.net, layer: s.layer, at, width: w.width, round: true, feature: { segs: [[at, at]], r: w.width / 2 } };
      const o = outline(b, set, s, an, dist(at, s.a) <= JOIN ? "a" : "b");
      if (o) out.push({ anchor: an, seg: s, outline: o });
    }
  }
  return out;
}

/** createTeardrop: the zone kept for one, not filled yet. */
const zoneOf = (s: Site, set: TeardropShape): LayoutZone => ({
  net: s.anchor.net, layers: [s.anchor.layer], fills: [], outline: s.outline,
  name: s.anchor.kind === "track" ? "$teardrop_track$" : "$teardrop_padvia$",
  teardrop: s.anchor.kind === "track" ? "track_end" : "padvia",
  teardropShape: { ...set },
  clearance: 0, minWidth: mm(0.0254), connect: "full", islands: "never", filled: true,
});

/** setTeardropPriorities: above every pour (MAGIC_TEARDROP_ZONE_ID on), the smaller the higher, per layer. */
function ranked(list: LayoutZone[]): LayoutZone[] {
  const next = new Map<string, number>();
  return [...list].sort((a, b) => Math.abs(signedArea(b.outline!)) - Math.abs(signedArea(a.outline!))).map((z) => {
    const p = next.get(z.layers[0]!) ?? 30000;
    next.set(z.layers[0]!, p + 1);
    return { ...z, priority: p };
  });
}

/** Takes zones off and puts new ones on, filled. Zones with no copper left are dropped. */
function change(db: Layout, rules: RuleSet, off: Set<number>, on: LayoutZone[], refill: number[] = []): { ops: LayoutCommand[]; made: number } {
  const top = topCell(db), zones = top.zones ?? [];
  const add = ranked(on);
  const kept = zones.flatMap((z, i) => (off.has(i) ? [] : [{ z, i }]));
  const trial: Layout = { ...db, cells: db.cells.map((c) => (c.name === db.top ? { ...c, zones: [...kept.map((k) => k.z), ...add] } : c)) };
  const again = kept.flatMap((k, i) => (refill.includes(k.i) ? [i] : []));
  const want = [...again, ...add.map((_, k) => kept.length + k)];
  const filled = want.length ? topCell(fillZones(trial, rules, { zones: want }).db).zones! : [];
  const ops: LayoutCommand[] = [];
  const gone = new Set(off);
  for (const i of again) {
    const z = filled[i]!, was = kept[i]!;
    if (!z.fills.length) gone.add(was.i);
    else if (JSON.stringify(z.fills) !== JSON.stringify(was.z.fills)) ops.push({ op: "set_zone", cell: db.top, index: was.i, zone: z });
  }
  for (const i of [...gone].sort((a, b) => b - a)) ops.push({ op: "remove_zone", cell: db.top, index: i });
  const made = add.map((_, k) => filled[kept.length + k]!).filter((z) => z.fills.length);
  for (const zone of made) ops.push({ op: "add_zone", cell: db.top, zone });
  return { ops, made: made.length };
}

// ------------------------------------------------------------------------------------------ on request

const partOf = (it: DrcItem | undefined) => it?.owner?.replace(/\[\d+,\d+\]$/, "");

/** Which pads, vias and places are meant. */
function chosen(b: Board, o: TeardropOptions): { all: boolean; anchor: (an: Anchor) => boolean; ends: (s: Site) => boolean } {
  const top = topCell(b.db);
  const nets = o.nets?.length ? new Set(o.nets) : undefined;
  const parts = new Set(o.parts ?? []), pads = new Set(o.pads ?? []), tracks = new Set(o.tracks ?? []);
  const vias = new Set((o.vias ?? []).map((i) => {
    if (!top.vias?.[i]) throw new Error(`No via ${i} on the board (it has ${top.vias?.length ?? 0})`);
    return `via ${i + 1}`;
  }));
  const padNames = new Set(b.items.flatMap((i) => (i.kind === "pad" ? [`${partOf(i)}.${i.pad!.number}`] : [])));
  const partNames = new Set(b.items.flatMap((i) => (i.kind === "pad" ? [partOf(i)!] : [])));
  for (const p of parts) if (!partNames.has(p)) throw new Error(`No part "${p}" with pads on the board`);
  for (const p of pads) if (!padNames.has(p)) throw new Error(`No pad "${p}" on the board (write it as R1.2)`);
  const segs = [...b.segs.values()].flat();
  for (const t of tracks) if (!segs.some((s) => s.shape === t)) throw new Error(`No track "${t}" with a net on the board`);
  if (nets) for (const n of nets) if (!b.items.some((i) => i.net === n)) throw new Error(`No net "${n}" on the board`);
  const some = parts.size + pads.size + tracks.size + vias.size > 0;
  const ends = (an: Anchor) => segs.some((s) => tracks.has(s.shape ?? "") && s.net === an.net && s.layer === an.layer && (hits(an.feature, s.a) || hits(an.feature, s.b)));
  return {
    all: !some && !nets,
    anchor: (an) => (!nets || nets.has(an.net)) && (!some || ((an.kind === "via" ? vias.has(an.item!.node) : an.kind === "pad" && (parts.has(partOf(an.item) ?? "") || pads.has(`${partOf(an.item)}.${an.item!.pad!.number}`))) || (tracks.size > 0 && ends(an)))),
    ends: (s) => (!nets || nets.has(s.anchor.net)) && (!some || tracks.has(s.seg.shape ?? "")),
  };
}

const wantedKind = (o: TeardropOptions) => (an: Anchor) =>
  (!o.roundOnly || an.round) &&
  (an.kind === "via" ? o.onVias !== false : an.kind === "pad" && (o.padKinds ?? "all") !== "none" && ((o.padKinds ?? "all") === "all" || (o.padKinds === "tht") === (an.item!.pad!.kind === "tht")));

/** Its corner is one µm past the centre, along the track (KiCad's too): in a slanted one the centre can lie on the side. */
const sitsAt = (z: LayoutZone, at: Pt): boolean => !!z.outline && (pointInPolys([z.outline], at) || featureDistance({ rings: [z.outline], r: 0 }, { segs: [[at, at]], r: 0 }, 2000).d <= 2000);
/** The pad, via or track end a teardrop sits on: the one whose centre is inside it. */
function anchorOf(b: Board, z: LayoutZone): Anchor | undefined {
  if (!z.outline?.length) return undefined;
  const { x0, y0, x1, y1 } = bbox(z.outline), more = 2000;
  return (b.anchors.get(nl(z.net, z.layers[0]!)) ?? []).find(({ at }) => at.x >= x0 - more && at.x <= x1 + more && at.y >= y0 - more && at.y <= y1 + more && sitsAt(z, at));
}

function checked(set: TeardropShape): TeardropShape {
  const bad = (what: string) => {
    throw new Error(`Teardrops: ${what}`);
  };
  if (!(set.lengthRatio > 0 && set.lengthRatio <= 1)) bad("the length must be over 0 and up to 1 times the pad"); // KiCad's dialog: 20 to 100 %
  if (!(set.widthRatio > 0 && set.widthRatio <= 1)) bad("the width must be over 0 and up to 1 times the pad");
  if (!(set.widthFilter > 0 && set.widthFilter <= 1)) bad("the widest track must be over 0 and up to 1 times the pad");
  if (!(set.maxWidth > 0)) bad("the largest width must be over 0");
  if (!(set.maxLength >= 0)) bad("the largest length can't be under 0");
  return { ...set, maxLength: kr(set.maxLength), maxWidth: kr(set.maxWidth) };
}

/** Teardrops for the board or a part of it; old ones there are replaced. */
export function teardropPlan(db: Layout, rules: RuleSet, o: TeardropOptions = {}): TouchupPlan {
  if (db.technology.kind === "ic") throw new Error("Teardrops are for boards; this layout is a chip");
  const set = checked({ ...TEARDROP_DEFAULTS, ...o.settings });
  const b = read(db), pick = chosen(b, o), kind = wantedKind(o);
  const anchors = [...b.byKey.values()].filter((an) => kind(an) && pick.anchor(an));
  const keys = new Set(anchors.map((a) => a.key));
  const sites = anchors.flatMap((an) => sitesOf(b, an, set));
  const ends = o.trackEnds ? [...b.segs.keys()].flatMap((k) => trackSites(b, k, set)).filter(pick.ends) : [];
  const off = new Set<number>();
  (topCell(db).zones ?? []).forEach((z, i) => {
    if (z.teardrop === "padvia" ? keys.has(anchorOf(b, z)?.key ?? "") : z.teardrop && ends.some((s) => s.anchor.layer === z.layers[0] && s.anchor.net === z.net && sitsAt(z, s.anchor.at))) off.add(i);
  });
  const r = change(db, rules, off, [...sites, ...ends].map((s) => zoneOf(s, set)));
  const at = (k: Anchor["kind"]) => new Set(sites.filter((s) => s.anchor.kind === k).map((s) => s.anchor.of)).size;
  const n = r.made, none = sites.length + ends.length - n;
  const where = [at("pad") ? `${at("pad")} pad${at("pad") === 1 ? "" : "s"}` : "", at("via") ? `${at("via")} via${at("via") === 1 ? "" : "s"}` : "", ends.length ? `${ends.length} place${ends.length === 1 ? "" : "s"} where a track gets wider` : ""].filter(Boolean).join(", ");
  const text = n
    ? `${n} teardrop${n === 1 ? "" : "s"} (${where})${off.size ? `, in place of ${off.size} old one${off.size === 1 ? "" : "s"}` : ""}${none ? `; ${none} left out: no room beside other copper` : ""}.`
    : `No teardrops made${off.size ? `, ${off.size} old one${off.size === 1 ? "" : "s"} taken off` : ""}: no track there ends on a pad or via enough wider than itself${set.padsInZones ? "" : " and outside its net's pour"}.`;
  return { ops: r.ops, text, made: n, removed: off.size };
}

/** Teardrops off the board or a part of it. */
export function teardropRemoval(db: Layout, o: TeardropOptions = {}): TouchupPlan {
  const b = read(db), pick = chosen(b, o), kind = wantedKind(o);
  const every = pick.all && (o.padKinds ?? "all") === "all" && o.onVias !== false && !o.roundOnly;
  const tracks = new Set(o.tracks ?? []);
  const off = (topCell(db).zones ?? []).flatMap((z, i) => {
    if (!z.teardrop) return [];
    if (every) return [i];
    if (z.teardrop === "track_end") return z.outline && (o.trackEnds || tracks.size) && (!o.nets?.length || o.nets.includes(z.net ?? "")) && (!tracks.size || (b.segs.get(nl(z.net, z.layers[0]!)) ?? []).some((s) => tracks.has(s.shape ?? "") && [s.a, s.b].some((p) => sitsAt(z, p)))) ? [i] : [];
    const an = anchorOf(b, z);
    return an && kind(an) && pick.anchor(an) ? [i] : [];
  });
  return { ops: off.reverse().map((index) => ({ op: "remove_zone", cell: db.top, index })), text: off.length ? `${off.length} teardrop${off.length === 1 ? "" : "s"} taken off.` : "No teardrops there.", made: 0, removed: off.length };
}

// ------------------------------------------------------------------------------------------ after an edit

/** What a teardrop was made with; one read from KiCad says nothing, so KiCad's defaults, curved when it has many corners. */
const shapeOf = (z: LayoutZone): TeardropShape => z.teardropShape ?? { ...TEARDROP_DEFAULTS, curved: (z.outline?.length ?? 0) > 6, padsInZones: true };

/**
 * After an edit from `before` to `after`: the teardrops of what changed made again, or taken off with the track, pad or
 * via they sat on; those near other changed copper filled again, clear of it. KiCad does the same in each commit
 * (TEARDROP_MANAGER::RemoveTeardrops and UpdateTeardrops with the changed pads, vias and tracks).
 */
export function syncTeardrops(before: Layout, after: Layout, rules: () => RuleSet): { ops: LayoutCommand[]; text?: string } {
  const was = topCell(before), now = topCell(after);
  if (was.shapes === now.shapes && was.vias === now.vias && was.instances === now.instances) return { ops: [] };
  const zones = now.zones ?? [];
  if (!zones.some((z) => z.teardrop)) return { ops: [] };
  const diff = <T>(a: readonly T[] | undefined, b: readonly T[] | undefined) => {
    const x = new Set(a), y = new Set(b);
    return [...(a ?? []).filter((v) => !y.has(v)), ...(b ?? []).filter((v) => !x.has(v))];
  };
  const conductors = new Set(after.technology.layers.filter((l) => l.role === "conductor").map((l) => l.id));
  const shapes = diff(was.shapes, now.shapes).filter((s) => conductors.has(s.layer)), vias = diff(was.vias, now.vias);
  const insts = new Set(diff(was.instances, now.instances).map((i) => i.name));
  if (!shapes.length && !vias.length && !insts.size) return { ops: [] };
  const b0 = read(before), b1 = read(after);
  const nets = new Set([...shapes, ...vias].map((x) => x.net ?? ""));
  const moved = (it: DrcItem | undefined) => {
    const o = it?.owner;
    return !!o && (insts.has(o) || [...insts].some((n) => o.startsWith(`${n}/`) || o.startsWith(`${n}[`)));
  };

  const off = new Set<number>(), on: LayoutZone[] = [];
  const same = (x: Site[], y: Site[]) => x.length === y.length && JSON.stringify(x.map((s) => s.outline)) === JSON.stringify(y.map((s) => s.outline));
  // Pads and vias.
  const byItem = new Map<string, { an: Anchor; zones: number[]; set: TeardropShape }>();
  zones.forEach((z, i) => {
    if (z.teardrop !== "padvia") return;
    const an = anchorOf(b0, z);
    if (!an) {
      // Put on in this same edit, or left over: it stays while there is something under it.
      if (!anchorOf(b1, z)) off.add(i);
      return;
    }
    (byItem.get(an.of) ?? byItem.set(an.of, { an, zones: [], set: shapeOf(z) }).get(an.of)!).zones.push(i);
  });
  const still = (x: Anchor, y: Anchor | undefined) => !!y && y.net === x.net && y.at.x === x.at.x && y.at.y === x.at.y && y.width === x.width;
  /** The same pad or via now; a renamed part's by its place. */
  const nowOf = (an: Anchor): Anchor[] => {
    const same = b1.byItem.get(an.of);
    if (same) return same;
    const there = (b1.anchors.get(nl(an.net, an.layer)) ?? []).find((x) => x.kind === an.kind && !b0.byItem.has(x.of) && x.at.x === an.at.x && x.at.y === an.at.y);
    return there ? b1.byItem.get(there.of)! : [];
  };
  const lost = new Map<string, TeardropShape>(); // nets whose vias with teardrops went: a via that comes in their place gets them
  for (const [of, { an, zones: list, set }] of byItem) {
    const old = b0.byItem.get(of)!, next = nowOf(an);
    if (!nets.has(an.net) && !moved(an.item) && next.length === old.length && old.every((x) => next.some((y) => y.layer === x.layer && still(x, y)))) continue;
    if (!next.length && an.kind === "via") lost.set(an.net, set);
    const sites = next.flatMap((x) => sitesOf(b1, x, set));
    if (next.length && next[0]!.net === an.net && same(old.flatMap((x) => sitesOf(b0, x, set)), sites)) continue;
    for (const i of list) off.add(i);
    on.push(...sites.map((s) => zoneOf(s, set)));
  }
  if (lost.size) for (const [of, list] of b1.byItem) {
    const set = list[0]!.kind === "via" && !b0.byItem.has(of) && !byItem.has(of) ? lost.get(list[0]!.net) : undefined;
    if (set) on.push(...list.flatMap((x) => sitesOf(b1, x, set)).map((s) => zoneOf(s, set)));
  }
  // Where tracks get wider.
  const ends = new Map<string, { zones: number[]; set: TeardropShape }>();
  zones.forEach((z, i) => {
    if (z.teardrop !== "track_end") return;
    const k = nl(z.net, z.layers[0]!);
    (ends.get(k) ?? ends.set(k, { zones: [], set: shapeOf(z) }).get(k)!).zones.push(i);
  });
  for (const [k, { zones: list, set }] of ends) {
    const old = trackSites(b0, k, set), next = trackSites(b1, k, set);
    if (same(old, next)) continue;
    const key = (s: Site) => JSON.stringify(s.outline);
    const had = new Set(old.map(key)), has = new Set(next.map(key));
    for (const i of list) {
      const s = old.find((x) => sitsAt(zones[i]!, x.anchor.at));
      if (s && !has.has(key(s))) off.add(i);
      else if (!s && !next.some((x) => sitsAt(zones[i]!, x.anchor.at))) off.add(i);
    }
    on.push(...next.filter((s) => !had.has(key(s))).map((s) => zoneOf(s, set)));
  }

  // The others beside copper that changed: clear of it again.
  const rs = rules();
  const reach = Math.max(0, ...rs.rules.filter((r) => r.constraint === "clearance" || r.constraint === "hole_clearance").map((r) => r.min ?? 0)) + mm(0.05);
  const boxes: { box: Box; net: string | null | undefined; layer: string }[] = [
    ...shapes.flatMap((s) => {
      const f = geomFeature(s.geom, after.technology.arcTolerance);
      return f ? [{ box: featureBox(f), net: s.net, layer: s.layer }] : [];
    }),
    ...vias.map((v) => ({ box: { x0: v.at.x - v.diameter / 2, y0: v.at.y - v.diameter / 2, x1: v.at.x + v.diameter / 2, y1: v.at.y + v.diameter / 2 }, net: v.net, layer: "*" })),
    ...(insts.size ? [...b0.items, ...b1.items].filter((i) => (i.kind === "pad" || i.kind === "hole" || i.kind === "shape") && moved(i)).map((i) => ({ box: featureBox(i.feature), net: i.net, layer: i.layer })) : []),
  ];
  const refill = zones.flatMap((z, i) => {
    if (!z.teardrop || off.has(i) || !z.outline) return [];
    const zb = polysBox([z.outline]);
    return boxes.some((x) => (x.net ?? null) !== z.net && (x.layer === "*" || x.layer === z.layers[0]) && boxesTouch(zb, x.box, reach)) ? [i] : [];
  });
  if (!off.size && !on.length && !refill.length) return { ops: [] };
  const r = change(after, rs, off, on, refill);
  const less = off.size - r.made;
  const bits = [r.made ? `${r.made} made again` : "", less > 0 ? `${less} taken off` : ""].filter(Boolean);
  return { ops: r.ops, ...(bits.length ? { text: `Teardrops: ${bits.join(", ")}.` } : {}) };
}

/** How many teardrops the board has. */
export const teardropCount = (db: Layout): number => (topCell(db).zones ?? []).filter((z) => z.teardrop).length;
