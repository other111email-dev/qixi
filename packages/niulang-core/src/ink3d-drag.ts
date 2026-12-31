/**
 * A drawn stroke dragged on its camera (Niulang 0269). With nothing in the way it is read where it was dropped, like a
 * new stroke: put on another part, it is that part's. It stays with its own part where the pointer can't mean another:
 * that part is moved for show, hidden, turned away or covered, or the stroke was dropped beside every part. Then it is
 * read against its own part alone, or slides in the plane of its face. Portable (Zhinü D0019), no model.
 */
import type { InkWorld } from "@zhinu/core";
import type { Vec3 } from "./format.ts";
import { add, applyDir, applyPoint, dot, IDENTITY, len, scale, sub } from "./geom.ts";
import { at3, embedInk, type EmbedInput, forwardOf, hitWithNormal, type InkBody, middleOf, onPlane, r3, SURFACE_SHARE } from "./ink3d.ts";
import { anchorAgain, type BodyMoves, posed, showMoved } from "./ink3d-anchor.ts";
import { cameraRay } from "./draw.ts";

/** A face seen flatter than this (cosine to the line of sight) is slid on facing the camera: the pointer says too little there (FITTED). */
const EDGE_ON = 0.08;

/**
 * `input`: the one stroke where it was dropped; `was`: its kept reading (in the assembly's places); `shown`: the bodies
 * drawn now, where they are drawn; `own`: every body of the cell, hidden ones too, where the assembly has them; `moves`:
 * from own to shown. The reading is in the shown places.
 */
export function dragInk(input: EmbedInput, was: InkWorld, shown: readonly InkBody[], own: readonly InkBody[], moves: BodyMoves): InkWorld {
  const fresh = () => embedInk(input, shown)[0]!;
  const on = new Set(was.anchors?.map((a) => a.body));
  const hidden = own.filter((b) => on.has(b.id) && !shown.some((s) => s.id === b.id)).map((b) => { const t = moves.get(b.id); return t ? posed(b, t) : b; });
  const mine = [...shown.filter((b) => on.has(b.id)), ...hidden];
  // In the air, or its part is deleted: nothing to stay with.
  if (!mine.length) return fresh();
  const now = showMoved(was, moves), { eye } = forwardOf(input.camera);
  /** The share of its points, where it was, with nothing of `bodies` in front. */
  const seen = (bodies: readonly InkBody[]) => now.points.filter((p) => {
    const d = sub(p as Vec3, eye), far = len(d), h = hitWithNormal(bodies, { o: eye, d: scale(d, 1 / (far || 1)) });
    return !h || h.t >= far - Math.max(0.05, 0.002 * far);
  }).length / (now.points.length || 1);
  if (!hidden.length && ![...on].some((b) => moves.has(b)) && seen(shown) >= 0.5 && !coveredThere(input, mine, shown)) {
    const r = fresh();
    if (r.anchors?.length) return r;
  }
  // Its own faces seen, whatever stands in front, and its parts stand to each other as the assembly has them.
  if (seen(mine) >= 0.5 && together([...on], moves)) {
    const r = embedInk(input, mine)[0]!;
    if (r.anchors?.length) return r;
  }
  return slid(input, was, now, own, [...shown, ...hidden], moves);
}

/** Dropped over its own part, but too much of that lies behind another there (as much as may miss the part for a stroke to lie on it). */
function coveredThere(input: EmbedInput, mine: readonly InkBody[], shown: readonly InkBody[]): boolean {
  const pts = input.strokes[0]!.points;
  let over = 0, behind = 0;
  for (const p of pts) {
    const ray = cameraRay(input.camera, input.size, p), h = hitWithNormal(mine, ray);
    if (!h) continue;
    over++;
    if (hitWithNormal(shown, ray)!.t < h.t - Math.max(0.05, 0.002 * h.t)) behind++;
  }
  return over * 2 >= pts.length && behind > (1 - SURFACE_SHARE) * pts.length;
}

/** Are these bodies moved alike (or not at all)? To 1e-5 mm and 1e-6 of the rotation, as a move is told from none (FITTED). */
function together(bodies: string[], moves: BodyMoves): boolean {
  const [a, ...rest] = bodies.map((b) => moves.get(b) ?? IDENTITY);
  return rest.every((b) => a!.translate.every((v, i) => Math.abs(v - b.translate[i]!) < 1e-5) && a!.rotate.every((v, i) => Math.abs(v - b.rotate[i]!) < 1e-6));
}

/** Each point slid in the plane of the face it is on. */
function slid(input: EmbedInput, was: InkWorld, now: InkWorld, own: readonly InkBody[], here: readonly InkBody[], moves: BodyMoves): InkWorld {
  const { f } = forwardOf(input.camera), { camera, size } = input, anchors = was.anchors!;
  const px = input.strokes[0]!.points, line = was.kind === "segment" && anchors.length > 1;
  // The dragged stroke has the reading's points; one kept as another outline has others: by how far along they are.
  const along = (i: number) => (px.length > 1 ? i / (px.length - 1) : 0);
  const onOf = (i: number) => (line ? (along(i) < 0.5 ? 0 : 1) : Math.max(0, was.on?.[Math.round(along(i) * (was.on.length - 1))] ?? 0));
  const planes = anchors.map((a, k) => {
    const t = moves.get(a.body) ?? IDENTITY, flat = a.face.surface === "plane";
    const its = line ? [k ? now.segment!.to : now.segment!.from] : now.points.filter((_, i) => (was.on?.[i] ?? 0) === k);
    const middle = middleOf(its.length ? its : now.points);
    const at = ((k === 0 ? now.text?.at ?? now.plane?.origin : undefined) ?? (flat ? applyPoint(t, a.frame.o as Vec3) : middle)) as Vec3;
    const n = ((k === 0 ? now.text?.normal ?? now.plane?.normal : undefined) ?? (flat ? applyDir(t, a.frame.z as Vec3) : f)) as Vec3;
    return Math.abs(dot(n, f)) < EDGE_ON ? { at: middle, n: f } : { at, n };
  });
  let pts = px.map((p, i) => { const { at, n } = planes[onOf(i)]!; return onPlane(camera, size, [p], at, n)[0]!; });
  // A line between two points stays straight between its ends.
  if (line) { const a = pts[0]!, d = sub(pts.at(-1)!, a); pts = pts.map((_, i) => add(a, scale(d, along(i)))); }
  pts = pts.map((p) => p.map(r3) as unknown as Vec3);
  const base = { stroke: was.stroke, points: pts, anchors: anchors.map((a) => anchorAgain(a, own, here, moves.get(a.body) ?? IDENTITY)) };
  if (now.text) return { ...base, kind: "text", points: [pts[0]!], text: { ...now.text, at: pts[0]! }, words: was.words.replace(/at \([^()]*\)$/, `at ${at3(pts[0]!)}`) };
  if (now.plane) return { ...base, kind: "hung", plane: { origin: pts[0]!, normal: now.plane.normal }, words: was.words.replace(/its middle at \([^()]*\)/, `its middle at ${at3(middleOf(pts))}`) };
  // No longer about the hole, corner or edge it was about.
  return { ...base, kind: "surface", ...(anchors.length > 1 ? { on: pts.map((_, i) => onOf(i)) } : {}), words: `drawn on the part, across ${anchors.length === 1 ? "one face" : `${anchors.length} faces`}, from ${at3(pts[0]!)} to ${at3(pts.at(-1)!)}` };
}
