/**
 * Copper pour filling (D0236 step 5, D0286): a zone's fill computed from its outline and settings (kept by
 * layout v2, D0271) and the rules (rules.ts, D0266), on any conductor layer of any technology. Portable
 * (D0019); every polygon operation goes through poly.ts (D0265).
 *
 * Reimplemented from KiCad 9.0.8's ZONE_FILLER (pcbnew/zone_filler.cpp), read, not copied (D0023):
 * - `Fill`: zones filled in priority order, a lower one waiting for the higher ones it must clear
 *   (check_fill_dependency); islands removed after every zone is filled, per ISLAND_REMOVAL_MODE, and none
 *   when *every* polygon of the zone is an island.
 * - `fillCopperZone`, step by step: smoothed outline → knockoutThermalReliefs (connected pads: pad + thermal
 *   gap; no-connection pads of the zone's net: pad + clearance) → buildCopperItemClearances (other nets'
 *   pads, holes, tracks, vias, drawings, the board edge, keep-outs, higher-priority zones of other nets, each
 *   with its clearance + ADVANCED_CFG m_ExtraClearance) → buildThermalSpokes, a spoke kept only if its end
 *   lands in the fill (or in another spoke, both ways) → subtract clearances → min width: deflate by
 *   min_thickness / 2 − 1 µm, drop blobs smaller than min_thickness, reinflate → trim to the outline and the
 *   clearance holes (plus the thermal pads' holes) → subtractHigherPriorityZones (same net, explicitly higher
 *   priority) → Fracture.
 * - `ZONE::BuildSmoothedPoly` (pcbnew/zone.cpp): the outline joined with same-net zones it overlaps (the
 *   apron, so reinflation leaves no divots), cut to the board outline, corners chamfered or filleted; the
 *   fill is finally kept inside the zone's own (smoothed) outline.
 * - `ZONE::HigherPriority`: priority, then uuid. `DRC_ENGINE::EvalRules`: a zone's own clearance is a local
 *   override (with a pad's or footprint's), floored at the board minimum; `EvalZoneConnection`: tht-thermal
 *   is thermal for plated through-hole pads, full otherwise. Defaults from pcbnew/zones.h (clearance 0.5 mm,
 *   min width 0.25 mm, thermal gap and spoke width 0.5 mm) and padstack.cpp (spokes at 45° on round pads,
 *   90° otherwise).
 *
 * General vs PCB-only (D0286): outline, priority, clearance, min width, island removal, keep-outs and
 * corner smoothing work on any conductor layer (an IC metal fill uses the technology's spacing rule, a
 * package plane its own rules); thermal reliefs, hole clearances and the board edge are PCB-only on top.
 *
 * Not done (said in each report's `notes`): hatch fill (filled solid), text on copper as its strokes (its box instead),
 * footprint-owned zones and keep-outs, net ties, courtyard keep-outs (physical clearance), custom-pad
 * spokes from primitives (four spokes from the pad's box instead), connect_nearby_polys (our offset joins
 * touching pieces itself). Teardrop zones follow KiCad (always above regular zones, solid to their pads, never smoothed, never cut out of another zone).
 */
import { collectDrcItems, type DrcItem, pieces } from "./drc.ts";
import { cellByName, type Layout, type LayoutZone } from "./model.ts";
import { expandBlocks } from "./blocks.ts";
import { Near } from "./near.ts";
import {
  area, bbox, boolean, boxesTouch, featureBox, featureDistance, featurePolys, fracture, normalise, offset,
  pointInPolys, polysBox, signedArea, tidied, unionAll, watchJoins, type Box, type Feature, type Polys, type Pt, type Ring,
} from "./poly.ts";
import { constraint, type ItemContext, layerMatches, type RuleSet } from "./rules.ts";

const mm = (v: number) => Math.round(v * 1e6);
/** pcbnew/zones.h. */
export const ZONE_DEFAULTS = { clearance: mm(0.5), minWidth: mm(0.25), thermalGap: mm(0.5), spokeWidth: mm(0.5) };
/** common/advanced_config.cpp: m_ExtraClearance = 0.0005 mm, added to every clearance knockout. */
export const EXTRA_CLEARANCE = mm(0.0005);
/** zone_filler.cpp fillCopperZone: features of exactly min width survive (epsilon 0.001 mm). */
const EPS = mm(0.001);

export interface PourOptions {
  /** Zone indexes in the top cell's `zones` to fill (default: every copper zone with an outline). */
  zones?: number[];
}

export interface ZoneFillReport {
  index: number;
  name?: string;
  net: string | null;
  layer: string;
  /** nm² of copper after filling. */
  area: number;
  pieces: number;
  islandsRemoved: number;
  islandsKept: number;
  /** Pads joined by thermal relief, spokes made and spokes dropped (their end not in the fill). */
  thermalPads: number;
  spokes: number;
  spokesDropped: number;
  ms: number;
}

export interface PourReport {
  db: Layout;
  zones: ZoneFillReport[];
  /** Zone indexes skipped and why. */
  skipped: { index: number; why: string }[];
  /** Zones whose fill didn't come out whole (poly.ts, `watchJoins`): each keeps the fill it had, on all its layers. `layers`: where it went wrong. */
  failed: { index: number; name?: string; net: string | null; layers: string[] }[];
  notes: string[];
  ms: number;
  /** In words, one line per zone and layer (what an agent reads back). */
  text: string;
}

// ----------------------------------------------------------------------------------------------- helpers

/** The layers a zone is on, its patterns ("*.Cu", "F&B.Cu") expanded against the technology's conductors. */
export function zoneLayers(db: Layout, z: Pick<LayoutZone, "layers">): string[] {
  const cond = db.technology.layers.filter((l) => l.role === "conductor").map((l) => l.id);
  const words = z.layers.flatMap((w) => (w === "F&B.Cu" ? ["F.Cu", "B.Cu"] : [w]));
  return cond.filter((l) => words.some((w) => w === l || layerMatches(w, l)));
}

/** The zone's outline as polygons (outline minus its holes), or [] when it has none (known by its fill only). */
export function zoneOutline(z: Pick<LayoutZone, "outline" | "holes">): Polys {
  if (!z.outline || z.outline.length < 3) return [];
  const o = normalise([z.outline.map((p) => ({ x: p.x, y: p.y }))]);
  const hs = (z.holes ?? []).filter((h) => h.length >= 3).map((h) => h.map((p) => ({ x: p.x, y: p.y })));
  return hs.length ? boolean("difference", o, normalise(hs)) : o;
}

/** A zone's current fill on one layer, as filled polygons (non-zero; fractured rings as stored). */
export function zoneFill(z: Pick<LayoutZone, "fills">, layer: string): Polys {
  const rings = z.fills.filter((f) => f.layer === layer && f.points.length >= 3).map((f) => f.points.map((p) => ({ x: p.x, y: p.y })));
  const r = watchJoins(() => normalise(rings));
  // Stored fills lie apart, each one ring: when tidying them doesn't come out whole they do as they are.
  return r.trouble ? rings.map((q) => (signedArea(q) < 0 ? q.reverse() : q)) : r.value;
}

/** ZONE::HigherPriority: priority, then the uuid (string order here; FITTED for ids that aren't KiCad uuids). */
export const pourHigher = (a: LayoutZone, ai: number, b: LayoutZone, bi: number): boolean => {
  // Teardrops are always above regular zones.
  if (!!a.teardrop !== !!b.teardrop) return !!a.teardrop;
  const pa = a.priority ?? 0, pb = b.priority ?? 0;
  if (pa !== pb) return pa > pb;
  const ua = a.id ?? `#${ai}`, ub = b.id ?? `#${bi}`;
  return ua > ub;
};

/** Corner smoothing (SHAPE_POLY_SET::Chamfer / Fillet): every corner cut back by up to `r`, at most half of each edge. */
export function smoothCorners(p: Polys, kind: "chamfer" | "fillet", r: number, tol: number): Polys {
  if (r <= 0) return p;
  const out: Ring[] = p.map((ring) => {
    const n = ring.length;
    const res: Pt[] = [];
    for (let i = 0; i < n; i++) {
      const prev = ring[(i + n - 1) % n]!, v = ring[i]!, next = ring[(i + 1) % n]!;
      const l1 = Math.hypot(prev.x - v.x, prev.y - v.y), l2 = Math.hypot(next.x - v.x, next.y - v.y);
      if (!l1 || !l2) continue;
      const u1 = { x: (prev.x - v.x) / l1, y: (prev.y - v.y) / l1 }, u2 = { x: (next.x - v.x) / l2, y: (next.y - v.y) / l2 };
      const cos = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
      const theta = Math.acos(cos); // angle between the two edges at v
      if (theta > Math.PI - 1e-6) { res.push(v); continue; } // straight
      if (kind === "chamfer") {
        const d = Math.min(r, l1 / 2, l2 / 2);
        res.push({ x: Math.round(v.x + u1.x * d), y: Math.round(v.y + u1.y * d) }, { x: Math.round(v.x + u2.x * d), y: Math.round(v.y + u2.y * d) });
        continue;
      }
      // Fillet: a radius-r arc tangent to both edges; the tangent points sit r / tan(θ/2) from the corner.
      let rr = r, d = r / Math.tan(theta / 2);
      const lim = Math.min(l1, l2) / 2;
      if (d > lim) (rr = lim * Math.tan(theta / 2)), (d = lim);
      const bis = { x: u1.x + u2.x, y: u1.y + u2.y };
      const bl = Math.hypot(bis.x, bis.y);
      const cd = rr / Math.sin(theta / 2);
      const c = { x: v.x + (bis.x / bl) * cd, y: v.y + (bis.y / bl) * cd };
      const a0 = Math.atan2(v.y + u1.y * d - c.y, v.x + u1.x * d - c.x);
      const a1 = Math.atan2(v.y + u2.y * d - c.y, v.x + u2.x * d - c.x);
      let sweep = a1 - a0;
      while (sweep > Math.PI) sweep -= 2 * Math.PI;
      while (sweep < -Math.PI) sweep += 2 * Math.PI;
      const step = tol >= rr ? Math.PI / 2 : 2 * Math.acos(1 - tol / rr);
      const k = Math.max(1, Math.ceil(Math.abs(sweep) / step));
      for (let j = 0; j <= k; j++) {
        const a = a0 + (sweep * j) / k;
        res.push({ x: Math.round(c.x + rr * Math.cos(a)), y: Math.round(c.y + rr * Math.sin(a)) });
      }
    }
    return res;
  });
  return normalise(out);
}

/**
 * The board outline from Edge.Cuts (BOARD::GetBoardPolygonOutlines): its segments chained end to end into
 * closed rings (ends within `chain` of each other join), the largest the outside, rings inside an odd
 * number of others cut-outs. Undefined when the edges don't close (KiCad then fills without clipping).
 */
export function boardOutline(items: DrcItem[], chain = mm(0.01)): Polys | undefined {
  const segs: [Pt, Pt][] = items.filter((i) => i.kind === "edge").flatMap((i) => i.feature.segs ?? []).filter(([a, b]) => a.x !== b.x || a.y !== b.y);
  if (!segs.length) return undefined;
  const near = (p: Pt, q: Pt) => Math.abs(p.x - q.x) <= chain && Math.abs(p.y - q.y) <= chain;
  const used = new Array<boolean>(segs.length).fill(false);
  const rings: Ring[] = [];
  for (let s = 0; s < segs.length; s++) {
    if (used[s]) continue;
    used[s] = true;
    const ring: Pt[] = [segs[s]![0], segs[s]![1]];
    let closed = false;
    for (let guard = 0; guard < segs.length; guard++) {
      const end = ring[ring.length - 1]!;
      if (ring.length > 2 && near(end, ring[0]!)) { ring.pop(); closed = true; break; }
      let found = -1, flip = false;
      for (let k = 0; k < segs.length; k++) {
        if (used[k]) continue;
        if (near(segs[k]![0], end)) { found = k; break; }
        if (near(segs[k]![1], end)) { found = k; flip = true; break; }
      }
      if (found < 0) break;
      used[found] = true;
      ring.push(flip ? segs[found]![0] : segs[found]![1]);
    }
    if (!closed && ring.length > 2 && near(ring[ring.length - 1]!, ring[0]!)) (ring.pop(), (closed = true));
    if (!closed) return undefined;
    rings.push(signedArea(ring) < 0 ? ring.slice().reverse() : ring);
  }
  // Odd nesting depth = cut-out.
  const oriented = rings.map((r) => {
    const depth = rings.filter((o) => o !== r && pointInPolys([o], r[0]!, false)).length;
    return depth % 2 ? r.slice().reverse() : r;
  });
  const out = tidied(oriented);
  return out.length ? out : undefined;
}

// ------------------------------------------------------------------------------------------------ filling

interface Ctx {
  db: Layout;
  rules: RuleSet;
  items: DrcItem[];
  zones: LayoutZone[];
  /** How many of `zones` are the board's own; the rest are blocks' (D0541), kept as they were filled. */
  own: number;
  pcb: boolean;
  tol: number;
  board?: Polys;
  boardMin: number;
  boardHoleMin: number;
  fills: Map<number, Map<string, Polys>>;
  /** Worked out when first asked for. */
  near?: Near<{ it: DrcItem; i: number; box: Box }>;
  drops?: Near<{ o: LayoutZone; i: number; box: Box }>;
  texts?: Map<string, Ring[]>;
  worst?: number;
}

const itemCtx = (it: DrcItem): ItemContext => ({
  net: it.net,
  kind: it.kind === "pad" ? "pad" : it.kind === "via" ? "via" : it.kind === "zone" ? "zone" : it.kind === "track" ? "track" : it.kind === "hole" ? "hole" : "shape",
  layer: it.layer === "*" ? undefined : it.layer,
  ...(it.plated !== undefined ? { plated: it.plated } : {}),
});
const zoneCtx = (z: LayoutZone, layer: string): ItemContext => ({ net: z.net, kind: "zone", layer });
/** The zone's own clearance (a local override, ZONE::GetLocalClearance); PCB zones always have one. */
const zoneLocal = (c: Ctx, z: LayoutZone): number | undefined => z.clearance ?? (c.pcb ? ZONE_DEFAULTS.clearance : undefined);

/** EvalRules(CLEARANCE_CONSTRAINT, zone, item): local overrides win (floored at the board minimum), else the rules. IC: the layer's spacing. */
function clearanceGap(c: Ctx, z: LayoutZone, layer: string, it?: DrcItem, otherLocal?: number): number {
  if (!c.pcb) return constraint(c.rules, "spacing", { layer, net: z.net }, it ? itemCtx(it) : { layer })?.min ?? 0;
  const over = Math.max(zoneLocal(c, z) ?? 0, it?.clearanceOverride ?? 0, otherLocal ?? 0);
  if (over > 0) return Math.max(over, c.boardMin);
  return constraint(c.rules, "clearance", zoneCtx(z, layer), it ? itemCtx(it) : { kind: "zone", layer })?.min ?? 0;
}
/** EvalRules(HOLE_CLEARANCE_CONSTRAINT, zone, hole): overrides floored at the board's hole minimum, else the rules. */
function holeGap(c: Ctx, z: LayoutZone, layer: string, it: DrcItem): number {
  const over = Math.max(zoneLocal(c, z) ?? 0, it.clearanceOverride ?? 0);
  if (over > 0) return Math.max(over, c.boardHoleMin);
  return constraint(c.rules, "hole_clearance", zoneCtx(z, layer), itemCtx(it))?.min ?? 0;
}
const edgeGap = (c: Ctx, z: LayoutZone, layer: string): number => constraint(c.rules, "edge_clearance", zoneCtx(z, layer), { kind: "shape", layer: "Edge.Cuts" })?.min ?? 0;

/** Convex hull (monotone chain) of points. */
function hull(pts: Pt[]): Ring {
  const p = pts.slice().sort((a, b) => a.x - b.x || a.y - b.y);
  if (p.length < 3) return p;
  const cr = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lo: Pt[] = [], up: Pt[] = [];
  for (const q of p) { while (lo.length >= 2 && cr(lo[lo.length - 2]!, lo[lo.length - 1]!, q) <= 0) lo.pop(); lo.push(q); }
  for (const q of p.slice().reverse()) { while (up.length >= 2 && cr(up[up.length - 2]!, up[up.length - 1]!, q) <= 0) up.pop(); up.push(q); }
  return [...lo.slice(0, -1), ...up.slice(0, -1)];
}
/** A pad's copper as the zone filler clears it (addKnockout: a custom pad's convex hull when it asks). */
const padCopper = (c: Ctx, it: DrcItem): Feature => {
  if (it.pad?.shape !== "custom" || !it.feature.rings?.length) return it.feature;
  // Custom pads' arcs were flattened with chords inside the arc (arcTolerance): grow by that, so the fill
  // never comes closer than the true outline (ERROR_OUTSIDE).
  const r = it.feature.r + c.db.technology.arcTolerance;
  return it.pad.customClearance === "convexhull" ? { rings: [hull(it.feature.rings.flat())], r } : { rings: it.feature.rings, r };
};

/** A feature grown by `gap` as polygons; ERROR_OUTSIDE: round parts approximated outside the true shape (+ tol). */
function grown(f: Feature, gap: number, tol: number): Polys {
  const round = f.r > 0 || gap > 0;
  return featurePolys({ ...(f.rings ? { rings: f.rings } : {}), ...(f.segs ? { segs: f.segs } : {}), r: Math.max(0, f.r + gap + (round ? tol : 0)) }, tol);
}

/** The pad's connection to a zone of its net (EvalZoneConnection): pad, footprint, zone, default thermal. */
function connection(z: LayoutZone, pad: DrcItem): "none" | "thermal" | "full" {
  if (z.teardrop) return "full"; // knockoutThermalReliefs: a teardrop area joins its pads solid
  const c = (pad.pad?.zoneConnect ?? z.connect ?? "thermal") as "none" | "thermal" | "full" | "tht-thermal";
  if (c === "tht-thermal") return pad.pad?.kind === "tht" ? "thermal" : "full";
  return c;
}

/** buildThermalSpokes: four square-ended spokes from the pad's shape centre to just past its thermal gap (index 3 is the test point). */
function spokesFor(c: Ctx, z: LayoutZone, pad: DrcItem): Ring[] {
  const info = pad.pad;
  if (!info?.frame) return [];
  const gap = info.thermalGap ?? z.thermalGap ?? ZONE_DEFAULTS.thermalGap;
  const minW = z.minWidth ?? ZONE_DEFAULTS.minWidth;
  let w = info.thermalWidth ?? z.spokeWidth ?? ZONE_DEFAULTS.spokeWidth;
  w = Math.min(w, info.size.w, info.size.h);
  if (w < minW) return [];
  const hw = w / 2;
  const round = info.shape === "circle" || (info.shape === "oval" && info.size.w === info.size.h);
  const angle = ((info.thermalAngle ?? (round ? 45 : 90)) * Math.PI) / 180;
  const grow = gap + c.rules.maxError + minW / 2;
  const hx = info.size.w / 2 + grow, hy = info.size.h / 2 + grow;
  const out: Ring[] = [];
  for (let k = 0; k < 4; k++) {
    // Round pads: built at 0° and rotated (a 45° spoke in a square box would reach the corner).
    const a = (round ? 0 : angle) + (k * Math.PI) / 2;
    const dx = Math.cos(a), dy = Math.sin(a);
    const t = Math.abs(dx) < 1e-12 ? hy / Math.abs(dy) : Math.abs(dy) < 1e-12 ? hx / Math.abs(dx) : Math.min(hx / Math.abs(dx), hy / Math.abs(dy));
    const ix = dx * t, iy = dy * t;
    const sx = -dy * hw, sy = dx * hw;
    let pts: Pt[] = [{ x: sx, y: sy }, { x: -sx, y: -sy }, { x: ix - sx, y: iy - sy }, { x: ix, y: iy }, { x: ix + sx, y: iy + sy }];
    if (round && angle) {
      const ca = Math.cos(angle), sa = Math.sin(angle);
      pts = pts.map((p) => ({ x: p.x * ca - p.y * sa, y: p.x * sa + p.y * ca }));
    }
    out.push(pts.map((p) => {
      const q = info.frame!(p);
      return { x: Math.round(q.x), y: Math.round(q.y) };
    }));
  }
  return out;
}

const boxOf = (p: Polys): Box | undefined => (p.length ? polysBox(p) : undefined);

/** A text's box as a ring (rotated, justified as written), in its frame. */
function textRing(g: Extract<import("./model.ts").Geom, { type: "text" }>): Ring {
  const lines = g.text.split("\n");
  const cw = g.width ?? g.size, th = g.thickness ?? Math.round(g.size / 8);
  // FITTED: KiCad's interline is about 1.62 × size, descenders (p, y, g) reach about half a size below the
  // line; a stroke's thickness on every side; 10 % spare.
  const w = (Math.max(...lines.map((l) => l.length)) * cw + 2 * th) * 1.1, h = ((lines.length - 1) * g.size * 1.7 + g.size * 2 + 2 * th) * 1.1;
  let jx = g.justify?.includes("left") ? 0 : g.justify?.includes("right") ? -w : -w / 2;
  if (g.mirrored) jx = -w - jx;
  const jy = g.justify?.includes("top") ? 0 : g.justify?.includes("bottom") ? -h : -h / 2;
  const a = (-(g.rotation ?? 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [[jx, jy], [jx + w, jy], [jx + w, jy + h], [jx, jy + h]].map(([x, y]) => ({ x: Math.round(g.at.x + x! * ca - y! * sa), y: Math.round(g.at.y + x! * sa + y! * ca) }));
}

/** Texts drawn on a copper layer: the top cell's and the footprints' (their texts are kept in board coordinates). */
function copperTexts(c: Ctx, layer: string): Ring[] {
  const top = cellByName(c.db, c.db.top);
  if (!top) return [];
  const out: Ring[] = [];
  for (const s of top.shapes) if (s.layer === layer && s.geom.type === "text" && s.geom.text.trim()) out.push(textRing(s.geom));
  for (const i of top.instances) for (const s of i.pcb?.labels ?? []) if (s.layer === layer && s.geom.type === "text" && s.geom.text.trim()) out.push(textRing(s.geom));
  return out;
}

/** What is near a box, in the board's order: boards have hundreds of teardrops, each beside a few of thousands of items. */
function itemsNear(c: Ctx, box: Box, reach: number): DrcItem[] {
  c.near ??= new Near(c.items.map((it, i) => ({ it, i, box: featureBox(it.feature) })));
  return [...c.near.touching(box, reach)].sort((a, b) => a.i - b.i).map((x) => x.it);
}

/** What a teardrop has to keep clear of, each with its gap: as buildCopperItemClearances below, only what comes that near. */
function teardropObstacles(c: Ctx, zi: number, layer: string, outline: Polys): { feature: Feature; gap: number; edge?: true }[] {
  const z = c.zones[zi]!, box = polysBox(outline), f: Feature = { rings: outline, r: 0 }, out: { feature: Feature; gap: number; edge?: true }[] = [];
  const beside = (feature: Feature, gap: number, edge = false) => {
    const reach = gap + c.tol * 2; // the grown shape is a little outside the true one
    if (boxesTouch(featureBox(feature), box, reach) && featureDistance(f, feature, reach).d <= reach) out.push({ feature, gap, ...(edge ? { edge } : {}) });
  };
  for (const it of itemsNear(c, box, worstGap(c, z))) {
    if (it.net === z.net && it.kind !== "edge" && (it.kind !== "hole" || it.plated !== false)) continue; // joined solid (`connection`)
    if (it.kind === "edge") beside({ ...(it.feature.segs ? { segs: it.feature.segs } : {}), r: 0 }, edgeGap(c, z, layer) + EXTRA_CLEARANCE, true);
    else if (it.kind === "hole") beside(it.feature, Math.max(it.node.startsWith("via ") || it.plated ? clearanceGap(c, z, layer, it) : 0, holeGap(c, z, layer, it)) + EXTRA_CLEARANCE);
    else if (it.layer !== layer) continue;
    else if (it.kind === "pad") beside(padCopper(c, it), clearanceGap(c, z, layer, it) + EXTRA_CLEARANCE);
    else if (it.kind === "track" || it.kind === "via" || it.kind === "shape") beside(it.feature, clearanceGap(c, z, layer, it) + EXTRA_CLEARANCE);
  }
  for (const t of (c.texts ??= new Map()).get(layer) ?? c.texts.set(layer, copperTexts(c, layer)).get(layer)!) beside({ rings: [t], r: 0 }, clearanceGap(c, z, layer) + EXTRA_CLEARANCE);
  // Other teardrops come before this one, or it before them: the one that is there keeps its copper. Pours are below.
  c.drops ??= new Near(c.zones.flatMap((o, i) => (o.teardrop && o.outline && !o.keepout ? [{ o, i, box: polysBox([o.outline]) }] : [])));
  for (const { o, i } of c.drops.touching(box, worstGap(c, z))) {
    if (i === zi || o.net === z.net || !pourHigher(o, i, z, zi) || !zoneLayers(c.db, o).includes(layer)) continue;
    const fill = c.fills.get(i)?.get(layer) ?? zoneFill(o, layer);
    if (fill.length) beside({ rings: fill, r: 0 }, clearanceGap(c, z, layer, undefined, zoneLocal(c, o)) + EXTRA_CLEARANCE);
  }
  return out;
}

/**
 * A teardrop's copper: its outline, as KiCad gives it at first (createTeardrop), less what is too near. Hardly any is cut,
 * so only one with something in the way or over the board's edge is worked out as a pour (D0551). It is never smoothed
 * (BuildSmoothedPoly), joins its pads solid, and its net's other zones don't change it.
 */
function fillTeardrop(c: Ctx, zi: number, layer: string, outline: Polys): Polys {
  const z = c.zones[zi]!, tol = c.tol, near = teardropObstacles(c, zi, layer, outline), holes = near.map((o) => grown(o.feature, o.gap, tol));
  const inside = !c.board || (!near.some((o) => o.edge) && outline.flat().every((p) => pointInPolys(c.board!, p)));
  if (!holes.length && inside) return outline;
  let fill = inside ? outline : boolean("intersection", outline, c.board!);
  const clear = unionAll(holes);
  if (clear.length) fill = boolean("difference", fill, clear);
  fill = pruned(fill, z, tol);
  fill = boolean("intersection", fill, outline);
  return clear.length ? boolean("difference", fill, clear) : fill;
}

/** Min width: deflate, drop blobs smaller than min width, reinflate. */
function pruned(fill: Polys, z: LayoutZone, tol: number): Polys {
  const minW = z.minWidth ?? ZONE_DEFAULTS.minWidth, hw = minW / 2 - EPS;
  if (hw <= EPS) return fill;
  const small = offset(fill, -hw, tol * 4);
  const kept = pieces(small).filter((pc) => {
    const b = bbox(pc[0]!);
    return Math.max(b.x1 - b.x0, b.y1 - b.y0) >= minW;
  }).flat();
  return offset(kept, hw, tol);
}

/** The largest gap any rule asks of this zone. */
const worstGap = (c: Ctx, z: LayoutZone): number =>
  Math.max(mm(1), (c.worst ??= Math.max(0, ...c.rules.rules.filter((r) => r.constraint === "clearance" || r.constraint === "hole_clearance" || r.constraint === "edge_clearance" || r.constraint === "spacing").map((r) => r.min ?? 0))), zoneLocal(c, z) ?? 0, z.thermalGap ?? ZONE_DEFAULTS.thermalGap);

function fillLayer(c: Ctx, zi: number, layer: string, rep: ZoneFillReport): Polys {
  const z = c.zones[zi]!;
  const tol = c.tol;
  const outline = zoneOutline(z);
  if (!outline.length) return [];
  const net = z.net;
  const same = (n: string | null | undefined) => !!net && n === net;
  const onLayer = (o: LayoutZone) => zoneLayers(c.db, o).includes(layer);

  // ZONE::BuildSmoothedPoly: same-net zones it overlaps join the apron (unless walled off by a higher different-net zone: not done, FITTED).
  // Teardrops don't join another zone's apron (GetInteractingZones). KiCad gives a teardrop itself one; ours has none
  // (FITTED: its copper is cut to its outline at the end either way).
  if (z.teardrop && c.pcb && z.net) return fillTeardrop(c, zi, layer, outline);
  let apron = outline;
  const zb = polysBox(outline);
  if (!z.teardrop) c.zones.forEach((o, oi) => {
    if (oi === zi || o.keepout || o.teardrop || !same(o.net) || !onLayer(o)) return;
    const ol = zoneOutline(o);
    if (ol.length && boxesTouch(zb, polysBox(ol), 0) && boolean("intersection", outline, ol).length) apron = boolean("union", apron, ol);
  });
  if (c.board) apron = boolean("intersection", apron, c.board);
  let smoothed = apron;
  // Teardrops are never smoothed (BuildSmoothedPoly).
  const smooth = !z.teardrop && !!z.smoothing && (z.cornerRadius ?? 0) > 0;
  if (smooth) smoothed = smoothCorners(apron, z.smoothing!, z.cornerRadius!, tol);
  const maxExtents = boolean("intersection", smoothed, smooth ? smoothCorners(outline, z.smoothing!, z.cornerRadius!, tol) : outline);
  let fill = smoothed;
  if (!fill.length) return [];
  const fillBox = polysBox(fill);
  const worst = worstGap(c, z);
  const near = (f: Feature) => boxesTouch(featureBox(f), fillBox, worst + tol * 4);
  const items = c.items.filter((it) => (it.layer === layer || it.layer === "*" || it.kind === "edge") && near(it.feature));
  const fillFeature: Feature = { rings: fill, r: 0 };

  // knockoutThermalReliefs.
  const thermal: DrcItem[] = [], noConn: DrcItem[] = [];
  const relief: Polys[] = [];
  const padNodesOnLayer = new Set<string>();
  for (const it of items) {
    if (it.kind !== "pad" || it.layer !== layer) continue;
    padNodesOnLayer.add(it.node);
    if (!c.pcb || !same(it.net)) { noConn.push(it); continue; }
    const conn = connection(z, it);
    if (conn === "thermal") {
      if (featureDistance(fillFeature, it.feature, 0).d <= 0) {
        thermal.push(it);
        relief.push(grown(padCopper(c, it), it.pad?.thermalGap ?? z.thermalGap ?? ZONE_DEFAULTS.thermalGap, tol));
      }
    } else if (conn === "none") relief.push(grown(padCopper(c, it), clearanceGap(c, z, layer, it), tol));
  }
  if (relief.length) fill = boolean("difference", fill, unionAll(relief));
  rep.thermalPads = thermal.length;

  // buildCopperItemClearances.
  const holes: Polys[] = [];
  for (const it of noConn) holes.push(grown(padCopper(c, it), clearanceGap(c, z, layer, it) + EXTRA_CLEARANCE, tol));
  for (const it of items) {
    if (it.layer === layer && (it.kind === "track" || it.kind === "via" || (it.kind === "shape"))) {
      if (same(it.net)) continue; // same net: only a physical clearance would apply (none read yet)
      holes.push(grown(it.feature, clearanceGap(c, z, layer, it) + EXTRA_CLEARANCE, tol));
    } else if (it.kind === "hole" && c.pcb) {
      const isVia = it.node.startsWith("via ");
      const flashed = padNodesOnLayer.has(it.node);
      if (isVia) {
        if (same(it.net)) continue;
        holes.push(grown(it.feature, Math.max(clearanceGap(c, z, layer, it), holeGap(c, z, layer, it)) + EXTRA_CLEARANCE, tol));
      } else if (!same(it.net)) {
        const g = Math.max(it.plated ? clearanceGap(c, z, layer, it) : -1, holeGap(c, z, layer, it));
        if (g >= 0) holes.push(grown(it.feature, g + EXTRA_CLEARANCE, tol));
      } else if (!flashed) {
        // Same net, no copper on this layer: thermal can't flash here, so none (hole + clearance).
        const padLike = c.items.find((p) => p.node === it.node && p.kind === "pad");
        if (padLike && connection(z, padLike) === "full") continue;
        holes.push(grown(it.feature, Math.max(holeGap(c, z, layer, it), clearanceGap(c, z, layer, it)), tol));
      }
    } else if (it.kind === "edge" && c.pcb) {
      // Board edge: centre lines with the edge clearance (line widths ignored).
      holes.push(grown({ ...(it.feature.segs ? { segs: it.feature.segs } : {}), r: 0 }, edgeGap(c, z, layer) + EXTRA_CLEARANCE, tol));
    }
  }
  // Text on copper (addKnockout PCB_TEXT_T): KiCad knocks out the strokes + clearance; we take the text's box
  // (FITTED: KiCad's stroke font measured as one char width per letter), which is never closer than KiCad.
  for (const t of copperTexts(c, layer)) holes.push(grown({ rings: [t], r: 0 }, clearanceGap(c, z, layer) + EXTRA_CLEARANCE, tol));
  // Keep-outs that forbid pours (outline, no clearance); higher-priority zones of other nets (their fill + clearance).
  c.zones.forEach((o, oi) => {
    if (oi === zi || !onLayer(o)) return;
    if (o.keepout) {
      if (o.keepout.pour && !z.teardrop) holes.push(zoneOutline(o));
      return;
    }
    if (!pourHigher(o, oi, z, zi) || (o.net ?? null) === (net ?? null)) return;
    const of = c.fills.get(oi)?.get(layer) ?? zoneFill(o, layer);
    const ob = boxOf(of);
    if (!ob || !boxesTouch(ob, fillBox, worst)) return;
    holes.push(grown({ rings: of, r: 0 }, clearanceGap(c, z, layer, undefined, zoneLocal(c, o)) + EXTRA_CLEARANCE, tol));
  });
  const clearanceHoles = unionAll(holes);

  // Spokes, kept when their end lands in the fill (after min-width pruning) or in another spoke both ways.
  const spokes = thermal.flatMap((p) => spokesFor(c, z, p));
  const minW = z.minWidth ?? ZONE_DEFAULTS.minWidth;
  const hw = minW / 2 - EPS;
  let test = boolean("difference", fill, clearanceHoles);
  if (hw > EPS) test = offset(offset(test, -hw, tol * 4), hw, tol * 4);
  const kept: Ring[] = [];
  for (const s of spokes) {
    const tp = s[3]!;
    if (pointInPolys(test, tp)) { kept.push(s); continue; }
    if (spokes.some((o) => o !== s && pointInPolys([o], tp) && pointInPolys([s], o[3]!))) kept.push(s);
  }
  rep.spokes = kept.length;
  rep.spokesDropped = spokes.length - kept.length;
  if (kept.length) fill = boolean("union", fill, normalise(kept));
  fill = boolean("difference", fill, clearanceHoles);

  fill = pruned(fill, z, tol);
  // Trim: outline, clearance holes and the thermal pads' own holes, then same-net higher-priority zones' outlines.
  const thermalHoles = thermal.flatMap((p) => c.items.filter((h) => h.kind === "hole" && h.node === p.node).map((h) => grown(h.feature, 0, tol)));
  fill = boolean("intersection", fill, maxExtents);
  fill = boolean("difference", fill, thermalHoles.length ? unionAll([clearanceHoles, ...thermalHoles]) : clearanceHoles);
  const sameHigher = c.zones.flatMap((o, oi) => (oi !== zi && oi < c.own && !o.keepout && !o.teardrop && onLayer(o) && same(o.net) && (o.priority ?? 0) > (z.priority ?? 0) ? [zoneOutline(o)] : []));
  if (sameHigher.length) fill = boolean("difference", fill, unionAll(sameHigher));
  return fill;
}

/** Islands (Fill: FillIsolatedIslandsMap, then the ISLAND_REMOVAL_MODE pass): pieces touching no pad, via, track or drawing of the net, directly or through other same-net fills. */
function islandPieces(c: Ctx, net: string, layer: string, zonePieces: { zi: number; piece: Polys }[]): Set<number> {
  const items = c.items.filter((it) => it.layer === layer && it.net === net && it.kind !== "zone" && it.kind !== "hole");
  const connected = new Array<boolean>(zonePieces.length).fill(false);
  const feats = zonePieces.map((p) => ({ rings: p.piece, r: 0 }) as Feature);
  feats.forEach((f, k) => {
    connected[k] = items.some((it) => boxesTouch(featureBox(it.feature), featureBox(f), 0) && featureDistance(f, it.feature, 0).d <= 0);
  });
  // Through touching pieces of other same-net zones.
  for (let changed = true; changed; ) {
    changed = false;
    for (let a = 0; a < feats.length; a++) {
      if (connected[a]) continue;
      for (let b = 0; b < feats.length; b++) {
        if (!connected[b] || zonePieces[a]!.zi === zonePieces[b]!.zi) continue;
        if (boxesTouch(featureBox(feats[a]!), featureBox(feats[b]!), 0) && featureDistance(feats[a]!, feats[b]!, 0).d <= 0) {
          connected[a] = true;
          changed = true;
          break;
        }
      }
    }
  }
  return new Set(connected.flatMap((ok, k) => (ok ? [] : [k])));
}

/** Which zone couldn't be filled and what is there instead, in words. */
export const pourFailedText = (f: PourReport["failed"][number]): string =>
  `Zone ${f.index + 1}${f.name ? ` "${f.name}"` : ""} (${f.net ?? "no net"}) couldn't be filled and stays as it was: some outlines on ${f.layers.join(", ")} couldn't be joined into one. Its copper may be out of date, so run the design check; moving its outline or the shapes at it a little can help.`;

/**
 * Fill the top cell's zones (all copper zones with an outline, or `opts.zones`). Returns the layout with the
 * new fills (each zone `filled: true`), a report per zone and layer, and what wasn't done. A zone whose fill
 * doesn't come out whole keeps the one it had (`failed`).
 */
export function fillZones(db: Layout, rules: RuleSet, opts: PourOptions = {}): PourReport {
  const t0 = Date.now();
  const top = cellByName(db, db.top);
  const zones = top?.zones ?? [];
  // Blocks' copper is kept clear of or joined like the board's; their pours stay as they are. A pour of the board on the
  // same net runs over a block's pour, so the two join whatever gap the block's has at its old board edge.
  const flat = expandBlocks(db), all = cellByName(flat, flat.top)?.zones ?? [];
  const { value: items, trouble: inItems } = watchJoins(() => collectDrcItems(db));
  const pcb = db.technology.kind !== "ic";
  const notes: string[] = [];
  const board = pcb ? boardOutline(items) : undefined;
  if (pcb && !board && items.some((i) => i.kind === "edge")) notes.push("The board edge (Edge.Cuts) doesn't close: zones are filled without clipping to it (as KiCad does).");
  const c: Ctx = {
    db: flat, rules, items, zones: all, own: zones.length, pcb,
    tol: Math.max(1, rules.maxError || db.technology.arcTolerance || mm(0.005)),
    ...(board ? { board } : {}),
    boardMin: rules.rules.find((r) => r.id === "setup:min_clearance")?.min ?? 0,
    boardHoleMin: rules.rules.find((r) => r.id === "setup:min_hole_clearance")?.min ?? 0,
    fills: new Map(),
  };
  const skipped: { index: number; why: string }[] = [];
  const wanted = (opts.zones ?? zones.map((_, i) => i)).filter((i) => {
    const z = zones[i];
    if (!z) return void skipped.push({ index: i, why: "no such zone" }), false;
    if (z.keepout) return void (opts.zones && skipped.push({ index: i, why: "a keep-out (rule area) has no fill" })), false;
    if (!z.outline || z.outline.length < 3) return void skipped.push({ index: i, why: "no outline kept (imported from a fill only): its fill stays as it was" }), false;
    if (!zoneLayers(db, z).length) return void skipped.push({ index: i, why: `not on a conductor layer (${z.layers.join(", ")})` }), false;
    return true;
  });
  // Fill order: higher priority first, so lower zones clear the higher ones' new fills (check_fill_dependency).
  const order = wanted.slice().sort((a, b) => (pourHigher(zones[a]!, a, zones[b]!, b) ? -1 : pourHigher(zones[b]!, b, zones[a]!, a) ? 1 : 0));
  const reports: ZoneFillReport[] = [];
  const failed: PourReport["failed"] = [];
  const outlines = new Map<Polys, Map<number, Ring[]>>(); // each fill's pieces, fractured
  for (const zi of order) {
    const z = zones[zi]!;
    const per = new Map<string, Polys>(), wrong: string[] = [], made: ZoneFillReport[] = [];
    for (const layer of zoneLayers(db, z)) {
      const t1 = Date.now();
      const rep: ZoneFillReport = { index: zi, ...(z.name ? { name: z.name } : {}), net: z.net, layer, area: 0, pieces: 0, islandsRemoved: 0, islandsKept: 0, thermalPads: 0, spokes: 0, spokesDropped: 0, ms: 0 };
      // Fractured here already: the zones after this one keep clear of what it really gets, its new fill or its old one.
      const { value: polys, trouble } = watchJoins(() => {
        const p = fillLayer(c, zi, layer, rep);
        outlines.set(p, new Map(pieces(p).map((pc, k) => [k, fracture(pc)])));
        return p;
      });
      if (trouble || inItems) wrong.push(layer);
      per.set(layer, polys);
      rep.ms = Date.now() - t1;
      made.push(rep);
    }
    if (wrong.length) {
      // Copper in the wrong place would be stored, shown and made: the zone stays as it was.
      failed.push({ index: zi, ...(z.name ? { name: z.name } : {}), net: z.net, layers: wrong });
      continue;
    }
    reports.push(...made);
    c.fills.set(zi, per);
  }
  if (zones.some((z, i) => wanted.includes(i) && z.fillMode === "hatch")) notes.push("Hatched zones are filled solid: hatch fill isn't built yet.");

  // Islands, after every zone is filled.
  const done = order.filter((zi) => c.fills.has(zi));
  // A teardrop is never taken off as an island: its net is looked at only when a pour on it was filled too.
  const nets = new Set(done.filter((zi) => !zones[zi]!.teardrop).map((zi) => zones[zi]!.net).filter((n): n is string => !!n));
  const drop = new Map<number, Map<string, Set<number>>>();
  const keepIsland = new Map<number, Map<string, Set<number>>>();
  for (const net of nets) {
    const layers = new Set(done.filter((zi) => zones[zi]!.net === net).flatMap((zi) => [...c.fills.get(zi)!.keys()]));
    const islandsOf = new Map<number, { layer: string; k: number; area: number }[]>();
    const totalPieces = new Map<number, number>();
    for (const layer of layers) {
      const zp: { zi: number; piece: Polys; k: number }[] = [];
      all.forEach((z, zi) => {
        if (z.keepout || z.net !== net || !zoneLayers(db, z).includes(layer)) return;
        const f = c.fills.get(zi)?.get(layer) ?? zoneFill(z, layer);
        pieces(f).forEach((piece, k) => zp.push({ zi, piece, k }));
      });
      const isl = islandPieces(c, net, layer, zp);
      zp.forEach((p, idx) => {
        if (!c.fills.has(p.zi)) return;
        totalPieces.set(p.zi, (totalPieces.get(p.zi) ?? 0) + 1);
        if (isl.has(idx)) (islandsOf.get(p.zi) ?? islandsOf.set(p.zi, []).get(p.zi)!).push({ layer, k: p.k, area: area(p.piece) });
      });
    }
    for (const [zi, list] of islandsOf) {
      if (list.length === totalPieces.get(zi)) continue; // every polygon an island: keep them all
      const z = zones[zi]!;
      const mode = z.islands ?? "always";
      for (const isl of list) {
        const target = mode === "always" || (mode === "area" && isl.area < (z.islandMinArea ?? 0)) ? drop : keepIsland;
        const m = target.get(zi) ?? target.set(zi, new Map()).get(zi)!;
        (m.get(isl.layer) ?? m.set(isl.layer, new Set()).get(isl.layer)!).add(isl.k);
      }
    }
  }

  // Write the fills back, fractured, one entry per piece.
  const newZones = zones.map((z, zi) => {
    const per = c.fills.get(zi);
    if (!per) return z;
    const fills: LayoutZone["fills"] = [];
    for (const [layer, polys] of per) {
      const rep = reports.find((r) => r.index === zi && r.layer === layer)!;
      const ps = pieces(polys);
      ps.forEach((pc, k) => {
        if (drop.get(zi)?.get(layer)?.has(k)) return void rep.islandsRemoved++;
        const island = keepIsland.get(zi)?.get(layer)?.has(k) ?? false;
        if (island) rep.islandsKept++;
        rep.pieces++;
        rep.area += area(pc);
        for (const ring of outlines.get(polys)!.get(k)!) fills.push({ layer, points: ring.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })), ...(island ? { island: true } : {}) });
      });
    }
    return { ...z, fills, filled: true };
  });
  const cells = db.cells.map((cell) => (cell.name === db.top ? { ...cell, zones: newZones } : cell));
  const unit = pcb ? (v: number) => `${+(v / 1e12).toFixed(2)} mm²` : (v: number) => `${+(v / 1e6).toFixed(3)} µm²`;
  const drops = reports.filter((r) => zones[r.index]?.teardrop).length;
  const text = reports.sort((a, b) => a.index - b.index || a.layer.localeCompare(b.layer)).filter((r) => !zones[r.index]?.teardrop).map((r) =>
    `Zone ${r.index + 1}${r.name ? ` "${r.name}"` : ""} (${r.net ?? "no net"}) on ${r.layer}: ${unit(r.area)} in ${r.pieces} piece${r.pieces === 1 ? "" : "s"}` +
    `${r.thermalPads ? `, ${r.thermalPads} thermal pad${r.thermalPads === 1 ? "" : "s"} (${r.spokes} spokes${r.spokesDropped ? `, ${r.spokesDropped} dropped` : ""})` : ""}` +
    `${r.islandsRemoved ? `, ${r.islandsRemoved} island${r.islandsRemoved === 1 ? "" : "s"} removed` : ""}${r.islandsKept ? `, ${r.islandsKept} island${r.islandsKept === 1 ? "" : "s"} kept` : ""}, ${r.ms} ms.`);
  if (drops) text.push(`${drops} teardrop${drops === 1 ? "" : "s"} filled.`);
  text.unshift(...failed.sort((a, b) => a.index - b.index).map(pourFailedText));
  for (const s of skipped) text.push(`Zone ${s.index + 1} not filled: ${s.why}.`);
  if (!reports.length && !skipped.length && !failed.length) text.push("No zones to fill: draw one (Polygon with fill rules, Z) first.");
  return { db: { ...db, cells }, zones: reports, skipped, failed, notes, ms: Date.now() - t0, text: [...text, ...notes].join("\n") };
}
