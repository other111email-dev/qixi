/**
 * Drag a placed footprint with its tracks following (batch 36 q1): the track ends attached to the dragged
 * parts' pads go with the pads, the rest of each track stays and bends at 45° to meet them. Move (Ctrl+drag,
 * the `move` op) still moves the parts alone.
 *
 * Reimplemented from KiCad 9.0.8 (read, not copied; D0023):
 * - Which items: pcbnew/tools/edit_tool.cpp EDIT_TOOL::Drag → ROUTER_TOOL::InlineDrag
 *   (pcbnew/router/router_tool.cpp) puts every pad of the selected footprints in the drag set; footprints
 *   cannot be dragged at a free angle (ROUTER_TOOL::CanInlineDrag), so the 45° mode is the only one.
 * - What follows: pcbnew/router/pns_component_dragger.cpp COMPONENT_DRAGGER::Start / Drag. A track is
 *   attached to a pad when one of its ends is the pad's joint, or an end with no other track on it lies on the
 *   pad on the same layer and net (the "extra joints"; its offset from the pad is kept). A track whose other
 *   end is also on a dragged pad is "fixed": it moves whole with the parts. Every other attached track has
 *   its attached end dragged with LINE::DragCorner (pcbnew/router/pns_line.cpp LINE::dragCorner45 and
 *   dragCornerInternal), which keeps the track's start and bends its tail with
 *   DIRECTION_45::BuildInitialTrace (libs/kimath/src/geometry/direction_45.cpp, the mitered 45° corner).
 *
 * Lines (batch 37 s5, Ben: "i don't like the kink. can we make it so no kink?"): the dragged end belongs to a
 * line, the pieces joined end to end (NODE::AssembleLine, see attachedTracks), and the whole line is reshaped,
 * so a KiCad import's two-point pieces bend as one track, with no dogleg at the pad. The result is written back
 * as pieces (followGeometry); the reshaped pieces are checked for clearance (followClearance).
 *
 * Differences (FITTED):
 * - AssembleLine's stop rules are from the spec and memory (pns_node.cpp isn't in the local checkout); arcs
 *   are not joined into lines.
 * - No LINE::snapDraggedCorner (the drag's offset is already on the grid), no shove or walkaround around
 *   obstacles (KiCad's component drag doesn't shove either: COMPONENT_DRAGGER::Drag only replaces lines).
 * - Arc tracks follow only when both ends are on dragged pads (they move whole); an arc with one end on a
 *   dragged pad stays (KiCad would re-shape it), so the ratsnest shows the break.
 *
 * Portable (D0019).
 */
import type { LayoutCommand } from "./commands.ts";
import { blockOf, blocksOf } from "./blocks.ts";
import { collectDrcItems, type DrcItem } from "./drc.ts";
import { type Geom, type Layout, type LayoutShape, type NmPoint, topCell } from "./model.ts";
import { featureDistance, pointInPolys, pointSegDist2, type Feature, type Pt } from "./poly.ts";
import { constraint, resolveRules, type RuleSet } from "./rules.ts";

// ---- DIRECTION_45 (libs/kimath/include/geometry/direction45.h) --------------------------------------

/** One of the eight directions N = 0, NE = 1, … NW = 7 (y down in the database, as KiCad's world), or −1 for none. */
export function dir45(v: Pt): number {
  if (v.x === 0 && v.y === 0) return -1;
  // As DIRECTION_45::construct_: y flipped, the angle from north clockwise, rounded to the nearest 45°.
  let mag = 360 - (180 / Math.PI) * Math.atan2(-v.y, v.x) + 90;
  if (mag >= 360) mag -= 360;
  if (mag < 0) mag += 360;
  let d = Math.floor((mag + 22.5) / 45);
  if (d >= 8) d -= 8;
  return d;
}
const diagonal = (d: number) => d >= 0 && d % 2 === 1;
/** DIRECTION_45::Angle == ANG_OBTUSE: the two directions are 45° apart. */
const obtuse = (a: number, b: number) => a >= 0 && b >= 0 && (Math.abs(a - b) === 1 || Math.abs(a - b) === 7);

/**
 * Two segments from `a` to `b` at 45°: straight then diagonal, or diagonal first (DIRECTION_45::BuildInitialTrace,
 * CORNER_MODE::MITERED_45). One segment when `b` is straight or exactly diagonal from `a`.
 */
export function initialTrace(a: Pt, b: Pt, startDiagonal: boolean): Pt[] {
  const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
  const sw = Math.sign(b.x - a.x), sh = Math.sign(b.y - a.y);
  if (w === 0 || h === 0 || w === h) return [a, b];
  const straight = w > h ? { x: (w - h) * sw, y: 0 } : { x: 0, y: sh * (h - w) };
  const diag = w > h ? { x: h * sw, y: h * sh } : { x: sw * w, y: sh * w };
  const m = startDiagonal ? diag : straight;
  return [a, { x: a.x + m.x, y: a.y + m.y }, b];
}

/** SHAPE_LINE_CHAIN::Simplify: no repeated points, no point in the middle of a straight run. */
export function simplifyChain(pts: Pt[]): Pt[] {
  const out: Pt[] = [];
  for (const p of pts) if (!out.length || out[out.length - 1]!.x !== p.x || out[out.length - 1]!.y !== p.y) out.push(p);
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]!, b = out[i]!, c = out[i + 1]!;
    // Collinear and b between a and c (a U-turn stays).
    if ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x) === 0 && (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) >= 0) out.splice(i, 1);
  }
  return out;
}

/**
 * The chain with its last point dragged to `p` (pns_line.cpp dragCornerInternal): walking back from the last
 * segment, the first segment from whose start a 45° two-segment way to `p` sets off in the segment's own
 * direction (or 45° off the one before it) keeps everything before it; failing all, one way from the start.
 * As a kept prefix (s5): `origin[0..keep]` stay as they were, then `tail` (not repeating `origin[keep]`).
 */
export function dragTail(origin: Pt[], p: Pt): { keep: number; tail: Pt[] } {
  if (origin.length === 1) return { keep: 0, tail: initialTrace(origin[0]!, p, false).slice(1) };
  const seg = (i: number) => dir45({ x: origin[i + 1]!.x - origin[i]!.x, y: origin[i + 1]!.y - origin[i]!.y });
  if (origin.length === 2) return { keep: 0, tail: initialTrace(origin[0]!, p, diagonal(seg(0))).slice(1) };
  for (let i = origin.length - 2; i >= 0; i--) {
    const dStart = seg(i), dPrev = i > 0 ? seg(i - 1) : -1;
    // BuildInitialTrace on a defined direction starts diagonal exactly when that direction is diagonal.
    const path = initialTrace(origin[i]!, p, diagonal(dStart));
    const first = dir45({ x: path[1]!.x - path[0]!.x, y: path[1]!.y - path[0]!.y });
    if (first >= 0 && (first === dStart || obtuse(first, dPrev))) return { keep: i, tail: path.slice(1) };
  }
  return { keep: 0, tail: initialTrace(origin[0]!, p, diagonal(seg(origin.length - 2))).slice(1) };
}

/** `dragTail` as one simplified chain (LINE::dragCorner45's path.Simplify()). */
export function dragLastPoint(origin: Pt[], p: Pt): Pt[] {
  const { keep, tail } = dragTail(origin, p);
  return simplifyChain([...origin.slice(0, keep + 1), ...tail]);
}

/** LINE::dragCorner45 on an end: index 0 drags the first point (the chain reversed), else the last. */
export function dragEnd(points: Pt[], end: 0 | 1, p: Pt): Pt[] {
  return end === 1 ? dragLastPoint(points, p) : dragLastPoint([...points].reverse(), p).reverse();
}

// ---- Which tracks follow -------------------------------------------------------------------------------

/** Distance from a point to a pad's copper (≤ 0 inside), as route.ts pointFeatureDistance. */
function padDistance(p: Pt, f: Feature): number {
  let d2 = Infinity;
  for (const [a, b] of f.segs ?? []) d2 = Math.min(d2, pointSegDist2(p, a, b));
  for (const r of f.rings ?? []) for (let i = 0; i < r.length; i++) d2 = Math.min(d2, pointSegDist2(p, r[i]!, r[(i + 1) % r.length]!));
  const d = Math.sqrt(d2);
  if (f.rings?.length && pointInPolys(f.rings, p)) return -d - f.r;
  return d - f.r;
}

const ends = (g: Geom): [Pt, Pt] | undefined => (g.type === "path" ? [g.points[0]!, g.points[g.points.length - 1]!] : g.type === "arc" ? [g.start, g.end] : undefined);
const add = (p: NmPoint, by: NmPoint): NmPoint => ({ x: p.x + by.x, y: p.y + by.y });
const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
type Track = LayoutShape & { id: string };
type PathGeom = Extract<Geom, { type: "path" }>;

/**
 * One line on the dragged parts' pads (COMPONENT_DRAGGER's DRAGGED_CONNECTION, its origLine from
 * NODE::AssembleLine): the track pieces joined end to end, from the pad outward.
 */
export interface AttachedTrack {
  /** The pieces from the pad outward; `rev`: the piece's stored points run toward the pad. */
  pieces: { shape: Track; rev: boolean }[];
  /** The line's points from the pad end outward (a path line; empty for an arc). */
  points: Pt[];
  /** Where piece k starts in `points`. */
  starts: number[];
  /** Its far end is on a dragged pad too: the whole line moves with the parts (COMPONENT_DRAGGER's m_fixedItems). */
  fixed: boolean;
}

/**
 * What a drag does to one track piece: moved whole (`fixed`), reshaped (`bent`) or gone (`removed`: the line no
 * longer needs it; `geom` is the piece as it was). `line` numbers the line it belongs to; `clash` says which
 * clearance a reshaped piece breaks (preview and history line; the drop still goes through, as KiCad's drag).
 */
export interface FollowingTrack {
  id: string;
  geom: Geom;
  how: "fixed" | "bent" | "removed";
  line: number;
  layer: string;
  net: string | null;
  clash?: string;
}

/**
 * The top cell's lines attached to the named instances' pads (COMPONENT_DRAGGER::Start above), where they are now.
 * The costly half (every pad's copper): a gesture works it out once at the press, then `followGeometry` per move.
 * Only tracks with an id (every track a command made or the import gave one).
 *
 * A line (NODE::AssembleLine, s5): from the piece on the pad, the next piece is the other one at its far end
 * when exactly two track ends meet there, both straight tracks of the same width (JOINT::IsLineCorner), and
 * no via or pad is at that point. Layers and nets are part of the joint, so a line never changes either.
 * FITTED: pns_node.cpp / pns_joint.h aren't in the local KiCad checkout (sparse, no download at night); this
 * is the documented behaviour (the batch 37 s5 spec) and from memory, not re-read. Arcs aren't joined into
 * lines (a line stops at one), and a joint inside a pad's copper stops the line too (KiCad links a pad only
 * at its centre).
 */
export function attachedTracks(db: Layout, names: string[], skip: Iterable<string> = []): AttachedTrack[] {
  if (db.technology.kind !== "pcb" || !names.length) return [];
  // Tracks the same edit moves itself (selected with the parts: a `move_shape`) are left to that move (q1 review).
  const skipped = new Set(skip);
  const moving = new Set(names);
  const items = collectDrcItems(db);
  const allPads = items.filter((i): i is DrcItem & { owner: string } => i.kind === "pad" && !!i.owner);
  const pads = allPads.filter((p) => moving.has(p.owner) || moving.has(blockOf(db, p.owner)?.name ?? ""));
  if (!pads.length) return [];
  const tracks = topCell(db).shapes.filter((s): s is Track => s.purpose === "track" && !!s.id && (s.geom.type === "path" || s.geom.type === "arc"));
  // Which track ends sit at each point on a layer and net (a joint), and where the vias are.
  const key = (layer: string, net: string | null | undefined, p: Pt) => `${layer}|${net ?? ""}|${p.x},${p.y}`;
  const joint = new Map<string, Track[]>();
  for (const s of tracks) for (const e of ends(s.geom) ?? []) (joint.get(key(s.layer, s.net, e)) ?? joint.set(key(s.layer, s.net, e), []).get(key(s.layer, s.net, e))!).push(s);
  const vias = new Set(items.filter((i) => i.kind === "via" && i.feature.segs?.length).map((i) => key(i.layer, i.net, i.feature.segs![0]![0])));
  const half = (g: Geom) => (g.type === "path" || g.type === "arc" ? g.width / 2 : 0);
  const onDragged = (s: LayoutShape, e: Pt): boolean =>
    pads.some((p) => {
      if (p.layer !== s.layer || (p.net ?? null) !== (s.net ?? null)) return false;
      const d = padDistance(e, p.feature);
      // On the pad (its joint), or an end alone on the pad that touches it (KiCad's "extra joints").
      return d <= 0 || (d < half(s.geom) && (joint.get(key(s.layer, s.net, e))?.length ?? 0) <= 1);
    });
  const onAnyPad = (s: LayoutShape, e: Pt) => allPads.some((p) => p.layer === s.layer && (p.net ?? null) === (s.net ?? null) && padDistance(e, p.feature) <= 0);
  /** The piece that carries the line on past `s`'s end `e`, if `e` is a plain corner of a line. */
  const next = (s: Track, e: Pt): Track | undefined => {
    const at = joint.get(key(s.layer, s.net, e)) ?? [];
    if (at.length !== 2) return undefined;
    const o = at[0] === s ? at[1]! : at[0]!;
    if (o === s || o.geom.type !== "path" || s.geom.type !== "path" || o.geom.width !== s.geom.width || skipped.has(o.id)) return undefined;
    if (vias.has(key(s.layer, s.net, e)) || onAnyPad(s, e)) return undefined;
    return o;
  };
  const claimed = new Set<string>();
  const out: AttachedTrack[] = [];
  for (const s of tracks) {
    if (skipped.has(s.id) || claimed.has(s.id)) continue;
    const [a, b] = ends(s.geom)!;
    const atA = onDragged(s, a), atB = onDragged(s, b);
    if (!atA && !atB) continue;
    if (s.geom.type === "arc") {
      // FITTED: an arc moves only when it runs straight between two dragged pads; with one end on one it stays.
      if (atA && atB) (claimed.add(s.id), out.push({ pieces: [{ shape: s, rev: false }], points: [], starts: [0], fixed: true }));
      continue;
    }
    // Walk the line out from the pad end (A when it's on a dragged pad, else B).
    const rev0 = !atA;
    const pieces = [{ shape: s, rev: rev0 }];
    const pts0 = (s.geom as PathGeom).points;
    const points: Pt[] = rev0 ? [...pts0].reverse() : [...pts0];
    const starts = [0];
    const seen = new Set([s.id]);
    for (let cur: Track = s; !(atA && atB); ) {
      // next() stops at any pad (dragged or not), a via, a junction, a change of width.
      const o = next(cur, points[points.length - 1]!);
      if (!o || seen.has(o.id) || claimed.has(o.id)) break;
      const op = (o.geom as PathGeom).points;
      const rev = !same(op[0]!, points[points.length - 1]!);
      starts.push(points.length - 1);
      points.push(...(rev ? [...op].reverse() : op).slice(1));
      pieces.push({ shape: o, rev });
      seen.add(o.id);
      cur = o;
    }
    const fixed = onDragged(pieces[pieces.length - 1]!.shape, points[points.length - 1]!);
    for (const p of pieces) claimed.add(p.shape.id);
    out.push({ pieces, points, starts, fixed });
  }
  return out;
}

/**
 * The attached lines' pieces once the parts have moved by `by` (COMPONENT_DRAGGER::Drag above: a fixed line moves
 * whole; every other line has its pad end dragged with LINE::DragCorner and replaces the original line).
 *
 * Written back as pieces (s5; no format change): the pieces the drag keeps (dragCornerInternal's prefix) stay as
 * they are, ids and all; the piece the kept corner falls in (or the one starting there) is cut at the corner and
 * takes the new tail as one path (the KiCad export writes a path as segments); the pieces past it, toward the
 * pad, are removed (one undo brings them back). FITTED: KiCad simplifies the whole line and commits new
 * segments; here only the reshaped piece is simplified, so pieces nobody moved keep their ids and file lines.
 */
export function followGeometry(attached: AttachedTrack[], by: NmPoint): FollowingTrack[] {
  if (!by.x && !by.y) return [];
  const out: FollowingTrack[] = [];
  attached.forEach((t, line) => {
    if (t.fixed) {
      for (const { shape } of t.pieces) {
        const g = shape.geom;
        if (g.type === "path") out.push({ id: shape.id, geom: { ...g, points: g.points.map((p) => add(p, by)) }, how: "fixed", line, layer: shape.layer, net: shape.net ?? null });
        else if (g.type === "arc") out.push({ id: shape.id, geom: { ...g, start: add(g.start, by), mid: add(g.mid, by), end: add(g.end, by) }, how: "fixed", line, layer: shape.layer, net: shape.net ?? null });
      }
      return;
    }
    // In reverse (far end first, the pad end last), as LINE::dragCorner45 does for index 0.
    const n = t.points.length;
    const R = [...t.points].reverse();
    const { keep, tail } = dragTail(R, add(t.points[0]!, by));
    const fresh = simplifyChain([R[keep]!, ...tail]);
    // Piece k spans R[a_k .. b_k]; walk them far end first. The first piece past the kept corner takes the new tail.
    let host = true;
    for (let k = t.pieces.length - 1; k >= 0; k--) {
      const { shape, rev } = t.pieces[k]!;
      const a = n - 1 - (k + 1 < t.starts.length ? t.starts[k + 1]! : n - 1), b = n - 1 - t.starts[k]!;
      if (b <= keep) continue; // kept as it is
      const g = shape.geom as PathGeom;
      const pts = host ? simplifyChain([...R.slice(a, keep), ...fresh]) : [];
      host = false;
      // Stored order: a piece stored against the outward run (rev) is stored in R's order.
      if (pts.length >= 2) out.push({ id: shape.id, geom: { ...g, points: rev ? pts : [...pts].reverse() }, how: "bent", line, layer: shape.layer, net: shape.net ?? null });
      else out.push({ id: shape.id, geom: g, how: "removed", line, layer: shape.layer, net: shape.net ?? null });
    }
  });
  return out;
}

// ---- Clearance of the reshaped pieces (the live preview and the history line, s5) ------------------------

/** What the reshaped pieces are checked against, worked out once per press with the lines. */
export interface DragObstacles {
  items: (DrcItem & { by?: boolean })[];
  rules: RuleSet;
  boardMin: number;
}

/**
 * The copper the dragged lines' new pieces must keep clear of: pads (the dragged parts' pads where they will be),
 * vias and the other tracks. FITTED: zones are left out (they are refilled around the tracks), and the rules are
 * the layout's own (technology and KiCad defaults) unless the caller passes the project's.
 */
export function dragObstacles(db: Layout, names: string[], attached: AttachedTrack[], rules: RuleSet = resolveRules(db)): DragObstacles {
  const moving = new Set(names);
  const mine = new Set(attached.flatMap((t) => t.pieces.map((p) => p.shape.id)));
  // Everything in a dragged block goes with it (D0541): its objects' ids begin with the block's.
  const heads = blocksOf(db).filter((b) => moving.has(b.name)).flatMap((b) => [`${b.id ?? b.name}/`, `${b.name}/`]);
  const inMoving = (i: DrcItem) => heads.some((h) => i.obj?.startsWith(h) || i.owner?.startsWith(h));
  const items = collectDrcItems(db)
    .filter((i) => (i.kind === "pad" || i.kind === "via" || i.kind === "track") && !(i.kind === "track" && i.obj && mine.has(i.obj)))
    .map((i) => ((i.kind === "pad" && i.owner && moving.has(i.owner)) || inMoving(i) ? { ...i, by: true } : i));
  return { items, rules, boardMin: rules.rules.find((r) => r.id === "setup:min_clearance")?.min ?? 0 };
}

const moveFeature = (f: Feature, by: Pt): Feature => ({
  r: f.r,
  ...(f.segs ? { segs: f.segs.map(([a, b]) => [add(a, by), add(b, by)] as [Pt, Pt]) } : {}),
  ...(f.rings ? { rings: f.rings.map((r) => r.map((p) => add(p, by))) } : {}),
});
const mm = (nm: number) => `${(Math.round(nm / 1e3) / 1e3).toString()} mm`;

/**
 * The following pieces with `clash` set where a reshaped (`bent`) piece comes closer to another net's
 * copper than the clearance rule allows (constraint "clearance" between the two, a pad's own clearance winning
 * as in drc.ts clearanceFor). Only the changed pieces are checked; the drop goes through either way.
 */
export function followClearance(obs: DragObstacles, follow: FollowingTrack[], by: NmPoint): FollowingTrack[] {
  const moved = new Map<string, Feature>();
  return follow.map((f) => {
    if (f.how !== "bent" || f.geom.type !== "path") return f;
    const g = f.geom;
    const { layer, net } = f;
    const me: Feature = { segs: g.points.slice(1).map((q, k) => [g.points[k]!, q] as [Pt, Pt]), r: g.width / 2 };
    for (const o of obs.items) {
      if (o.layer !== layer) continue;
      if ((o.net ?? null) === (net ?? null) && net !== null) continue;
      const need = Math.max(constraint(obs.rules, "clearance", { net, kind: "track", layer }, { net: o.net, kind: o.kind as "pad" | "via" | "track", layer: o.layer })?.min ?? 0, o.clearanceOverride !== undefined ? Math.max(o.clearanceOverride, obs.boardMin) : 0);
      const of = o.by ? (moved.get(o.id) ?? moved.set(o.id, moveFeature(o.feature, by)).get(o.id)!) : o.feature;
      const d = featureDistance(me, of, need).d;
      if (d < need) return { ...f, clash: `${mm(Math.max(0, d))} from ${o.label} (clearance ${mm(need)})` };
    }
    return f;
  });
}

/** Both halves at once: the tracks that follow the named parts moved by `by`, the reshaped ones checked for clearance (`rules`: default the layout's own). */
export function followingTracks(db: Layout, names: string[], by: NmPoint, skip: Iterable<string> = [], rules?: RuleSet): FollowingTrack[] {
  if (!by.x && !by.y) return [];
  const attached = attachedTracks(db, names, skip);
  const follow = followGeometry(attached, by);
  return follow.some((f) => f.how === "bent") ? followClearance(dragObstacles(db, names, attached, rules), follow, by) : follow;
}

/** The commands that make the tracks follow: `set_shape`, or `remove_shape` for a piece the line no longer needs (run them after the parts have moved; any order works). */
export function followCommands(cell: string, follow: FollowingTrack[]): LayoutCommand[] {
  return follow.map((f): LayoutCommand => (f.how === "removed" ? { op: "remove_shape", cell, id: f.id } : { op: "set_shape", cell, id: f.id, geom: f.geom }));
}

/** For words: how many lines followed, moved whole, or went (all their pieces removed). */
export function followSummary(follow: FollowingTrack[]): { bent: number; whole: number; gone: number; clashes: string[] } {
  const lines = new Map<number, FollowingTrack[]>();
  for (const f of follow) (lines.get(f.line) ?? lines.set(f.line, []).get(f.line)!).push(f);
  let bent = 0, whole = 0, gone = 0;
  for (const l of lines.values()) {
    if (l.every((f) => f.how === "fixed")) whole++;
    else if (l.every((f) => f.how === "removed")) gone++;
    else bent++;
  }
  return { bent, whole, gone, clashes: [...new Set(follow.flatMap((f) => (f.clash ? [f.clash] : [])))] };
}
