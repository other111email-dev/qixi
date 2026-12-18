/**
 * Arrows in hand-drawn ink (batch 16 item 6, D0353): one finder shared by the ink describer (Zhinü's
 * sheets and boards, every place in both apps, D0074 / D0107) and Niulang's draw-to-model reader
 * (Niulang D0043, D0097), so the words and the 3D reading agree on what is an arrow.
 *
 * What counts as an arrow: a **shaft** (straight or curved, one stroke, not a loop or a scribble) with a
 * **head** at one or both ends. A head is
 * - drawn in the same stroke: the stroke turns sharply back at the tip, one barb or both (tip → barb →
 *   tip → barb), at the end or at the start (the head drawn first, then the shaft); or
 * - a separate stroke near the shaft's end: a "V" or a hook whose points sit behind the tip and on both
 *   sides of the shaft, or two short barbs, one on each side.
 * Heads at both ends make a double arrow (↔). A curved shaft's direction at the tip is its tangent
 * there, not the chord.
 *
 * Scale-free: every threshold is a share of the shaft's length, with the pen width as a floor, so it
 * reads screen px and sheet mm alike. Thresholds are FITTED to Ben's floss-pick strokes (2026-11-27,
 * fixtures/ink/floss-pick-arrows.json) and the generated set in ink-arrows-testset.ts; nothing here is
 * taken from a reference.
 *
 * Portable (D0019): no DOM, no Node, no imports.
 */

export interface ArrowPoint { x: number; y: number }
export interface ArrowStrokeInput { points: readonly ArrowPoint[]; width?: number }

export interface InkArrow {
  /** Indices of the strokes it is made of (shaft first). */
  strokes: number[];
  /** Where the shaft starts (the other head's tip on a double arrow). */
  tail: ArrowPoint;
  /** Where it points. */
  tip: ArrowPoint;
  /** Heads at both ends (↔). */
  double: boolean;
  /** The shaft bends (chord under 90 % of its length, or bulges past 8 % of the chord). */
  curved: boolean;
  /** Unit direction at the tip: the shaft's tangent there (for a curved shaft, not the chord). */
  heading: ArrowPoint;
  /** Unit direction at the tail, pointing out of the shaft (a double arrow's other way). */
  backHeading: ArrowPoint;
  /** The shaft's points, tail → tip. */
  shaft: ArrowPoint[];
  /** How each head was drawn: at the tip, then (double) at the tail. */
  heads: ("stroke" | "separate")[];
}

type P = ArrowPoint;
const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);
const pathLength = (pts: readonly P[]) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);
const unit = (v: P): P => {
  const l = Math.hypot(v.x, v.y);
  return l > 0 ? { x: v.x / l, y: v.y / l } : { x: 1, y: 0 };
};
function diagOf(pts: readonly P[]): number {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return Number.isFinite(x0) ? Math.hypot(x1 - x0, y1 - y0) : 0;
}

/** Points spaced evenly along the path (the same as the describer's, so jitter and density don't skew angles). */
function resample(pts: readonly P[], n = 64): P[] {
  const L = pathLength(pts);
  if (pts.length < 2 || L === 0) return pts.map((p) => ({ x: p.x, y: p.y }));
  const step = L / n;
  const out: P[] = [{ x: pts[0]!.x, y: pts[0]!.y }];
  let carry = 0;
  for (let i = 1; i < pts.length; i++) {
    let a = pts[i - 1]!;
    const b = pts[i]!;
    let seg = dist(a, b);
    while (carry + seg >= step && seg > 0) {
      const t = (step - carry) / seg;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      out.push(p);
      a = p;
      seg = dist(a, b);
      carry = 0;
    }
    carry += seg;
  }
  const last = pts.at(-1)!;
  if (dist(out.at(-1)!, last) > step * 0.3) out.push({ x: last.x, y: last.y });
  return out;
}

function absTurning(pts: readonly P[]): { total: number; abs: number } {
  let total = 0, abs = 0;
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 2]!, b = pts[i - 1]!, c = pts[i]!;
    let d = Math.atan2(c.y - b.y, c.x - b.x) - Math.atan2(b.y - a.y, b.x - a.x);
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d;
    abs += Math.abs(d);
  }
  return { total, abs };
}

/**
 * The shaft's direction at its last point: from the point about `share` of its length back (FITTED 15 %),
 * and at least `min` back (a few pen widths, so a small stroke's jitter doesn't turn it).
 */
function endTangent(drawn: readonly P[], min = 0, share = 0.15): P {
  const shaft = forward(drawn);
  const L = pathLength(shaft);
  const tip = shaft.at(-1)!;
  let s = 0;
  for (let i = shaft.length - 1; i > 0; i--) {
    s += dist(shaft[i]!, shaft[i - 1]!);
    if (s >= Math.max(share * L, min)) return unit({ x: tip.x - shaft[i - 1]!.x, y: tip.y - shaft[i - 1]!.y });
  }
  return unit({ x: tip.x - shaft[0]!.x, y: tip.y - shaft[0]!.y });
}

/**
 * The shaft without the bits the hand went back over: only points that get further along the chord than
 * any before them. Hands often go back over a bit of the shaft before drawing the head (Ben's floss-pick
 * arrows); that spike would otherwise read as two half-turns.
 */
function forward(pts: readonly P[]): P[] {
  if (pts.length < 3) return pts.map((p) => ({ ...p }));
  const a = pts[0]!, d = unit({ x: pts.at(-1)!.x - a.x, y: pts.at(-1)!.y - a.y });
  const out: P[] = [{ ...a }];
  let best = 0;
  for (const p of pts.slice(1)) {
    const s = (p.x - a.x) * d.x + (p.y - a.y) * d.y;
    if (s > best) (best = s), out.push({ ...p });
  }
  return out;
}

/**
 * A stroke that can be a shaft: long enough; little of it gone back over; straight within the pen's
 * wobble, or else, on the forward part: its
 * chord at least 60 % of its length (a zigzag or scribble is much longer than its chord) and, at a coarse
 * spacing (12 points, so a hand's jitter doesn't count), not curling round (net turning under 0.8 π). FITTED.
 */
function shaftLike(pts: readonly P[], width: number): boolean {
  const L = pathLength(pts);
  if (pts.length < 2 || L < Math.max(4 * width, 1e-9)) return false;
  const f = forward(pts);
  const Lf = pathLength(f);
  if (Lf < 0.6 * L) return false;
  // The forward part must reach the stroke's real end (else the "shaft" doubled back on itself).
  if (dist(f.at(-1)!, pts.at(-1)!) > 0.1 * L) return false;
  // Straight within the pen's wobble (small strokes: a hand's jitter is a big share of their length).
  const a = pts[0]!, b = pts.at(-1)!, chord = dist(a, b);
  const off = (p: P) => (chord > 0 ? Math.abs((p.x - a.x) * (b.y - a.y) - (p.y - a.y) * (b.x - a.x)) / chord : dist(p, a));
  if (chord > 0 && Math.max(...pts.map(off)) <= Math.max(2.5 * width, 0.08 * chord)) return true;
  if (dist(f[0]!, f.at(-1)!) < 0.6 * Lf) return false;
  return Math.abs(absTurning(resample(f, 12)).total) <= 0.8 * Math.PI;
}

/**
 * A head drawn at the end of the stroke: the earliest point in the stroke's last 60 % where it turns back
 * sharply and what follows stays near it, behind it (against the shaft's direction there) and short. Returns
 * the tip's index (the shaft is `pts[0..k]`).
 */
function headAtEnd(pts: readonly P[], width: number, minHead = 0.04): number | undefined {
  const n = pts.length;
  if (n < 8) return undefined;
  const total = pathLength(pts);
  const cum: number[] = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1]! + dist(pts[i - 1]!, pts[i]!));
  for (let k = Math.max(3, Math.floor(0.4 * n)); k <= n - 3; k++) {
    const tip = pts[k]!;
    const shaftLen = cum[k]!, headLen = total - shaftLen;
    if (headLen < Math.max(0.05 * shaftLen, 2 * width) || headLen > 1.3 * shaftLen) continue;
    // A sharp turn at k: the way in and the way out meet at more than 100°, each measured over a few
    // samples and at least two pen widths (a small stroke's jitter is more than a sample apart).
    const w = Math.max(2, Math.ceil((2 * width) / Math.max(total / (n - 1), 1e-9)));
    if (k - w < 0 || k + w > n - 1) continue;
    const a = pts[k - w]!, c = pts[k + w]!;
    const vin = unit({ x: tip.x - a.x, y: tip.y - a.y }), vout = unit({ x: c.x - tip.x, y: c.y - tip.y });
    if (vin.x * vout.x + vin.y * vout.y > Math.cos((100 * Math.PI) / 180)) continue;
    const head = pts.slice(k + 1);
    const R = Math.max(...head.map((q) => dist(q, tip)));
    if (R > 0.65 * shaftLen || R < Math.max(minHead * shaftLen, (minHead > 0.04 ? 2.5 : 1.5) * width)) continue;
    const shaft = pts.slice(0, k + 1);
    if (!shaftLike(shaft, width)) continue;
    const u = endTangent(shaft, 4 * width);
    // The head's far points go back along the shaft (barbs, not a hook that carries on), and none run ahead of the tip.
    const far = head.filter((q) => dist(q, tip) > 0.3 * R);
    const back = far.reduce((s, q) => s + (-(q.x - tip.x) * u.x - (q.y - tip.y) * u.y) / dist(q, tip), 0) / Math.max(far.length, 1);
    const ahead = Math.max(...head.map((q) => (q.x - tip.x) * u.x + (q.y - tip.y) * u.y));
    if (back < 0.35 || ahead > 0.35 * R + width) continue;
    return k;
  }
  return undefined;
}

/** Where a separate stroke sits against a shaft's end: behind (against `u`), ahead, and to each side. */
function against(h: readonly P[], end: P, u: P) {
  let back = -Infinity, ahead = -Infinity, left = 0, right = 0, near = Infinity;
  for (const q of h) {
    const dx = q.x - end.x, dy = q.y - end.y;
    const along = dx * u.x + dy * u.y, side = dx * -u.y + dy * u.x;
    back = Math.max(back, -along);
    ahead = Math.max(ahead, along);
    left = Math.max(left, side);
    right = Math.min(right, side);
    near = Math.min(near, Math.hypot(dx, dy));
  }
  return { back, ahead, left, right: -right, near };
}

interface Candidate {
  i: number;
  /** As drawn (for exact ends). */
  raw: P[];
  pts: P[];
  width: number;
  /** The shaft after cutting heads drawn in the stroke. */
  shaft?: P[];
  headEnd?: boolean;
  headStart?: boolean;
  used: boolean;
}

/**
 * Find arrows among strokes. Each stroke is used once: a head joined to one shaft isn't read again.
 * Arrows come back in the order of their shaft's stroke.
 */
export function findInkArrows(strokes: readonly ArrowStrokeInput[]): InkArrow[] {
  const cands: Candidate[] = strokes.map((s, i) => {
    const raw = s.points.map((p) => ({ x: p.x, y: p.y }));
    return { i, raw, pts: raw.length >= 2 ? resample(raw) : raw, width: Math.max(s.width ?? 0, 0), used: false };
  });
  // Heads drawn in the stroke: at the end, then at the start (the head drawn first). A closed stroke (it
  // ends where it started) is a loop, never an arrow.
  for (const c of cands) {
    if (c.pts.length < 8) continue;
    const gap = dist(c.pts[0]!, c.pts.at(-1)!), D = diagOf(c.pts);
    if (gap < 0.2 * D && pathLength(c.pts) > 2.5 * gap + 0.5 * D) continue;
    let pts = c.pts;
    const k = headAtEnd(pts, c.width);
    if (k !== undefined) pts = pts.slice(0, k + 1);
    const rev = [...pts].reverse();
    // A head drawn first is rarer than a wobble where the pen lands: it must be a bigger share of the shaft.
    const j = rev.length >= 8 ? headAtEnd(rev, c.width, 0.12) : undefined;
    if (j !== undefined) pts = rev.slice(0, j + 1).reverse();
    if (k !== undefined || j !== undefined) Object.assign(c, { shaft: pts, headEnd: k !== undefined, headStart: j !== undefined });
    else if (shaftLike(c.pts, c.width)) c.shaft = c.pts;
  }
  // Longest shafts first take the separate heads near their free ends.
  const shafts = cands.filter((c) => c.shaft).sort((a, b) => pathLength(b.shaft!) - pathLength(a.shaft!));
  const sepHead = new Map<number, { end: boolean; start: boolean; members: number[] }>();
  for (const c of shafts) {
    if (c.used) continue;
    const shaft = c.shaft!;
    const L = pathLength(shaft), chord = dist(shaft[0]!, shaft.at(-1)!);
    const found = { end: false, start: false, members: [] as number[] };
    for (const atEnd of [true, false]) {
      if (atEnd ? c.headEnd : c.headStart) continue;
      const line = atEnd ? shaft : [...shaft].reverse();
      const end = line.at(-1)!, u = endTangent(line, 4 * c.width);
      const free = cands.filter((h) => h !== c && !h.used && !found.members.includes(h.i) && h.pts.length >= 2);
      const fit = (h: Candidate) => {
        const d = diagOf(h.pts);
        if (d < Math.max(1.5 * h.width, 0.04 * L) || d > 0.6 * chord || pathLength(h.pts) > 1.2 * L) return undefined;
        const a = against(h.pts, end, u);
        const reach = Math.max(0.22 * L, 0.6 * d, 4 * h.width);
        if (a.near > reach || a.ahead > 0.5 * d + a.near) return undefined;
        return { a, d };
      };
      // A "V" or hook: behind the tip and on both sides of the shaft.
      const vee = free.map((h) => ({ h, f: fit(h) })).filter((x) => x.f && x.f.a.back >= 0.3 * x.f.d && x.f.a.left >= 0.12 * x.f.d && x.f.a.right >= 0.12 * x.f.d).sort((x, y) => x.f!.a.near - y.f!.a.near)[0];
      if (vee) {
        found.members.push(vee.h.i);
        found[atEnd ? "end" : "start"] = true;
        continue;
      }
      // Two short barbs, one each side, each starting or ending near the tip and going back.
      const barbs = free.map((h) => ({ h, f: fit(h) })).filter((x) => x.f && x.f.a.back >= 0.4 * x.f.d && x.f.a.near <= Math.max(0.1 * L, 0.35 * x.f.d, 3 * x.h.width));
      const l = barbs.find((x) => x.f!.a.left > x.f!.a.right), r = barbs.find((x) => x.f!.a.right > x.f!.a.left);
      if (l && r) {
        found.members.push(l.h.i, r.h.i);
        found[atEnd ? "end" : "start"] = true;
      }
    }
    if (found.members.length || c.headEnd || c.headStart) {
      sepHead.set(c.i, found);
      c.used = true;
      for (const m of found.members) cands[m]!.used = true;
    }
  }
  const out: InkArrow[] = [];
  for (const c of cands) {
    const sep = sepHead.get(c.i);
    if (!sep) continue;
    const atEnd: "stroke" | "separate" | undefined = c.headEnd ? "stroke" : sep.end ? "separate" : undefined;
    const atStart: "stroke" | "separate" | undefined = c.headStart ? "stroke" : sep.start ? "separate" : undefined;
    // The tip is the end with a head (the end, when both have one).
    const shaft = atEnd ? c.shaft! : [...c.shaft!].reverse();
    const heads = (atEnd ? [atEnd, atStart] : [atStart]).filter((x): x is "stroke" | "separate" => !!x);
    const L = pathLength(shaft), a = shaft[0]!, b = shaft.at(-1)!, chord = dist(a, b);
    const bulge = Math.max(...shaft.map((p) => {
      const dx = b.x - a.x, dy = b.y - a.y;
      return chord > 0 ? Math.abs((p.x - a.x) * dy - (p.y - a.y) * dx) / chord : 0;
    }));
    // The ends as drawn: the nearest point the hand put down (resampling moves them a little).
    const snap = (p: P): P => {
      const q = c.raw.reduce((best, r) => (dist(r, p) < dist(best, p) ? r : best), c.raw[0]!);
      return dist(q, p) <= 0.05 * L ? { x: q.x, y: q.y } : { x: p.x, y: p.y };
    };
    out.push({
      strokes: [c.i, ...sep.members],
      tail: snap(a),
      tip: snap(b),
      double: heads.length === 2,
      curved: chord < 0.9 * L || bulge > 0.08 * chord,
      heading: endTangent(shaft, 4 * c.width),
      backHeading: endTangent([...shaft].reverse(), 4 * c.width),
      shaft,
      heads,
    });
  }
  return out;
}

/** "right", "down-left": a screen direction (y down) in eight words. */
export function compassWord(v: ArrowPoint, yDown = true): string {
  const ang = Math.atan2(yDown ? -v.y : v.y, v.x);
  const i = ((Math.round(ang / (Math.PI / 4)) % 8) + 8) % 8;
  return ["right", "up-right", "up", "up-left", "left", "down-left", "down", "down-right"][i]!;
}
