/**
 * Ink follows its face (Niulang 0222, batch 26 N6 d3; ink file v3). A stroke read into the model (ink3d.ts) keeps
 * what it lies on: the face, named as Niulang's refs and mates name faces (its named ref when it has one, else its
 * fingerprint, found again as `matchFaces` finds a face), and that face's frame where the stroke is now. After a
 * recompute the face is found again and the stroke moves with its frame; a stroke whose face is gone stays where it
 * last was and is marked `lost` (drawn dimmed, told to the agent), never dropped. Portable (Zhinü D0019), no model.
 *
 * A face's frame (FITTED): a plane's centroid and normal; a cylinder's axis at one of its ends (the end nearer what
 * lies on it, so a ring on a hole's top rim stays on the top rim when the plate gets thicker); anything else its
 * centroid, unturned. The frame's x is the world axis least along its z, made square to it: the same for the same
 * face every time. So a face that moves carries its ink exactly; a plane that grows on one side moves its ink by
 * half the growth (its centroid moves): good enough for ink, said in 0222.
 */
import type { InkFace, InkWorld } from "@zhinu/core";
import type { Transform, Vec3 } from "./format.ts";
import { add, applyDir, applyPoint, cross, dot, len, norm, scale, sub } from "./geom.ts";
import { type FaceFit, faceDistance, fingerprintOf, fitFaces, matchFaces } from "./faces.ts";
import { at3, axisName, fmt, type InkBody, middleOf, openEnd, r3, trisOf } from "./ink3d.ts";

export interface Frame { o: Vec3; x: Vec3; z: Vec3 }

const fitCache = new WeakMap<object, FaceFit[]>();
/** A body's faces, fitted once per mesh set. */
export function fitsOf(b: InkBody): FaceFit[] {
  let f = fitCache.get(b.meshes);
  if (!f) fitCache.set(b.meshes, (f = fitFaces(b.meshes)));
  return f;
}

/** The world axis least along `z`, made square to it. */
function xFor(z: Vec3): Vec3 {
  const a = [0, 1, 2].reduce((b, k) => (Math.abs(z[k]!) < Math.abs(z[b]!) ? k : b), 0);
  const w: Vec3 = [0, 0, 0];
  w[a] = 1;
  return norm(sub(w, scale(z, dot(w, z))));
}

/** A fitted face's frame (see the top of this file); a cylinder's at `end`. */
export function frameOf(f: FaceFit, end?: "lo" | "hi"): Frame {
  if (f.surface === "plane" && f.normal) return { o: f.centroid, z: f.normal, x: xFor(f.normal) };
  if (f.surface === "cylinder" && f.axis && f.axisPoint && f.span) {
    const o = add(f.axisPoint, scale(f.axis, end === "lo" ? f.span[0] : f.span[1]));
    return { o, z: f.axis, x: xFor(f.axis) };
  }
  return { o: f.centroid, x: [1, 0, 0], z: [0, 0, 1] };
}

/** A cylinder's end nearer a point. */
export function endNear(f: FaceFit, p: Vec3): "lo" | "hi" | undefined {
  if (f.surface !== "cylinder" || !f.axis || !f.axisPoint || !f.span) return undefined;
  const t = dot(sub(p, f.axisPoint), f.axis);
  return Math.abs(t - f.span[0]) < Math.abs(t - f.span[1]) ? "lo" : "hi";
}

/** Moves points and directions from one frame to another. */
function mover(from: Frame, to: Frame) {
  const fy = cross(from.z, from.x), ty = cross(to.z, to.x);
  const dir = (d: readonly number[]): Vec3 => {
    const v = d as Vec3;
    return add(add(scale(to.x, dot(v, from.x)), scale(ty, dot(v, fy))), scale(to.z, dot(v, from.z)));
  };
  return { dir, point: (p: readonly number[]): Vec3 => add(to.o, dir(sub(p as Vec3, from.o))) };
}

/** The face a point lies on (within `tol` mm): the nearest triangle's, through the body's tree. */
export function faceAt(bodies: readonly InkBody[], p: Vec3, tol = 0.05): { body: InkBody; face: number } | undefined {
  let best: { body: InkBody; face: number; d: number } | undefined;
  for (const b of bodies) {
    const { pos, face, nodes, order } = trisOf(b);
    if (!nodes.length) continue;
    const stack = [0];
    while (stack.length) {
      const n = nodes[stack.pop()!]!;
      let out = 0;
      for (let a = 0; a < 3; a++) out += Math.max(n.lo[a]! - p[a]!, 0, p[a]! - n.hi[a]!) ** 2;
      if (Math.sqrt(out) > Math.min(tol, best?.d ?? Infinity)) continue;
      if (n.left >= 0) { stack.push(n.left, n.right); continue; }
      for (let i = n.first; i < n.first + n.count; i++) {
        const k = order[i]!, o = 9 * k;
        const d = len(sub(p, closestOnTriangle(p, [pos[o]!, pos[o + 1]!, pos[o + 2]!], [pos[o + 3]!, pos[o + 4]!, pos[o + 5]!], [pos[o + 6]!, pos[o + 7]!, pos[o + 8]!])));
        if (d <= tol && (!best || d < best.d)) best = { body: b, face: face[k]!, d };
      }
    }
  }
  return best && { body: best.body, face: best.face };
}

/** The closest point of a triangle (Ericson, Real-Time Collision Detection §5.1.5). */
function closestOnTriangle(p: Vec3, a: Vec3, b: Vec3, c: Vec3): Vec3 {
  const ab = sub(b, a), ac = sub(c, a), ap = sub(p, a);
  const d1 = dot(ab, ap), d2 = dot(ac, ap);
  if (d1 <= 0 && d2 <= 0) return a;
  const bp = sub(p, b), d3 = dot(ab, bp), d4 = dot(ac, bp);
  if (d3 >= 0 && d4 <= d3) return b;
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) return add(a, scale(ab, d1 / (d1 - d3)));
  const cp = sub(p, c), d5 = dot(ab, cp), d6 = dot(ac, cp);
  if (d6 >= 0 && d5 <= d6) return c;
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) return add(a, scale(ac, d2 / (d2 - d6)));
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) return add(b, scale(sub(c, b), (d4 - d3) / (d4 - d3 + (d5 - d6))));
  const den = 1 / (va + vb + vc);
  return add(a, add(scale(ab, vb * den), scale(ac, vc * den)));
}

/** What a stroke lies on, for one face of a body (with the end of a cylinder nearer `near`). */
export function anchorOn(body: InkBody, face: number, near?: Vec3): InkFace {
  const fit = fitsOf(body).find((f) => f.index === face)!;
  const end = near ? endNear(fit, near) : undefined;
  const ref = body.refOfFace?.get(face);
  const fr = frameOf(fit, end);
  return {
    body: body.id,
    ...(ref ? { ref: ref.id, name: ref.name } : {}),
    face: fingerprintOf(fit),
    ...(end ? { end } : {}),
    frame: { o: rf(fr.o), x: rf(fr.x), z: rf(fr.z) },
  };
}
const rv = (v: readonly number[]): Vec3 => v.map(r3) as unknown as Vec3;
/** A frame is kept finer than points (1e-6): an axis rounded to 1e-3 would turn ink 30 mm away by 0.03 mm each time. */
const rf = (v: readonly number[]): Vec3 => v.map((x) => Math.round(x * 1e6) / 1e6 || 0) as unknown as Vec3;

/** A hole's cylinder: a cylinder face of the bodies on this axis line with this radius (± 5 %, FITTED). */
export function cylinderOn(bodies: readonly InkBody[], center: Vec3, axis: Vec3, radius: number): { body: InkBody; fit: FaceFit } | undefined {
  let best: { body: InkBody; fit: FaceFit; d: number } | undefined;
  for (const b of bodies) for (const f of fitsOf(b)) {
    if (f.surface !== "cylinder" || !f.axis || !f.axisPoint || !f.radius) continue;
    if (Math.abs(Math.abs(dot(f.axis, axis)) - 1) > 1e-3 || Math.abs(f.radius - radius) > 0.05 * radius + 0.01) continue;
    const w = sub(center, f.axisPoint);
    const off = len(sub(w, scale(f.axis, dot(w, f.axis))));
    if (off > 0.05 * radius + 0.01) continue;
    const t = dot(w, f.axis), d = Math.max(0, f.span![0] - t, t - f.span![1]);
    if (!best || d < best.d) best = { body: b, fit: f, d };
  }
  return best;
}

// ── Following ────────────────────────────────────────────────────────────────────────────────────────

/**
 * Where a face is now: its frame and fit; "gone" when it isn't found, or its body isn't in the cell any more (the
 * bodies are all the cell's, hidden ones too, so a missing body was deleted: an assembly's part removed).
 */
function locate(a: InkFace, bodies: readonly InkBody[]): { fit: FaceFit; frame: Frame } | "gone" {
  const b = bodies.find((x) => x.id === a.body);
  if (!b) return "gone";
  const fits = fitsOf(b);
  let fit: FaceFit | undefined;
  if (a.ref && b.refOfFace) {
    const mine = fits.filter((f) => b.refOfFace!.get(f.index)?.id === a.ref);
    // A split ref (several faces): the one most like the face it was on.
    fit = mine.filter((f) => f.surface === a.face.surface).sort((x, y) => len(sub(x.centroid, a.face.centroid)) - len(sub(y.centroid, a.face.centroid)))[0] ?? mine[0];
  }
  if (!fit && !(a.ref && b.refOfFace && fits.some((f) => b.refOfFace!.get(f.index)?.id === a.ref))) {
    // No ref, or its faces are gone: the fingerprint, as a ref is found again in a changed STEP (Niulang D0009).
    fit = matchFaces([a.face], fits)?.[0];
  }
  if (!fit) return "gone";
  return { fit, frame: frameOf(fit, a.end) };
}

interface Move { point(p: readonly number[]): Vec3; dir(d: readonly number[]): Vec3 }
/**
 * A reading with its places moved: each point by the move of the anchor it is on (none: it stays), a line's ends each by
 * its own and the line straight between them. The anchors and the words are the caller's.
 */
function moved(w: InkWorld, by: (anchor: number) => Move | undefined): InkWorld {
  const stay: Move = { point: (p) => p as Vec3, dir: (d) => d as Vec3 };
  const m = (i: number) => by(i) ?? stay;
  const m0 = m(0);
  const out: InkWorld = { ...w };
  let points: Vec3[];
  if (w.kind === "segment" && w.segment) {
    const from = m0.point(w.segment.from), to = m((w.anchors?.length ?? 0) > 1 ? 1 : 0).point(w.segment.to);
    const d = sub(w.segment.to as Vec3, w.segment.from as Vec3), l2 = dot(d, d) || 1;
    points = w.points.map((p) => {
      const t = Math.max(0, Math.min(1, dot(sub(p as Vec3, w.segment!.from as Vec3), d) / l2));
      return add(from, scale(sub(to, from), t));
    });
    out.segment = { ...w.segment, from, to, length: r3(len(sub(to, from))) };
  } else {
    points = w.points.map((p, i) => m(w.on?.[i] ?? 0).point(p));
  }
  out.points = points.map(rv);
  if (w.ring) out.ring = { ...w.ring, center: rv(m0.point(w.ring.center)), axis: rv(m0.dir(w.ring.axis)) };
  if (w.marker) out.marker = { ...w.marker, at: rv(m0.point(w.marker.at)) };
  if (w.plane) out.plane = { origin: rv(m0.point(w.plane.origin)), normal: rv(m0.dir(w.plane.normal)) };
  if (w.arrow) out.arrow = { ...w.arrow, at: rv(m0.point(w.arrow.at)), normal: rv(m0.dir(w.arrow.normal)) };
  if (w.text) out.text = { ...w.text, at: rv(m0.point(w.text.at)), normal: rv(m0.dir(w.text.normal)), right: rv(m0.dir(w.text.right)) };
  if (w.hole) out.hole = { ...w.hole, center: rv(m0.point(w.hole.center)), axis: rv(m0.dir(w.hole.axis)), ends: w.hole.ends.map((e) => rv(m0.point(e))) };
  return out;
}

/** How bodies are moved for show now (a driven joint, a walkthrough, a run), by body id: from where the assembly has them to where they are drawn. */
export type BodyMoves = ReadonlyMap<string, Transform>;

/** Does this reading lie on a moved body? */
export const isMoved = (w: InkWorld, moves: BodyMoves): boolean => w.kind !== "flat" && !!w.anchors?.some((a) => moves.has(a.body));

const byBody = (w: InkWorld, moves: BodyMoves) => (i: number): Move | undefined => {
  const t = moves.get(w.anchors?.[i]?.body ?? "");
  return t && { point: (p) => applyPoint(t, p as Vec3), dir: (d) => applyDir(t, d as Vec3) };
};

/**
 * A kept reading where its parts are drawn now: to show it, never to keep it (its anchors and words stay the
 * assembly's). On two parts, each point goes with the part it is on; what hangs in the air by itself stays there.
 */
export const showMoved = (w: InkWorld, moves: BodyMoves): InkWorld => (isMoved(w, moves) ? moved(w, byBody(w, moves)) : w);

/** A body as it stands after a move. */
export function posed(b: InkBody, t: Transform): InkBody {
  return { ...b, meshes: b.meshes.map((m) => {
    const src = m.attributes.position.array, pos = new Float64Array(src.length);
    for (let i = 0; i < src.length; i += 3) pos.set(applyPoint(t, [src[i]!, src[i + 1]!, src[i + 2]!]), i);
    return { ...m, attributes: { ...m.attributes, position: { array: pos } } };
  }) };
}

/** The same face named again where the bodies stand otherwise (`from` → `to`, the same shapes, moved by `t`); as it was when it isn't found. */
export function anchorAgain(a: InkFace, from: readonly InkBody[], to: readonly InkBody[], t: Transform): InkFace {
  const b = to.find((x) => x.id === a.body), was = b && locate(a, from);
  // By its number: the same shape, only placed elsewhere.
  const fit = was && was !== "gone" ? fitsOf(b!).find((f) => f.index === was.fit.index) : undefined;
  if (!fit) return a;
  // Its end again by where it is: a cylinder's axis may point the other way there.
  const end = a.end && endNear(fit, applyPoint(t, a.frame.o as Vec3));
  const fr = frameOf(fit, end);
  const { end: _, ...rest } = a;
  return { ...rest, ...(end ? { end } : {}), face: fingerprintOf(fit), frame: { o: rf(fr.o), x: rf(fr.x), z: rf(fr.z) } };
}

/**
 * A stroke read on parts moved for show, as it is kept: carried back with each part to where the assembly has it, its
 * faces named and said there. `followWorld` alone can't: a face's frame doesn't know a turn about its own normal, and
 * a face with no name isn't found again far from where it was. `shown`: the bodies it was read on; `own`: the same
 * where the assembly has them; `back`: from shown to own.
 */
export function readMoved(w: InkWorld, shown: readonly InkBody[], own: readonly InkBody[], back: BodyMoves): InkWorld {
  if (!isMoved(w, back)) return w;
  const out = moved(w, byBody(w, back));
  out.anchors = w.anchors!.map((a) => {
    const t = back.get(a.body);
    return t ? anchorAgain(a, shown, own, t) : a;
  });
  out.words = wordsAgain(w, out);
  // Settled there (a through hole another part closes there), so the next look finds nothing to write.
  return followWorld(out, own).world;
}

/** How far a stroke may move and still be "where it was" (FITTED): below this the ink file isn't written again. */
export const FOLLOW_EPS = 0.002;

/**
 * A stroke where its faces are now (see the top of this file): moved with them, `lost` set (or cleared) by whether
 * they were found, words said again with the new places. `changed`: worth writing back (it moved, lost or found its
 * face, or its face changed enough that its fingerprint should be kept up to date).
 */
export function followWorld(w: InkWorld, bodies: readonly InkBody[]): { world: InkWorld; changed: boolean } {
  if (!w.anchors?.length || w.kind === "flat") return { world: w, changed: false };
  const now = w.anchors.map((a) => locate(a, bodies));
  const movers = w.anchors.map((a, i) => {
    const n = now[i];
    return n && n !== "gone" ? mover(a.frame, n.frame) : undefined;
  });
  const lost = now.some((n) => n === "gone");
  const out = moved(w, (i) => movers[i]);
  if (w.ring) {
    const n = now[0];
    const hole = n && n !== "gone" && n.fit.radius ? r3(n.fit.radius) : w.ring.hole;
    out.ring = { ...out.ring!, radius: r3(w.ring.radius + hole - w.ring.hole), hole };
  }
  if (w.hole) {
    const n = now[0];
    const { center: c0, axis } = out.hole!;
    const center = c0 as Vec3;
    let ends = out.hole!.ends as Vec3[];
    let { depth, diameter } = w.hole;
    let through = w.hole.through;
    if (n && n !== "gone" && n.fit.span && n.fit.radius && n.fit.axis && n.fit.axisPoint) {
      // The hole's ends again from its cylinder (a thicker plate: the far end moves, the near one stays on its face),
      // and whether each is open again (a through hole made blind is drawn at its open end only, and says so).
      depth = r3(n.fit.span[1] - n.fit.span[0]);
      diameter = r3(2 * n.fit.radius);
      const lo = add(n.fit.axisPoint, scale(n.fit.axis, n.fit.span[0])), hi = add(n.fit.axisPoint, scale(n.fit.axis, n.fit.span[1]));
      const loNear = len(sub(lo, center)) <= len(sub(hi, center));
      const far = loNear ? hi : lo, out = norm(sub(center, far));
      const nearOpen = openEnd(bodies, center, out), farOpen = openEnd(bodies, far, scale(out, -1));
      through = nearOpen && farOpen;
      ends = through ? [center, rv(far)] : [nearOpen || !farOpen ? center : rv(far)];
    }
    out.hole = { ...w.hole, center, axis, ends, depth, diameter, through };
  }
  if (lost) out.lost = true;
  else delete out.lost;
  out.anchors = w.anchors.map((a, i) => {
    const n = now[i];
    if (!n || n === "gone") return a;
    return { ...a, face: fingerprintOf(n.fit), frame: { o: rf(n.frame.o), x: rf(n.frame.x), z: rf(n.frame.z) } };
  });
  out.words = wordsAgain(w, out);
  const shifted = out.points.some((p, i) => len(sub(p, w.points[i] as Vec3)) > FOLLOW_EPS)
    || (!!w.hole && (out.hole!.through !== w.hole.through || out.hole!.ends.length !== w.hole.ends.length || out.hole!.ends.some((e, i) => len(sub(e, w.hole!.ends[i] as Vec3)) > FOLLOW_EPS)))
    || (!!w.text && len(sub(out.text!.at, w.text.at as Vec3)) > FOLLOW_EPS);
  const stale = w.anchors.some((a, i) => {
    const n = now[i];
    return !!n && n !== "gone" && (faceDistance(a.face, fingerprintOf(n.fit)) > 0.05);
  });
  return { world: out, changed: shifted || !!w.lost !== lost || stale };
}

/** The end of a loop's words (`asLoop`, Qixi Q0088): where its middle is. */
const LOOP_MIDDLE = /its middle at \([^()]*\)$/;
const LOST = "; lost its face (kept where it last was)";
/** The words of a reading said again after it moved (the places in them are new). */
function wordsAgain(was: InkWorld, w: InkWorld): string {
  const base = was.words.replace(LOST, "");
  let words = base;
  const changedPlace = JSON.stringify(was.points) !== JSON.stringify(w.points) || JSON.stringify(was.hole) !== JSON.stringify(w.hole) || JSON.stringify(was.text) !== JSON.stringify(w.text);
  if (changedPlace) {
    if (w.kind === "ring" && w.ring) words = `a ring round the Ø${fmt(2 * w.ring.hole)} hole at ${at3(w.ring.center)}, about its axis (${axisName(w.ring.axis as Vec3)})`;
    else if (w.kind === "marker" && w.marker) words = base.replace(/\([^()]*\)$/, at3(w.marker.at));
    else if (w.kind === "arrow" && w.arrow) words = base.replace(/at \([^()]*\)/, `at ${at3(w.arrow.at)}`);
    else if (w.kind === "segment" && w.segment) words = `a line from the ${w.segment.fromWhat} ${at3(w.segment.from)} to the ${w.segment.toWhat} ${at3(w.segment.to)}, ${fmt(w.segment.length)} mm apart`;
    else if (w.points.length && LOOP_MIDDLE.test(base)) words = base.replace(LOOP_MIDDLE, `its middle at ${at3(middleOf(w.points))}`);
    else if (w.kind === "surface" && w.points.length) words = base.replace(/from \([^()]*\) to \([^()]*\)$/, `from ${at3(w.points[0]!)} to ${at3(w.points.at(-1)!)}`);
    else if (w.kind === "text" && w.text) words = base.replace(/at \([^()]*\)$/, `at ${at3(w.text.at)}`);
    else if (w.kind === "hole" && w.hole) words = holeWords(w.hole);
  }
  return w.lost ? `${words}${LOST}` : words;
}

/** A hole mark's words: the hole's exact centre, axis and size, and where it is drawn. */
export function holeWords(h: NonNullable<InkWorld["hole"]>): string {
  return `a mark on the Ø${fmt(h.diameter)} hole at ${at3(h.center)}, axis ${axisName(h.axis as Vec3)}, ${h.through ? `through (${fmt(h.depth)} mm)` : `blind (${fmt(h.depth)} mm deep)`}: drawn at ${h.ends.length > 1 ? "both ends" : "its open end"}`;
}

/**
 * What an older stroke (ink file v2, no anchors) lies on, found from its stored points (Niulang 0222: "reference found
 * from the stored point, else stays mm"). Undefined when nothing is found (it stays in mm, as before).
 */
export function anchorStored(w: InkWorld, bodies: readonly InkBody[]): InkWorld | undefined {
  if (w.anchors?.length || w.kind === "flat" || w.kind === "hung" || !w.points.length) return undefined;
  if (w.kind === "ring" && w.ring) {
    const c = cylinderOn(bodies, w.ring.center as Vec3, w.ring.axis as Vec3, w.ring.hole);
    return c ? { ...w, anchors: [anchorOn(c.body, c.fit.index, w.ring.center as Vec3)] } : undefined;
  }
  if (w.kind === "segment" && w.segment) {
    const a = faceAt(bodies, w.segment.from as Vec3), b = faceAt(bodies, w.segment.to as Vec3);
    return a && b ? { ...w, anchors: [anchorOn(a.body, a.face), anchorOn(b.body, b.face)] } : undefined;
  }
  const key = w.marker?.at ?? w.arrow?.at;
  if (key) {
    const f = faceAt(bodies, key as Vec3);
    return f ? { ...w, anchors: [anchorOn(f.body, f.face)] } : undefined;
  }
  if (w.kind === "surface") return anchorPoints(w, w.points as Vec3[], bodies);
  return undefined;
}

/** Each point's face (a point on none follows its nearest neighbour that has one); undefined when none has. */
export function anchorPoints(w: InkWorld, pts: Vec3[], bodies: readonly InkBody[], faces?: ({ body: InkBody; face: number } | undefined)[]): InkWorld | undefined {
  const found = faces ?? pts.map((p) => faceAt(bodies, p));
  if (!found.some(Boolean)) return undefined;
  const anchors: InkFace[] = [];
  const keyOf = new Map<string, number>();
  const on = found.map((f, i) => {
    if (!f) return -1;
    const k = `${f.body.id}#${f.face}`;
    let a = keyOf.get(k);
    if (a === undefined) {
      a = anchors.length;
      keyOf.set(k, a);
      anchors.push(anchorOn(f.body, f.face, pts[i]));
    }
    return a;
  });
  // A point on no face goes with its nearest neighbour that is on one (it was hung beside it).
  const filled = on.map((a, i) => {
    if (a >= 0) return a;
    for (let j = 1; j < on.length; j++) {
      if ((on[i - j] ?? -1) >= 0) return on[i - j]!;
      if ((on[i + j] ?? -1) >= 0) return on[i + j]!;
    }
    return -1;
  });
  return { ...w, anchors, ...(anchors.length > 1 || filled.some((a) => a !== 0) ? { on: filled } : {}) };
}
