/**
 * Frames (batch 44 n4, Niulang 0254): straight bars along the lines of one or more sketches, all of one profile, their
 * corners mitred, butted or left open, and the list of pieces to saw.
 *
 * **Where a bar is.** Its section is centred on its box, and the box's middle runs along the line. Looking along the bar,
 * the sketch's normal is up and the outside of a loop is on the right (lines joined into a loop are walked counterclockwise
 * seen from the sketch's front, a chain from one end to the other). `turn` turns the section about the line.
 *
 * **Corners**, where the ends of two or more lines meet:
 *  - `mitre`: two bars are cut on the plane halfway between them.
 *  - `butt`: one bar runs on to the outside of the other, which stops against its side. Along a chain they take turns;
 *    `swap` changes which.
 *  - `open`: every bar stops square, just far enough back that none is in another's way: room for a corner piece.
 *  - More than two at one place: a bar that carries straight on, else two lines of the same sketch, make the corner as
 *    above, and each other bar stops against them.
 *  - An end on the middle of another line stops against that bar, whatever the corners are.
 *
 * Bars stop against the box of a section: nothing is notched to fit an angle's or a slot's shape. A round tube that stops
 * against another needs its end coped, which isn't made: said in words.
 *
 * **The cut list.** A piece's length is what the saw stop is set to: from tip to tip, the longest it is. Its angles are how
 * far each end is off square. Pieces are one row when they are the same piece turned over or end for end (the section's
 * own symmetries say how it may be turned: an angle fewer ways than a square tube), so a row's count can be sawn alike.
 *
 * Portable (Zhinü D0019): plain numbers; the engine only sweeps and cuts (engine.ts BuildStep "frame").
 */
import { type FrameSection, type ProfilePath, sectionBox, sectionOutline, sizeWords } from "@zhinu/core";
import type { Edge2, SheetTrim } from "./sheet-metal.ts";
import { planeFrame, type Sketch, type Vec2 } from "./sketch.ts";
import type { Vec3 } from "./format.ts";

export type FrameCorner = "mitre" | "butt" | "open";
/** What a frame's cuts are worked out from (features.ts FrameFeature). */
export interface FrameInput { section: FrameSection; corner: FrameCorner; turn?: number; swap?: boolean }

/** A cut plane: the bar keeps the side `n` points to. */
interface Cut { p: Vec3; n: Vec3 }
export interface FrameEnd {
  /** Degrees off a square cut (the steepest, when an end is cut twice). */
  angle: number;
  cuts: Cut[];
}
export interface FrameMember {
  /** The line's id in its sketch, with the sketch's in front when it isn't the frame's first: the names of the bar's faces start with it. */
  id: string;
  sketch: string;
  line: string;
  /** The line's start, the bar's direction, and its section's axes. */
  origin: Vec3; d: Vec3; u: Vec3; v: Vec3;
  start: FrameEnd; end: FrameEnd;
  /** Along `d` from `origin`, the first and last place the bar reaches, mm. */
  from: number; to: number;
  /** Tip to tip, mm. */
  length: number;
}
/** A row of the cut list: `count` pieces sawn alike. */
export interface FrameCut { length: number; angles: [number, number]; count: number; members: string[]; /** What a length and two angles leave open, in words: ends that lean the same way, or are turned from each other, or cut twice. */ note?: string }
export interface FrameLayout { members: FrameMember[]; cuts: FrameCut[]; /** What to look at, in words: bars that run into each other. */ notes: string[] }

const add = (a: Vec3, b: Vec3, k = 1): Vec3 => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const sub = (a: Vec3, b: Vec3): Vec3 => add(a, b, -1);
const dot = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const mul = (a: Vec3, k: number): Vec3 => [a[0] * k, a[1] * k, a[2] * k];
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: Vec3) => Math.hypot(...a);
const unit = (a: Vec3): Vec3 => mul(a, 1 / len(a));
const deg = (r: number) => (r * 180) / Math.PI;
/** Places nearer than this are one place, mm. */
const SAME = 1e-4;
const STRAIGHT = 1e-6;
const r3 = (x: number) => +x.toFixed(3) + 0;

interface Line { id: string; sketch: string; line: string; a: Vec3; b: Vec3; n: Vec3; at: number }
type EndOf = { m: number; end: "start" | "end" };

/** The sketches' straight lines, each chain walked one way round. */
function linesOf(sketches: readonly Sketch[]): Line[] {
  const out: Line[] = [];
  sketches.forEach((sk, k) => {
    const f = planeFrame(sk.plane);
    const to3 = ([x, y]: Vec2): Vec3 => add(add(f.origin, f.x, x), f.y, y);
    const mine: { id: string; a: Vec2; b: Vec2 }[] = [];
    for (const e of sk.elements) {
      if (e.type === "point" || e.construction) continue;
      if (e.type !== "line") throw new Error(`a frame's bars are straight: ${sk.title} has ${e.type === "arc" ? "an arc" : e.type === "ellipse" ? "an ellipse" : `a ${e.type}`} (${e.id}); make it a construction line or draw it as lines`);
      if (Math.hypot(e.to[0] - e.from[0], e.to[1] - e.from[1]) < SAME) throw new Error(`${e.id} in ${sk.title} has no length`);
      mine.push({ id: e.id, a: e.from, b: e.to });
    }
    const near = (p: Vec2, q: Vec2) => Math.hypot(p[0] - q[0], p[1] - q[1]) < SAME;
    const degree = (p: Vec2) => mine.filter((l) => near(l.a, p) || near(l.b, p)).length;
    const left = [...mine];
    const put = (l: { id: string; a: Vec2; b: Vec2 }, at: number) => out.push({ id: k ? `${sk.id}-${l.id}` : l.id, sketch: sk.id, line: l.id, a: to3(l.a), b: to3(l.b), n: f.n, at });
    while (left.length) {
      const chain = [left.shift()!];
      // On from the last line's end, then back from the first one's start, while exactly two lines meet there.
      for (const way of ["b", "a"] as const) for (;;) {
        const tip = way === "b" ? chain.at(-1)!.b : chain[0]!.a;
        const i = degree(tip) === 2 ? left.findIndex((l) => near(l.a, tip) || near(l.b, tip)) : -1;
        if (i < 0) break;
        const l = left.splice(i, 1)[0]!;
        const turned = near(way === "b" ? l.a : l.b, tip) ? l : { ...l, a: l.b, b: l.a };
        if (way === "b") chain.push(turned); else chain.unshift(turned);
      }
      if (chain.length > 2 && near(chain[0]!.a, chain.at(-1)!.b)) {
        const area = chain.reduce((s, l) => s + (l.a[0] * l.b[1] - l.b[0] * l.a[1]) / 2, 0);
        if (area < 0) { chain.reverse(); chain.forEach((l, i) => { chain[i] = { ...l, a: l.b, b: l.a }; }); }
      }
      chain.forEach(put);
    }
  });
  if (!out.length) throw new Error("the sketch has no lines for a frame's bars (construction lines don't count)");
  return out;
}

/** Points of the section where a bar cut by planes across it can be longest: its outline's corners, its arcs finely, and an arc's furthest point along each cut's slope. */
function sectionTips(s: FrameSection, slopes: Vec2[]): Vec2[] {
  if (s.kind === "round-tube") {
    const r = s.d / 2, dirs = slopes.filter((g) => Math.hypot(...g) > STRAIGHT);
    return [...Array.from({ length: 96 }, (_, i): Vec2 => [r * Math.cos((i * Math.PI) / 48), r * Math.sin((i * Math.PI) / 48)]), ...dirs.flatMap((g): Vec2[] => { const k = r / Math.hypot(...g); return [[g[0] * k, g[1] * k], [-g[0] * k, -g[1] * k]]; })];
  }
  const o = sectionOutline(s).outer, out: Vec2[] = [];
  let from = o.from;
  for (const e of o.segs) {
    out.push([e.to[0], e.to[1]]);
    if ("center" in e && e.ccw) {
      const c = e.center, r = Math.hypot(from[0] - c[0], from[1] - c[1]), a0 = Math.atan2(from[1] - c[1], from[0] - c[0]);
      const span = (((Math.atan2(e.to[1] - c[1], e.to[0] - c[0]) - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      const at = (a: number): Vec2 => [c[0] + r * Math.cos(a), c[1] + r * Math.sin(a)];
      for (let i = 1; i < 16; i++) out.push(at(a0 + (span * i) / 16));
      for (const g of slopes) if (Math.hypot(...g) > STRAIGHT) for (const turn of [0, Math.PI]) {
        const a = Math.atan2(g[1], g[0]) + turn, off = (((a - a0) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
        if (off <= span) out.push(at(a));
      }
    }
    from = e.to;
  }
  return out;
}

/** Where a cut crosses the bar: along it at the line, and how that changes across the section. */
const crossing = (m: Pick<FrameMember, "origin" | "d" | "u" | "v">, c: Cut) => {
  const k = dot(c.n, m.d);
  return { t: dot(c.n, sub(c.p, m.origin)) / k, g: [-dot(c.n, m.u) / k, -dot(c.n, m.v) / k] as Vec2 };
};

/** Where an end's two cuts meet across the section's outline: a pointed end's tip can be in the middle of a side, not at a corner. */
function pointTips(s: FrameSection, e: FrameEnd, m: Pick<FrameMember, "origin" | "d" | "u" | "v">): Vec2[] {
  const out: Vec2[] = [], cs = e.cuts.map((c) => crossing(m, c)), o = sectionOutline(s).outer;
  for (let i = 0; i < cs.length; i++) for (let j = i + 1; j < cs.length; j++) {
    const a: Vec2 = [cs[i]!.g[0] - cs[j]!.g[0], cs[i]!.g[1] - cs[j]!.g[1]], b = cs[j]!.t - cs[i]!.t, k = Math.hypot(...a);
    if (k < STRAIGHT) continue; // parallel: one bites, never both
    let from = o.from;
    for (const seg of o.segs) {
      const p = from, q = seg.to;
      from = q;
      if ("center" in seg) {
        const c = seg.center, r = Math.hypot(p[0] - c[0], p[1] - c[1]), h = (b - a[0] * c[0] - a[1] * c[1]) / k, w = r * r - h * h;
        if (w < 0) continue;
        const from0 = Math.atan2(p[1] - c[1], p[0] - c[0]), turn = 2 * Math.PI, on = (x: number) => ((x % turn) + turn) % turn;
        const span = on(seg.ccw ? Math.atan2(q[1] - c[1], q[0] - c[0]) - from0 : from0 - Math.atan2(q[1] - c[1], q[0] - c[0]));
        for (const sign of [1, -1]) {
          const at: Vec2 = [c[0] + (h * a[0] - sign * Math.sqrt(w) * a[1]) / k, c[1] + (h * a[1] + sign * Math.sqrt(w) * a[0]) / k], ang = Math.atan2(at[1] - c[1], at[0] - c[0]);
          if (on(seg.ccw ? ang - from0 : from0 - ang) <= span) out.push(at);
        }
      } else {
        const f0 = a[0] * p[0] + a[1] * p[1] - b, f1 = a[0] * q[0] + a[1] * q[1] - b;
        if (f0 * f1 < 0) { const t = f0 / (f0 - f1); out.push([p[0] + t * (q[0] - p[0]), p[1] + t * (q[1] - p[1])]); }
      }
    }
  }
  return out;
}

/** Do two bars (their boxes, cut at the ends) share more than a face? Their half-spaces, each moved in a hair, have a common corner. */
function runInto(a: FrameMember, b: FrameMember, box: [number, number]): boolean {
  const planes: Cut[] = [a, b].flatMap((m) => [
    ...[...m.start.cuts, ...m.end.cuts],
    { p: add(m.origin, m.u, box[0] / 2), n: mul(m.u, -1) }, { p: add(m.origin, m.u, -box[0] / 2), n: m.u },
    { p: add(m.origin, m.v, box[1] / 2), n: mul(m.v, -1) }, { p: add(m.origin, m.v, -box[1] / 2), n: m.v },
  ]);
  const at = planes.map((c) => dot(c.n, c.p) + 1e-3); // a hair inside
  for (let i = 0; i < planes.length; i++) for (let j = i + 1; j < planes.length; j++) {
    const ij = cross(planes[i]!.n, planes[j]!.n);
    if (len(ij) < 1e-9) continue;
    for (let k = j + 1; k < planes.length; k++) {
      const det = dot(ij, planes[k]!.n);
      if (Math.abs(det) < 1e-9) continue;
      const x = mul(add(add(mul(cross(planes[j]!.n, planes[k]!.n), at[i]!), cross(planes[k]!.n, planes[i]!.n), at[j]!), ij, at[k]!), 1 / det);
      if (planes.every((c, q) => dot(c.n, x) >= at[q]! - 1e-7)) return true;
    }
  }
  return false;
}

/** The ways a section lies on itself: its (u, v) turned or mirrored; a mirrored one goes with the bar end for end. */
function symmetries(s: FrameSection): { m: [number, number, number, number]; over: boolean }[] {
  const turns: [number, number, number, number][] = [[1, 0, 0, 1], [-1, 0, 0, -1], [0, -1, 1, 0], [0, 1, -1, 0]], mirrors: [number, number, number, number][] = [[1, 0, 0, -1], [-1, 0, 0, 1], [0, 1, 1, 0], [0, -1, -1, 0]];
  const pick = s.kind === "angle" ? [[turns[0]!], [mirrors[3]!]] : s.kind === "rect-tube" ? [turns.slice(0, 2), mirrors.slice(0, 2)] : [turns, mirrors];
  return [...pick[0]!.map((m) => ({ m, over: false })), ...pick[1]!.map((m) => ({ m, over: true }))];
}

/** The same for two pieces that are the same piece, however they lie. */
function pieceKey(m: FrameMember, s: FrameSection): string {
  const ends = [m.start, m.end].map((e) => e.cuts.map((c) => crossing(m, c)));
  const word = (cuts: { t: number; g: Vec2 }[]) => cuts.map((c) => [c.t, ...c.g].map((x) => (Math.round(x * 1000) / 1000 + 0).toFixed(3)).join(",")).sort().join(";");
  const lay = (M: [number, number, number, number], over: boolean) => {
    const g2 = ([x, y]: Vec2): Vec2 => [M[0] * x + M[1] * y, M[2] * x + M[3] * y];
    const [a, b] = over ? [ends[1]!, ends[0]!] : [ends[0]!, ends[1]!];
    const put = (cs: { t: number; g: Vec2 }[]) => cs.map((c) => { const g = g2(c.g); return { t: over ? m.to - c.t : c.t - m.from, g: (over ? [-g[0], -g[1]] : g) as Vec2 }; });
    return `${word(put(a))}|${word(put(b))}`;
  };
  if (s.kind !== "round-tube") return symmetries(s).map((x) => lay(x.m, x.over)).sort()[0]!;
  // Round: turned so its first sloping cut leans along u, from either end (lay turns a slope's sign round with the bar).
  return [false, true].map((over) => {
    const g = (over ? [...ends[1]!, ...ends[0]!] : ends.flat()).map((c) => c.g).find((x) => Math.hypot(...x) > STRAIGHT) ?? [1, 0], k = Math.hypot(...g), c = g[0] / k, n = g[1] / k;
    return lay(over ? [-c, -n, -n, c] : [c, n, -n, c], over);
  }).sort()[0]!;
}

/** What a piece's length and angles don't say. Nothing for the usual one: its ends lean towards each other, its long side outside. */
function cutNote(m: FrameMember): { note?: string } {
  const said: string[] = [], twice = [m.start, m.end].filter((e) => e.cuts.length > 1).length;
  if (twice) said.push(`${twice > 1 ? "both ends are" : "one end is"} cut twice, to a point`);
  else {
    const [a, b] = [m.start, m.end].map((e) => crossing(m, e.cuts[0]!).g) as [Vec2, Vec2], k = Math.hypot(...a) * Math.hypot(...b);
    if (Math.hypot(...a) > STRAIGHT && Math.hypot(...b) > STRAIGHT) {
      const apart = deg(Math.acos(Math.max(-1, Math.min(1, -(a[0] * b[0] + a[1] * b[1]) / k))));
      if (apart > 179.95) said.push("both ends lean the same way");
      else if (apart > 0.05) said.push(`the second cut is turned ${+apart.toFixed(1)}° round the bar from the first`);
    }
  }
  return said.length ? { note: said.join("; ") } : {};
}

/** Lay a frame out along its sketches' lines. Throws, in words, for lines no frame can follow. */
export function layoutFrame(f: FrameInput, sketches: readonly Sketch[]): FrameLayout {
  const lines = linesOf(sketches), box = sectionBox(f.section), turn = ((f.turn ?? 0) * Math.PI) / 180, isRound = f.section.kind === "round-tube";
  const members: FrameMember[] = lines.map((l) => {
    const d = unit(sub(l.b, l.a)), u0 = cross(l.n, d);
    // v is up (the sketch's normal), u to the inside of a loop.
    const u = add(mul(u0, Math.cos(turn)), l.n, Math.sin(turn)), v = add(mul(l.n, Math.cos(turn)), u0, -Math.sin(turn));
    return { id: l.id, sketch: l.sketch, line: l.line, origin: l.a, d, u, v, start: { angle: 0, cuts: [] }, end: { angle: 0, cuts: [] }, from: 0, to: 0, length: 0 };
  });
  const name = (m: number) => `${lines[m]!.line}${sketches.length > 1 ? ` (${sketches.find((s) => s.id === lines[m]!.sketch)!.title})` : ""}`;
  const tip = (e: EndOf): Vec3 => (e.end === "start" ? lines[e.m]!.a : lines[e.m]!.b);
  /** From the end into the bar. */
  const into = (e: EndOf): Vec3 => (e.end === "start" ? members[e.m]!.d : mul(members[e.m]!.d, -1));
  const cut = (e: EndOf, c: Cut) => {
    const cuts = members[e.m]![e.end].cuts;
    if (!cuts.some((x) => len(sub(x.n, c.n)) < 1e-9 && Math.abs(dot(c.n, sub(x.p, c.p))) < 1e-6)) cuts.push(c);
  };
  /** The side of bar `m` a ray from the middle of it along `w` leaves through: its plane, facing out. */
  const side = (m: number, w: Vec3, at: Vec3): Cut | undefined => {
    const b = members[m]!;
    let best: { t: number; c: Cut } | undefined;
    for (const [ax, h] of [[b.u, box[0] / 2], [b.v, box[1] / 2]] as const) {
      const k = dot(w, ax);
      if (Math.abs(k) < STRAIGHT) continue;
      const n = k > 0 ? ax : mul(ax, -1), t = h / Math.abs(k);
      if (!best || t < best.t - 1e-9) best = { t, c: { p: add(at, n, h), n } };
    }
    return best?.c;
  };
  const cope = (e: EndOf, m: number) => new Error(`${name(e.m)} stops against ${name(m)}: a round tube's end has to be coped (notched) to fit there, which isn't made yet. ${f.corner === "butt" ? "Mitre the corners or leave them open" : "End its line short of the other bar, or use a square tube"}`);
  const stop = (e: EndOf, m: number, at: Vec3) => {
    const c = side(m, into(e), at);
    if (!c) throw new Error(`${name(e.m)} and ${name(m)} lie on each other`);
    if (isRound) throw cope(e, m);
    cut(e, c);
  };

  // The places where ends meet, and lines that cross or lie on each other.
  const ends: EndOf[] = lines.flatMap((_, m): EndOf[] => [{ m, end: "start" }, { m, end: "end" }]);
  const places: { at: Vec3; ends: EndOf[] }[] = [];
  for (const e of ends) {
    const p = places.find((x) => len(sub(x.at, tip(e))) < SAME);
    if (p) p.ends.push(e); else places.push({ at: tip(e), ends: [e] });
  }
  const long = lines.map((l) => len(sub(l.b, l.a)));
  /** Bars this place is on the middle of. */
  const through = (at: Vec3) => lines.flatMap((l, m) => { const t = dot(sub(at, l.a), members[m]!.d); return t > SAME && t < long[m]! - SAME && len(sub(at, add(l.a, members[m]!.d, t))) < SAME ? [m] : []; });
  for (let i = 0; i < lines.length; i++) for (let j = i + 1; j < lines.length; j++) {
    const A = members[i]!, B = members[j]!, w = sub(B.origin, A.origin), n = cross(A.d, B.d), k = dot(n, n);
    if (k < 1e-12) {
      if (len(cross(w, A.d)) > SAME) continue;
      const t0 = dot(w, A.d), t1 = t0 + long[j]! * dot(A.d, B.d);
      if (Math.min(long[i]!, Math.max(t0, t1)) - Math.max(0, Math.min(t0, t1)) > SAME) throw new Error(`${name(i)} and ${name(j)} lie on each other: a frame makes one bar per line, so draw that line once`);
      continue;
    }
    if (Math.abs(dot(w, n)) / Math.sqrt(k) > SAME) continue;
    const s = dot(cross(w, B.d), n) / k, t = dot(cross(w, A.d), n) / k;
    if (s > SAME && s < long[i]! - SAME && t > SAME && t < long[j]! - SAME) throw new Error(`${name(i)} and ${name(j)} cross: end one of them at the other (two lines), so it's clear which bar runs through`);
  }

  for (const { at, ends: here } of places) {
    const mids = through(at);
    const straight = (a: EndOf, b: EndOf) => dot(into(a), into(b)) < -1 + STRAIGHT;
    for (let i = 0; i < here.length; i++) for (let j = i + 1; j < here.length; j++) if (dot(into(here[i]!), into(here[j]!)) > 1 - STRAIGHT) throw new Error(`${name(here[i]!.m)} and ${name(here[j]!.m)} lie on each other`);
    if (mids.length) { for (const e of here) for (const m of mids) stop(e, m, at); continue; }
    if (here.length === 1) { cut(here[0]!, { p: at, n: into(here[0]!) }); continue; }
    if (f.corner === "open") {
      const reach = (e: EndOf, w: Vec3) => (isRound ? box[0] / 2 : (box[0] / 2) * Math.abs(dot(w, members[e.m]!.u)) + (box[1] / 2) * Math.abs(dot(w, members[e.m]!.v)));
      for (const e of here) {
        let back = 0;
        for (const o of here) {
          const c = dot(into(e), into(o)), s = Math.sqrt(Math.max(0, 1 - c * c));
          if (o === e || s < 1e-3) continue;
          const across = (a: EndOf, b: EndOf) => reach(a, unit(add(into(b), into(a), -c)));
          back = Math.max(back, (across(o, e) + across(e, o) * c) / s);
        }
        cut(e, { p: add(at, into(e), back), n: into(e) });
      }
      continue;
    }
    // The two that make the corner: a bar carrying straight on, else two of one sketch, else the first two.
    const pairs = here.flatMap((a, i) => here.slice(i + 1).map((b) => [a, b] as const));
    const [a, b] = pairs.find(([x, y]) => straight(x, y)) ?? pairs.find(([x, y]) => lines[x.m]!.sketch === lines[y.m]!.sketch) ?? pairs[0]!;
    if (straight(a, b)) for (const e of [a, b]) cut(e, { p: at, n: into(e) });
    else if (f.corner === "mitre") {
      const n = unit(sub(into(a), into(b)));
      cut(a, { p: at, n });
      cut(b, { p: at, n: mul(n, -1) });
    } else {
      const pa = lines[a.m]!.at % 2, pb = lines[b.m]!.at % 2;
      const aRuns = (pa === pb ? a.m < b.m : pa === 0) !== !!f.swap, [run, end] = aRuns ? [a, b] : [b, a];
      stop(end, run.m, at);
      const far = side(end.m, mul(into(run), -1), at)!;
      cut(run, { p: far.p, n: mul(far.n, -1) });
    }
    // Not against each other: two that would run into each other there are said in the notes.
    for (const e of here) {
      if (e === a || e === b) continue;
      for (const o of [a, b]) if (!straight(e, o)) {
        stop(e, o.m, at);
      }
    }
  }

  /** An end cut twice where one cut takes all the other would: only the one that bites is sawn. A cut's plane is straight, so the section's tips decide. */
  const biting = (m: FrameMember, end: "start" | "end") => {
    const e = m[end], tips = sectionTips(f.section, []), sign = end === "start" ? 1 : -1;
    const deep = e.cuts.map((c) => { const x = crossing(m, c); return tips.map((q) => sign * (x.t + x.g[0] * q[0] + x.g[1] * q[1])); });
    e.cuts = e.cuts.filter((_, i) => !deep.some((o, j) => j !== i && o.every((v, k) => v >= deep[i]![k]! - 1e-6) && (j < i || o.some((v, k) => v > deep[i]![k]! + 1e-6))));
  };
  for (const m of members) if (m.start.cuts.length > 1 || m.end.cuts.length > 1) { biting(m, "start"); biting(m, "end"); }

  const slopesOf = (m: FrameMember) => [...m.start.cuts, ...m.end.cuts].map((c) => crossing(m, c).g);
  const measure = (m: FrameMember, i: number) => {
    for (const e of [m.start, m.end]) e.angle = r3(Math.max(...e.cuts.map((c) => deg(Math.acos(Math.min(1, Math.abs(dot(c.n, m.d))))))));
    if ([m.start, m.end].some((e) => e.angle > 89)) throw new Error(`${name(i)} would be cut almost along itself: its corner is too sharp`);
    const S = m.start.cuts.map((c) => crossing(m, c)), E = m.end.cuts.map((c) => crossing(m, c));
    let from = Infinity, to = -Infinity, short = Infinity;
    for (const q of [...sectionTips(f.section, slopesOf(m)), ...pointTips(f.section, m.start, m), ...pointTips(f.section, m.end, m)]) {
      const at = (x: { t: number; g: Vec2 }) => x.t + x.g[0] * q[0] + x.g[1] * q[1];
      const s = Math.max(...S.map(at)), e = Math.min(...E.map(at));
      from = Math.min(from, s); to = Math.max(to, e); short = Math.min(short, e - s);
    }
    if (short < SAME) throw new Error(`nothing is left of ${name(i)}: its line (${r3(long[i]!)} mm) is too short for this profile's corners`);
    m.from = from; m.to = to; m.length = to - from;
  };
  members.forEach(measure);
  const notes: string[] = [];
  if (!isRound) for (let i = 0; i < members.length; i++) for (let j = i + 1; j < members.length; j++) if (runInto(members[i]!, members[j]!, box)) notes.push(`${name(i)} and ${name(j)} run into each other`);

  const rows = new Map<string, FrameCut>();
  for (const m of members) {
    const key = pieceKey(m, f.section), r = rows.get(key);
    if (r) { r.count++; r.members.push(m.id); } else rows.set(key, { length: r3(m.length), angles: [m.start.angle, m.end.angle].sort((x, y) => y - x) as [number, number], count: 1, members: [m.id], ...cutNote(m) });
  }
  return { members, cuts: [...rows.values()].sort((x, y) => y.length - x.length || y.angles[0] - x.angles[0]), notes };
}

/** One bar for the engine: its section swept past its ends, then its holes and cuts taken out of it (each a prism, faces named). */
export interface FramePiece { member: string; origin: Vec3; x: Vec3; y: Vec3; n: Vec3; length: number; loop: Edge2[]; start: string; end: string; trims: SheetTrim[] }

function edges(p: ProfilePath, name: (id: string) => string): Edge2[] {
  let from = p.from;
  return p.segs.map((s): Edge2 => {
    const a: Vec2 = [from[0], from[1]], b: Vec2 = [s.to[0], s.to[1]];
    from = s.to;
    if (!("center" in s)) return { t: "line", a, b, name: name(s.id) };
    const c = s.center, r = Math.hypot(a[0] - c[0], a[1] - c[1]), a0 = Math.atan2(a[1] - c[1], a[0] - c[0]);
    let span = Math.atan2(b[1] - c[1], b[0] - c[0]) - a0;
    if (s.ccw && span <= 1e-12) span += 2 * Math.PI;
    if (!s.ccw && span >= -1e-12) span -= 2 * Math.PI;
    return { t: "arc", a, m: [c[0] + r * Math.cos(a0 + span / 2), c[1] + r * Math.sin(a0 + span / 2)], b, name: name(s.id) };
  });
}

/** The bars as the engine builds them. */
export function framePieces(section: FrameSection, l: Pick<FrameLayout, "members">): FramePiece[] {
  const o = sectionOutline(section), size = 4 * Math.max(...sectionBox(section));
  return l.members.map((m) => {
    const nm = (id: string) => `${m.id}-${id}`;
    const flat = (e: FrameEnd) => e.cuts.length === 1 && e.angle < 1e-6;
    // A square end is the sweep's own; a sloping one is cut from a bar that goes on past it.
    const from = m.from - (flat(m.start) ? 0 : 1), to = m.to + (flat(m.end) ? 0 : 1);
    const origin = add(m.origin, m.d, from), length = to - from;
    const trims: SheetTrim[] = o.holes.map((h): SheetTrim => ({ origin, x: m.u, y: m.v, n: m.d, from: -1, to: length + 1, loop: edges(h, nm), name: "" }));
    for (const [e, name] of [[m.start, "start"], [m.end, "end"]] as const) if (!flat(e)) for (const c of e.cuts) {
      const n = mul(c.n, -1), x = unit(cross(n, Math.abs(dot(n, m.u)) < 0.9 ? m.u : m.v)), y = cross(n, x), t = crossing(m, c).t, p = add(m.origin, m.d, t);
      // Wide enough for the whole slope: the section's reach over the cut's lean.
      const R = size / Math.abs(dot(c.n, m.d)) + 10;
      trims.push({ origin: p, x, y, n, from: 0, to: 2 * R, loop: [{ t: "line", a: [-R, -R], b: [R, -R] }, { t: "line", a: [R, -R], b: [R, R] }, { t: "line", a: [R, R], b: [-R, R] }, { t: "line", a: [-R, R], b: [-R, -R] }], name: nm(name) });
    }
    return { member: m.id, origin, x: m.u, y: m.v, n: m.d, length, loop: edges(o.outer, nm), start: nm("start"), end: nm("end"), trims };
  });
}

/** "40 × 40 × 2.6 square tube". */
export const frameProfileWords = (p: { title: string; size: string }): string => `${sizeWords(p.size)} ${p.title.replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())}`;
export const cutAngleWords = ([a, b]: readonly [number, number]): string => (a || b ? `${+a.toFixed(1)}° / ${+b.toFixed(1)}°` : "square");
/** One row in words: "4 × 640 mm, 45° / 45°". */
export const cutWords = (c: FrameCut): string => `${c.count} × ${+c.length.toFixed(1)} mm, ${cutAngleWords(c.angles)}${c.note ? ` (${c.note})` : ""}`;
