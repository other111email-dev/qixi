/**
 * Where tracks meet pads (D0311–D0314, batch 13 items 8 and 9): pad anchors for the router and the Path
 * tool, and the DRC checks for joins that leave slivers or acid traps.
 *
 * **Pad anchors** (`padAnchors`). KiCad 9.0.8's router snaps a track end to a pad's position:
 * pcbnew/router/pns_tool_base.cpp, TOOL_BASE::snapToItem returns `solid->Anchor( 0 )` for a pad (a SOLID
 * whose AnchorPoints are empty; pns_kicad_iface.cpp syncPad sets its position). Its optimizer then picks
 * the pad exit from OPTIMIZER::rectBreakouts (pns_optimizer.cpp): straight out of the centre along x and
 * y, and for an oblong pad diagonal exits that start at the centre ± `(long − short) / 2` along the long
 * axis. Those three points (centre and the two long-axis points) are our anchors; reimplemented, not
 * copied (D0023). Ours: offset pads anchor at their copper's centre (KiCad's `Anchor(0)` is the hole
 * position and smartPadsSingle skips offset pads), so a track always lands on copper. Custom and round
 * pads: the centre only.
 *
 * **Checks** (`joinFindings`, run by drc.ts):
 * - `copper_sliver`: KiCad's own (pcbnew/drc/drc_test_provider_sliver_checker.cpp,
 *   DRC_TEST_PROVIDER_SLIVER_CHECKER::Run): on the union of a copper layer's items, a convex outline
 *   vertex whose arms meet at less than 20° (ADVANCED_CFG m_SliverAngleTolerance) with the chord between
 *   the neighbouring vertices longer than 0.08 mm (m_SliverWidthTolerance); points closer than 0.0008 mm
 *   (m_SliverMinimumLength) are stepped over (common/advanced_config.cpp defaults). KiCad checks outlines
 *   only (not holes) and so do we. Warning, as KiCad.
 * - `acid_trap` (ours; KiCad has none): where the outline of a track crosses the outline of a pad or
 *   another track of its net, the two edges leave a notch outside both. Walking out of the notch along
 *   each edge, the gap to the other item stays narrower than the acid-trap width for some distance; when
 *   that distance is at least the acid-trap depth on both edges, it's a trap (etchant pools there; Ben,
 *   2026-11-27: "sharp negative spaces, probably won't pass drc at some fabs"). Also an acute bend inside
 *   one track. A straight wedge is a trap when `width / sin(angle) ≥ depth`: with the defaults (0.1 mm,
 *   0.2 mm) below 30°; a track entering a pad square or at 45° is not one.
 * - `track_end_off_pad` (ours, warning): a track ends on a pad of its net, but its round end isn't wholly
 *   inside the pad (the end isn't at a pad anchor or near one). Ends that join another track or a via are
 *   joints, not ends, and are skipped.
 * - `track_pad_overlap` (ours, error): a track ends on a pad of its net, but its end reaches less than the
 *   minimum overlap into the pad: after etching, the joint may be a neck or not there at all.
 * Thresholds are rules (rules.ts, `acid_trap`, `acid_trap_depth`, `pad_overlap`, `copper_sliver`): from the
 * technology's copper spacing (D0248) when it has one, else FITTED numbers; JLCPCB publishes no acid-trap
 * or overlap limits (read 2026-11-27, jlcpcb.com/capabilities/pcb-capabilities).
 *
 * PCB and package substrates. IC cells don't get these: IC decks check notches as same-polygon spacing
 * (the general `spacing` check), and IC metal has no pads in this sense.
 *
 * Portable (D0019).
 */
import type { Xform } from "./geometry.ts";
import { type Box, closestOnSeg, featureBox, featurePolys, type Feature, pointInPolys, pointSegDist2, type Polys, type Pt, unionAll } from "./poly.ts";

// ------------------------------------------------------------------------------------------- anchors

/** What `padAnchors` needs of a pad item (a DrcItem or a RouteItem). */
export interface AnchoredPad {
  feature: Feature;
  pad?: { shape: string; size: { w: number; h: number }; frame?: Xform };
}

/** A pad's anchors in top-cell nm: its centre first, then (oblong pads) the two points on its long axis. */
export function padAnchors(it: AnchoredPad): Pt[] {
  const p = it.pad;
  const b = featureBox(it.feature);
  const R = (q: Pt): Pt => ({ x: Math.round(q.x), y: Math.round(q.y) });
  if (!p?.frame) return [R({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 })];
  const out = [R(p.frame({ x: 0, y: 0 }))];
  const { w, h } = p.size;
  // rectBreakouts' d_offset: (s.x − s.y) / 2 on the long axis.
  const d = Math.abs(w - h) / 2;
  if (p.shape !== "circle" && p.shape !== "custom" && d > 0.02 * Math.max(w, h)) {
    for (const s of [1, -1]) out.push(R(p.frame(w > h ? { x: s * d, y: 0 } : { x: 0, y: s * d })));
  }
  return out;
}

/**
 * Ways from a point to a target with no more than one bend, 45° postures first (KiCad's
 * DIRECTION_45::BuildInitialTrace, common/geometry/direction45.cpp, makes the two: straight then
 * diagonal, and diagonal then straight), then the straight line. Each is a point list from `c` to `a`.
 */
export function postures(c: Pt, a: Pt): Pt[][] {
  const dx = a.x - c.x, dy = a.y - c.y;
  if (!dx && !dy) return [[c]];
  if (!dx || !dy || Math.abs(dx) === Math.abs(dy)) return [[c, a]];
  const sx = Math.sign(dx), sy = Math.sign(dy), ax = Math.abs(dx), ay = Math.abs(dy);
  const k1 = ax > ay ? { x: a.x - sx * ay, y: c.y } : { x: c.x, y: a.y - sy * ax };
  const k2 = ax > ay ? { x: c.x + sx * ay, y: a.y } : { x: a.x, y: c.y + sy * ax };
  return [[c, k1, a], [c, k2, a], [c, a]];
}

/** The interior angle at `b` between `a`–`b`–`c` is acute (the path turns back by more than 90°). */
export const acuteAt = (a: Pt, b: Pt, c: Pt): boolean => (b.x - a.x) * (c.x - b.x) + (b.y - a.y) * (c.y - b.y) < 0;

// -------------------------------------------------------------------------------------------- checks

/** The parts of a DrcItem the join checks read (kept loose so drc.ts can pass its items). */
export interface JoinItem {
  id: string;
  label: string;
  kind: string;
  layer: string;
  net: string | null;
  feature: Feature;
  node: string;
  width?: number;
  pad?: { shape: string; size: { w: number; h: number }; frame?: Xform };
}

export interface JoinThresholds {
  /** A same-net gap narrower than this… */
  trapWidth: number;
  /** …that runs at least this deep is an acid trap. */
  trapDepth: number;
  /** A track end reaches at least this far into its pad. */
  minOverlap: number;
  /** KiCad's sliver width tolerance (chord), angle 20°, minimum edge length. */
  sliverWidth: number;
  sliverAngle: number;
  sliverMinLength: number;
  tol: number;
}

export interface JoinFinding {
  check: "acid_trap" | "track_end_off_pad" | "track_pad_overlap" | "copper_sliver";
  message: string;
  at: Pt;
  box: Box;
  layer: string;
  items: JoinItem[];
  actual?: number;
  required?: number;
}

const dist = (p: Pt, q: Pt) => Math.hypot(p.x - q.x, p.y - q.y);
const fmt = (nm: number) => `${+(nm / 1e6).toFixed(3)} mm`;
const around = (p: Pt, r: number): Box => ({ x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r });

/** Distance from a point to the nearest edge of some rings. */
function edgeDist(p: Pt, rings: Polys): { d: number; q: Pt } {
  let d2 = Infinity, q = p;
  for (const r of rings) for (let i = 0; i < r.length; i++) {
    const a = r[i]!, b = r[(i + 1) % r.length]!;
    const e = pointSegDist2(p, a, b);
    if (e < d2) (d2 = e), (q = closestOnSeg(p, a, b));
  }
  return { d: Math.sqrt(d2), q };
}

/** Proper crossings of two rings' edges: the point, and the edge index in each. */
function crossings(a: Polys, b: Polys): { p: Pt; ra: number; ia: number; rb: number; ib: number }[] {
  const out: { p: Pt; ra: number; ia: number; rb: number; ib: number }[] = [];
  a.forEach((ra, ka) => {
    for (let i = 0; i < ra.length; i++) {
      const p0 = ra[i]!, p1 = ra[(i + 1) % ra.length]!;
      const bx0 = Math.min(p0.x, p1.x), bx1 = Math.max(p0.x, p1.x), by0 = Math.min(p0.y, p1.y), by1 = Math.max(p0.y, p1.y);
      b.forEach((rb, kb) => {
        for (let j = 0; j < rb.length; j++) {
          const q0 = rb[j]!, q1 = rb[(j + 1) % rb.length]!;
          if (Math.max(q0.x, q1.x) < bx0 || Math.min(q0.x, q1.x) > bx1 || Math.max(q0.y, q1.y) < by0 || Math.min(q0.y, q1.y) > by1) continue;
          const rx = p1.x - p0.x, ry = p1.y - p0.y, sx = q1.x - q0.x, sy = q1.y - q0.y;
          const den = rx * sy - ry * sx;
          if (Math.abs(den) < 1e-9 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) continue; // parallel
          const t = ((q0.x - p0.x) * sy - (q0.y - p0.y) * sx) / den, u = ((q0.x - p0.x) * ry - (q0.y - p0.y) * rx) / den;
          if (t <= 0 || t >= 1 || u <= 0 || u >= 1) continue;
          out.push({ p: { x: p0.x + t * rx, y: p0.y + t * ry }, ra: ka, ia: i, rb: kb, ib: j });
        }
      });
    }
  });
  return out;
}

/**
 * From a crossing on edge `i` of `ring`, walk along the ring in the direction that leaves `other`, and
 * say how far the gap to `other` stays narrower than `width` (up to `limit`). Returns the depth and the
 * direction taken (unit vector).
 */
function notchDepth(ring: Pt[], own: Polys, i: number, p: Pt, other: Polys, width: number, limit: number, step: number): { depth: number; dir: Pt } {
  const n = ring.length;
  const a = ring[i]!, b = ring[(i + 1) % n]!;
  const len = dist(a, b) || 1;
  const fwd = { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
  const probe = Math.min(step, len / 4, 1000);
  const ahead = { x: p.x + fwd.x * probe, y: p.y + fwd.y * probe };
  const forward = !pointInPolys(other, ahead, false);
  const dir = forward ? fwd : { x: -fwd.x, y: -fwd.y };
  // The walk: from p to the next vertex, and on round the ring.
  let s = 0;
  let cur = p;
  let k = forward ? (i + 1) % n : i;
  for (let guard = 0; guard < 2 * n + 2; guard++) {
    const next = ring[k]!;
    const seg = dist(cur, next);
    for (let t = step; t < seg + step; t += step) {
      const tt = Math.min(t, seg);
      const q = { x: cur.x + ((next.x - cur.x) * tt) / (seg || 1), y: cur.y + ((next.y - cur.y) * tt) / (seg || 1) };
      const depth = s + tt;
      if (pointInPolys(other, q, false)) return { depth, dir }; // closed again: a pocket narrower than width
      const e = edgeDist(q, other);
      if (e.d >= width) return { depth, dir };
      // The narrow part must be a gap: between q and the other's edge, outside both (not copper of either).
      const m = { x: (q.x + e.q.x) / 2, y: (q.y + e.q.y) / 2 };
      if (e.d > 2 && (pointInPolys(own, m, false) || pointInPolys(other, m, false))) return { depth, dir };
      if (depth >= limit) return { depth, dir };
      if (tt === seg) break;
    }
    s += seg;
    cur = next;
    k = forward ? (k + 1) % n : (k - 1 + n) % n;
  }
  return { depth: s, dir };
}

/** Track ends: the first and last points of a track's centre line. */
const trackEnds = (t: JoinItem): [Pt, Pt] | undefined => {
  const sg = t.feature.segs;
  return sg?.length ? [sg[0]![0], sg[sg.length - 1]![1]] : undefined;
};

/** Signed distance from a point to a feature's copper (negative inside). */
function signedDist(p: Pt, f: Feature): number {
  let d2 = Infinity;
  for (const [a, b] of f.segs ?? []) d2 = Math.min(d2, pointSegDist2(p, a, b));
  for (const r of f.rings ?? []) for (let i = 0; i < r.length; i++) d2 = Math.min(d2, pointSegDist2(p, r[i]!, r[(i + 1) % r.length]!));
  const d = Math.sqrt(d2);
  if (f.rings?.length && pointInPolys(f.rings, p)) return -d - f.r;
  return d - f.r;
}

/**
 * The join checks over copper items (same layer, same net pairs). `near(a)` gives the same-layer items
 * whose boxes are near `a` (drc.ts passes its spatial index).
 */
export function joinFindings(copper: JoinItem[], th: JoinThresholds, on: { acid: boolean; ends: boolean; sliver: boolean }): JoinFinding[] {
  const out: JoinFinding[] = [];
  const polyCache = new Map<string, Polys>();
  const polysOf = (it: JoinItem) => {
    let p = polyCache.get(it.id);
    if (!p) polyCache.set(it.id, (p = featurePolys(it.feature, th.tol)));
    return p;
  };
  const byLayer = new Map<string, JoinItem[]>();
  for (const c of copper) (byLayer.get(c.layer) ?? byLayer.set(c.layer, []).get(c.layer)!).push(c);
  const step = Math.max(th.tol, th.trapWidth / 10);

  for (const [layer, list] of byLayer) {
    const tracks = list.filter((t) => t.kind === "track" && t.net);
    const others = list.filter((t) => t.net && (t.kind === "pad" || t.kind === "track" || t.kind === "via"));
    const touching = (t: JoinItem) => {
      const bt = featureBox(t.feature);
      return others.filter((o) => o !== t && o.net === t.net && featureBox(o.feature).x0 <= bt.x1 && bt.x0 <= featureBox(o.feature).x1 && featureBox(o.feature).y0 <= bt.y1 && bt.y0 <= featureBox(o.feature).y1);
    };

    for (const t of tracks) {
      const near = touching(t);
      const ends = trackEnds(t);
      const r = t.feature.r;

      // Ends on pads: overlap and anchor.
      if (on.ends && ends) {
        ends.forEach((e, k) => {
          if (k === 1 && dist(ends[0], e) <= 1) return; // a dot: one end
          // A joint (another track's end or a via at this end) isn't an end.
          const joint = near.some((o) => (o.kind === "via" && signedDist(e, o.feature) <= 0) || (o.kind === "track" && trackEnds(o)?.some((q) => dist(q, e) <= Math.max(r, o.feature.r))));
          if (joint) return;
          let best: { pad: JoinItem; depth: number; d: number } | undefined;
          for (const o of near) {
            if (o.kind !== "pad") continue;
            const d = signedDist(e, o.feature);
            if (d >= r) continue; // not touching
            const depth = r - d; // how far the round end reaches into the pad
            if (!best || depth > best.depth) best = { pad: o, depth, d };
          }
          if (!best) return;
          const { pad, depth, d } = best;
          const where = k ? "end" : "start";
          const anchors = padAnchors(pad);
          const nearest = anchors.reduce((m, a) => Math.min(m, dist(a, e)), Infinity);
          if (depth < th.minOverlap) {
            out.push({ check: "track_pad_overlap", message: `${t.label} reaches only ${fmt(Math.max(0, depth))} into ${pad.label}; needs ${fmt(th.minOverlap)} (its ${where} grazes the pad; end it at the pad's centre)`, at: e, box: around(e, Math.max(r * 4, 300_000)), layer, items: [{ ...t, id: `${t.id}:${where}` }, pad], actual: Math.max(0, Math.round(depth)), required: th.minOverlap });
          } else {
            // Wholly inside: d ≤ −r. A pad narrower than the track can't hold its end: accept the anchor itself.
            const inside = d <= -r + 1 || nearest <= Math.max(1000, th.tol);
            if (!inside) out.push({ check: "track_end_off_pad", message: `${t.label} ends ${fmt(Math.round(nearest))} from ${pad.label}'s nearest anchor, its round end partly outside the pad (end it at the pad's centre or on its long axis)`, at: e, box: around(e, Math.max(r * 4, 300_000)), layer, items: [{ ...t, id: `${t.id}:${where}` }, pad], actual: Math.round(nearest), required: 0 });
          }
        });
      }

      // Acid traps where this track's outline crosses a same-net pad's or track's.
      if (on.acid) {
        const pt = polysOf(t);
        for (const o of near) {
          if (o.kind === "via") continue;
          if (o.kind === "track" && o.id < t.id) continue; // each pair once
          const po = polysOf(o);
          const shared = o.kind === "track" ? (trackEnds(o) ?? []).filter((q) => (ends ?? []).some((e) => dist(e, q) <= th.tol * 2)) : [];
          let worst: { at: Pt; depth: number; angle: number } | undefined;
          for (const c of crossings(pt, po)) {
            // Two tracks sharing an end: their end discs coincide; crossings on that disc are rounding, not notches.
            if (shared.some((q) => Math.abs(dist(c.p, q) - Math.max(r, o.feature.r)) <= th.tol * 4 + 2)) continue;
            const a = notchDepth(pt[c.ra]!, pt, c.ia, c.p, po, th.trapWidth, th.trapDepth, step);
            if (a.depth < th.trapDepth) continue;
            const b = notchDepth(po[c.rb]!, po, c.ib, c.p, pt, th.trapWidth, th.trapDepth, step);
            if (b.depth < th.trapDepth) continue;
            const angle = (Math.acos(Math.max(-1, Math.min(1, a.dir.x * b.dir.x + a.dir.y * b.dir.y))) * 180) / Math.PI;
            // A notch opening wider than a right angle is no trap, whatever runs beside it further on.
            if (angle >= 90) continue;
            const depth = Math.min(a.depth, b.depth);
            if (!worst || angle < worst.angle) worst = { at: c.p, depth, angle };
          }
          if (worst) {
            const at = { x: Math.round(worst.at.x), y: Math.round(worst.at.y) };
            out.push({ check: "acid_trap", message: `Acid trap where ${t.label} meets ${o.label}: a ${Math.round(worst.angle)}° notch narrower than ${fmt(th.trapWidth)} for ${fmt(th.trapDepth)} or more (the track meets it at a narrow angle; end it at the pad's centre or meet square or at 45°)`, at, box: around(at, Math.max(th.trapDepth * 3, 300_000)), layer, items: [t, o], actual: Math.round(worst.angle), required: th.trapDepth });
          }
        }
        // An acute bend inside the track itself.
        const sg = t.feature.segs ?? [];
        for (let i = 0; i + 1 < sg.length; i++) {
          const [a, b] = sg[i]!, c = sg[i + 1]![1];
          if (!acuteAt(a, b, c)) continue;
          const u = { x: a.x - b.x, y: a.y - b.y }, v = { x: c.x - b.x, y: c.y - b.y };
          const lu = Math.hypot(u.x, u.y), lv = Math.hypot(v.x, v.y);
          if (!lu || !lv) continue;
          const ang = Math.acos(Math.max(-1, Math.min(1, (u.x * v.x + u.y * v.y) / (lu * lv))));
          // The inner wedge between the two sides: narrower than the width for width / sin(angle) along each arm.
          const deep = th.trapWidth / Math.max(Math.sin(ang), 1e-9);
          if (deep < th.trapDepth || Math.min(lu, lv) - r < th.trapDepth) continue;
          out.push({ check: "acid_trap", message: `Acid trap at a ${Math.round((ang * 180) / Math.PI)}° bend in ${t.label}: the inside of the bend is narrower than ${fmt(th.trapWidth)} for ${fmt(Math.min(deep, Math.min(lu, lv)))}`, at: b, box: around(b, Math.max(th.trapDepth * 3, 300_000)), layer, items: [{ ...t, id: `${t.id}:bend${i + 1}` }], actual: Math.round((ang * 180) / Math.PI), required: th.trapDepth });
        }
      }
    }

    // KiCad's copper sliver check on the layer's union (DRC_TEST_PROVIDER_SLIVER_CHECKER::Run).
    if (on.sliver) {
      const all = unionAll(list.map(polysOf));
      // Joints (two track ends at one point): their end discs coincide but are drawn with differently placed
      // vertices, so the union has tiny crossing spikes on the disc. KiCad's polygons don't (they come out
      // ERROR_INSIDE at ARC_LOW_DEF); ours would be false slivers, so spikes on a joint's disc are skipped.
      const endPts = tracks.flatMap((t) => (trackEnds(t) ?? []).map((e) => ({ e, r: t.feature.r })));
      const joints = endPts.filter((a, i) => endPts.some((b, j) => j !== i && dist(a.e, b.e) <= th.tol * 2));
      const onJoint = (p: Pt) => joints.some((j) => Math.abs(dist(p, j.e) - j.r) <= th.tol * 4 + 2);
      const sq = th.sliverWidth * th.sliverWidth;
      const cosTol = 2 * Math.cos((th.sliverAngle * Math.PI) / 180);
      for (const pts of all) {
        // Outlines only: our normalised rings are outer (+area) and holes (−area); KiCad's Outline() is the outer.
        let area2 = 0;
        for (let i = 0; i < pts.length; i++) area2 += pts[i]!.x * pts[(i + 1) % pts.length]!.y - pts[(i + 1) % pts.length]!.x * pts[i]!.y;
        if (area2 < 0) continue;
        const n = pts.length;
        if (n <= 5) continue;
        const ar = (p: Pt, q: Pt, s: Pt) => (q.y - p.y) * (s.x - q.x) - (q.x - p.x) * (s.y - q.y);
        const locallyInside = (A: number, B: number) => {
          const prev = (n + A - 1) % n, next = (A + 1) % n;
          if (ar(pts[prev]!, pts[A]!, pts[next]!) < 0) return ar(pts[A]!, pts[B]!, pts[next]!) >= 0 && ar(pts[A]!, pts[prev]!, pts[B]!) >= 0;
          return ar(pts[A]!, pts[B]!, pts[prev]!) < 0 || ar(pts[A]!, pts[next]!, pts[B]!) < 0;
        };
        let offset = 1;
        for (let kk = 0; kk < n; kk += offset) {
          const prior = (n + kk - 1) % n;
          let nextI = (kk + 1) % n;
          let p = pts[kk]!;
          const pPrior = pts[prior]!;
          let vPrior = { x: pPrior.x - p.x, y: pPrior.y - p.y };
          let fwd = 1;
          offset = 1;
          while (Math.abs(vPrior.x) < th.sliverMinLength && Math.abs(vPrior.y) < th.sliverMinLength && offset < n) {
            p = pts[(kk + offset++) % n]!;
            vPrior = { x: pPrior.x - p.x, y: pPrior.y - p.y };
          }
          if (offset >= n) break;
          let pAfter = pts[nextI]!;
          let vAfter = { x: pAfter.x - p.x, y: pAfter.y - p.y };
          while (Math.abs(vAfter.x) < th.sliverMinLength && Math.abs(vAfter.y) < th.sliverMinLength && fwd < n) {
            nextI = (kk + fwd++) % n;
            pAfter = pts[nextI]!;
            vAfter = { x: pAfter.x - p.x, y: pAfter.y - p.y };
          }
          if (vPrior.x * vAfter.x + vPrior.y * vAfter.y <= 0) continue; // > 90°
          if (!locallyInside(prior, nextI)) continue;
          const arm1 = vPrior.x ** 2 + vPrior.y ** 2, arm2 = vAfter.x ** 2 + vAfter.y ** 2;
          const opp = (pAfter.x - pPrior.x) ** 2 + (pAfter.y - pPrior.y) ** 2;
          const cosAng = Math.abs((opp - arm1 - arm2) / (Math.sqrt(arm1) * Math.sqrt(arm2)));
          // Ours: the spike must be copper. A point a quarter of the shorter arm in, on the bisector, must be
          // inside some item; otherwise it's an artefact of our polygon union, not of the board (StickHub
          // U1.19's diff pair, 2026-11-27: a spike KiCad doesn't see and no item covers).
          const la = Math.sqrt(arm1), lb = Math.sqrt(arm2);
          const bis = { x: vPrior.x / la + vAfter.x / lb, y: vPrior.y / la + vAfter.y / lb };
          const lbis = Math.hypot(bis.x, bis.y) || 1;
          const inward = { x: p.x + (bis.x / lbis) * Math.min(la, lb) * 0.25, y: p.y + (bis.y / lbis) * Math.min(la, lb) * 0.25 };
          const copper = list.some((it) => signedDist(inward, it.feature) <= 0);
          if (cosAng > cosTol && 2 - cosAng > 1.1920929e-7 && opp > sq && !onJoint(p) && copper) {
            const holder = list.find((it) => signedDist(p, it.feature) <= th.tol * 2) ?? list[0]!;
            out.push({ check: "copper_sliver", message: `Copper sliver on ${layer}: a spike narrower than ${Math.round(th.sliverAngle)}° (${holder.label})`, at: p, box: around(p, 300_000), layer, items: [{ ...holder, id: `${holder.id}:sliver@${Math.round(p.x)},${Math.round(p.y)}` }] });
          }
        }
      }
    }
  }
  return out;
}

