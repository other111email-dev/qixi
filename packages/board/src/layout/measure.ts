/**
 * Measuring in the layout view (batch 28 e11, D0495): one code for the editor's Measure tool, the server's kept
 * measurements and the agent's `measure_layout` tool, so the numbers are the same everywhere (as Niulang D0101).
 *
 *   - **Anchors.** A picked point is kept against what it snapped to: a pad's centre, a point on a part in the part's
 *     own frame (a pad's corner or edge, a courtyard corner: it follows the part), a via's centre, a vertex or a point
 *     along a segment of a board shape (a track's end or centre line, a board outline or polygon corner or edge), a
 *     zone outline's vertex; or a free point, which stays where it was. `resolveAnchor` gives where it is now, so a kept
 *     measurement is re-measured on every read (Niulang D0123).
 *   - **Snapping** follows KiCad 9.0.8's `PCB_GRID_HELPER::computeAnchors` (pcbnew/tools/pcb_grid_helper.cpp): a pad's
 *     centre (ORIGIN) and its outline's corners and edge middles (OUTLINE), a track's two ends (CORNER), a via's centre,
 *     a zone's outline corners, a graphic shape's ends, corners and circle centre / quadrants, a footprint's position.
 *     Added here (Ben's list in e11): the nearest point on a track's centre line and on outline / polygon / courtyard
 *     edges (KiCad offers that only as a non-snappable OUTLINE anchor). The radius is in screen px, as KiCad's
 *     `snapSize = 25` in `BestSnapAnchor` (ours is smaller, FITTED: a board is busy at our default zoom). Points win
 *     over edges within the radius: a corner beats the edge it is on.
 *   - **One answer.** `measureBetween` gives the distance, Δx, Δy and angle from the same two points (the 4.300 /
 *     −4.500 screenshot: the ruler's numbers must come from one pair of points, never from two frames).
 *   - **The label** (`placeMeasureLabel`) sits at the line's middle, beside it, on whichever side covers less of the
 *     boxes around (text, pads, parts), as e8 places probes; never at an end.
 *
 * Portable (D0019).
 */
import { instanceXform, rotateExact } from "./geometry.ts";
import { expandBlocks } from "./blocks.ts";
import { type CellPad, type Geom, type Instance, type Layout, type NmPoint, topCell } from "./model.ts";

/** What a measurement end is kept against. */
export type MeasureAnchor =
  /** A pad's centre: the part's reference and the pad's number. */
  | { on: "pad"; part: string; pad: string }
  /** A point on a part in the part's own (footprint) frame: a pad's corner or edge, a courtyard corner or edge. */
  | { on: "part"; part: string; local: NmPoint; what?: string }
  /** A via's centre. */
  | { on: "via"; id: string }
  /**
   * A board shape's vertex (`vertex`), or a point along its segment `seg` → `seg + 1` at `t` (0–1). `was` (the vertex)
   * and `ends` (the segment's two points) are what it was kept on: a vertex added or removed shifts the indices, so on
   * resolve the index is checked against them, the same point or segment is looked for elsewhere in the shape, and
   * the end is lost when it's not there (never silently on another segment). Absent (none were kept without them
   * outside tests): the index alone.
   */
  | { on: "shape"; id: string; vertex?: number; seg?: number; t?: number; was?: NmPoint; ends?: [NmPoint, NmPoint] }
  /** A zone outline's vertex; `was` checked as a shape's. */
  | { on: "zone"; id: string; vertex: number; was?: NmPoint }
  /** A free point: stays where it was. */
  | { on: "point"; at: NmPoint };

export interface ResolvedAnchor {
  at: NmPoint;
  /** "R1 pad 2", "a track's end", "the board outline's corner", "a free point". */
  words: string;
  /** Set when what it was kept against is gone: `at` is then the last stored point. */
  lost?: string;
}

export interface SnapHit {
  at: NmPoint;
  anchor: MeasureAnchor;
  words: string;
  /** Screen px from the pointer (for tests and the hover dot). */
  px: number;
}

export interface MeasureNumbers {
  /** Length in nm. */
  distance: number;
  dx: number;
  dy: number;
  /** Degrees, 0 along +x, counter-clockwise on screen (board y grows down, as KiCad's). */
  angle: number;
}

/** Distance, Δx, Δy and angle from one pair of points (never mix two frames' points). */
export function measureBetween(a: NmPoint, b: NmPoint): MeasureNumbers {
  const dx = b.x - a.x, dy = b.y - a.y;
  return { distance: Math.hypot(dx, dy), dx, dy, angle: dx === 0 && dy === 0 ? 0 : (Math.atan2(-dy, dx) * 180) / Math.PI };
}

/** The angle at `vertex` between `a` and `c`, 0–180° (Niulang D0122's three-point angle). */
export function angleAt(a: NmPoint, vertex: NmPoint, c: NmPoint): number {
  const u = { x: a.x - vertex.x, y: a.y - vertex.y }, v = { x: c.x - vertex.x, y: c.y - vertex.y };
  const n = Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y);
  if (!n) return 0;
  return (Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / n))) * 180) / Math.PI;
}

/** "4.300 mm" (a board) or "4.300 µm" (a chip). */
export function formatLength(nm: number, unit: { name: string; perMm: number }, digits = 3): string {
  return `${((nm / 1e6) * unit.perMm).toFixed(digits)} ${unit.name}`;
}

// ---- Where things are -----------------------------------------------------------------------------------------------

const cellOf = (db: Layout, name: string) => db.cells.find((c) => c.name === name);
const partOf = (db: Layout, name: string): Instance | undefined => topCell(expandBlocks(db)).instances.find((i) => i.name === name);

/** A pad's outline corners in its cell's frame (rect / roundrect / oval / trapezoid as their box; custom: its outline). */
function padCorners(p: CellPad): NmPoint[] {
  if (p.shape === "custom" && p.outline?.length) return p.outline.map((q) => ({ x: p.at.x + q.x, y: p.at.y + q.y }));
  if (p.shape === "circle") {
    const r = p.size.w / 2;
    return [{ x: r, y: 0 }, { x: 0, y: r }, { x: -r, y: 0 }, { x: 0, y: -r }].map((q) => ({ x: p.at.x + q.x, y: p.at.y + q.y }));
  }
  const w = p.size.w / 2, h = p.size.h / 2;
  // The pad's orientation as KiCad's RotatePoint (geometry.ts `rotateExact`), about its centre.
  return [[-w, -h], [w, -h], [w, h], [-w, h]].map(([x, y]) => rotateExact({ x: x!, y: y! }, p.rotation ?? 0)).map((q) => ({ x: Math.round(p.at.x + q.x), y: Math.round(p.at.y + q.y) }));
}

/** Where an anchor is now, or `lost` with the stored point (`fallback`) when what it was kept against is gone. */
export function resolveAnchor(db: Layout, a: MeasureAnchor, fallback?: NmPoint): ResolvedAnchor {
  const lost = (why: string): ResolvedAnchor => ({ at: fallback ?? { x: 0, y: 0 }, words: why, lost: why });
  const top = topCell(expandBlocks(db));
  switch (a.on) {
    case "point":
      return { at: a.at, words: "a free point" };
    case "pad": {
      const inst = partOf(db, a.part);
      if (!inst) return lost(`${a.part} is gone`);
      const pad = cellOf(db, inst.cell)?.pads?.find((p) => p.number === a.pad);
      if (!pad) return lost(`${a.part} has no pad ${a.pad} now`);
      return { at: instanceXform(inst)(pad.at), words: `${a.part} pad ${a.pad}` };
    }
    case "part": {
      const inst = partOf(db, a.part);
      if (!inst) return lost(`${a.part} is gone`);
      return { at: instanceXform(inst)(a.local), words: a.what ? `${a.part} ${a.what}` : a.part };
    }
    case "via": {
      const v = top.vias?.find((x) => x.id === a.id);
      return v ? { at: v.at, words: "a via" } : lost("the via is gone");
    }
    case "zone": {
      const z = top.zones?.find((x) => x.id === a.id);
      const i = z?.outline ? vertexNow(z.outline, a.vertex, a.was) : -1;
      return i >= 0 ? { at: z!.outline![i]!, words: "a zone's corner" } : lost("the zone corner is gone");
    }
    case "shape": {
      const s = top.shapes.find((x) => x.id === a.id);
      if (!s) return lost("the shape is gone");
      const pts = shapeVertices(s.geom);
      const what = shapeWords(db, s.layer, s.geom);
      if (a.vertex !== undefined) {
        const i = vertexNow(pts, a.vertex, a.was);
        return i >= 0 ? { at: pts[i]!, words: `${what}'s ${s.geom.type === "path" && (i === 0 || i === pts.length - 1) ? "end" : "corner"}` } : lost(`${what} changed: the point it was on is gone`);
      }
      const closed = s.geom.type === "polygon";
      const seg = segmentNow(pts, closed, a.seg ?? 0, a.ends);
      if (seg < 0) return lost(`${what} changed: the segment it was on is gone`);
      const p = pts[seg]!, q = pts[seg + 1] ?? pts[0]!;
      const t = a.t ?? 0.5;
      return { at: { x: Math.round(p.x + (q.x - p.x) * t), y: Math.round(p.y + (q.y - p.y) * t) }, words: `${what}'s ${s.geom.type === "path" ? "centre line" : "edge"}` };
    }
  }
}

const same = (p: NmPoint | undefined, q: NmPoint) => !!p && p.x === q.x && p.y === q.y;

/** The vertex's index now: `i` if it's still the point kept (`was`), else where that point is now, else −1. */
function vertexNow(pts: readonly NmPoint[], i: number, was?: NmPoint): number {
  if (!was) return pts[i] ? i : -1;
  if (same(pts[i], was)) return i;
  return pts.findIndex((p) => same(p, was));
}

/** The segment's index now: `i` if its two points are still the ones kept (`ends`), else that segment elsewhere (either way round), else −1. */
function segmentNow(pts: readonly NmPoint[], closed: boolean, i: number, ends?: [NmPoint, NmPoint]): number {
  const n = closed ? pts.length : pts.length - 1;
  const at = (k: number): [NmPoint | undefined, NmPoint | undefined] => [pts[k], k + 1 < pts.length ? pts[k + 1] : closed ? pts[0] : undefined];
  if (!ends) return i >= 0 && i < n ? i : -1;
  const is = (k: number) => {
    const [p, q] = at(k);
    return (same(p, ends[0]) && same(q, ends[1])) || (same(p, ends[1]) && same(q, ends[0]));
  };
  if (i >= 0 && i < n && is(i)) return i;
  for (let k = 0; k < n; k++) if (is(k)) return k;
  return -1;
}

function shapeVertices(g: Geom): NmPoint[] {
  switch (g.type) {
    case "path":
    case "polygon":
      return g.points;
    case "arc":
      return [g.start, g.mid, g.end];
    case "circle":
      return [g.center, { x: g.center.x + g.radius, y: g.center.y }, { x: g.center.x, y: g.center.y + g.radius }, { x: g.center.x - g.radius, y: g.center.y }, { x: g.center.x, y: g.center.y - g.radius }];
    case "text":
      return [g.at];
  }
}

function shapeWords(db: Layout, layer: string, g: Geom): string {
  const role = db.technology.layers.find((l) => l.id === layer)?.role;
  if (role === "outline") return "the board outline";
  if (role === "conductor" && g.type === "path") return "a track";
  if (role === "courtyard") return "a courtyard";
  return g.type === "polygon" ? "a polygon" : "a line";
}

// ---- Snapping -----------------------------------------------------------------------------------------------------

interface Candidate { at: NmPoint; anchor: MeasureAnchor; words: string; point: boolean }

function nearestOnSeg(p: NmPoint, a: NmPoint, b: NmPoint): { at: NmPoint; t: number } {
  const vx = b.x - a.x, vy = b.y - a.y, l2 = vx * vx + vy * vy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2)) : 0;
  return { at: { x: Math.round(a.x + vx * t), y: Math.round(a.y + vy * t) }, t };
}

/**
 * The snap point nearest `at` within `radiusNm` (the caller turns its screen px into nm), or undefined. Points (centres,
 * corners, ends, edge middles) win over a point along an edge or a centre line when both are in range (KiCad: SNAPPABLE
 * anchors before the OUTLINE nearest point). `layers`: only things on these layers (visible ones); absent: all.
 */
export function snapMeasurePoint(db: Layout, at: NmPoint, radiusNm: number, layers?: ReadonlySet<string>): SnapHit | undefined {
  const top = topCell(expandBlocks(db));
  const near = (p: NmPoint) => Math.abs(p.x - at.x) <= radiusNm && Math.abs(p.y - at.y) <= radiusNm;
  const on = (l: string) => !layers || layers.has(l);
  const out: Candidate[] = [];
  const role = (l: string) => db.technology.layers.find((x) => x.id === l)?.role;
  const edgeCands = (pts: NmPoint[], closed: boolean, mk: (seg: number, t: number) => MeasureAnchor, words: string) => {
    const n = closed ? pts.length : pts.length - 1;
    for (let i = 0; i < n; i++) {
      const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
      const h = nearestOnSeg(at, p, q);
      if (near(h.at)) out.push({ at: h.at, anchor: mk(i, h.t), words, point: false });
    }
  };
  // Parts: pads (centre, corners, edge middles), courtyard corners and edges, the footprint's position.
  for (const inst of top.instances) {
    const cell = cellOf(db, inst.cell);
    if (!cell) continue;
    const xf = instanceXform(inst);
    if (!near(inst.at) && !cell.pads?.length && !cell.shapes.length) continue;
    for (const pad of cell.pads ?? []) {
      if (!pad.layers.some(on) && layers) continue;
      const c = xf(pad.at);
      if (Math.abs(c.x - at.x) > radiusNm + Math.max(pad.size.w, pad.size.h) || Math.abs(c.y - at.y) > radiusNm + Math.max(pad.size.w, pad.size.h)) continue;
      if (near(c)) out.push({ at: c, anchor: { on: "pad", part: inst.name, pad: pad.number }, words: `${inst.name} pad ${pad.number} centre`, point: true });
      const k = padCorners(pad);
      for (let i = 0; i < k.length; i++) {
        const p = k[i]!, q = k[(i + 1) % k.length]!;
        const mid = { x: Math.round((p.x + q.x) / 2), y: Math.round((p.y + q.y) / 2) };
        for (const [local, what] of [[p, `pad ${pad.number} corner`], [mid, `pad ${pad.number} edge`]] as const) {
          const w = xf(local);
          if (near(w)) out.push({ at: w, anchor: { on: "part", part: inst.name, local, what }, words: `${inst.name} ${what}`, point: true });
        }
      }
    }
    for (const s of cell.shapes) {
      if (role(s.layer) !== "courtyard" || !on(s.layer)) continue;
      const pts = shapeVertices(s.geom);
      const world = pts.map(xf);
      world.forEach((w, i) => near(w) && out.push({ at: w, anchor: { on: "part", part: inst.name, local: pts[i]!, what: "courtyard corner" }, words: `${inst.name} courtyard corner`, point: true }));
      if (s.geom.type === "polygon" || s.geom.type === "path") {
        const closed = s.geom.type === "polygon";
        const n = closed ? pts.length : pts.length - 1;
        for (let i = 0; i < n; i++) {
          const p = pts[i]!, q = pts[(i + 1) % pts.length]!;
          const h = nearestOnSeg(at, world[i]!, world[(i + 1) % world.length]!);
          if (!near(h.at)) continue;
          const local = { x: Math.round(p.x + (q.x - p.x) * h.t), y: Math.round(p.y + (q.y - p.y) * h.t) };
          out.push({ at: h.at, anchor: { on: "part", part: inst.name, local, what: "courtyard edge" }, words: `${inst.name} courtyard edge`, point: false });
        }
      }
    }
    if (near(inst.at)) out.push({ at: inst.at, anchor: { on: "part", part: inst.name, local: { x: 0, y: 0 }, what: "origin" }, words: `${inst.name} origin`, point: true });
  }
  // Vias.
  for (const v of top.vias ?? []) if (v.id && near(v.at)) out.push({ at: v.at, anchor: { on: "via", id: v.id }, words: "via centre", point: true });
  // Board shapes: tracks (ends, centre line), outline and polygon corners and edges, circles' centres and quadrants.
  for (const s of top.shapes) {
    if (!s.id || !on(s.layer) || s.geom.type === "text") continue;
    const pts = shapeVertices(s.geom);
    const what = shapeWords(db, s.layer, s.geom);
    const id = s.id;
    pts.forEach((p, i) => {
      if (!near(p)) return;
      const end = s.geom.type === "path" ? (i === 0 || i === pts.length - 1 ? "end" : "corner") : s.geom.type === "circle" ? (i === 0 ? "centre" : "quadrant") : "corner";
      out.push({ at: p, anchor: { on: "shape", id, vertex: i, was: p }, words: `${what} ${end}`, point: true });
    });
    if (s.geom.type === "path" || s.geom.type === "polygon") edgeCands(pts, s.geom.type === "polygon", (seg, t) => ({ on: "shape", id, seg, t: Math.round(t * 1e6) / 1e6, ends: [pts[seg]!, pts[(seg + 1) % pts.length]!] }), `${what} ${s.geom.type === "path" ? "centre line" : "edge"}`);
  }
  // Zone outlines' corners.
  for (const z of top.zones ?? []) {
    if (!z.id || !z.outline) continue;
    const id = z.id;
    z.outline.forEach((p, i) => near(p) && out.push({ at: p, anchor: { on: "zone", id, vertex: i, was: p }, words: "zone corner", point: true }));
  }
  const d = (c: Candidate) => Math.hypot(c.at.x - at.x, c.at.y - at.y);
  const inRange = out.filter((c) => d(c) <= radiusNm);
  const pool = inRange.some((c) => c.point) ? inRange.filter((c) => c.point) : inRange;
  const best = pool.sort((a, b) => d(a) - d(b))[0];
  return best && { at: best.at, anchor: best.anchor, words: best.words, px: d(best) };
}

// ---- The label ------------------------------------------------------------------------------------------------------

/** Something the label should keep off, in screen px; `weight` as e8's probes weigh them (text 10, part body 4, pad 2, track 1; default 1). */
export interface LabelBox { x: number; y: number; w: number; h: number; weight?: number }

export interface LabelPlacement {
  /** The label's box centre (screen px). */
  cx: number;
  cy: number;
  /** Rotation in radians, so the text reads along the line (never upside down). */
  angle: number;
  /** What it still covers (px²), for tests and tuning. */
  overlap: number;
}

const overlapArea = (a: LabelBox, b: LabelBox) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

/**
 * Where a measurement's label goes (screen px): at the line's middle, along the line, offset to one side by `gap` plus
 * half its height; the side (and, for a long line, a nudge along it, at most a quarter of the way to either end) that
 * covers least of `obstacles` (text, pads, parts nearby, other labels). Never at an end. Upright: a line drawn right
 * to left reads left to right.
 */
export function placeMeasureLabel(a: { x: number; y: number }, b: { x: number; y: number }, size: { w: number; h: number }, obstacles: readonly LabelBox[], gap = 6): LabelPlacement {
  const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
  let angle = Math.atan2(b.y - a.y, b.x - a.x);
  if (angle > Math.PI / 2) angle -= Math.PI;
  if (angle < -Math.PI / 2) angle += Math.PI;
  const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
  // The normal pointing up on screen first (labels above a line read most naturally).
  let nx = -uy, ny = ux;
  if (ny > 0 || (ny === 0 && nx > 0)) (nx = -nx), (ny = -ny);
  const off = gap + size.h / 2;
  const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
  const slide = Math.max(0, len / 4 - size.w / 4);
  const along = slide > 4 ? [0, -slide / 2, slide / 2, -slide, slide] : [0];
  // The box a rotated label covers, as an axis-aligned box (good enough to score against).
  const c = Math.abs(Math.cos(angle)), s = Math.abs(Math.sin(angle));
  const bw = size.w * c + size.h * s, bh = size.w * s + size.h * c;
  let best: LabelPlacement | undefined;
  for (const t of along) for (const side of [1, -1]) {
    const cx = mx + ux * t + nx * off * side, cy = my + uy * t + ny * off * side;
    const box = { x: cx - bw / 2, y: cy - bh / 2, w: bw, h: bh };
    let overlap = 0;
    for (const o of obstacles) overlap += overlapArea(box, o) * (o.weight ?? 1);
    // A small cost for leaving the middle, so equal covers keep the label centred and above.
    const score = overlap + Math.abs(t) * 0.01 + (side < 0 ? 0.001 : 0);
    if (!best || score < best.overlap + 1e-9) best = { cx, cy, angle, overlap: score };
    if (overlap === 0 && t === 0 && side === 1) return { cx, cy, angle, overlap: 0 };
  }
  return { ...best!, overlap: Math.max(0, Math.round(best!.overlap)) };
}

// ---- Kept measurements ----------------------------------------------------------------------------------------------

/** A kept measurement's node in the cell's knowledge (`<cell>/knowledge/knowledge.jsonl`, Qixi Q0037; was the layout view's), D0495. */
export const LAYOUT_MEASUREMENT_SCHEMA_VERSION = 1;

export interface LayoutMeasurementNode {
  id: string;
  kind: "measurement";
  /** In the cell's one knowledge file (Qixi Q0037) beside Niulang's 3D measurements: says it is the layout's. */
  view?: "layout";
  schemaVersion: number;
  /** "Measurement 3", or its label. */
  name: string;
  /** Two ends; a third (`c`) makes it an angle at `b`. */
  uses: { a: MeasureAnchor; b: MeasureAnchor; c?: MeasureAnchor };
  /** The points when kept (nm): where a lost end is drawn. */
  from: NmPoint;
  to: NmPoint;
  third?: NmPoint;
  label?: string;
  hidden?: boolean;
  [k: string]: unknown;
}

/** A kept measurement measured now. */
export interface LayoutMeasurement {
  id: string;
  name: string;
  from: NmPoint;
  to: NmPoint;
  third?: NmPoint;
  /** What each end is on ("R1 pad 2"). */
  between: string[];
  numbers: MeasureNumbers;
  /** Three points: the angle at `to`. */
  angle?: number;
  /** `ok`; `lost` when something an end was kept against is gone (drawn where it was). */
  state: "ok" | "lost";
  why?: string;
  uses: LayoutMeasurementNode["uses"];
  label?: string;
  hidden?: boolean;
  by?: string;
  origin?: "human" | "ai";
  at?: string;
}

/** Every kept node measured against the layout now (Niulang D0123: re-measured on read). */
export function liveMeasurements(db: Layout, nodes: readonly LayoutMeasurementNode[], prov: (n: LayoutMeasurementNode) => { by?: string; origin?: "human" | "ai"; at?: string } = () => ({})): LayoutMeasurement[] {
  return nodes.map((n) => {
    const a = resolveAnchor(db, n.uses.a, n.from), b = resolveAnchor(db, n.uses.b, n.to);
    const c = n.uses.c ? resolveAnchor(db, n.uses.c, n.third) : undefined;
    const lost = [a, b, c].filter((x) => x?.lost).map((x) => x!.lost!);
    return {
      id: n.id, name: n.name, from: a.at, to: b.at, ...(c ? { third: c.at, angle: angleAt(a.at, b.at, c.at) } : {}),
      between: [a.words, b.words, ...(c ? [c.words] : [])], numbers: measureBetween(a.at, b.at),
      state: lost.length ? "lost" : "ok", ...(lost.length ? { why: lost.join("; ") } : {}),
      uses: n.uses, ...(n.label ? { label: n.label } : {}), ...(n.hidden ? { hidden: true } : {}), ...prov(n),
    };
  });
}
