/**
 * Design rule check over the layout database (D0236 step 3, D0237, D0266): one engine for a PCB and an
 * IC cell. Rules come from `rules.ts` (technology + KiCad project + `.kicad_dru` + knowledge), geometry
 * from `poly.ts`. Findings are plain data with numbers, the rule they broke and where that rule came from,
 * so an agent can read them as well as a person (D0004).
 *
 * Use it from other code:
 *   const rules = resolveRules(db, inputs);
 *   const report = runDrc(db, rules);          // all checks
 *   runDrc(db, rules, { checks: ["clearance"] }) // some
 *   const items = collectDrcItems(db);         // the flattened copper, holes, edges, courtyards, silk
 *
 * PCB checks follow KiCad 9.0.8's providers (pcbnew/drc/), read and reimplemented (D0023), with KiCad's
 * violation type names so findings line up with `kicad-cli pcb drc --format json`:
 * - `clearance`, `shorting_items` (drc_test_provider_copper_clearance.cpp, testSingleLayerItemAgainstItem /
 *   testItemAgainstZone): copper of different nets on one layer closer than the clearance; touching with
 *   two defined nets is a short. Same-net pairs and two unconnected items are skipped. Pads of one
 *   footprint with the same number are skipped. Distance is exact (poly.ts featureDistance).
 * - `track_width` (drc_test_provider_track_width.cpp): track and arc widths against TRACK_WIDTH min/max.
 * - `annular_width` (drc_test_provider_annular_width.cpp, checkAnnularWidth / checkPadAnnularWidth): vias
 *   (diameter − drill) / 2; PTH pads: circle (size − drill) / 2, oval / rect / roundrect min over x and y of
 *   (size − drill) / 2; NPTH skipped.
 * - `drill_out_of_range` (drc_test_provider_hole_size.cpp, checkPadHole / checkViaHole), `via_diameter`.
 * - `hole_clearance`: a hole closer than the hole clearance to copper of another net (copper_clearance.cpp,
 *   HOLE_CLEARANCE_CONSTRAINT; run even at 0, since copper may not cross a hole).
 * - `hole_to_hole` (drc_test_provider_hole_to_hole.cpp, testHoleAgainstHole): round holes, edge to edge;
 *   slots skipped as KiCad does.
 * - `copper_edge_clearance`, `silk_edge_clearance` (drc_test_provider_edge_clearance.cpp, testAgainstEdge):
 *   items except zones against Edge.Cuts centre lines; connector pads skipped.
 * - `courtyards_overlap` (drc_test_provider_courtyard_clearance.cpp, testCourtyardClearances): front
 *   courtyards with front, back with back.
 * - `silk_over_copper`: silkscreen over a pad's mask opening. FITTED: KiCad's emitter (silk to mask) was
 *   not read (its file wasn't at the path tried); here "silk stroke overlaps a pad that has a mask opening".
 * - `unconnected_items` (drc_test_provider_connectivity.cpp, RunOnUnconnectedEdges): a net whose copper is
 *   in more than one connected piece, one finding per missing link (pieces − 1), placed at the closest
 *   pair, as KiCad's ratsnest does.
 * - `length_out_of_range`: a net's routed length over a knowledge rule's maximum (D0093).
 * General checks for any layer (IC rule decks, e.g. GF180's from tech.ts), on the merged region of a layer,
 * by edge pairs with the Euclidean metric as KLayout's `width`, `space`, `enclosing` (D0237 §3: the
 * oracle, never copied): `width`, `spacing`, `enclosure`, `area`.
 *
 * Not checked yet (listed in every report's `notChecked`): text on copper, mask bridges, zone fill
 * settings (thermal spokes, min width: item 7), blind / buried via layer spans, diff pairs, length
 * matching, creepage, and IC rules beyond width / space / enclosure / area.
 *
 * Portable (D0019).
 */
import { flattenArc, instanceXform, type Xform } from "./geometry.ts";
import { expandBlocks } from "./blocks.ts";
import type { Cell, CellPad, Geom, Layout, NmPoint } from "./model.ts";
import { cellByName, topCell } from "./model.ts";
import { area as polysArea, boolean, type Box, boxesTouch, featureBox, featureDistance, type Feature, featurePolys, normalise, type Polys, type Pt, rectRing, segSegDist, signedArea, unionAll, unionOrAll, watchJoins } from "./poly.ts";
import { joinFindings } from "./joins.ts";
import { textCorners } from "./placement.ts";
import { constraint, type ItemContext, KICAD_IGNORED_TYPES, KICAD_WARNING_TYPES, type Resolved, type RuleSet, type Severity, ZHINU_WARNING_TYPES } from "./rules.ts";

/** One thing on the layout the checks look at, in top-cell coordinates. */
export interface DrcItem {
  /** Unique in the run: "pad R1.2", "track 14", "via 3", "zone 0", "shape Metal1 7". */
  id: string;
  /** People's words for it: "R1 pad 2 (/VCC)", "track on F.Cu (GND)". */
  label: string;
  kind: "pad" | "track" | "via" | "zone" | "shape" | "hole" | "edge" | "courtyard" | "silk";
  layer: string;
  net: string | null;
  feature: Feature;
  /** Footprint / instance name it belongs to ("R1"). */
  owner?: string;
  /** The layout object it comes from, by id (a top-cell shape, via or zone; D0483): results key on ids, not net names. */
  obj?: string;
  /** Connectivity node: a via's or a through-hole pad's features on each layer share one. */
  node: string;
  /** Tracks: stroke width; vias: diameter; holes: diameter (or slot width). */
  width?: number;
  /** Vias and pads: their drill. */
  drill?: { w: number; h: number };
  pad?: {
    number: string; kind: CellPad["kind"]; shape: CellPad["shape"]; size: { w: number; h: number }; mask: boolean;
    /** The pad's copper frame (its shape centre at 0, unrotated) to the top cell: zone thermal spokes (pour.ts, D0286). */
    frame?: Xform;
    /** Thermal relief and zone connection settings: the pad's own, then its footprint's (D0272). */
    zoneConnect?: string; thermalGap?: number; thermalWidth?: number; thermalAngle?: number;
    /** Custom pads: zones clear the outline or its convex hull ((options (clearance convexhull))). */
    customClearance?: "outline" | "convexhull";
    /** The pad's property is "castellated" (D0415). */
    castellated?: boolean;
  };
  plated?: boolean;
  /** Tracks: length along the centre line. */
  length?: number;
  /** Vias: not tented on this (outer) layer's side, so the mask is open over it (silk_over_copper). */
  maskOpen?: boolean;
  /** Pads: a local clearance override (pad, else its footprint's), which wins over rules (EvalRules: GetClearanceOverrides). */
  clearanceOverride?: number;
  /** Zones: the zone's own clearance, used as a local clearance (the larger of it and the rule wins). */
  localClearance?: number;
}

/** Fields a later layout format adds (v2, D0271: zone fills per layer, pad details); read when present. */
type Loose = Record<string, unknown> | undefined;
const num = (v: unknown): number | undefined => (typeof v === "number" ? v : undefined);
function zoneFills(z: unknown): { layer: string; polys: Polys }[] {
  const zz = z as { fills?: { layer: string; points: Pt[] }[]; layer?: string; polygons?: Pt[][] };
  if (Array.isArray(zz.fills)) {
    const by = new Map<string, Polys>();
    for (const f of zz.fills) if (f.points?.length >= 3) (by.get(f.layer) ?? by.set(f.layer, []).get(f.layer)!).push(f.points);
    return [...by].map(([layer, polys]) => ({ layer, polys }));
  }
  return zz.layer && zz.polygons?.length ? [{ layer: zz.layer, polys: zz.polygons }] : [];
}

export interface DrcFinding {
  /** Stable while the items stay the same: check + item ids + layer. Waivers refer to it. */
  id: string;
  check: string;
  severity: Exclude<Severity, "ignore">;
  /** One line with the numbers: "Clearance 0.15 mm between R1 pad 2 (/VCC) and track (GND) on F.Cu; needs 0.20 mm (netclass 'Default')". */
  message: string;
  /** Where, in nm (top cell). */
  at: NmPoint;
  /** A box around what's involved, for zooming. */
  box: Box;
  layer?: string;
  items: { id: string; label: string; net?: string | null }[];
  actual?: number;
  required?: number;
  rule?: { id: string; name: string; why: string; source: string; facts?: { uuid: string; text: string }[] };
  /** Set by `applyWaivers`. */
  waived?: DrcWaiver;
}

/** A finding accepted on purpose, with who and why (D0016). */
export interface DrcWaiver {
  finding: string;
  check: string;
  reason: string;
  by: string;
  origin: "human" | "ai";
  at: string;
  /** Agents' waivers are proposals until a person keeps them (D0041); people's are kept. */
  status: "proposed" | "kept";
}

export type DrcCheck =
  | "clearance" | "track_width" | "annular_width" | "drill_out_of_range" | "via_diameter" | "hole_clearance" | "hole_to_hole"
  | "copper_edge_clearance" | "silk_edge_clearance" | "courtyards_overlap" | "silk_over_copper" | "silk_overlap" | "unconnected_items" | "track_dangling" | "via_dangling" | "length_out_of_range"
  | "pad_size" | "same_net_spacing"
  | "acid_trap" | "track_end_off_pad" | "track_pad_overlap" | "copper_sliver"
  | "width" | "spacing" | "enclosure" | "area";

/** Where tracks meet their net's copper (joins.ts, D0312, D0313): PCB and package substrates. */
export const JOIN_CHECKS: DrcCheck[] = ["acid_trap", "track_end_off_pad", "track_pad_overlap", "copper_sliver"];
export const PCB_CHECKS: DrcCheck[] = ["clearance", "track_width", "annular_width", "drill_out_of_range", "via_diameter", "hole_clearance", "hole_to_hole", "copper_edge_clearance", "silk_edge_clearance", "courtyards_overlap", "silk_over_copper", "silk_overlap", "unconnected_items", "track_dangling", "via_dangling", "length_out_of_range", "pad_size", "same_net_spacing", ...JOIN_CHECKS];
export const GENERAL_CHECKS: DrcCheck[] = ["width", "spacing", "enclosure", "area"];

export interface DrcReport {
  technology: string;
  kind: "pcb" | "ic" | "package";
  cell: string;
  findings: DrcFinding[];
  /** Per check: findings not waived. */
  counts: Record<string, number>;
  errors: number;
  warnings: number;
  waived: number;
  checks: DrcCheck[];
  /** What wasn't checked, or not for sure: shapes that couldn't be joined into one outline come first. */
  notChecked: string[];
  /** Items looked at, by kind. */
  items: Record<string, number>;
  ms: number;
  ruleWarnings: string[];
  /**
   * No-connect pins with several pads left floating apart (G47, D0409): not counted as unconnected (KiCad 9 does
   * count them: its connectivity has no case for a no-connect pin), named here so the agent ties or joins them.
   */
  floating?: string[];
}

export interface DrcOptions {
  checks?: DrcCheck[];
  /** KiCad's DRC epsilon (ADVANCED_CFG m_DRCEpsilon, 0.0005 mm; FITTED: value from memory, not read). */
  epsilon?: number;
  /** Stop a check after this many findings (KiCad: 199 per type, 499 for clearance and unconnected, drc_engine.cpp ERROR_LIMIT). */
  limit?: number;
}

const DEFAULT_EPSILON = 500;

// ------------------------------------------------------------------------------------------ flattening

/** A geometry as a feature (paths with round ends as segments; flat / extended ends as polygons). */
export function geomFeature(g: Geom, tol: number): Feature | undefined {
  switch (g.type) {
    case "path": {
      if (g.ends === "round" || g.width === 0) {
        const segs: [Pt, Pt][] = [];
        for (let i = 0; i + 1 < g.points.length; i++) segs.push([g.points[i]!, g.points[i + 1]!]);
        return { segs, r: g.width / 2 };
      }
      return { rings: pathPolys(g.points, g.width, g.ends === "extended"), r: 0 };
    }
    case "arc": {
      const pts = flattenArc(g.start, g.mid, g.end, tol);
      const segs: [Pt, Pt][] = [];
      for (let i = 0; i + 1 < pts.length; i++) segs.push([pts[i]!, pts[i + 1]!]);
      return { segs, r: g.width / 2 };
    }
    case "circle":
      if (g.filled) return { segs: [[g.center, g.center]], r: g.radius + g.width / 2 };
      return { segs: ringSegs(circlePts(g.center, g.radius, tol)), r: g.width / 2 };
    case "polygon":
      if (g.points.length < 3) return undefined;
      if (g.filled) return { rings: [g.points, ...(g.holes ?? [])], r: g.width / 2 };
      return { segs: ringSegs(g.points), r: g.width / 2 };
    case "text":
      return undefined;
  }
}

const circlePts = (c: Pt, r: number, tol: number): Pt[] => {
  const a = { x: c.x + r, y: c.y }, m = { x: c.x - r, y: c.y };
  return [...flattenArc(a, { x: c.x, y: c.y + r }, m, tol), ...flattenArc(m, { x: c.x, y: c.y - r }, a, tol).slice(1, -1)];
};
const ringSegs = (pts: Pt[]): [Pt, Pt][] => pts.map((p, i) => [p, pts[(i + 1) % pts.length]!] as [Pt, Pt]);

/** A GDS-style path with flat or extended ends, as polygons: a rectangle per segment, square joints. */
function pathPolys(points: Pt[], w: number, extended: boolean): Polys {
  const h = w / 2;
  const parts: Polys[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i]!, b = points[i + 1]!;
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (!len) continue;
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const e0 = i > 0 || extended ? h : 0, e1 = i + 2 < points.length || extended ? h : 0;
    const p0 = { x: a.x - ux * e0, y: a.y - uy * e0 }, p1 = { x: b.x + ux * e1, y: b.y + uy * e1 };
    const nx = -uy * h, ny = ux * h;
    const R = Math.round;
    parts.push([[{ x: R(p0.x + nx), y: R(p0.y + ny) }, { x: R(p1.x + nx), y: R(p1.y + ny) }, { x: R(p1.x - nx), y: R(p1.y - ny) }, { x: R(p0.x - nx), y: R(p0.y - ny) }]]);
  }
  return unionOrAll(parts.map(normalise));
}

/** KiCad's default rounded-rectangle corner ratio (PAD default roundrect_rratio 0.25). FITTED: the model keeps no ratio yet. */
const ROUNDRECT_RATIO = 0.25;

/** A pad's copper in its own frame (centre at 0, unrotated), or from its custom outline (cell frame). */
function padFeature(p: CellPad, toCell: Xform): Feature {
  const ratio = num(((p as unknown as Loose)?.details as Loose)?.roundRatio) ?? ROUNDRECT_RATIO;
  const { w, h } = p.size;
  const map = (q: Pt) => toCell(q);
  if (p.shape === "custom" && p.outline?.length) return { rings: [p.outline.map((q) => ({ x: q.x, y: q.y }))], r: 0 };
  if (p.shape === "circle") {
    const c = map({ x: 0, y: 0 });
    return { segs: [[c, c]], r: w / 2 };
  }
  if (p.shape === "oval") {
    const d = Math.abs(w - h) / 2;
    const [a, b] = w >= h ? [{ x: -d, y: 0 }, { x: d, y: 0 }] : [{ x: 0, y: -d }, { x: 0, y: d }];
    return { segs: [[map(a), map(b)]], r: Math.min(w, h) / 2 };
  }
  if (p.shape === "roundrect") {
    const r = Math.round(Math.min(w, h) * ratio);
    // Ratio 0.5: the inner rectangle has no height (or width), which would be no copper at all; it is a
    // stadium (an oval), or a disc on a square pad (D0286: found on multichannel_mixer's J5).
    if (w - 2 * r <= 0 || h - 2 * r <= 0) {
      const d = Math.max(0, w / 2 - r), e = Math.max(0, h / 2 - r);
      return { segs: [[map({ x: -d, y: -e }), map({ x: d, y: e })]], r };
    }
    return { rings: [rectRing(-w / 2 + r, -h / 2 + r, w / 2 - r, h / 2 - r).map(map)], r };
  }
  const delta = ((p as unknown as Loose)?.details as Loose)?.delta as Pt | undefined;
  if (p.shape === "trapezoid" && delta && (delta.x || delta.y)) {
    // PAD::BuildEffectiveShapes (pcbnew/pad.cpp): corners from half the size and half the rect_delta.
    const hx = w / 2, hy = h / 2, tx = delta.x / 2, ty = delta.y / 2;
    return { rings: [[{ x: -hx - ty, y: hy + tx }, { x: hx + ty, y: hy - tx }, { x: hx - ty, y: -hy + tx }, { x: -hx + ty, y: -hy - tx }].map(map)], r: 0 };
  }
  return { rings: [rectRing(-w / 2, -h / 2, w / 2, h / 2).map(map)], r: 0 };
}

/**
 * A custom pad with every primitive (v2 `primitives`, cell frame) and its anchor shape (KiCad: the anchor
 * plus the primitives' union, PAD::addPadPrimitivesToPolygon), as one region in the top frame (D0286: the
 * zone filler and the clearance check both need the whole copper, not the first polygon only).
 */
function customPadFeature(p: CellPad, toCell: Xform, t: Xform, tol: number): Feature {
  const anchor = ((p as unknown as Loose)?.details as Loose)?.anchor === "circle"
    ? featurePolys({ segs: [[toCell({ x: 0, y: 0 }), toCell({ x: 0, y: 0 })]], r: Math.min(p.size.w, p.size.h) / 2 }, tol)
    : normalise([rectRing(-p.size.w / 2, -p.size.h / 2, p.size.w / 2, p.size.h / 2).map(toCell)]);
  const parts: Polys[] = [anchor];
  if (p.outline?.length) parts.push(normalise([p.outline.map((q) => ({ x: q.x, y: q.y }))]));
  for (const g of p.primitives ?? []) {
    const f = geomFeature(g.type === "polygon" ? { ...g, filled: true } : g, tol);
    if (f) parts.push(featurePolys(f, tol));
  }
  return { rings: unionOrAll(parts).map((r) => r.map(t)), r: 0 };
}

/** A drill as a feature: a disc, or a slot (a segment along the longer side). */
function holeFeature(d: { w: number; h: number }, toCell: Xform): Feature {
  if (d.w === d.h) {
    const c = toCell({ x: 0, y: 0 });
    return { segs: [[c, c]], r: d.w / 2 };
  }
  const k = Math.abs(d.w - d.h) / 2;
  const [a, b] = d.w > d.h ? [{ x: -k, y: 0 }, { x: k, y: 0 }] : [{ x: 0, y: -k }, { x: 0, y: k }];
  return { segs: [[toCell(a), toCell(b)]], r: Math.min(d.w, d.h) / 2 };
}

const mapFeature = (f: Feature, t: Xform): Feature => ({
  ...(f.rings ? { rings: f.rings.map((r) => r.map(t)) } : {}),
  ...(f.segs ? { segs: f.segs.map(([a, b]) => [t(a), t(b)] as [Pt, Pt]) } : {}),
  r: f.r,
});

const segLength = (f: Feature) => (f.segs ?? []).reduce((s, [a, b]) => s + Math.hypot(b.x - a.x, b.y - a.y), 0);

/** The flattened items of a layout's top cell (hierarchy and arrays expanded), for the checks and for other tools. */
export function collectDrcItems(dbIn: Layout): DrcItem[] {
  // A block's tracks, vias, pours and parts are the board's here (D0541).
  const db = expandBlocks(dbIn);
  const tech = db.technology;
  const tol = tech.arcTolerance;
  const role = new Map(tech.layers.map((l) => [l.id, l.role]));
  const side = new Map(tech.layers.map((l) => [l.id, l.side]));
  const conductors = tech.layers.filter((l) => l.role === "conductor").map((l) => l.id);
  const items: DrcItem[] = [];
  let n = 0;
  const shapeItem = (layer: string, net: string | null | undefined, purpose: string, g: Geom, owner: string | undefined, t: Xform, labelPrefix: string, obj?: string) => {
    const r = role.get(layer);
    if (!r) return;
    const f0 = geomFeature(g, tol);
    if (!f0) return;
    const f = mapFeature(f0, t);
    const id = `${r === "conductor" ? (purpose === "track" || g.type === "path" || g.type === "arc" ? "track" : "shape") : r} ${++n}`;
    const netWord = net ? ` (${net})` : "";
    const base = { id, layer, net: net ?? null, feature: f, node: id, ...(owner ? { owner } : {}), ...(obj ? { obj } : {}) };
    if (r === "conductor") {
      const kind = id.startsWith("track") ? "track" : "shape";
      items.push({ ...base, kind, label: `${labelPrefix}${kind === "track" ? "track" : g.type} on ${layer}${netWord}`, ...(g.type === "path" || g.type === "arc" ? { width: g.width, length: Math.round(segLength(f)) } : {}) });
    } else if (r === "outline" && layer === "Edge.Cuts") items.push({ ...base, kind: "edge", net: null, feature: { segs: f.segs ?? ringSegs((f.rings ?? []).flat()), r: 0 }, label: `${labelPrefix}board edge` });
    else if (r === "outline") items.push({ ...base, kind: "shape", label: `${labelPrefix}${g.type} on ${layer}` });
    else if (r === "silk") items.push({ ...base, kind: "silk", label: `${labelPrefix}silkscreen on ${layer}`, ...(g.type === "path" || g.type === "arc" ? { width: g.width } : {}) });
    else if (r === "courtyard") items.push({ ...base, kind: "courtyard", label: `${labelPrefix}courtyard` });
    else items.push({ ...base, kind: "shape", label: `${labelPrefix}${g.type} on ${layer}` });
  };

  const top = cellByName(db, db.top);
  if (!top) return items;
  const identity: Xform = (p) => p;
  // Top cell drawings.
  for (const s of top.shapes) shapeItem(s.layer, s.net, s.purpose, s.geom, undefined, identity, "", s.id);
  // Vias.
  (top.vias ?? []).forEach((v, i) => {
    const id = `via ${i + 1}`;
    const f: Feature = { segs: [[v.at, v.at]], r: v.diameter / 2 };
    // Through vias: every copper layer between from and to (2-layer boards: both).
    const i0 = conductors.indexOf(v.from), i1 = conductors.indexOf(v.to);
    const span = i0 >= 0 && i1 >= 0 ? conductors.slice(Math.min(i0, i1), Math.max(i0, i1) + 1) : conductors;
    // Its mask opening on an outer layer it isn't tented on (KiCad 9.0.8 pcb_track.cpp PCB_VIA::IsTented / GetLayerSet: an
    // untented via is on F.Mask / B.Mask), for the silk check (D0408; dry run 2 found a silk line over one).
    const side = (layer: string) => db.technology.layers.find((l) => l.id === layer)?.side;
    for (const layer of span) items.push({ id: `${id}@${layer}`, kind: "via", layer, net: v.net, feature: f, node: id, ...(v.id ? { obj: v.id } : {}), width: v.diameter, drill: { w: v.drill, h: v.drill }, label: `via${v.net ? ` (${v.net})` : ""}`, ...(side(layer) && !(v.tented ?? []).includes(side(layer)!) ? { maskOpen: true } : {}) });
    items.push({ id: `${id} hole`, kind: "hole", layer: "*", net: v.net, feature: { segs: [[v.at, v.at]], r: v.drill / 2 }, node: id, width: v.drill, plated: true, label: `via hole${v.net ? ` (${v.net})` : ""}` });
  });
  // Zones (as filled).
  (top.zones ?? []).forEach((z, i) => {
    const id = `zone ${i + 1}`;
    const local = num((z as unknown as Loose)?.clearance);
    const name = typeof (z as unknown as Loose)?.name === "string" ? ` "${(z as unknown as Loose)!.name as string}"` : "";
    for (const f of zoneFills(z)) {
      items.push({ id: `${id}@${f.layer}`, kind: "zone", layer: f.layer, net: z.net, feature: { rings: f.polys, r: 0 }, node: id, ...(z.id ? { obj: z.id } : {}), label: `zone${name} fill on ${f.layer}${z.net ? ` (${z.net})` : ""}`, ...(local !== undefined ? { localClearance: local } : {}) });
    }
  });

  // Instances, recursively (arrays expanded).
  const visit = (cell: Cell, toTop: Xform, path: string, depth: number) => {
    for (const inst of cell.instances) {
      const child = cellByName(db, inst.cell);
      if (!child || depth > 32) continue;
      const arr = inst.array ?? { cols: 1, rows: 1, col: { x: 0, y: 0 }, row: { x: 0, y: 0 } };
      for (let c = 0; c < arr.cols; c++) {
        for (let r = 0; r < arr.rows; r++) {
          const off = { x: c * arr.col.x + r * arr.row.x, y: c * arr.col.y + r * arr.row.y };
          const local = instanceXform(inst, off);
          const t: Xform = (p) => toTop(local(p));
          const name = path ? `${path}/${inst.name}` : inst.name;
          const nm = arr.cols * arr.rows > 1 ? `${name}[${c},${r}]` : name;
          const owner = nm;
          const pcbSide = inst.pcb?.side;
          for (const s of child.shapes) shapeItem(s.layer, s.net, s.purpose, s.geom, owner, t, `${owner} `);
          for (const s of inst.pcb?.labels ?? []) if (s.geom.type !== "text") shapeItem(s.layer, s.net, s.purpose, s.geom, owner, identity, `${owner} `);
          (child.pads ?? []).forEach((p, pi) => {
            const net = inst.pcb?.nets[pi] ?? null;
            // KiCad's (drill … (offset x y)): the copper is shifted from the hole, in the pad's frame (v2 details.offset).
            const off = ((p as unknown as Loose)?.details as Loose)?.offset as Pt | undefined;
            const toHole = instanceXform({ at: p.at, rotation: p.rotation, mirror: false, mag: 1 });
            const toCell: Xform = off && (off.x || off.y) ? (q) => toHole({ x: q.x + off.x, y: q.y + off.y }) : toHole;
            const padTop: Xform = (q) => t(toCell(q));
            const holeTop: Xform = (q) => t(toHole(q));
            const f = p.shape === "custom" && p.primitives?.length ? customPadFeature(p, toCell, t, tol) : p.shape === "custom" && p.outline?.length ? mapFeature(padFeature(p, toCell), t) : padFeature(p, padTop);
            const node = `pad ${owner}.${p.number || pi + 1}#${pi}`;
            const mask = (p.otherLayers ?? []).some((l) => l.endsWith(".Mask"));
            const det = (p as unknown as Loose)?.details as Loose;
            const zc = (det?.zoneConnect ?? ((child as unknown as Loose)?.fp as Loose)?.zoneConnect) as string | undefined;
            const padInfo = {
              number: p.number, kind: p.kind, shape: p.shape, size: p.size, mask, frame: padTop,
              ...(zc ? { zoneConnect: zc } : {}),
              ...(num(det?.thermalGap) !== undefined ? { thermalGap: num(det?.thermalGap) } : {}),
              ...(num(det?.thermalWidth) !== undefined ? { thermalWidth: num(det?.thermalWidth) } : {}),
              ...(num(det?.thermalAngle) !== undefined ? { thermalAngle: num(det?.thermalAngle) } : {}),
              ...(det?.customClearance === "convexhull" ? { customClearance: "convexhull" as const } : {}),
              ...(det?.property === "castellated" ? { castellated: true } : {}),
            };
            const label = `${owner} pad ${p.number || "(no number)"}${net ? ` (${net})` : ""}`;
            // An NPTH pad no bigger than its hole has no copper (PAD::FlashLayer: nothing to flash).
            const noCopper = p.kind === "npth" && p.drill && p.size.w <= p.drill.w && p.size.h <= p.drill.h;
            const override = num(((p as unknown as Loose)?.details as Loose)?.clearance) ?? num(((child as unknown as Loose)?.fp as Loose)?.clearance);
            if (!noCopper) for (const layer of p.layers) if (role.get(layer) === "conductor") items.push({ id: `${node}@${layer}`, kind: "pad", layer, net, feature: f, node, owner, pad: padInfo, label, ...(p.drill ? { drill: p.drill } : {}), ...(override ? { clearanceOverride: override } : {}) });
            if (p.drill && p.drill.w > 0) {
              items.push({ id: `${node} hole`, kind: "hole", layer: "*", net: p.kind === "npth" ? null : net, feature: holeFeature(p.drill, holeTop), node, owner, width: Math.min(p.drill.w, p.drill.h), drill: p.drill, plated: p.kind === "tht", pad: padInfo, label: `${label} hole` });
            }
            // A pad with no copper layer but a mask opening still matters to silk (rare): skipped.
            void pcbSide;
            void side;
          });
          visit(child, t, name, depth + 1);
        }
      }
    }
  };
  visit(top, identity, "", 0);
  return items;
}

// ------------------------------------------------------------------------------------- spatial pairing

/** Pairs of items whose boxes are within `gap` of each other (uniform grid). */
function nearPairs<T>(a: T[], b: T[] | undefined, box: (t: T) => Box, gap: number, cb: (x: T, y: T) => void) {
  const all = b ? [...a, ...b] : a;
  if (!all.length) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const t of all) {
    const q = box(t);
    x0 = Math.min(x0, q.x0); y0 = Math.min(y0, q.y0); x1 = Math.max(x1, q.x1); y1 = Math.max(y1, q.y1);
  }
  const n = Math.max(1, Math.min(256, Math.round(Math.sqrt(all.length))));
  const cw = Math.max(1, (x1 - x0) / n), ch = Math.max(1, (y1 - y0) / n);
  const grid = new Map<number, number[]>();
  const big: number[] = [];
  const cells = (q: Box) => {
    const i0 = Math.max(0, Math.floor((q.x0 - gap - x0) / cw)), i1 = Math.min(n - 1, Math.floor((q.x1 + gap - x0) / cw));
    const j0 = Math.max(0, Math.floor((q.y0 - gap - y0) / ch)), j1 = Math.min(n - 1, Math.floor((q.y1 + gap - y0) / ch));
    return { i0, i1, j0, j1 };
  };
  const target = b ?? a;
  target.forEach((t, k) => {
    const c = cells(box(t));
    if ((c.i1 - c.i0 + 1) * (c.j1 - c.j0 + 1) > 64) return void big.push(k);
    for (let i = c.i0; i <= c.i1; i++) for (let j = c.j0; j <= c.j1; j++) (grid.get(i * n + j) ?? grid.set(i * n + j, []).get(i * n + j)!).push(k);
  });
  const seen = new Set<number>();
  a.forEach((s, ia) => {
    const q = box(s);
    const c = cells(q);
    seen.clear();
    const consider = (k: number) => {
      if (seen.has(k)) return;
      seen.add(k);
      if (!b && k <= ia) return;
      const t = target[k]!;
      if (boxesTouch(q, box(t), gap)) cb(s, t);
    };
    if ((c.i1 - c.i0 + 1) * (c.j1 - c.j0 + 1) > 64) target.forEach((_, k) => consider(k));
    else {
      for (let i = c.i0; i <= c.i1; i++) for (let j = c.j0; j <= c.j1; j++) for (const k of grid.get(i * n + j) ?? []) consider(k);
      for (const k of big) consider(k);
    }
  });
}

// ----------------------------------------------------------------------------------------------- checks

const ctx = (it: DrcItem): ItemContext => ({
  net: it.net,
  kind: it.kind === "pad" ? "pad" : it.kind === "via" ? "via" : it.kind === "zone" ? "zone" : it.kind === "track" ? "track" : it.kind === "hole" ? "hole" : "shape",
  layer: it.layer === "*" ? undefined : it.layer,
  ...(it.plated !== undefined ? { plated: it.plated } : {}),
  ...(it.kind === "hole" && it.id.startsWith("via") ? { via: true } : {}),
  ...(it.kind === "hole" && it.pad?.castellated ? { castellated: true } : {}),
});

/** Run the checks. Findings sorted by check, then position. */
export function runDrc(dbIn: Layout, rules: RuleSet, opts: DrcOptions = {}): DrcReport {
  const db = expandBlocks(dbIn);
  const t0 = Date.now();
  const eps = opts.epsilon ?? (db.technology.kind === "pcb" ? DEFAULT_EPSILON : 0);
  // Checks that join shapes first say so when the join didn't come out whole (poly.ts, watchJoins): their findings
  // stay, but something may be missing or false there.
  const unsure = new Set<string>();
  const watch = <T>(what: string, work: () => T): T => {
    const r = watchJoins(work);
    if (r.trouble) unsure.add(`${what} (shapes there couldn't be joined into one outline, so a finding may be missing or false)`);
    return r.value;
  };
  const items = watch("for sure: distances to a pad or line made of several shapes", () => collectDrcItems(db));
  const isPcb = db.technology.kind === "pcb";
  const checks = opts.checks ?? (isPcb ? [...PCB_CHECKS, ...GENERAL_CHECKS] : db.technology.kind === "package" ? [...JOIN_CHECKS, ...GENERAL_CHECKS] : GENERAL_CHECKS);
  const on = new Set(checks);
  const findings: DrcFinding[] = [];
  const perCheck = new Map<string, number>();
  const unit = isPcb ? (v: number) => `${+(v / 1e6).toFixed(4)} mm` : (v: number) => `${+(v / 1000).toFixed(4)} µm`;
  const severityOf = (type: string, r?: Resolved): Exclude<Severity, "ignore"> | undefined => {
    const s = rules.severities[type] ?? (r?.rule.explicit ? r.severity : undefined) ?? (KICAD_IGNORED_TYPES.has(type) ? "ignore" : KICAD_WARNING_TYPES.has(type) || ZHINU_WARNING_TYPES.has(type) ? "warning" : "error");
    return s === "ignore" ? undefined : s;
  };
  const add = (f: Omit<DrcFinding, "id" | "severity"> & { severity?: Exclude<Severity, "ignore"> }, resolved?: Resolved) => {
    const sev = f.severity ?? severityOf(f.check, resolved);
    if (!sev) return;
    const c = perCheck.get(f.check) ?? 0;
    const limit = opts.limit ?? (f.check === "clearance" || f.check === "unconnected_items" ? 499 : 199);
    if (c >= limit) return;
    perCheck.set(f.check, c + 1);
    // No spaces, so an agent can quote it as one word.
    const id = `${f.check}:${f.items.map((i) => i.id).sort().join("|")}${f.layer ? `@${f.layer}` : ""}`.replace(/\s+/g, "_");
    const rule = resolved ? { id: resolved.rule.id, name: resolved.rule.name, why: resolved.rule.why, source: resolved.rule.source.text, ...(resolved.rule.facts ? { facts: resolved.rule.facts } : {}) } : f.rule;
    findings.push({ ...f, id, severity: sev, ...(rule ? { rule } : {}) });
  };
  const ref = (it: DrcItem) => ({ id: it.id, label: it.label, net: it.net });
  const mid = (p: Pt, q: Pt): NmPoint => ({ x: Math.round((p.x + q.x) / 2), y: Math.round((p.y + q.y) / 2) });
  const around = (p: Pt, q: Pt, pad: number): Box => ({ x0: Math.min(p.x, q.x) - pad, y0: Math.min(p.y, q.y) - pad, x1: Math.max(p.x, q.x) + pad, y1: Math.max(p.y, q.y) + pad });
  const ruleWords = (r: Resolved) => `${r.rule.name}${r.rule.source.kind === "default" ? ", KiCad default" : ""}`;

  const copper = items.filter((i) => i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || (i.kind === "shape" && isPcbCopper(db, i.layer)));
  const holes = items.filter((i) => i.kind === "hole");
  const edges = items.filter((i) => i.kind === "edge");
  const byLayer = new Map<string, DrcItem[]>();
  for (const c of copper) (byLayer.get(c.layer) ?? byLayer.set(c.layer, []).get(c.layer)!).push(c);
  const box = (i: DrcItem) => featureBox(i.feature);
  const maxClear = Math.max(0, ...rules.rules.filter((r) => r.constraint === "clearance" || r.constraint === "hole_clearance").map((r) => r.min ?? 0), ...copper.map((c) => c.clearanceOverride ?? c.localClearance ?? 0));
  const boardMin = rules.rules.find((r) => r.id === "setup:min_clearance")?.min ?? 0;
  /**
   * EvalRules' CLEARANCE block (drc_engine.cpp): a pad's own override wins outright (floored at the
   * board minimum); else the rule's value, raised to a zone's own clearance if that is larger.
   */
  const clearanceFor = (a: DrcItem, b: DrcItem): Resolved | undefined => {
    const r = constraint(rules, "clearance", ctx(a), ctx(b));
    const over = Math.max(a.clearanceOverride ?? -1, b.clearanceOverride ?? -1);
    const src = a.clearanceOverride !== undefined && a.clearanceOverride >= (b.clearanceOverride ?? -1) ? a : b;
    if (over >= 0) {
      const rule = { id: `local:${src.owner ?? src.id}`, name: `${src.owner ?? src.label} local clearance`, constraint: "clearance" as const, min: Math.max(over, boardMin), severity: "error" as const, explicit: true, why: "The footprint's or pad's own clearance, which overrides net class and custom rules in KiCad", source: { kind: "kicad_pro" as const, ref: src.owner ?? "", text: `${src.owner ?? src.label}: (clearance ${over / 1e6}) in the board file` } };
      return { min: rule.min, rule, overridden: r ? [r.rule, ...r.overridden] : [], severity: "error" };
    }
    const local = Math.max(a.localClearance ?? -1, b.localClearance ?? -1);
    if (local > (r?.min ?? 0)) {
      const z = (a.localClearance ?? -1) >= (b.localClearance ?? -1) ? a : b;
      const rule = { id: `zone:${z.node}`, name: `${z.label} clearance`, constraint: "clearance" as const, min: local, severity: "error" as const, explicit: true, why: "The zone's own clearance setting (larger than the rule's)", source: { kind: "kicad_pro" as const, ref: z.node, text: `${z.label}: zone clearance ${local / 1e6} mm in the board file` } };
      return { min: local, rule, overridden: r ? [r.rule, ...r.overridden] : [], severity: "error" };
    }
    return r;
  };

  // Connectivity (union-find over nodes), filled while checking clearance.
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    let r = x;
    while (parent.has(r) && parent.get(r) !== r) r = parent.get(r)!;
    let y = x;
    while (parent.has(y) && parent.get(y) !== r) {
      const nx = parent.get(y)!;
      parent.set(y, r);
      y = nx;
    }
    return r;
  };
  const unite = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  // Dangling ends (drc_test_provider_connectivity.cpp, TestTrackEndpointDangling): which track ends and
  // which via layers touch other copper of the same net.
  const endsTouched = new Map<string, [boolean, boolean]>();
  const viaLayers = new Map<string, Set<string>>();
  const ends = (t: DrcItem): [Pt, Pt] | undefined => {
    const sg = t.feature.segs;
    return sg?.length ? [sg[0]![0], sg[sg.length - 1]![1]] : undefined;
  };
  const noteTouch = (a: DrcItem, b: DrcItem) => {
    if (a.kind === "track") {
      const e = ends(a);
      if (e) {
        const st = endsTouched.get(a.id) ?? [false, false];
        e.forEach((p, k) => {
          if (!st[k] && featureDistance({ segs: [[p, p]], r: a.feature.r }, b.feature, 0).d <= 0) st[k] = true;
        });
        endsTouched.set(a.id, st);
      }
    }
    if (a.kind === "via") (viaLayers.get(a.node) ?? viaLayers.set(a.node, new Set()).get(a.node)!).add(a.layer);
  };
  const wantDangling = on.has("track_dangling") || on.has("via_dangling");
  if (isPcb && (on.has("clearance") || on.has("unconnected_items") || wantDangling)) {
    for (const [layer, list] of byLayer) {
      nearPairs(list, undefined, box, maxClear + eps, (a, b) => {
        if (a.node === b.node) return;
        const samePad = !!(a.owner && a.owner === b.owner && a.pad && b.pad && a.pad.number && a.pad.number === b.pad.number);
        const sameNet = a.net === b.net || samePad;
        if (sameNet && !on.has("unconnected_items") && !wantDangling) return;
        const r = sameNet || (!a.net && !b.net) ? undefined : clearanceFor(a, b);
        const limit = Math.max(r?.min ?? 0, 0) + eps;
        const d = featureDistance(a.feature, b.feature, limit);
        if (d.d <= 0) {
          unite(a.node, b.node);
          if (sameNet && wantDangling) {
            noteTouch(a, b);
            noteTouch(b, a);
          }
        }
        // A copper drawing touching a pad or another drawing with no nets: KiCad reports a short
        // (testGraphicClearances; FITTED: seen on the microwave demo, the function wasn't read).
        if (!a.net && !b.net && !samePad && d.d <= 0 && on.has("clearance") && (a.kind === "shape" || b.kind === "shape") && a.kind !== "zone" && b.kind !== "zone") {
          add({ check: "shorting_items", message: `Short: ${a.label} touches ${b.label} on ${layer} (no nets)`, at: mid(d.p, d.q), box: around(d.p, d.q, 200_000), layer, items: [ref(a), ref(b)], actual: 0, rule: { id: "copper-graphics", name: "copper drawings don't touch pads", why: "Copper drawn in a footprint that touches its pads joins them (KiCad shorting_items)", source: "KiCad DRC (FITTED)" } });
          return;
        }
        if (sameNet || (!a.net && !b.net) || !on.has("clearance")) return;
        const min = r?.min ?? 0;
        if (d.d <= 0 && a.net && b.net && a.kind !== "zone" && b.kind !== "zone") {
          add({ check: "shorting_items", message: `Short: ${a.label} touches ${b.label} on ${layer}`, at: mid(d.p, d.q), box: around(d.p, d.q, 200_000), layer, items: [ref(a), ref(b)], actual: Math.max(0, d.d) }, r);
        } else if (d.d < min - eps - (a.kind === "zone" || b.kind === "zone" ? rules.maxError : 0)) {
          // Zone fills follow arcs with chords up to max_error inside the clearance (ZONE_FILLER), so a
          // fill may sit up to max_error closer than the clearance without KiCad calling it (FITTED).
          add({ check: "clearance", message: `Clearance ${unit(Math.max(0, d.d))} between ${a.label} and ${b.label} on ${layer}; needs ${unit(min)} (${r ? ruleWords(r) : "rule"})`, at: mid(d.p, d.q), box: around(d.p, d.q, min), layer, items: [ref(a), ref(b)], actual: Math.max(0, d.d), required: min }, r);
        }
      });
    }
  }

  if (isPcb && on.has("track_width")) {
    for (const t of copper) {
      if (t.kind !== "track" || t.width === undefined) continue;
      const r = constraint(rules, "track_width", ctx(t));
      if (!r) continue;
      if ((r.min !== undefined && t.width < r.min - eps) || (r.max !== undefined && t.width > r.max + eps)) {
        const b = featureBox(t.feature);
        add({ check: "track_width", message: `Track width ${unit(t.width)} on ${t.label}; ${r.min !== undefined && t.width < r.min ? `needs at least ${unit(r.min)}` : `at most ${unit(r.max!)}`} (${ruleWords(r)})`, at: center(b), box: b, layer: t.layer, items: [ref(t)], actual: t.width, required: r.min ?? r.max }, r);
      }
    }
  }

  if (isPcb && (on.has("annular_width") || on.has("drill_out_of_range") || on.has("via_diameter"))) {
    const seenNode = new Set<string>();
    for (const h of holes) {
      if (seenNode.has(h.node)) continue;
      seenNode.add(h.node);
      const b = featureBox(h.feature);
      const via = h.id.startsWith("via");
      const copperOf = items.find((i) => i.node === h.node && i.kind !== "hole");
      if (on.has("drill_out_of_range")) {
        const r = constraint(rules, "hole_size", ctx(h));
        const size = h.drill ? Math.min(h.drill.w, h.drill.h) : h.width ?? 0;
        const big = h.drill ? Math.max(h.drill.w, h.drill.h) : size;
        if (r && ((r.min !== undefined && size < r.min - eps) || (r.max !== undefined && big > r.max + eps))) add({ check: "drill_out_of_range", message: `Hole ${unit(size)} on ${h.label}; ${r.min !== undefined && size < r.min ? `needs at least ${unit(r.min)}` : `at most ${unit(r.max!)}`} (${ruleWords(r)})`, at: center(b), box: b, items: [ref(h)], actual: size, required: r.min ?? r.max }, r);
      }
      // A slot's width (D0408, a fab's minimum: JLC's plated slot 0.5 mm): its smaller drill size. Reported as
      // drill_out_of_range, as KiCad's hole_size rule on a slot would (checkPadHole: the smaller of x and y).
      if (on.has("drill_out_of_range") && h.drill && h.drill.w !== h.drill.h) {
        const r = constraint(rules, "slot_width", ctx(h));
        const w = Math.min(h.drill.w, h.drill.h);
        if (r?.min !== undefined && w < r.min - eps) add({ check: "drill_out_of_range", message: `Slot ${unit(w)} wide on ${h.label}; needs at least ${unit(r.min)} (${ruleWords(r)})`, at: center(b), box: b, items: [ref(h)], actual: w, required: r.min }, r);
      }
      if (via && copperOf?.width !== undefined) {
        const dia = copperOf.width, drill = h.width ?? 0;
        if (on.has("via_diameter")) {
          const r = constraint(rules, "via_diameter", ctx(copperOf));
          if (r?.min !== undefined && dia < r.min - eps) add({ check: "via_diameter", message: `Via diameter ${unit(dia)}; needs at least ${unit(r.min)} (${ruleWords(r)})`, at: center(b), box: b, items: [ref(copperOf)], actual: dia, required: r.min }, r);
        }
        if (on.has("annular_width")) {
          const ring = Math.trunc((dia - drill) / 2);
          const r = constraint(rules, "annular_width", ctx(copperOf));
          if (r?.min !== undefined && ring < r.min - eps) add({ check: "annular_width", message: `Via annular ring ${unit(ring)} (diameter ${unit(dia)}, drill ${unit(drill)}); needs ${unit(r.min)} (${ruleWords(r)})`, at: center(b), box: b, items: [ref(copperOf)], actual: ring, required: r.min }, r);
        }
      } else if (!via && on.has("annular_width") && h.plated && h.pad && copperOf && h.drill) {
        // checkPadAnnularWidth, zero offset: circle (size − drill) / 2; otherwise min over x, y.
        const { w, h: hh } = h.pad.size, d = h.drill;
        const ring = h.pad.shape === "circle" ? Math.trunc((w - d.w) / 2) : Math.trunc(Math.min(w - d.w, hh - d.h) / 2);
        const r = constraint(rules, "annular_width", ctx(copperOf));
        if (h.pad.shape !== "custom" && r?.min !== undefined && ring < r.min - eps) add({ check: "annular_width", message: `Annular ring ${unit(ring)} on ${copperOf.label}; needs ${unit(r.min)} (${ruleWords(r)})`, at: center(b), box: b, items: [ref(copperOf)], actual: ring, required: r.min }, r);
      }
    }
  }

  if (isPcb && on.has("hole_clearance")) {
    nearPairs(holes, copper.filter((c) => c.kind !== "zone" || true), box, maxClear + eps, (h, c) => {
      if (h.node === c.node || (h.net && h.net === c.net)) return;
      const r = constraint(rules, "hole_clearance", ctx(h), ctx(c));
      const min = r?.min ?? 0;
      const d = featureDistance(h.feature, c.feature, min + eps);
      if (d.d < min - eps || (d.d < 0 && min === 0)) add({ check: "hole_clearance", message: `Hole clearance ${unit(Math.max(0, d.d))} between ${h.label} and ${c.label} on ${c.layer}; needs ${unit(min)}${r ? ` (${ruleWords(r)})` : ""}`, at: mid(d.p, d.q), box: around(d.p, d.q, min), layer: c.layer, items: [ref(h), ref(c)], actual: Math.max(0, d.d), required: min }, r);
    });
  }

  if (isPcb && on.has("hole_to_hole")) {
    const round = holes.filter((h) => !h.drill || h.drill.w === h.drill.h);
    const minAll = Math.max(0, ...rules.rules.filter((r) => r.constraint === "hole_to_hole").map((r) => r.min ?? 0));
    nearPairs(round, undefined, box, minAll + eps, (a, b) => {
      if (a.node === b.node) return;
      const r = constraint(rules, "hole_to_hole", ctx(a), ctx(b));
      if (r?.min === undefined) return;
      const d = featureDistance(a.feature, b.feature, r.min + eps);
      if (d.d < r.min - eps) add({ check: "hole_to_hole", message: `Holes ${unit(Math.max(0, d.d))} apart (edge to edge): ${a.label} and ${b.label}; needs ${unit(r.min)} (${ruleWords(r)})`, at: mid(d.p, d.q), box: around(d.p, d.q, r.min), items: [ref(a), ref(b)], actual: Math.max(0, d.d), required: r.min }, r);
    });
  }

  // Routed slots are edges too: KiCad 9.0.8 drc_test_provider_edge_clearance.cpp (Run) puts NPTH pads whose drill
  // isn't round into the edge tree ("edge-clearances are for milling tolerances"); JLC's copper to routed slot
  // 0.2 mm (D0408) is then the copper-to-edge rule. Reimplemented, not copied.
  const slotEdges = isPcb ? holes.filter((h) => h.plated === false && h.drill && h.drill.w !== h.drill.h).map((h) => ({ ...h, kind: "edge" as const, id: `slot ${h.id}`, label: `slot ${h.label}` })) : [];
  if (isPcb && (on.has("copper_edge_clearance") || on.has("silk_edge_clearance")) && edges.length + slotEdges.length) {
    const allEdges = [...edges, ...slotEdges];
    const targets = [
      ...(on.has("copper_edge_clearance") ? copper.filter((c) => c.kind !== "zone" && c.pad?.kind !== "connector") : []),
      ...(on.has("silk_edge_clearance") ? items.filter((i) => i.kind === "silk") : []),
    ];
    const minEdge = Math.max(0, ...rules.rules.filter((r) => r.constraint === "edge_clearance" || r.constraint === "silk_clearance").map((r) => r.min ?? 0));
    const reported = new Set<string>();
    nearPairs(targets, allEdges, box, minEdge + eps, (c, e) => {
      const silk = c.kind === "silk";
      if (e.id.startsWith("slot ") && c.node === e.node) return;
      const check = silk ? "silk_edge_clearance" : "copper_edge_clearance";
      if (reported.has(`${check}:${c.node}`)) return;
      const r = constraint(rules, silk ? "silk_clearance" : "edge_clearance", ctx(c));
      if (r?.min === undefined || r.min < 0) return;
      const d = featureDistance(c.feature, e.feature, r.min + eps);
      if (d.d < r.min - eps || (silk && d.d < 0)) {
        reported.add(`${check}:${c.node}`);
        add({ check, message: d.d < 0 ? `${silk ? "Silkscreen" : "Copper"} crosses the board edge: ${c.label} (${ruleWords(r)})` : `${silk ? "Silkscreen" : "Copper"} ${unit(Math.max(0, d.d))} from the board edge: ${c.label}; needs ${unit(r.min)} (${ruleWords(r)})`, at: mid(d.p, d.q), box: around(d.p, d.q, Math.max(r.min, 200_000)), layer: c.layer, items: [ref(c), ref(e)], actual: Math.max(0, d.d), required: r.min }, r);
      }
    });
  }

  if (isPcb && on.has("courtyards_overlap")) {
    const regions = courtyards(items, db, watch);
    for (const s of ["top", "bottom"] as const) {
      const list = regions.filter((r) => r.side === s);
      nearPairs(list, undefined, (r) => r.box, 0, (a, b) => {
        if (a.owner === b.owner) return;
        const overlap = watch(`for sure: courtyards of ${a.owner} and ${b.owner}`, () => boolean("intersection", a.polys, b.polys));
        const ar = polysArea(overlap);
        if (ar <= 0) return;
        const bb = bboxOf(overlap);
        add({ check: "courtyards_overlap", message: `Courtyards of ${a.owner} and ${b.owner} overlap (${isPcb ? `${+(ar / 1e12).toFixed(4)} mm²` : `${ar} nm²`}) on the ${s}`, at: center(bb), box: bb, layer: s === "top" ? "F.CrtYd" : "B.CrtYd", items: [{ id: `courtyard ${a.owner}`, label: `${a.owner} courtyard` }, { id: `courtyard ${b.owner}`, label: `${b.owner} courtyard` }], actual: ar, rule: { id: "courtyard", name: "courtyards may not overlap", why: "Parts' keep-clear outlines on the same side must not overlap (KiCad courtyards_overlap)", source: "KiCad DRC (drc_test_provider_courtyard_clearance.cpp)" } });
      });
    }
  }

  // Silkscreen texts (D0326): the board's and every footprint's (reference, value…), as their outline box
  // (placement.ts textCorners: FITTED metrics; KiCad tests the glyphs' strokes, so a near miss can differ).
  const silkTexts: DrcItem[] = [];
  if (isPcb && (on.has("silk_over_copper") || on.has("silk_overlap"))) {
    const isSilk = (l: string) => db.technology.layers.find((x) => x.id === l)?.role === "silk";
    const textItem = (layer: string, g: Geom, owner: string | undefined, k: number) => {
      if (g.type !== "text" || !g.text.trim() || !isSilk(layer)) return;
      const id = `silk text ${owner ?? "board"} ${k}`;
      // The glyphs' core: the outline box inset by 0.15 × size on every side (FITTED: kicad-cli 9.0.8 reports no
      // overlap where only the full box touches a pad or a text, e.g. kit-dev-coldfire's U201 by C202).
      const core = textCorners({ ...g, thickness: -Math.round(g.size * 0.15) });
      silkTexts.push({ id, kind: "silk", layer, net: null, feature: { rings: [core], r: 0 }, node: id, ...(owner ? { owner } : {}), label: `${owner ? `${owner} ` : ""}text "${g.text}" on ${layer}` });
    };
    topCell(db).shapes.forEach((s, k) => textItem(s.layer, s.geom, undefined, k));
    for (const i of topCell(db).instances) (i.pcb?.labels ?? []).forEach((s, k) => textItem(s.layer, s.geom, i.name, k));
  }

  if (isPcb && on.has("silk_overlap")) {
    // KiCad 9.0.8 drc/drc_test_provider_silk_clearance.cpp (DRCE_OVERLAPPING_SILK, "silk_overlap"): silkscreen
    // against silkscreen on the same layer at the silk clearance (SILK_CLEARANCE_CONSTRAINT, board default 0:
    // overlapping), skipping two drawings of one footprint (its own outline's segments).
    // Reimplemented, not copied. One finding per pair.
    const all = [...items.filter((i) => i.kind === "silk"), ...silkTexts];
    const isText = (i: DrcItem) => i.id.startsWith("silk text ");
    nearPairs(all, undefined, box, 0, (a, b) => {
      if (a.layer !== b.layer || a.node === b.node) return;
      // One footprint's own items: two drawings never (KiCad skips them), a text and a drawing neither
      // (FITTED: kicad-cli 9.0.8 reports none on ecc83-pp, test_pads_inside_pads, video, where our text boxes
      // touch their own outlines; KiCad tests glyph strokes). Two texts of one footprint still count.
      if (a.owner && a.owner === b.owner && !(isText(a) && isText(b))) return;
      const r = constraint(rules, "silk_clearance", ctx(a));
      const min = Math.max(0, r?.min ?? 0);
      const d = featureDistance(a.feature, b.feature, min + eps);
      // Texts are outlines (no stroke): overlapping ones measure 0, not below.
      if (min > 0 ? d.d < min - eps : isText(a) || isText(b) ? d.d <= 0 : d.d < -eps) {
        add({ check: "silk_overlap", message: `Silkscreen overlap: ${a.label} and ${b.label}${min > 0 ? ` (clearance ${unit(Math.max(0, d.d))}; needs ${unit(min)})` : ""}`, at: mid(d.p, d.q), box: around(d.p, d.q, 300_000), layer: a.layer, items: [ref(a), ref(b)], ...(min > 0 ? { actual: Math.max(0, d.d), required: min } : {}), rule: { id: "silk-overlap", name: "silkscreen items apart", why: "Overlapping silkscreen prints as one blot: texts can't be read (KiCad silk_overlap)", source: "KiCad DRC (drc_test_provider_silk_clearance.cpp)" } }, r);
      }
    });
  }

  // Silk drawings and texts (kicad-cli 9.0.8 reports both: a reference over a pad is "Reference field of U3",
  // fixtures/board-text/silk45.kicad_pcb). Texts are outlines, so an overlap measures 0, not below.
  if (isPcb && on.has("silk_over_copper")) {
    const sideOf = (l: string) => db.technology.layers.find((x) => x.id === l)?.side;
    const silk = [...items.filter((i) => i.kind === "silk"), ...silkTexts];
    const pads = copper.filter((c) => ((c.kind === "pad" && c.pad?.mask) || (c.kind === "via" && c.maskOpen)) && sideOf(c.layer));
    const reported = new Set<string>();
    // KiCad 9.0.8 drc_test_provider_solder_mask.cpp (testSilkToMaskClearance): silk against the mask openings at
    // SILK_CLEARANCE_CONSTRAINT evaluated on the mask layer (F.Mask for F.SilkS), reported as silk_over_copper.
    // A fab's pad-to-silkscreen minimum (JLC 0.15 mm, D0408) is that rule on *.Mask. The opening is the pad here
    // (KiCad 9's default mask margin is 0; FITTED: a pad's own margin isn't added yet).
    const maskOf = (l: string) => (sideOf(l) === "bottom" ? "B.Mask" : "F.Mask");
    const silkMin = Math.max(0, ...rules.rules.filter((r) => r.constraint === "silk_clearance").map((r) => r.min ?? 0));
    nearPairs(silk, pads, box, silkMin + eps, (s, p) => {
      if (sideOf(s.layer) !== sideOf(p.layer) || reported.has(`${s.id}|${p.node}`)) return;
      const r = constraint(rules, "silk_clearance", { ...ctx(s), layer: maskOf(s.layer) });
      const min = Math.max(0, r?.min ?? 0);
      const d = featureDistance(s.feature, p.feature, min + eps);
      if (d.d < -eps || (s.id.startsWith("silk text ") && d.d <= 0) || (min > 0 && d.d < min - eps)) {
        reported.add(`${s.id}|${p.node}`);
        const near = d.d >= 0 && min > 0;
        add({ check: "silk_over_copper", message: near ? `Silkscreen ${unit(Math.max(0, d.d))} from ${p.label}'s solder mask opening (${s.label}); needs ${unit(min)} (${r ? ruleWords(r) : "rule"})` : `Silkscreen over ${p.label}'s solder mask opening (${s.label})`, at: mid(d.p, d.q), box: around(d.p, d.q, 300_000), layer: s.layer, items: [ref(s), ref(p)], ...(min > 0 ? { actual: Math.max(0, d.d), required: min } : {}), rule: { id: "silk-over-pad", name: "silk clear of exposed copper", why: "Silkscreen printed over (or too near) a pad's mask opening is clipped at the fab and can stop solder wetting (KiCad silk_over_copper)", source: "KiCad DRC (drc_test_provider_solder_mask.cpp testSilkToMaskClearance)" } }, r);
      }
    });
  }

  // Same-net track spacing (D0414, a fab's minimum: JLC 0.25 mm): two tracks of one net on one layer that don't touch
  // but come closer than the rule (a tight U-turn, a coil, a slot between two runs): the sliver between them can fill
  // in at the etch. KiCad skips same-net pairs in its clearance check, so this is Zhinü's own check (kept out of
  // .kicad_dru). Tracks that touch or overlap (a trace's own bends) are the same copper and not counted.
  if (isPcb && on.has("same_net_spacing")) {
    const minAll = Math.max(0, ...rules.rules.filter((r) => r.constraint === "same_net_spacing").map((r) => r.min ?? 0));
    if (minAll > 0) {
      const tracks = copper.filter((c) => c.kind === "track" && c.net);
      // The net's copper on a layer, to tell a real slot from a gap that other copper of the net fills (a 45° corner's
      // short middle segment fills the gap between the runs either side of it: one piece of copper, no sliver).
      // Review b22-review-zhinu: without this every short chamfer was a finding.
      const netCopper = new Map<string, DrcItem[]>();
      for (const c of copper) if (c.net && (c.kind === "track" || c.kind === "pad" || c.kind === "via" || c.kind === "zone")) for (const k of [`${c.net}|${c.layer}`]) netCopper.set(k, [...(netCopper.get(k) ?? []), c]);
      const filled = (net: string, layer: string, m: Pt, skip: DrcItem[]) => {
        const pt: Feature = { segs: [[m, m]], r: 0 };
        return [...(netCopper.get(`${net}|${layer}`) ?? []), ...(netCopper.get(`${net}|*`) ?? [])].some((c) => !skip.includes(c) && featureDistance(pt, c.feature, 1).d <= 0);
      };
      // The narrowest gap between a and b that no other copper of the net fills: sampled along a's centre line.
      const slot = (a: DrcItem, b: DrcItem, min: number): { d: number; p: Pt; q: Pt } | undefined => {
        let best: { d: number; p: Pt; q: Pt } | undefined;
        const step = Math.max(min / 4, 10_000);
        for (const [s0, s1] of a.feature.segs ?? []) {
          const len = Math.hypot(s1.x - s0.x, s1.y - s0.y);
          const n = Math.min(200, Math.max(1, Math.ceil(len / step)));
          for (let k = 0; k <= n; k++) {
            const at = { x: s0.x + ((s1.x - s0.x) * k) / n, y: s0.y + ((s1.y - s0.y) * k) / n };
            const d = featureDistance({ segs: [[at, at]], r: a.feature.r }, b.feature, min + eps);
            if (!(d.d > eps && d.d < min - eps) || (best && d.d >= best.d)) continue;
            if (filled(a.net!, a.layer, mid(d.p, d.q), [a, b])) continue;
            best = d;
          }
        }
        return best;
      };
      nearPairs(tracks, undefined, box, minAll + eps, (a, b) => {
        if (a.net !== b.net || a.layer !== b.layer) return;
        const r = constraint(rules, "same_net_spacing", ctx(a), ctx(b));
        if (r?.min === undefined) return;
        const whole = featureDistance(a.feature, b.feature, r.min + eps);
        if (!(whole.d > eps && whole.d < r.min - eps)) return;
        const d = slot(a, b, r.min) ?? slot(b, a, r.min);
        if (d) add({ check: "same_net_spacing", message: `Two tracks of ${a.net} are ${unit(d.d)} apart on ${a.layer}; the fab needs ${unit(r.min)} between tracks of the same net (${ruleWords(r)})`, at: mid(d.p, d.q), box: around(d.p, d.q, r.min), layer: a.layer, items: [ref(a), ref(b)], actual: d.d, required: r.min }, r);
      });
    }
  }

  // Smallest SMD pad (D0408, a fab's minimum: JLC 0.25 × 0.25 mm): a pad without a hole whose copper is
  // narrower than the rule either way. KiCad has no such constraint (Zhinü's own check, kept out of .kicad_dru).
  if (isPcb && on.has("pad_size")) {
    const seen = new Set<string>();
    for (const p of copper) {
      if (p.kind !== "pad" || !p.pad || p.pad.kind !== "smd" || seen.has(p.node)) continue;
      seen.add(p.node);
      const r = constraint(rules, "pad_size", ctx(p));
      if (r?.min === undefined) continue;
      const small = Math.min(p.pad.size.w, p.pad.size.h);
      if (small < r.min - eps) {
        const b = featureBox(p.feature);
        add({ check: "pad_size", message: `${p.label} is ${unit(p.pad.size.w)} × ${unit(p.pad.size.h)}; the smallest pad is ${unit(r.min)} each way (${ruleWords(r)})`, at: center(b), box: b, layer: p.layer, items: [ref(p)], actual: small, required: r.min }, r);
      }
    }
  }

  const floating: string[] = [];
  if (isPcb && on.has("unconnected_items")) {
    // Pieces of each net (nodes joined by touching copper; zones included as filled).
    const byNet = new Map<string, Map<string, DrcItem[]>>();
    for (const c of copper) {
      if (!c.net) continue;
      const root = find(c.node);
      const m = byNet.get(c.net) ?? byNet.set(c.net, new Map()).get(c.net)!;
      (m.get(root) ?? m.set(root, []).get(root)!).push(c);
    }
    for (const [net, pieces] of byNet) {
      if (pieces.size < 2) continue;
      // G47 (dry run 2, D0409): a no-connect pin's own pads (KiCad names the net "unconnected-(J1-SHIELD-PadS1)"),
      // nothing else on the net: they're meant to float, so not counted; named in the report instead.
      const all = [...pieces.values()].flat();
      const pad0 = all[0]!;
      if (net.startsWith("unconnected-(") && all.every((c) => c.kind === "pad" && c.owner === pad0.owner && c.pad?.number === pad0.pad?.number)) {
        floating.push(`${pad0.owner} pin ${pad0.pad?.number} (${new Set(all.map((c) => c.node)).size} pads, no-connect): its pads float apart; not counted as unconnected (KiCad counts them). A shield is usually tied to GND or its pads joined: do one and say why.`);
        continue;
      }
      const list = [...pieces.values()];
      // Prim's: join the pieces by their closest pairs (KiCad's ratsnest is a minimum spanning tree).
      const joined = [list[0]!];
      const rest = list.slice(1);
      while (rest.length) {
        let best = { d: Infinity, i: 0, a: list[0]![0]!, b: list[0]![0]!, p: { x: 0, y: 0 } as Pt, q: { x: 0, y: 0 } as Pt };
        rest.forEach((piece, i) => {
          for (const a of piece) for (const g of joined) for (const b of g) {
            const lb = boxGap(box(a), box(b));
            if (lb >= best.d) continue;
            const d = featureDistance(a.feature, b.feature, best.d);
            if (d.d < best.d) best = { d: d.d, i, a, b, p: d.p, q: d.q };
          }
        });
        const piece = rest.splice(best.i, 1)[0]!;
        joined.push(piece);
        add({ check: "unconnected_items", message: `${net} is not connected: ${best.a.label} to ${best.b.label}, ${unit(Math.max(0, best.d))} apart`, at: mid(best.p, best.q), box: around(best.p, best.q, 500_000), items: [ref(best.a), ref(best.b)], actual: Math.max(0, best.d), rule: { id: "connectivity", name: "every net in one piece", why: "All copper of a net must be joined (KiCad unconnected_items)", source: "the layout's nets" } });
      }
    }
  }

  if (isPcb && on.has("track_dangling")) {
    for (const t of copper) {
      if (t.kind !== "track") continue;
      const e = ends(t);
      if (!e) continue;
      const st = endsTouched.get(t.id) ?? [false, false];
      st.forEach((ok, k) => {
        if (ok) return;
        const p = e[k]!;
        add({ check: "track_dangling", message: `Track end not connected: ${t.label}`, at: { x: Math.round(p.x), y: Math.round(p.y) }, box: around(p, p, 300_000), layer: t.layer, items: [{ ...ref(t), id: `${t.id}:${k ? "end" : "start"}` }], rule: { id: "connectivity", name: "track ends connect", why: "A track end touching nothing is a stub (KiCad track_dangling)", source: "the layout's nets" } });
      });
    }
  }
  if (isPcb && on.has("via_dangling")) {
    const seen = new Set<string>();
    for (const v of copper) {
      if (v.kind !== "via" || seen.has(v.node)) continue;
      seen.add(v.node);
      const n = viaLayers.get(v.node)?.size ?? 0;
      if (n >= 2) continue;
      const b = featureBox(v.feature);
      add({ check: "via_dangling", message: `Via ${n ? "connected on only one layer" : "not connected"}${v.net ? ` (${v.net})` : ""}`, at: center(b), box: { x0: b.x0 - 300_000, y0: b.y0 - 300_000, x1: b.x1 + 300_000, y1: b.y1 + 300_000 }, items: [{ ...ref(v), id: v.node }], rule: { id: "connectivity", name: "vias join two layers", why: "A via that joins fewer than two layers does nothing (KiCad via_dangling)", source: "the layout's nets" } });
    }
  }

  if (isPcb && on.has("length_out_of_range")) {
    const lengths = new Map<string, number>();
    for (const t of copper) if (t.kind === "track" && t.net && t.length) lengths.set(t.net, (lengths.get(t.net) ?? 0) + t.length);
    for (const r of rules.rules.filter((x) => x.constraint === "length" && x.max !== undefined && x.nets)) {
      for (const net of r.nets!) {
        const len = lengths.get(net);
        if (len === undefined || len <= r.max!) continue;
        const tracks = copper.filter((c) => c.kind === "track" && c.net === net);
        const bb = bboxOf(tracks.flatMap((t) => [rectRing(featureBox(t.feature).x0, featureBox(t.feature).y0, featureBox(t.feature).x1, featureBox(t.feature).y1)]));
        const res: Resolved = { max: r.max!, rule: r, overridden: [], severity: r.severity };
        add({ check: "length_out_of_range", message: `${net} is ${unit(len)} long; at most ${unit(r.max!)} (${r.name})`, at: center(bb), box: bb, items: tracks.slice(0, 5).map(ref), actual: len, required: r.max! }, res);
      }
    }
  }

  // Where tracks meet their net's copper (joins.ts): PCB and package substrates.
  const joinOn = { acid: on.has("acid_trap"), ends: on.has("track_end_off_pad") || on.has("track_pad_overlap"), sliver: on.has("copper_sliver") };
  if (db.technology.kind !== "ic" && (joinOn.acid || joinOn.ends || joinOn.sliver)) {
    const r = (k: "acid_trap" | "acid_trap_depth" | "pad_overlap" | "copper_sliver") => constraint(rules, k, { kind: "track" });
    const trap = r("acid_trap"), depth = r("acid_trap_depth"), overlap = r("pad_overlap"), sliver = r("copper_sliver");
    const th = {
      trapWidth: trap?.min ?? 100_000, trapDepth: depth?.min ?? 200_000, minOverlap: overlap?.min ?? 50_000,
      sliverWidth: sliver?.min ?? 80_000, sliverAngle: 20, sliverMinLength: 800,
      tol: Math.max(db.technology.arcTolerance, 1000),
    };
    const ruleFor = { acid_trap: depth ?? trap, track_pad_overlap: overlap, track_end_off_pad: overlap, copper_sliver: sliver } as const;
    for (const f of watch("for sure: copper slivers and where tracks meet pads", () => joinFindings(copper, th, joinOn))) {
      if (!on.has(f.check)) continue;
      const res = ruleFor[f.check];
      add({ check: f.check, message: f.message, at: { x: Math.round(f.at.x), y: Math.round(f.at.y) }, box: f.box, layer: f.layer, items: f.items.map((i) => ({ id: i.id, label: i.label, net: i.net })), ...(f.actual !== undefined ? { actual: f.actual } : {}), ...(f.required !== undefined ? { required: f.required } : {}) }, res);
    }
  }

  // General layer checks (IC decks; PCB technology rules on drawn layers).
  const general = rules.rules.filter((r) => (r.constraint === "width" || r.constraint === "spacing" || r.constraint === "enclosure" || r.constraint === "area") && on.has(r.constraint) && !r.notApplied);
  if (general.length) {
    const regionCache = new Map<string, Polys>();
    const regionOf = (layer: string): Polys => {
      const hit = regionCache.get(layer);
      if (hit) return hit;
      const tol = db.technology.arcTolerance;
      const reg = watch(`for sure: ${layer} (width, spacing, enclosure, area)`, () => unionAll(items.filter((i) => i.layer === layer && i.kind !== "hole").map((i) => featurePolys(i.feature, tol))));
      regionCache.set(layer, reg);
      return reg;
    };
    for (const r of general) {
      for (const layer of expandLayers(db, r.layers)) {
        if (isPcb && db.technology.layers.find((l) => l.id === layer)?.role === "conductor" && (r.constraint === "width" || r.constraint === "spacing")) continue; // copper: track_width / clearance above
        const reg = regionOf(layer);
        if (!reg.length) continue;
        const res: Resolved = { ...(r.min !== undefined ? { min: r.min } : {}), ...(r.max !== undefined ? { max: r.max } : {}), rule: r, overridden: [], severity: r.severity };
        const hit = (kind: string, d: number, p: Pt, q: Pt, words: string, need?: number) =>
          add({ check: kind, message: words, at: mid(p, q), box: around(p, q, Math.max(need ?? 0, 100)), layer, items: [{ id: `${layer} @ ${Math.round(p.x)},${Math.round(p.y)}`, label: `${layer} shape` }], actual: Math.max(0, Math.round(d)), ...(need !== undefined ? { required: need } : {}) }, res);
        if (r.constraint === "area") {
          for (const piece of pieces(reg)) {
            const a = polysArea(piece);
            if (r.min !== undefined && a < r.min) {
              const bb = bboxOf(piece);
              add({ check: "area", message: `${layer} piece of ${isPcb ? `${a / 1e12} mm²` : `${+(a / 1e6).toFixed(4)} µm²`}; needs ${isPcb ? `${r.min / 1e12} mm²` : `${r.min / 1e6} µm²`} (${r.name})`, at: center(bb), box: bb, layer, items: [{ id: `${layer} @ ${bb.x0},${bb.y0}`, label: `${layer} shape` }], actual: a, required: r.min }, res);
            }
          }
        } else if (r.constraint === "width" && isPcb && db.technology.layers.find((l) => l.id === layer)?.role === "silk") {
          // Silkscreen (D0325): a stroked line's width is its stroke width, at any angle. KiCad 9.0.8 has no
          // silk line width check (drc_test_provider_text_dims.cpp checks only text height and thickness;
          // drc_item.cpp lists no silk width code), so this is the fab's rule (JLC: legend line ≥ 0.15 mm),
          // measured as KiCad stores a graphic: its stroke width (PCB_SHAPE::GetWidth), not edge pairs of the
          // stroked outline, whose round end caps read as narrower (0.12 / √2 on a 45° line, batch 14 item 4).
          // Filled shapes (no stroke) keep the edge-pair width. Below the fab's minimum is a warning unless the
          // rule is the person's own: JLC says thinner legend lines "will be unidentifiable", not refused.
          if (r.min === undefined) continue;
          const sev = r.explicit ? undefined : ("warning" as const);
          const tol = db.technology.arcTolerance;
          const onLayer = items.filter((i) => i.layer === layer && i.kind === "silk");
          // Lines, arcs and unfilled outlines (circles, polygons, rectangles) are strokes; filled shapes are areas.
          const strokeOf = (it: DrcItem) => it.width ?? (it.feature.segs?.length && !it.feature.rings?.length && it.feature.r > 0 ? 2 * it.feature.r : undefined);
          for (const it of onLayer) {
            const w = strokeOf(it);
            if (!w || w >= r.min - eps) continue;
            const b = featureBox(it.feature);
            add({ check: "width", message: `${it.label}: line ${unit(w)} wide; needs ${unit(r.min)} (${r.name})${sev ? ", prints faint or not at all" : ""}`, at: center(b), box: b, layer, items: [ref(it)], actual: w, required: r.min, ...(sev ? { severity: sev } : {}) }, res);
          }
          const filled = watch(`for sure: width on ${layer}`, () => unionAll(onLayer.filter((i) => strokeOf(i) === undefined && i.feature.rings?.length).map((i) => featurePolys(i.feature, tol))));
          if (filled.length) for (const e of edgePairs(filled, filled, "width", r.min)) add({ check: "width", message: `${layer} ${unit(e.d)} wide; needs ${unit(r.min)} (${r.name})`, at: mid(e.p, e.q), box: around(e.p, e.q, r.min), layer, items: [{ id: `${layer} @ ${Math.round(e.p.x)},${Math.round(e.p.y)}`, label: `${layer} shape` }], actual: Math.max(0, Math.round(e.d)), required: r.min, ...(sev ? { severity: sev } : {}) }, res);
        } else if (r.constraint === "width") {
          if (r.min !== undefined) for (const e of edgePairs(reg, reg, "width", r.min)) hit("width", e.d, e.p, e.q, `${layer} ${unit(e.d)} wide; needs ${unit(r.min)} (${r.name})`, r.min);
          if (r.max !== undefined) {
            for (const ring of reg) for (let i = 0; i < ring.length; i++) {
              const a = ring[i]!, b = ring[(i + 1) % ring.length]!;
              const len = Math.hypot(b.x - a.x, b.y - a.y);
              if (len > r.max + 1) hit("width", len, a, b, `${layer} edge ${unit(len)} long; at most ${unit(r.max)} (${r.name})`, r.max);
            }
          }
        } else if (r.constraint === "spacing" && r.min !== undefined) {
          for (const e of edgePairs(reg, reg, "space", r.min)) hit("spacing", e.d, e.p, e.q, `${layer} ${unit(e.d)} apart; needs ${unit(r.min)} (${r.name})`, r.min);
        } else if (r.constraint === "enclosure" && r.other) {
          const inner = regionOf(r.other);
          if (!inner.length) continue;
          const outside = watch(`for sure: ${r.other} inside ${layer}`, () => boolean("difference", inner, reg));
          for (const piece of pieces(outside)) {
            const bb = bboxOf(piece);
            add({ check: "enclosure", message: `${r.other} not inside ${layer} (${r.name})`, at: center(bb), box: bb, layer: r.other, items: [{ id: `${r.other} @ ${bb.x0},${bb.y0}`, label: `${r.other} shape` }], required: r.min ?? 0 }, res);
          }
          if (r.min) for (const e of edgePairs(inner, reg, "enclosure", r.min)) hit("enclosure", e.d, e.p, e.q, `${layer} encloses ${r.other} by ${unit(e.d)}; needs ${unit(r.min)} (${r.name})`, r.min);
        }
      }
    }
  }

  findings.sort((a, b) => a.check.localeCompare(b.check) || a.at.y - b.at.y || a.at.x - b.at.x);
  const counts: Record<string, number> = {};
  for (const f of findings) counts[f.check] = (counts[f.check] ?? 0) + 1;
  const kinds: Record<string, number> = {};
  for (const i of items) kinds[i.kind] = (kinds[i.kind] ?? 0) + 1;
  return {
    technology: db.technology.id, kind: db.technology.kind, cell: db.top, findings, counts,
    errors: findings.filter((f) => f.severity === "error").length, warnings: findings.filter((f) => f.severity === "warning").length, waived: 0,
    checks, notChecked: [...unsure, ...NOT_CHECKED[db.technology.kind]], items: kinds, ms: Date.now() - t0, ruleWarnings: rules.warnings,
    ...(floating.length ? { floating } : {}),
  };
}

const NOT_CHECKED = {
  pcb: ["text on copper and silk text", "solder mask bridges", "zone fill settings (thermal spokes, min width; batch 12 item 7)", "blind/buried via spans", "diff pairs and length matching", "creepage", "keep-out areas", "footprint ↔ library"],
  ic: ["rules beyond width, space, enclosure, area (end-of-line, wide-metal space, density, antenna)", "devices (LVS extraction: see lvs.ts)"],
  // Package substrates (D0274, merged after D0266) get the generic width/space/enclosure/area checks only; nothing PCB-specific yet.
  package: ["PCB-style copper checks (clearance by net class, annular ring, hole rules)", "bump/ball pitch rules", "die-to-substrate pin map (D0274 validates it separately)"],
};

function isPcbCopper(db: Layout, layer: string) {
  return db.technology.kind === "pcb" && db.technology.layers.find((l) => l.id === layer)?.role === "conductor";
}

function expandLayers(db: Layout, words: string[] | undefined): string[] {
  const ids = db.technology.layers.map((l) => l.id);
  if (!words) return ids;
  return ids.filter((id) => words.some((w) => w === id || (w.includes("*") && new RegExp(`^${w.replace(/[.]/g, "\\.").replace(/\*/g, ".*")}$`).test(id))));
}

const center = (b: Box): NmPoint => ({ x: Math.round((b.x0 + b.x1) / 2), y: Math.round((b.y0 + b.y1) / 2) });
function bboxOf(p: Polys): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of p) for (const q of r) {
    x0 = Math.min(x0, q.x); y0 = Math.min(y0, q.y); x1 = Math.max(x1, q.x); y1 = Math.max(y1, q.y);
  }
  return { x0, y0, x1, y1 };
}
const boxGap = (a: Box, b: Box) => Math.hypot(Math.max(0, a.x0 - b.x1, b.x0 - a.x1), Math.max(0, a.y0 - b.y1, b.y0 - a.y1));

/** A normalised set split into pieces: each outer ring with the holes inside it. */
export function pieces(p: Polys): Polys[] {
  const outers = p.filter((r) => signedArea(r) > 0);
  const holes = p.filter((r) => signedArea(r) < 0);
  const out = outers.map((o) => [o]);
  for (const h of holes) {
    const q = h[0]!;
    let best = -1, bestA = Infinity;
    outers.forEach((o, i) => {
      const a = signedArea(o);
      if (a < bestA && windingOf(o, q)) (best = i), (bestA = a);
    });
    if (best >= 0) out[best]!.push(h);
  }
  return out;
}
function windingOf(r: Pt[], p: Pt): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i]!, b = r[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Courtyard regions per instance and side: polygons as drawn, or line drawings chained into rings. */
export function courtyards(items: DrcItem[], db: Layout, watch: <T>(what: string, work: () => T) => T = (_, work) => work()): { owner: string; side: "top" | "bottom"; polys: Polys; box: Box }[] {
  const by = new Map<string, DrcItem[]>();
  for (const i of items) if (i.kind === "courtyard" && i.owner) (by.get(`${i.owner}|${i.layer}`) ?? by.set(`${i.owner}|${i.layer}`, []).get(`${i.owner}|${i.layer}`)!).push(i);
  const out: { owner: string; side: "top" | "bottom"; polys: Polys; box: Box }[] = [];
  for (const [k, list] of by) {
    const [owner, layer] = k.split("|") as [string, string];
    const side = db.technology.layers.find((l) => l.id === layer)?.side ?? "top";
    const rings: Polys = list.flatMap((i) => i.feature.rings ?? []);
    const segs = list.flatMap((i) => i.feature.segs ?? []);
    rings.push(...chainRings(segs));
    if (!rings.length) continue;
    const polys = watch(`for sure: ${owner}'s courtyard`, () => normalise(rings));
    if (!polys.length) continue;
    out.push({ owner, side, polys, box: bboxOf(polys) });
  }
  return out;
}

/** Join line segments end to end into closed rings (courtyards drawn as lines and arcs). */
function chainRings(segs: [Pt, Pt][]): Polys {
  const k = (p: Pt) => `${Math.round(p.x / 1000)},${Math.round(p.y / 1000)}`; // 1 µm snap: lines that meet in KiCad meet here
  const adj = new Map<string, number[]>();
  segs.forEach(([a, b], i) => {
    if (a.x === b.x && a.y === b.y) return;
    (adj.get(k(a)) ?? adj.set(k(a), []).get(k(a))!).push(i);
    (adj.get(k(b)) ?? adj.set(k(b), []).get(k(b))!).push(i);
  });
  const used = new Set<number>();
  const rings: Polys = [];
  segs.forEach(([a0, b0], s) => {
    if (used.has(s) || (a0.x === b0.x && a0.y === b0.y)) return;
    used.add(s);
    const ring: Pt[] = [a0];
    let cur = b0;
    for (let guard = 0; guard < segs.length; guard++) {
      if (k(cur) === k(a0)) break;
      ring.push(cur);
      const next = (adj.get(k(cur)) ?? []).find((i) => !used.has(i));
      if (next === undefined) return;
      used.add(next);
      const [a, b] = segs[next]!;
      cur = k(a) === k(cur) ? b : a;
    }
    if (ring.length >= 3) rings.push(ring);
  });
  return rings;
}

/**
 * Edge pairs closer than `min` (Euclidean), KLayout's way for width / space / enclosure:
 * - width: two edges of `a` facing each other across its inside;
 * - space: two edges of `a` facing each other across the outside (same or different pieces, notches too);
 * - enclosure: an edge of `a` (inner layer) and an edge of `b` (outer layer) facing the same way, b's outside a's.
 * Edges meeting at a corner are not a pair; edges at less than 90° to each other are not either
 * (KLayout's default angle limit). Rings are normalised (filled side on the left).
 */
export function edgePairs(a: Polys, b: Polys, mode: "width" | "space" | "enclosure", min: number): { d: number; p: Pt; q: Pt }[] {
  type E = { a: Pt; b: Pt; box: Box; ring: number; i: number; n: number };
  const edgesOf = (p: Polys, tag: number): E[] => p.flatMap((r, ri) => r.map((q, i) => {
    const s = r[(i + 1) % r.length]!;
    return { a: q, b: s, box: { x0: Math.min(q.x, s.x), y0: Math.min(q.y, s.y), x1: Math.max(q.x, s.x), y1: Math.max(q.y, s.y) }, ring: tag * 1e6 + ri, i, n: r.length };
  }));
  const ea = edgesOf(a, 0), eb = mode === "enclosure" ? edgesOf(b, 1) : ea;
  const out: { d: number; p: Pt; q: Pt }[] = [];
  const left = (e: E, p: Pt) => (e.b.x - e.a.x) * (p.y - e.a.y) - (e.b.y - e.a.y) * (p.x - e.a.x);
  nearPairs(ea, mode === "enclosure" ? eb : undefined, (e) => e.box, min, (e, f) => {
    if (mode !== "enclosure" && e.ring === f.ring && (Math.abs(e.i - f.i) === 1 || Math.abs(e.i - f.i) === e.n - 1)) return; // corner
    const dot = (e.b.x - e.a.x) * (f.b.x - f.a.x) + (e.b.y - e.a.y) * (f.b.y - f.a.y);
    if (mode === "enclosure" ? dot <= 0 : dot >= 0) return;
    const s = segSegDist(e.a, e.b, f.a, f.b);
    if (s.d >= min || s.d === 0) return;
    // Which side of each edge the other lies on (filled side is left).
    const fe = left(e, s.q), ef = left(f, s.p);
    const ok = mode === "width" ? fe > 0 && ef > 0 : mode === "space" ? fe < 0 && ef < 0 : fe < 0 && ef > 0;
    if (ok) out.push(s);
  });
  // One finding per place: merge pairs whose points are within min of each other.
  const merged: { d: number; p: Pt; q: Pt }[] = [];
  for (const s of out.sort((x, y) => x.d - y.d)) if (!merged.some((m) => Math.hypot(m.p.x - s.p.x, m.p.y - s.p.y) < min && Math.hypot(m.q.x - s.q.x, m.q.y - s.q.y) < min)) merged.push(s);
  return merged;
}

// --------------------------------------------------------------------------------------------- waivers

/** Mark findings that a waiver covers (by finding id); waived findings stay in the list, not in the counts. */
export function applyWaivers(report: DrcReport, waivers: DrcWaiver[]): DrcReport {
  const by = new Map(waivers.map((w) => [w.finding, w]));
  const findings = report.findings.map((f) => (by.has(f.id) ? { ...f, waived: by.get(f.id)! } : f));
  const open = findings.filter((f) => !f.waived || f.waived.status !== "kept");
  const counts: Record<string, number> = {};
  for (const f of open) counts[f.check] = (counts[f.check] ?? 0) + 1;
  return { ...report, findings, counts, errors: open.filter((f) => f.severity === "error").length, warnings: open.filter((f) => f.severity === "warning").length, waived: findings.length - open.length };
}

/** The report in words, for agents and the CLI: counts per check, then each finding with its rule. */
export function describeDrc(r: DrcReport, opts: { max?: number } = {}): string {
  const max = opts.max ?? 40;
  const lines = [
    `DRC on ${r.cell} (${r.technology}): ${r.errors} errors, ${r.warnings} warnings${r.waived ? `, ${r.waived} waived` : ""} in ${r.ms} ms.`,
    Object.keys(r.counts).length ? `By check: ${Object.entries(r.counts).map(([k, v]) => `${k} ${v}`).join(", ")}.` : "No findings.",
  ];
  const fmt = (v: number) => (r.kind === "pcb" ? `${+(v / 1e6).toFixed(3)}` : `${+(v / 1000).toFixed(3)}`);
  const u = r.kind === "pcb" ? "mm" : "µm";
  r.findings.slice(0, max).forEach((f, i) => {
    lines.push(`${i + 1}. [${f.severity}${f.waived ? `, waived by ${f.waived.by}: ${f.waived.reason}` : ""}] ${f.check}: ${f.message} at (${fmt(f.at.x)}, ${fmt(f.at.y)}) ${u}.${f.rule ? ` Rule: ${f.rule.id} (${f.rule.source}).` : ""} id=${f.id}`);
  });
  if (r.findings.length > max) lines.push(`… and ${r.findings.length - max} more.`);
  for (const f of r.floating ?? []) lines.push(`Floating: ${f}`);
  lines.push(`Not checked yet: ${r.notChecked.join("; ")}.`);
  for (const w of r.ruleWarnings) lines.push(`Rule warning: ${w}`);
  return lines.join("\n");
}


/**
 * What `copperPieces` keeps between runs so an edit redoes only what it touches (batch 29 f1, D0496): each copper
 * feature by a hash of its geometry (so a big fill keeps its edge index, poly.ts `EdgeIndex`), and each touch test
 * done, by the two hashes. KiCad keeps its connectivity items and only searches again from the dirty ones
 * (pcbnew/connectivity/connectivity_algo.cpp, CN_CONNECTIVITY_ALGO::searchConnections, `dirtyItems`; KiCad 9.0.8).
 * Keyed by geometry, not by layout, so one memo is right for any layout: after an edit the unchanged items hit, the
 * moved ones miss. Kept to about the last layout's size.
 */
export interface PieceMemo {
  features: Map<string, Feature>;
  touch: Map<string, boolean>;
}
export const newPieceMemo = (): PieceMemo => ({ features: new Map(), touch: new Map() });
/** The one every caller shares unless it passes its own (server tools, the layout window's worker). */
const SHARED_MEMO = newPieceMemo();

/** A hash of an item's layer and geometry (two 32-bit FNV-1a runs), the key of the memo. */
function featureKey(layer: string, f: Feature): string {
  let h1 = 0x811c9dc5, h2 = 0x01000193 ^ 0x5bd1e995;
  const num = (v: number) => {
    const lo = v % 4294967296 | 0, hi = Math.floor(v / 4294967296) | 0;
    h1 = Math.imul(h1 ^ lo, 0x01000193);
    h1 = Math.imul(h1 ^ hi, 0x01000193);
    h2 = Math.imul(h2 ^ lo, 0x5bd1e995) ^ (h2 >>> 15);
    h2 = Math.imul(h2 ^ hi, 0x5bd1e995) ^ (h2 >>> 15);
  };
  for (let i = 0; i < layer.length; i++) num(layer.charCodeAt(i));
  num(f.r);
  num(-1);
  for (const r of f.rings ?? []) {
    num(-2);
    for (const p of r) (num(p.x), num(p.y));
  }
  for (const [a, b] of f.segs ?? []) (num(-3), num(a.x), num(a.y), num(b.x), num(b.y));
  return `${(h1 >>> 0).toString(36)}.${(h2 >>> 0).toString(36)}.${f.rings?.length ?? 0}.${f.segs?.length ?? 0}`;
}

/**
 * Connectivity extracted from the geometry (LVS, D0267): which copper items touch, as pieces. Vias and
 * through-hole pads join their layers (one node); same-number pads of a footprint join if they touch.
 * Returns item id → piece id (the same id for every item of one connected piece).
 * Touch tests on big polygons look only at nearby edges (poly.ts `EdgeIndex`), and `memo` keeps features and
 * results between runs (D0496); the result is the same with or without it.
 */
export function copperPieces(db: Layout, items: DrcItem[] = collectDrcItems(db), memo: PieceMemo | false = SHARED_MEMO): { pieceOf: Map<string, string>; items: DrcItem[] } {
  const copper = items.filter((i) => i.kind === "pad" || i.kind === "track" || i.kind === "via" || i.kind === "zone" || (i.kind === "shape" && db.technology.layers.find((l) => l.id === i.layer)?.role === "conductor"));
  const parent = new Map<string, string>();
  const find = (x: string): string => {
    while (parent.has(x) && parent.get(x) !== x) {
      const p = parent.get(x)!;
      parent.set(x, parent.get(p) ?? p);
      x = p;
    }
    return x;
  };
  const keyOf = new Map<DrcItem, string>();
  const seenF = new Set<string>(), seenT = new Set<string>();
  if (memo) {
    for (const c of copper) {
      const k = featureKey(c.layer, c.feature);
      keyOf.set(c, k);
      seenF.add(k);
      const had = memo.features.get(k);
      if (had) c.feature = had;
      else memo.features.set(k, c.feature);
    }
  }
  const touches = (a: DrcItem, b: DrcItem): boolean => {
    if (!memo) return featureDistance(a.feature, b.feature, 0).d <= 0;
    const ka = keyOf.get(a)!, kb = keyOf.get(b)!;
    const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    seenT.add(k);
    let t = memo.touch.get(k);
    if (t === undefined) memo.touch.set(k, (t = featureDistance(a.feature, b.feature, 0).d <= 0));
    return t;
  };
  const byLayer = new Map<string, DrcItem[]>();
  for (const c of copper) (byLayer.get(c.layer) ?? byLayer.set(c.layer, []).get(c.layer)!).push(c);
  for (const list of byLayer.values()) {
    nearPairs(list, undefined, (i) => featureBox(i.feature), 0, (a, b) => {
      if (a.node === b.node) return;
      const ra = find(a.node), rb = find(b.node);
      // Already one piece: the test can't change the result (the pieces are the same with or without it).
      if (ra === rb) return;
      if (touches(a, b)) parent.set(ra, rb);
    });
  }
  // Keep the memo about this layout's size: what this run didn't use goes once it has grown well past it.
  if (memo) {
    if (memo.features.size > 2 * seenF.size + 1000) for (const k of memo.features.keys()) if (!seenF.has(k)) memo.features.delete(k);
    if (memo.touch.size > 2 * seenT.size + 20000) for (const k of memo.touch.keys()) if (!seenT.has(k)) memo.touch.delete(k);
  }
  const pieceOf = new Map<string, string>();
  for (const c of copper) pieceOf.set(c.id, find(c.node));
  return { pieceOf, items: copper };
}
