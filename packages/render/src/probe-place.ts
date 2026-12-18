/**
 * Where probes lean, on the schematic and the layout: one placement for both views (D0340, amended by D0490).
 *
 * D0340 (Ben, 2026-11-27: "would be nice if can smartly orient probes so don't block text (don't want tradeoff speed
 * though…)"): each probe tries a few leans, nearest its default first (`probeAngle`: red up-right, black up-left), the 8
 * directions (every 45°) and for the two upright ones the label on either side, 10 in all.
 *
 * D0490 (Ben, 2026-12-07, `test LED`: "it got a bit messy, like the probes crossing or blocking parts of the
 * schematic. can you make it so probes are more intelligently placed?"):
 * - **More obstacles, weighted** (`OBSTACLE_WEIGHT`): text highest, then part bodies (schematic symbol graphics, layout
 *   courtyards and pads), then pins, then wires and tracks. A segment (pin, wire, track) counts by how much of it lies
 *   under the probe, so lying *along* a wire covers much more of it than crossing it.
 * - **Away from the part it touches**: a lean toward the middle of that part costs (`LEAN_COST`).
 * - **Pairs lean apart**: two probes on one part or close together cost when one leans toward the other, their glyphs'
 *   overlap counts as text does, and two probe bodies that cross cost `CROSS_COST`, so a crossing is taken only when
 *   nothing else fits. Two probes are placed together (every pair of leans, 10 × 10); more are placed in order and
 *   then each placed again against the others (twice).
 * - **No first-clear shortcut over a body**: a lean is clear only when it covers nothing at all; otherwise the lowest
 *   score wins, ties to the lean nearest the default.
 * - **A fixed lean stays**: `angle` on a probe (a lean someone set) is kept; the others place around it.
 *
 * The geometry is in one plane with y down: sheet mm for the schematic (`scale` px per mm), or screen px for the layout
 * (`scale` 1: the board viewer projects its obstacles, so the 2D and 3D views both work, apps/zhinu/web board/probe-obstacles.ts).
 *
 * Cheap on purpose (Ben's condition in D0340): the schematic's obstacles come through the scene's LOD index (lod.ts,
 * built once per scene and already used to draw), walking only the objects near the tip; a part's body box and its
 * pins are worked out once per scene. The caller keeps the result until the scene or the zoom changes; panning reuses
 * it. Timing on a 1000-part sheet: probe-place.test.ts, recorded in D0340 and D0490. Portable (D0019).
 */
import type { Point } from "@zhinu/core";
import { type Box, LOD, lodIndex, type LodGroup, type LodNode, textAlpha } from "./lod.ts";
import { PROBE, PROBE_SCALE, type Polarity, probeAngle, probeGlyph, probeLabelBox } from "./probe.ts";
import { type Prim, type Scene, textWidth } from "./scene.ts";

export interface ProbeToPlace {
  /** Where it touches (sheet mm, or screen px with `scale` 1). */
  tip: Point;
  polarity: Polarity;
  /** Label width on screen (px, at the glyph's font); 0 for no label. */
  labelWidth: number;
  /** A lean someone set (radians, y down): kept as it is; the other probes place around it. */
  angle?: number;
  /** The part it touches, when the caller knows it better than the obstacles do (its key in the obstacles' `part`). */
  part?: string;
}

export interface ProbePlacement {
  /** Lean, radians, screen y down (as `probeGlyph`). */
  angle: number;
  labelAlign: "left" | "right";
  /** What it still covers, unweighted (plane units², 0 when clear): for tests and tuning. */
  overlap: number;
  /** Its whole cost (weighted cover, leaning toward its part or the other probes, crossing), in screen px². */
  score: number;
  /** Its body crosses another probe's (only when nothing else fitted). */
  crosses: boolean;
}

/** What a probe should keep clear of. */
export type ObstacleKind = "text" | "body" | "pin" | "wire";
export interface ProbeObstacle {
  kind: ObstacleKind;
  /** Its box; for a segment, the segment's box. */
  box: Box;
  /** A pin, wire or track: the line itself (it counts by how much of it is under the probe). */
  seg?: readonly [Point, Point] | undefined;
  /** The part it belongs to (a body or a pin): probes touching it lean away from its middle. */
  part?: string | undefined;
}
/** An obstacle, always with the same fields in the same order (one object shape keeps the scoring loop fast). */
export const obstacle = (kind: ObstacleKind, box: Box, seg?: readonly [Point, Point], part?: string): ProbeObstacle => ({ kind, box, seg, part });

/** Cost per screen px² covered (D0490): text highest, then part bodies, then pins, then wires and tracks. */
export const OBSTACLE_WEIGHT: Record<ObstacleKind, number> = { text: 10, body: 4, pin: 2, wire: 1 };
/** A segment's width as it counts, in screen px (wider than drawn, so lying along one counts for more than crossing it). */
const SEG_PX = 6;
/** Leaning straight at the middle of the part it touches (scaled by the cosine): about a square of body. */
export const LEAN_COST = 900;
/** Leaning straight at another probe close by. */
const APART_COST = 600;
/** Two probe bodies that cross. */
export const CROSS_COST = 1e6;

const D = Math.PI / 4;
/** The 8 leans, every 45°. */
const ANGLES = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => -Math.PI + i * D);

type Cand = { angle: number; labelAlign: "left" | "right" };

/** Candidates nearest the default lean first; upward leans before downward ones at the same distance (labels sit below pins less often). */
export function probeCandidates(polarity: Polarity): Cand[] {
  const a0 = probeAngle(polarity);
  const dist = (a: number) => Math.abs(Math.atan2(Math.sin(a - a0), Math.cos(a - a0)));
  const out: Cand[] = [];
  for (const a of [...ANGLES].sort((x, y) => dist(x) - dist(y) || Math.sin(x) - Math.sin(y))) {
    const dx = Math.cos(a);
    if (Math.abs(dx) < 1e-6) {
      // Straight up or down: the label may go either side of the cap.
      const first = polarity === "red" ? "left" : "right";
      out.push({ angle: a, labelAlign: first }, { angle: a, labelAlign: first === "left" ? "right" : "left" });
    } else out.push({ angle: a, labelAlign: dx > 0 ? "left" : "right" });
  }
  return out;
}

/** A text prim's box in sheet mm (as lod.ts growPrim). */
function textBox(p: Extract<Prim, { t: "text" }>): Box {
  const w = textWidth(p.text, p.size), h = p.size;
  const [ww, hh] = p.angle === 90 ? [h, w] : [w, h];
  const x0 = p.angle === 90 ? (p.v === "top" ? p.at.x : p.v === "bottom" ? p.at.x - ww : p.at.x - ww / 2) : p.h === "left" ? p.at.x : p.h === "right" ? p.at.x - ww : p.at.x - ww / 2;
  const y0 = p.angle === 90 ? (p.h === "left" ? p.at.y - hh : p.h === "right" ? p.at.y : p.at.y - hh / 2) : p.v === "top" ? p.at.y : p.v === "bottom" ? p.at.y - hh : p.at.y - hh / 2;
  return { min: { x: x0, y: y0 }, max: { x: x0 + ww, y: y0 + hh } };
}

const meets = (a: Box, b: Box) => a.min.x < b.max.x && b.min.x < a.max.x && a.min.y < b.max.y && b.min.y < a.max.y;
/** Meets, counting touching edges (a zero-height segment box on a square's edge). */
const touches = (a: Box, b: Box) => a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.y <= b.max.y && b.min.y <= a.max.y;
const overlap = (a: Box, b: Box) => Math.max(0, Math.min(a.max.x, b.max.x) - Math.max(a.min.x, b.min.x)) * Math.max(0, Math.min(a.max.y, b.max.y) - Math.max(a.min.y, b.min.y));
const segBox = (a: Point, b: Point): Box => ({ min: { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y) }, max: { x: Math.max(a.x, b.x), y: Math.max(a.y, b.y) } });

/** Length of the segment a–b inside box `r` (Liang–Barsky). */
function clipLength(a: Point, b: Point, r: Box): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  let t0 = 0, t1 = 1;
  for (const [p, q] of [[-dx, a.x - r.min.x], [dx, r.max.x - a.x], [-dy, a.y - r.min.y], [dy, r.max.y - a.y]] as const) {
    if (p === 0) {
      if (q < 0) return 0;
    } else {
      const t = q / p;
      if (p < 0) t0 = Math.max(t0, t);
      else t1 = Math.min(t1, t);
      if (t0 > t1) return 0;
    }
  }
  return (t1 - t0) * Math.hypot(dx, dy);
}

/** Whether segments a–b and c–d cross (proper intersection). */
function crossing(a: Point, b: Point, c: Point, d: Point): boolean {
  const o = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = o(c, d, a), d2 = o(c, d, b), d3 = o(a, b, c), d4 = o(a, b, d);
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0));
}

/* ---------- the schematic's obstacles, through the LOD index ---------- */

/** A group's obstacles that don't depend on the zoom (bodies, pins, wires): once per group (the scene's index is cached). */
const fixedOf = new WeakMap<LodGroup, ProbeObstacle[]>();
function fixedObstacles(g: LodGroup): ProbeObstacle[] {
  const hit = fixedOf.get(g);
  if (hit) return hit;
  const out: ProbeObstacle[] = [];
  const part = g.key || undefined;
  if (g.kind === "wire") {
    for (const p of g.prims) if (p.t === "line") for (let i = 1; i < p.pts.length; i++) out.push(obstacle("wire", segBox(p.pts[i - 1]!, p.pts[i]!), [p.pts[i - 1]!, p.pts[i]!]));
  } else if (g.kind === "part" || g.kind === "sheet") {
    // The body: the symbol's graphics (not its pins and fields), or the sub-sheet's box.
    const body: Box = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
    const grow = (x: number, y: number) => ((body.min.x = Math.min(body.min.x, x)), (body.min.y = Math.min(body.min.y, y)), (body.max.x = Math.max(body.max.x, x)), (body.max.y = Math.max(body.max.y, y)));
    for (const p of g.prims) {
      if (p.t === "line" && p.role === "pin") {
        for (let i = 1; i < p.pts.length; i++) out.push(obstacle("pin", segBox(p.pts[i - 1]!, p.pts[i]!), [p.pts[i - 1]!, p.pts[i]!], part));
        continue;
      }
      if (!(p.role === "body" || p.role === "sheet") || p.t === "text") continue;
      if (p.t === "line" || p.t === "bezier") for (const q of p.pts) grow(q.x, q.y);
      else if (p.t === "circle" || p.t === "arc") (grow(p.c.x - p.r, p.c.y - p.r), grow(p.c.x + p.r, p.c.y + p.r));
    }
    if (Number.isFinite(body.min.x)) out.push(obstacle("body", body, undefined, part));
  }
  fixedOf.set(g, out);
  return out;
}

/**
 * The text boxes (sheet mm) that meet `area` and are drawn at `scale` (px per mm), through the scene's LOD
 * index: only objects whose box is near are opened, text too small to be drawn is left out (lod.ts
 * `textAlpha`), and an exploded sub-sheet too small on screen to show its insides isn't walked (as lodPlan).
 */
export function textBoxesNear(scene: Scene, area: Box, scale = Infinity): Box[] {
  return obstaclesNear(scene, area, scale, true).map((o) => o.box);
}

/** What a probe near `area` should keep clear of on a schematic seen at `scale` px per mm (D0490). `textOnly`: D0340's text alone. */
export function obstaclesNear(scene: Scene, area: Box, scale = Infinity, textOnly = false): ProbeObstacle[] {
  const out: ProbeObstacle[] = [];
  const minSize = Number.isFinite(scale) ? LOD.readablePx / scale : 0;
  const small = (b: Box) => Math.max(b.max.x - b.min.x, b.max.y - b.min.y) * scale <= LOD.sheetInsidePx;
  const walk = (n: LodNode) => {
    for (const g of n.groups) {
      if (g.kind === "paper" || g.kind === "junction" || !touches(g.box, area)) continue;
      if (g.kind !== "wire") {
        for (const p of g.prims) if (p.t === "text" && p.text && p.size >= minSize && (!Number.isFinite(scale) || textAlpha(p.size * scale, p.role) > 0)) {
          const b = textBox(p);
          if (meets(b, area)) out.push(obstacle("text", b, undefined, g.kind === "part" && g.key ? g.key : undefined));
        }
      }
      if (!textOnly) for (const o of fixedObstacles(g)) if (touches(o.box, area)) out.push(o);
    }
    for (const c of n.children) if (meets(c.box, area) && !small(c.box)) walk(c);
  };
  walk(lodIndex(scene).root);
  return out;
}

/* ---------- placing ---------- */

/** The boxes a candidate covers (plane units): its label pill and four squares along its body (past the tip, which touches the pin). */
function candidateBoxes(tip: Point, pr: ProbeToPlace, angle: number, align: "left" | "right", scale: number, glyphScale: number): Box[] {
  // In screen px around a tip at 0,0, then into the plane.
  const g = probeGlyph({ x: 0, y: 0 }, pr.polarity, angle, glyphScale, align);
  const mm = (x0: number, y0: number, x1: number, y1: number): Box => ({ min: { x: tip.x + x0 / scale, y: tip.y + y0 / scale }, max: { x: tip.x + x1 / scale, y: tip.y + y1 / scale } });
  const out: Box[] = [];
  const r = (PROBE.width / 2) * glyphScale, d = { x: Math.cos(angle), y: Math.sin(angle) };
  for (const along of [PROBE.tip + 8, (PROBE.tip + PROBE.body) / 2 - 4, (PROBE.tip + PROBE.body) / 2 + 12, PROBE.body]) {
    const cx = d.x * along * glyphScale, cy = d.y * along * glyphScale;
    out.push(mm(cx - r, cy - r, cx + r, cy + r));
  }
  if (pr.labelWidth > 0) {
    const b = probeLabelBox(g, pr.labelWidth, glyphScale);
    out.push(mm(b.x, b.y, b.x + b.w, b.y + b.h));
  }
  return out;
}

interface Option {
  c: Cand;
  boxes: Box[];
  /** Centre line, tip to cap. */
  line: readonly [Point, Point];
  /** Its own cost (obstacles, leaning at its part), screen px². */
  own: number;
  /** Unweighted cover, plane units². */
  cover: number;
  dir: Point;
}

/** The part a tip is on: the pin (or pad) it touches, else the smallest body round it. Its middle, from that part's body and pins. */
function partMiddle(tip: Point, obs: ProbeObstacle[], given: string | undefined, eps: number): Point | undefined {
  let part = given;
  if (part === undefined) {
    for (const o of obs) {
      if (o.kind !== "pin" || !o.part) continue;
      const hit = o.seg ? Math.min(Math.hypot(o.seg[0].x - tip.x, o.seg[0].y - tip.y), Math.hypot(o.seg[1].x - tip.x, o.seg[1].y - tip.y)) <= eps : tip.x >= o.box.min.x - eps && tip.x <= o.box.max.x + eps && tip.y >= o.box.min.y - eps && tip.y <= o.box.max.y + eps;
      if (hit) {
        part = o.part;
        break;
      }
    }
  }
  if (part === undefined) {
    let best: ProbeObstacle | undefined;
    const area = (b: Box) => (b.max.x - b.min.x) * (b.max.y - b.min.y);
    for (const o of obs) if (o.kind === "body" && o.part && tip.x >= o.box.min.x - eps && tip.x <= o.box.max.x + eps && tip.y >= o.box.min.y - eps && tip.y <= o.box.max.y + eps && (!best || area(o.box) < area(best.box))) best = o;
    part = best?.part;
  }
  if (part === undefined) return undefined;
  const b: Box = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
  for (const o of obs) {
    if (o.part !== part || o.kind === "text") continue;
    b.min.x = Math.min(b.min.x, o.box.min.x), b.min.y = Math.min(b.min.y, o.box.min.y);
    b.max.x = Math.max(b.max.x, o.box.max.x), b.max.y = Math.max(b.max.y, o.box.max.y);
  }
  return Number.isFinite(b.min.x) ? { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 } : undefined;
}

/**
 * Leans and label sides for probes, against the obstacles `near` gives for an area, at `scale` screen px per plane
 * unit (D0490). The schematic's `placeProbes` and the board viewer's placement both call this.
 */
export function placeProbesAmong(near: (area: Box) => ProbeObstacle[], scale: number, probes: ProbeToPlace[], glyphScale = PROBE_SCALE): ProbePlacement[] {
  if (!probes.length) return [];
  const px2 = scale * scale;
  const reachPx = (pr: ProbeToPlace) => (PROBE.length + 8) * glyphScale + pr.labelWidth + PROBE.font * glyphScale * 1.7;
  const options: Option[][] = probes.map((pr) => {
    const reach = reachPx(pr) / scale;
    const obs = near({ min: { x: pr.tip.x - reach, y: pr.tip.y - reach }, max: { x: pr.tip.x + reach, y: pr.tip.y + reach } });
    const mid = partMiddle(pr.tip, obs, pr.part, 2 / scale);
    const toMid = mid && Math.hypot(mid.x - pr.tip.x, mid.y - pr.tip.y) > 1e-6 ? { x: (mid.x - pr.tip.x) / Math.hypot(mid.x - pr.tip.x, mid.y - pr.tip.y), y: (mid.y - pr.tip.y) / Math.hypot(mid.x - pr.tip.x, mid.y - pr.tip.y) } : undefined;
    const cands = pr.angle !== undefined ? [{ angle: pr.angle, labelAlign: (Math.cos(pr.angle) >= 0 ? "left" : "right") as "left" | "right" }] : probeCandidates(pr.polarity);
    const segW = SEG_PX / scale;
    return cands.map((c) => {
      const boxes = candidateBoxes(pr.tip, pr, c.angle, c.labelAlign, scale, glyphScale);
      let own = 0, cover = 0;
      // One test per obstacle against the candidate's whole box, then its few hits against each of its boxes.
      let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
      for (const b of boxes) (x0 = Math.min(x0, b.min.x)), (y0 = Math.min(y0, b.min.y)), (x1 = Math.max(x1, b.max.x)), (y1 = Math.max(y1, b.max.y));
      for (let n = 0; n < obs.length; n++) {
        const ob = obs[n]!, q = ob.box;
        if (q.min.x > x1 || q.max.x < x0 || q.min.y > y1 || q.max.y < y0) continue;
        for (const c of boxes) {
          if (!touches(c, q)) continue;
          const a = ob.seg ? clipLength(ob.seg[0], ob.seg[1], c) * segW : overlap(c, q);
          cover += a;
          own += a * px2 * OBSTACLE_WEIGHT[ob.kind];
        }
      }
      const dir = { x: Math.cos(c.angle), y: Math.sin(c.angle) };
      if (toMid) own += LEAN_COST * Math.max(0, dir.x * toMid.x + dir.y * toMid.y);
      const len = (PROBE.length * glyphScale) / scale;
      return { c, boxes, line: [pr.tip, { x: pr.tip.x + dir.x * len, y: pr.tip.y + dir.y * len }] as const, own, cover, dir };
    });
  });

  // Two probes interact when close (within a probe's length) or on one part.
  const len = (PROBE.length * glyphScale) / scale;
  const close = (i: number, j: number) => (probes[i]!.part !== undefined && probes[i]!.part === probes[j]!.part) || Math.hypot(probes[i]!.tip.x - probes[j]!.tip.x, probes[i]!.tip.y - probes[j]!.tip.y) < len * 1.5;
  const pairCost = (i: number, a: Option, j: number, b: Option): { cost: number; crosses: boolean } => {
    let cost = 0;
    for (const x of a.boxes) for (const y of b.boxes) cost += overlap(x, y) * px2 * OBSTACLE_WEIGHT.text;
    const crosses = crossing(a.line[0], a.line[1], b.line[0], b.line[1]);
    if (crosses) cost += CROSS_COST;
    if (close(i, j)) {
      const ti = probes[i]!.tip, tj = probes[j]!.tip, d = Math.hypot(tj.x - ti.x, tj.y - ti.y);
      if (d > 1e-9) {
        const u = { x: (tj.x - ti.x) / d, y: (tj.y - ti.y) / d };
        cost += APART_COST * (Math.max(0, a.dir.x * u.x + a.dir.y * u.y) + Math.max(0, -(b.dir.x * u.x + b.dir.y * u.y)));
      } else cost += APART_COST * Math.max(0, a.dir.x * b.dir.x + a.dir.y * b.dir.y); // same spot: not the same way
    }
    return { cost, crosses };
  };

  const pick: number[] = probes.map(() => 0);
  const total = (i: number, k: number) => {
    let s = options[i]![k]!.own;
    for (let j = 0; j < probes.length; j++) if (j !== i) s += pairCost(i, options[i]![k]!, j, options[j]![pick[j]!]!).cost;
    return s;
  };
  if (probes.length === 2) {
    // Every pair of leans (at most 10 × 10); ties go to the leans nearest the defaults (the order tried).
    let best = Infinity;
    for (let a = 0; a < options[0]!.length; a++) {
      const oa = options[0]![a]!;
      if (oa.own >= best) continue;
      for (let b = 0; b < options[1]!.length; b++) {
        const ob = options[1]![b]!;
        if (oa.own + ob.own >= best) continue;
        const s = oa.own + ob.own + pairCost(0, oa, 1, ob).cost;
        if (s < best - 1e-9) ((best = s), (pick[0] = a), (pick[1] = b));
      }
    }
  } else {
    // In order (each against those before it), then each again against all the others, twice.
    for (let i = 0; i < probes.length; i++) {
      let best = Infinity;
      for (let k = 0; k < options[i]!.length; k++) {
        let s = options[i]![k]!.own;
        if (s >= best) continue;
        for (let j = 0; j < i; j++) s += pairCost(i, options[i]![k]!, j, options[j]![pick[j]!]!).cost;
        if (s < best - 1e-9) ((best = s), (pick[i] = k));
        if (s === 0) break;
      }
    }
    if (probes.length > 2) for (let pass = 0; pass < 2; pass++) for (let i = 0; i < probes.length; i++) {
      let best = total(i, pick[i]!);
      for (let k = 0; k < options[i]!.length; k++) {
        const s = total(i, k);
        if (s < best - 1e-9) ((best = s), (pick[i] = k));
      }
    }
  }
  return probes.map((_, i) => {
    const o = options[i]![pick[i]!]!;
    let score = o.own, crosses = false;
    for (let j = 0; j < probes.length; j++) {
      if (j === i) continue;
      const pc = pairCost(i, o, j, options[j]![pick[j]!]!);
      score += pc.cost;
      crosses ||= pc.crosses;
    }
    return { angle: o.c.angle, labelAlign: o.c.labelAlign, overlap: o.cover, score, crosses };
  });
}

/**
 * Leans and label sides for probes on a schematic scene seen at `scale` (screen px per sheet mm): each one keeps clear
 * of the text, part bodies, pins and wires near it and of the other probes (D0340, D0490).
 */
export function placeProbes(scene: Scene, scale: number, probes: ProbeToPlace[], glyphScale = PROBE_SCALE): ProbePlacement[] {
  return placeProbesAmong((area) => obstaclesNear(scene, area, scale), scale, probes, glyphScale);
}
