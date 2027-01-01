/**
 * Ink in words (D0074): what a person's hand-drawn strokes over the schematic
 * or the board mean, by plain code, so the chat gets it even without a vision
 * model, and with no model at all (D0009).
 *
 * 1. **Classify** each stroke by its geometry: a closed loop (circle, box,
 *    lasso), a straight line, an arrow (a shaft with a head drawn in the same
 *    stroke, or a separate "V" / two short barbs at one end), a cross (two
 *    lines crossing near their middles), a scribble (much more ink than area,
 *    lots of turning), a dot, or a loose curve.
 * 2. **Hit-test** what is under it: parts, pins, labels, nets and sheets on
 *    the sheet; footprints and pads on the board.
 * 3. **Say it:** "circled R3 and C4", "arrow from U1 pin 5 toward J2",
 *    "crossed out R7", "marked an area around U2, R1, R2 and 3 more".
 *
 * Handwriting isn't read (the image carries it); it is reported as "wrote or
 * drew something near …". Thresholds are FITTED to strokes drawn by mouse,
 * pen and finger in the prototype, not taken from any reference.
 *
 * Portable (D0019): no DOM, no Node.
 */
import { type Board, padKey } from "@zhinu/board";
import { type Box, symbolBox } from "./bounds.ts";
import { type NetlistResult, sheetInstances } from "./connectivity.ts";
import { applyTransform, symbolTransform } from "./geometry.ts";
import type { Point, Project } from "./model.ts";
import type { Anchor, Overlay } from "./overlays.ts";
import { findSymbols } from "./resolve.ts";
import { inkAnchor, inkSpaceKey, isDesignSpace, placeName } from "./ink-places.ts";
import { type InkInfo, type InkSpace, type Stroke, strokeOutline } from "./sketch.ts";
import { authorKey, authorName, followStrokes } from "./agent-ink.ts";
import { padRelativeText } from "./footprint-geometry.ts";
import { compassWord, findInkArrows } from "./ink-arrows.ts";

// ---------- Stroke geometry ----------

export type InkShapeKind = "loop" | "line" | "arrow" | "cross" | "scribble" | "dot" | "curve" | "text" | "step";

/** One stroke (or strokes drawn together, e.g. an arrow and its head) and what it looks like. */
export interface InkShape {
  kind: InkShapeKind;
  strokes: string[];
  /** The main stroke's points (a loop's outline, an arrow's shaft). */
  points: Point[];
  box: Box;
  /** Lines and arrows: from → to (an arrow's tip is `to`). Crosses: `to` is where the lines cross. */
  from?: Point;
  to?: Point;
  /** Drawn with the marker (highlighter). */
  marker: boolean;
  /** Drawn with a shape tool (D0084): a loop that is a rectangle or an ellipse. */
  drawn?: "rect" | "ellipse";
  /** Text and steps: the words, the step's number. */
  text?: string;
  /** Arrows (D0353): heads at both ends (↔); `from` is then the other tip. */
  double?: boolean;
  /** Arrows: the shaft bends. */
  curved?: boolean;
  /** Arrows: unit direction at the tip (a curved shaft's tangent there, not its chord). */
  heading?: Point;
}

const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const pathLength = (pts: Point[]) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);

function boxOf(pts: Point[]): Box {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of pts) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return Number.isFinite(x0) ? { min: { x: x0, y: y0 }, max: { x: x1, y: y1 } } : { min: { x: 0, y: 0 }, max: { x: 0, y: 0 } };
}
const diag = (b: Box) => Math.hypot(b.max.x - b.min.x, b.max.y - b.min.y);
const centre = (b: Box): Point => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
const area = (b: Box) => (b.max.x - b.min.x) * (b.max.y - b.min.y);

/** Points spaced evenly along the path (so jitter and point density don't skew angles). */
function resample(pts: Point[], n = 64): Point[] {
  const L = pathLength(pts);
  if (pts.length < 2 || L === 0) return pts.map((p) => ({ x: p.x, y: p.y }));
  const step = L / n;
  const out: Point[] = [{ x: pts[0]!.x, y: pts[0]!.y }];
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

/** Signed and absolute turning along the path, radians. */
function turning(pts: Point[]): { total: number; abs: number } {
  let total = 0, abs = 0;
  for (let i = 2; i < pts.length; i++) {
    const a = pts[i - 2]!, b = pts[i - 1]!, c = pts[i]!;
    const t1 = Math.atan2(b.y - a.y, b.x - a.x), t2 = Math.atan2(c.y - b.y, c.x - b.x);
    let d = t2 - t1;
    while (d > Math.PI) d -= 2 * Math.PI;
    while (d < -Math.PI) d += 2 * Math.PI;
    total += d;
    abs += Math.abs(d);
  }
  return { total, abs };
}

/** Straightness of a run of points: chord / path length (1 = perfectly straight). */
const straightness = (pts: Point[]) => {
  const L = pathLength(pts);
  return L > 0 ? dist(pts[0]!, pts.at(-1)!) / L : 1;
};

type One = { kind: InkShapeKind | "vee"; from?: Point; to?: Point; apex?: Point; length: number };

/** What one stroke looks like on its own. */
export function classifyStroke(s: Pick<Stroke, "points" | "width">): One {
  const raw = s.points.map((p) => ({ x: p.x, y: p.y }));
  const L = pathLength(raw);
  const D = diag(boxOf(raw));
  if (raw.length < 2 || D <= Math.max(3 * s.width, 0.3)) return { kind: "dot", from: raw[0]!, to: raw[0]!, length: L };
  const pts = resample(raw);
  const start = pts[0]!, end = pts.at(-1)!;
  const gap = dist(start, end);
  const turn = turning(pts);
  const straight = gap / L;
  // Much more ink than area and lots of turning both ways: scribbled over, or writing.
  if (turn.abs > 7 * Math.PI || (L / D > 5 && turn.abs > 4 * Math.PI)) return { kind: "scribble", length: L };
  // Closed, going round about once: circle, box or lasso. An almost-closed "C" (most of a turn) counts too.
  if ((gap <= 0.3 * D && Math.abs(turn.total) >= 1.4 * Math.PI) || Math.abs(turn.total) >= 1.7 * Math.PI) return { kind: "loop", length: L };
  if (straight > 0.92) return { kind: "line", from: start, to: end, length: L };
  // A shaft with the head drawn in the same stroke: straight out to the farthest point, then a short barb back.
  let k = 0;
  for (let i = 1; i < pts.length; i++) if (dist(start, pts[i]!) > dist(start, pts[k]!)) k = i;
  const shaft = pts.slice(0, k + 1), tail = pts.slice(k);
  const shaftLen = pathLength(shaft), tailLen = pathLength(tail);
  if (k > 2 && straightness(shaft) > 0.9 && tailLen > 0.06 * shaftLen && tailLen < 0.7 * shaftLen) {
    const tip = pts[k]!;
    const dir = { x: tip.x - start.x, y: tip.y - start.y };
    const back = { x: end.x - tip.x, y: end.y - tip.y };
    if (dir.x * back.x + dir.y * back.y < 0) return { kind: "arrow", from: start, to: tip, length: L };
  }
  // Two straight legs meeting at a sharp corner: an arrowhead drawn on its own (or a tick).
  let c = 0, cd = -1;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = distToSegment(pts[i]!, start, end);
    if (d > cd) (cd = d), (c = i);
  }
  const legA = pts.slice(0, c + 1), legB = pts.slice(c);
  if (c > 1 && c < pts.length - 2 && straightness(legA) > 0.88 && straightness(legB) > 0.88) {
    const apex = pts[c]!;
    const a = Math.atan2(start.y - apex.y, start.x - apex.x), b = Math.atan2(end.y - apex.y, end.x - apex.x);
    let ang = Math.abs(a - b);
    if (ang > Math.PI) ang = 2 * Math.PI - ang;
    if (ang < (110 * Math.PI) / 180) return { kind: "vee", apex, from: start, to: end, length: L };
  }
  return { kind: "curve", from: start, to: end, length: L };
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const t = dx || dy ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy))) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** Where segments ab and cd cross: the parameters along each, or undefined. */
function crossing(a: Point, b: Point, c: Point, d: Point): { t: number; u: number; at: Point } | undefined {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return undefined;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den, u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { t, u, at: { x: a.x + t * r.x, y: a.y + t * r.y } } : undefined;
}

/**
 * Strokes → shapes: arrows first, by the shared finder (D0353: single or double, straight or curved,
 * heads in the stroke or apart, `ink-arrows.ts`, the same one Niulang's draw reader uses); then each
 * other stroke classified, and two lines crossing near their middles joined into a cross.
 */
export function inkShapes(strokes: Stroke[]): InkShape[] {
  const out: InkShape[] = [];
  // Drawn with a shape tool (D0084): they say what they are, nothing to guess.
  for (const s of strokes) {
    if (!s.shape) continue;
    const pts = strokeOutline(s).map((p) => ({ x: p.x, y: p.y }));
    const a = { x: s.points[0]!.x, y: s.points[0]!.y }, b = s.points[1] ? { x: s.points[1].x, y: s.points[1].y } : a;
    const base = { strokes: [s.id], points: pts, box: boxOf(pts), marker: s.tool === "marker" };
    if (s.shape === "line") out.push({ ...base, kind: "line", from: a, to: b });
    else if (s.shape === "arrow") out.push({ ...base, kind: "arrow", points: [a, b], from: a, to: b });
    else if (s.shape === "rect" || s.shape === "ellipse") out.push({ ...base, kind: "loop", drawn: s.shape });
    else out.push({ ...base, kind: s.shape, text: s.text ?? "" });
  }
  const one = strokes.filter((s) => !s.shape).map((s) => ({ s, c: classifyStroke(s), used: false }));
  const shape = (kind: InkShapeKind, members: typeof one, extra: Partial<InkShape> = {}): InkShape => {
    for (const m of members) m.used = true;
    const main = members[0]!.s;
    return { kind, strokes: members.map((m) => m.s.id), points: main.points.map((p) => ({ x: p.x, y: p.y })), box: boxOf(members.flatMap((m) => m.s.points)), marker: members.every((m) => m.s.tool === "marker"), ...extra };
  };
  // Arrows: a shaft with a head at one or both ends, heads drawn in the stroke or apart.
  for (const a of findInkArrows(one.map((m) => m.s))) {
    const members = a.strokes.map((i) => one[i]!);
    out.push(shape("arrow", members, { from: a.tail, to: a.tip, heading: a.heading, ...(a.double ? { double: true } : {}), ...(a.curved ? { curved: true } : {}) }));
  }
  // Crosses: two straight lines of similar length crossing near both middles.
  const lines = one.filter((x) => !x.used && x.c.kind === "line");
  for (const a of lines) {
    if (a.used) continue;
    for (const b of lines) {
      if (b === a || b.used) continue;
      const ratio = a.c.length / b.c.length;
      if (ratio < 0.4 || ratio > 2.5) continue;
      const x = crossing(a.c.from!, a.c.to!, b.c.from!, b.c.to!);
      if (!x || x.t < 0.2 || x.t > 0.8 || x.u < 0.2 || x.u > 0.8) continue;
      out.push(shape("cross", [a, b], { to: x.at }));
      break;
    }
  }
  for (const m of one) {
    if (m.used) continue;
    const kind: InkShapeKind = m.c.kind === "vee" ? "curve" : m.c.kind;
    out.push(shape(kind, [m], { ...(m.c.from ? { from: m.c.from } : {}), ...(m.c.to ? { to: m.c.to } : {}) }));
  }
  // In drawing order.
  const order = new Map(strokes.map((s, i) => [s.id, i]));
  return out.sort((a, b) => order.get(a.strokes[0]!)! - order.get(b.strokes[0]!)!);
}

// ---------- What's under the ink ----------

export interface InkTarget {
  /** "ink": someone else's drawn box, ellipse or words (D0128), so a reply drawn over an agent's sketch can be read. */
  kind: "part" | "pin" | "label" | "net" | "sheet" | "footprint" | "pad" | "ink";
  /** How to say it: "R3", "U1 pin 5 (TX)", "label VIN", "net GND", "J2 pad 1". */
  name: string;
  anchor: Anchor;
  /** Net it's on (pins, labels, pads). */
  net?: string;
  /** Pins and pads: the part they belong to. */
  part?: string;
  box?: Box;
  at?: Point;
  segments?: [Point, Point][];
}

const pinName = (number: string, name: string) => (name && name !== "~" && name !== number ? `${number} (${name})` : number);

/** Everything on one sheet copy that ink can point at. */
export function sheetTargets(project: Project, path: string, netlist: Pick<NetlistResult, "itemNets">): InkTarget[] {
  const inst = sheetInstances(project).find((i) => i.path === path);
  const doc = inst ? project.sheets[inst.file] : undefined;
  if (!doc) return [];
  const net = (key: string) => netlist.itemNets.get(`${path}|${key}`);
  const out: InkTarget[] = [];
  for (const s of doc.symbols) {
    const ann = s.annotations.find((a) => a.path === path);
    const lib = doc.libSymbols[s.libId];
    if (!ann || !lib) continue;
    const box = symbolBox(doc, s);
    if (ann.reference.startsWith("#")) {
      // A power symbol stands for its net.
      const n = lib.pins.map((p) => net(`${s.uuid}|${p.number}`)).find(Boolean) ?? s.fields.Value;
      if (n) out.push({ kind: "net", name: `net ${n}`, anchor: { type: "net", name: n }, net: n, box });
      continue;
    }
    out.push({ kind: "part", name: ann.reference, anchor: { type: "symbol", id: s.uuid, path }, box });
    const t = symbolTransform(s.rotation, s.mirror);
    for (const p of lib.pins) {
      if (p.unit !== 0 && p.unit !== ann.unit) continue;
      if (p.bodyStyle !== 0 && p.bodyStyle !== s.bodyStyle) continue;
      const at = applyTransform(s.at, t, p.at);
      const n = net(`${s.uuid}|${p.number}`);
      out.push({ kind: "pin", name: `${ann.reference} pin ${pinName(p.number, p.name)}`, anchor: { type: "pin", id: s.uuid, pin: p.number, path }, part: ann.reference, at, ...(n ? { net: n } : {}) });
    }
  }
  for (const l of doc.labels) {
    if (!l.uuid) continue;
    const w = Math.max(l.text.length * l.size * 0.75, l.size), h = l.size;
    const rad = ((l.angle ?? 0) * Math.PI) / 180;
    const far = { x: l.at.x + Math.cos(rad) * w, y: l.at.y - Math.sin(rad) * w };
    const box = boxOf([{ x: l.at.x, y: l.at.y - h / 2 }, { x: l.at.x, y: l.at.y + h / 2 }, { x: far.x, y: far.y - h / 2 }, { x: far.x, y: far.y + h / 2 }]);
    const n = net(l.uuid);
    out.push({ kind: "label", name: `label ${l.text}`, anchor: { type: "label", id: l.uuid, path }, box, at: l.at, ...(n ? { net: n } : {}) });
  }
  const wiresByNet = new Map<string, [Point, Point][]>();
  for (const w of doc.wires) {
    const n = w.uuid ? net(w.uuid) : undefined;
    if (!n) continue;
    if (!wiresByNet.has(n)) wiresByNet.set(n, []);
    wiresByNet.get(n)!.push([w.a, w.b]);
  }
  for (const [n, segments] of wiresByNet) out.push({ kind: "net", name: `net ${n}`, anchor: { type: "net", name: n }, net: n, segments });
  for (const sh of doc.sheets) out.push({ kind: "sheet", name: `sheet ${sh.name}`, anchor: { type: "symbol", id: sh.uuid, path }, box: { min: sh.at, max: { x: sh.at.x + sh.size.x, y: sh.at.y + sh.size.y } } });
  return out;
}

/** Footprints and pads on a board. A footprint that's in the schematic is anchored to its symbol. */
export function boardTargets(project: Project | undefined, board: Board): InkTarget[] {
  const out: InkTarget[] = [];
  for (const f of board.footprints) {
    const pts = f.pads.flatMap((p) => [{ x: p.at.x - p.size.w / 2, y: p.at.y - p.size.h / 2 }, { x: p.at.x + p.size.w / 2, y: p.at.y + p.size.h / 2 }]);
    const box = pts.length ? boxOf([...pts, f.at]) : { min: { x: f.at.x - 1, y: f.at.y - 1 }, max: { x: f.at.x + 1, y: f.at.y + 1 } };
    const sym = project ? findSymbols(project, f.refdes)[0] : undefined;
    const anchor: Anchor = sym ? { type: "symbol", id: sym.id, path: sym.path } : { type: "boardPoint", at: f.at, side: f.side };
    out.push({ kind: "footprint", name: f.refdes + (f.side === "bottom" ? " (bottom side)" : ""), anchor, box });
    for (const p of f.pads) {
      if (!p.number) continue;
      out.push({ kind: "pad", name: `${f.refdes} pad ${p.number}`, anchor: { type: "pad", key: padKey(f.refdes, p.number) }, part: f.refdes, at: p.at, box: { min: { x: p.at.x - p.size.w / 2, y: p.at.y - p.size.h / 2 }, max: { x: p.at.x + p.size.w / 2, y: p.at.y + p.size.h / 2 } }, ...(p.net ? { net: p.net } : {}) });
    }
  }
  return out;
}

function insidePoly(p: Point, poly: Point[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Share of a box inside a polygon (3×3 samples). */
function boxInside(b: Box, poly: Point[]): number {
  let n = 0;
  for (const fx of [0.15, 0.5, 0.85]) for (const fy of [0.15, 0.5, 0.85]) if (insidePoly({ x: b.min.x + (b.max.x - b.min.x) * fx, y: b.min.y + (b.max.y - b.min.y) * fy }, poly)) n++;
  return n / 9;
}

const inBox = (p: Point, b: Box, slack = 0) => p.x >= b.min.x - slack && p.x <= b.max.x + slack && p.y >= b.min.y - slack && p.y <= b.max.y + slack;

/** How close to a point ink must be to mean it (sheet: under a pin pitch; board: pads are small). */
interface Reach {
  pin: number;
  wire: number;
}

/** The single thing at a point: a pin or pad, else a label, else the smallest part, else a wire's net. */
function targetAt(p: Point, targets: InkTarget[], reach: Reach): InkTarget | undefined {
  let best: { t: InkTarget; d: number } | undefined;
  for (const t of targets) {
    if ((t.kind === "pin" || t.kind === "pad") && t.at) {
      const r = t.kind === "pad" && t.box ? Math.max(reach.pin, Math.min(t.box.max.x - t.box.min.x, t.box.max.y - t.box.min.y) / 2 + reach.pin / 2) : reach.pin;
      const d = dist(p, t.at);
      if (d <= r && (!best || d < best.d)) best = { t, d };
    }
  }
  if (best) return best.t;
  const label = targets.find((t) => t.kind === "label" && t.box && inBox(p, t.box, reach.wire));
  if (label) return label;
  let part: { t: InkTarget; a: number } | undefined;
  for (const t of targets) {
    if ((t.kind === "part" || t.kind === "footprint" || t.kind === "sheet" || t.kind === "ink" || (t.kind === "net" && t.box)) && t.box && inBox(p, t.box, reach.wire)) {
      const a = area(t.box);
      if (!part || a < part.a) part = { t, a };
    }
  }
  if (part) return part.t;
  for (const t of targets) if (t.segments?.some(([a, b]) => distToSegment(p, a, b) <= reach.wire)) return t;
  return undefined;
}

/** The first thing along a ray from `p` in direction `dir`, within `max`: what an arrow points toward. */
function targetAlong(p: Point, dir: Point, max: number, targets: InkTarget[], reach: Reach): InkTarget | undefined {
  const len = Math.hypot(dir.x, dir.y);
  if (!len) return undefined;
  const step = Math.max(reach.pin / 2, max / 60);
  for (let s = step; s <= max; s += step) {
    const t = targetAt({ x: p.x + (dir.x / len) * s, y: p.y + (dir.y / len) * s }, targets.filter((x) => x.kind !== "net" || x.box), reach);
    if (t) return t;
  }
  return undefined;
}

/** Nearest part (or anything with a box or point) to `p`, within `max`. */
function nearest(p: Point, targets: InkTarget[], max: number): InkTarget | undefined {
  let best: { t: InkTarget; d: number } | undefined;
  for (const t of targets) {
    if (t.kind !== "part" && t.kind !== "footprint" && t.kind !== "label" && t.kind !== "sheet" && t.kind !== "ink") continue;
    const q = t.box ? { x: Math.max(t.box.min.x, Math.min(p.x, t.box.max.x)), y: Math.max(t.box.min.y, Math.min(p.y, t.box.max.y)) } : t.at!;
    const d = dist(p, q);
    if (d <= max && (!best || d < best.d)) best = { t, d };
  }
  return best?.t;
}

/** Things a loop goes round: whole parts first, then pins/pads, labels, and nets only when nothing else is inside. */
function enclosed(poly: Point[], targets: InkTarget[]): InkTarget[] {
  const big = targets.filter((t) => (t.kind === "part" || t.kind === "footprint" || t.kind === "sheet" || t.kind === "ink") && t.box && insidePoly(centre(t.box), poly) && boxInside(t.box, poly) >= 0.5);
  const parts = new Set(big.map((t) => t.name.replace(/ \(bottom side\)$/, "")));
  const pins = targets.filter((t) => (t.kind === "pin" || t.kind === "pad") && t.at && insidePoly(t.at, poly) && !parts.has(t.part!));
  const labels = targets.filter((t) => t.kind === "label" && t.at && t.box && insidePoly(centre(t.box), poly));
  const powers = targets.filter((t) => t.kind === "net" && t.box && insidePoly(centre(t.box), poly));
  const found = [...big.sort((a, b) => area(b.box!) - area(a.box!)), ...pins, ...labels, ...powers];
  if (found.length) return found;
  const seen = new Set<string>();
  return targets.filter((t) => t.kind === "net" && t.segments?.some(([a, b]) => insidePoly({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, poly)) && !seen.has(t.name) && seen.add(t.name));
}

// ---------- Words ----------

export interface InkMark {
  shape: InkShapeKind;
  strokes: string[];
  /** What it's about: the things circled or crossed out, an arrow's ends. */
  targets: InkTarget[];
  from?: InkTarget;
  to?: InkTarget;
  /** "circled R3 and C4" */
  text: string;
  /** Who drew it, when the place has ink by more than one author or by an agent (D0128). */
  by?: import("./sketch.ts").StrokeAuthor | undefined;
}

export interface InkDescription {
  /** "on sheet Power" / "on the board (top side)" */
  where: string;
  marks: InkMark[];
  /** The whole description, one sentence per mark. */
  text: string;
  /** Everything the ink points at, without repeats (what the agent can select or answer about). */
  anchors: Anchor[];
}

function list(names: string[], max = 4): string {
  const n = [...new Set(names)];
  const shown = n.length > max ? [...n.slice(0, max - 1), `${n.length - max + 1} more`] : n;
  return shown.length <= 1 ? (shown[0] ?? "") : `${shown.slice(0, -1).join(", ")} and ${shown.at(-1)}`;
}

function sentence(shape: InkShape, targets: InkTarget[], reach: Reach): InkMark {
  const base = { shape: shape.kind, strokes: shape.strokes };
  const near = (p: Point) => nearest(p, targets, Math.max(diag(shape.box), reach.wire * 6));
  const nearText = (p: Point) => {
    const n = near(p);
    return n ? ` near ${n.name}` : "";
  };
  switch (shape.kind) {
    case "text": {
      const t = targetAt(centre(shape.box), targets, reach);
      const words = `wrote "${shape.text}"`;
      return { ...base, targets: t ? [t] : [], text: t ? `${words} on ${t.name}` : `${words}${nearText(centre(shape.box))}` };
    }
    case "step": {
      const t = targetAt(centre(shape.box), targets, reach) ?? near(centre(shape.box));
      return { ...base, targets: t ? [t] : [], text: t ? `marked step ${shape.text} at ${t.name}` : `marked step ${shape.text}` };
    }
    case "loop": {
      const inside = enclosed(shape.points, targets);
      const verb = shape.marker ? "highlighted" : shape.drawn === "rect" ? "boxed" : "circled";
      if (!inside.length) return { ...base, targets: [], text: `${verb} an empty spot${nearText(centre(shape.box))}` };
      if (inside.length > 4) return { ...base, targets: inside, text: `marked an area around ${list(inside.map((t) => t.name))}` };
      return { ...base, targets: inside, text: `${verb} ${list(inside.map((t) => t.name))}` };
    }
    case "arrow": {
      const noun = shape.curved ? "a curved arrow" : "an arrow";
      const span = Math.hypot(shape.to!.x - shape.from!.x, shape.to!.y - shape.from!.y);
      if (shape.double) {
        // Both ends are tips (D0353): what it spans, else what it lies across.
        const a = targetAt(shape.from!, targets, reach), b = targetAt(shape.to!, targets, reach);
        if (a && b && a !== b) return { ...base, targets: [a, b], from: a, to: b, text: `drew a double arrow between ${a.name} and ${b.name}` };
        const mid = shape.points[Math.floor(shape.points.length / 2)] ?? centre(shape.box);
        const across = targetAt(mid, targets, reach);
        if (across && across !== a && across !== b) return { ...base, targets: [across, ...[a, b].filter((x): x is InkTarget => !!x)], text: `drew a double arrow across ${across.name}${a ?? b ? ` from ${(a ?? b)!.name}` : ""}` };
        const one = a ?? b;
        return { ...base, targets: one ? [one] : [], text: one ? `drew a double arrow at ${one.name}` : `drew a double arrow${nearText(mid)}` };
      }
      const from = targetAt(shape.from!, targets, reach);
      // A curved shaft points along its tangent at the tip, not along its chord.
      const dir = shape.heading ? { x: shape.heading.x * span, y: shape.heading.y * span } : { x: shape.to!.x - shape.from!.x, y: shape.to!.y - shape.from!.y };
      let at = targetAt(shape.to!, targets, reach);
      // A tip that only lands on a wire: what the wire leads to, if the arrow points at something, says more.
      const wireOnly = at?.kind === "net" && !at.box;
      const ahead = wireOnly ? targetAlong(shape.to!, dir, Math.max(Math.hypot(dir.x, dir.y), reach.wire * 8), targets, reach) : undefined;
      if (ahead) at = undefined;
      const toward = ahead ?? (at && at !== from ? undefined : targetAlong(shape.to!, dir, Math.max(Math.hypot(dir.x, dir.y), reach.wire * 8), targets, reach));
      const to = at && at !== from ? at : toward;
      const head = to ? `${at && at === to ? "to" : "toward"} ${to.name}` : "pointing at nothing in particular";
      const text = from ? `drew ${noun} from ${from.name} ${head}` : to ? `drew ${noun} ${at === to ? "pointing at" : "toward"} ${to.name}` : `drew ${noun}${nearText(shape.to!)}`;
      return { ...base, targets: [from, to].filter((x): x is InkTarget => !!x), ...(from ? { from } : {}), ...(to ? { to } : {}), text };
    }
    case "cross": {
      const t = targetAt(shape.to!, targets, reach);
      return { ...base, targets: t ? [t] : [], text: t ? `crossed out ${t.name}` : `drew a cross${nearText(shape.to!)}` };
    }
    case "scribble": {
      // Scribbled over a part (its middle under the ink): crossed out. Otherwise likely writing or a doodle.
      const over = targets.filter((t) => (t.kind === "part" || t.kind === "footprint" || t.kind === "ink") && t.box && inBox(centre(t.box), shape.box) && area(t.box) > 0.2 * area(shape.box));
      if (over.length) return { ...base, targets: over, text: `crossed out ${list(over.map((t) => t.name))} (scribbled over)` };
      return { ...base, targets: [], text: `wrote or drew something${nearText(centre(shape.box))}` };
    }
    case "line": {
      const a = targetAt(shape.from!, targets, reach), b = targetAt(shape.to!, targets, reach);
      if (a && b && a !== b) return { ...base, targets: [a, b], from: a, to: b, text: `drew a line from ${a.name} to ${b.name}` };
      // A line struck through a part (both ends outside it, its middle inside): crossed out.
      const mid = { x: (shape.from!.x + shape.to!.x) / 2, y: (shape.from!.y + shape.to!.y) / 2 };
      const struck = targets.find((t) => (t.kind === "part" || t.kind === "footprint" || t.kind === "ink") && t.box && inBox(mid, t.box) && !inBox(shape.from!, t.box) && !inBox(shape.to!, t.box));
      if (struck) return { ...base, targets: [struck], text: `crossed out ${struck.name} (struck through)` };
      const one = a ?? b;
      return { ...base, targets: one ? [one] : [], text: one ? `drew a line at ${one.name}` : `drew a line${nearText(mid)}` };
    }
    case "dot": {
      const t = targetAt(shape.points[0]!, targets, reach);
      return { ...base, targets: t ? [t] : [], text: t ? `put a dot on ${t.name}` : `put a dot${nearText(shape.points[0]!)}` };
    }
    case "curve": {
      const c = centre(shape.box);
      const t = targetAt(c, targets, reach);
      return { ...base, targets: t ? [t] : [], text: t ? `drew a curve over ${t.name}` : `wrote or drew something${nearText(c)}` };
    }
  }
}

// ---------- A block diagram in the ink (D0084) ----------

export interface InkDiagram {
  /** Rectangles and ellipses with words in them; `label` is the words, top to bottom. */
  blocks: { id: string; label: string; box: Box }[];
  /** Arrows and lines between two blocks; `label` is text written by the line, if any. */
  links: { from: string; to: string; label?: string; arrow: boolean }[];
}

/**
 * Read drawn shapes as a block diagram, in plain code (no model): a rectangle or ellipse with text
 * in it is a block named by that text; an arrow or line whose ends are in (or next to) two blocks
 * links them, named by text written beside it. Freehand ink isn't read here; it has `inkShapes`.
 */
export function inkDiagram(strokes: Stroke[]): InkDiagram {
  const boxes = strokes.filter((s) => s.shape === "rect" || s.shape === "ellipse").map((s) => ({ s, box: boxOf(strokeOutline(s)) }));
  const texts = strokes.filter((s) => s.shape === "text" && s.text?.trim()).map((s) => ({ s, box: boxOf(strokeOutline(s)) }));
  const used = new Set<string>();
  // Smallest box first, so text in a box inside a box names the inner one.
  const blocks: InkDiagram["blocks"] = [];
  for (const b of [...boxes].sort((x, y) => area(x.box) - area(y.box))) {
    const inside = texts.filter((t) => !used.has(t.s.id) && inBox(centre(t.box), b.box));
    if (!inside.length) continue;
    for (const t of inside) used.add(t.s.id);
    blocks.push({ id: b.s.id, label: inside.sort((p, q) => p.box.min.y - q.box.min.y || p.box.min.x - q.box.min.x).map((t) => t.s.text!.trim()).join(" "), box: b.box });
  }
  const at = (p: Point, slack: number) => blocks.filter((b) => inBox(p, b.box, slack)).sort((x, y) => area(x.box) - area(y.box))[0];
  const links: InkDiagram["links"] = [];
  for (const l of strokes.filter((s) => (s.shape === "arrow" || s.shape === "line") && s.points.length >= 2)) {
    const a = l.points[0]!, b = l.points[1]!;
    const slack = Math.max(2, Math.hypot(b.x - a.x, b.y - a.y) * 0.15);
    const from = at(a, slack), to = at(b, slack);
    if (!from || !to || from === to) continue;
    const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    const label = texts.filter((t) => !used.has(t.s.id)).map((t) => ({ t, d: Math.min(dist(centre(t.box), mid), distToSegment(centre(t.box), a, b)) })).filter((x) => x.d <= Math.max(6, x.t.box.max.y - x.t.box.min.y + 3)).sort((x, y) => x.d - y.d)[0];
    if (label) used.add(label.t.s.id);
    links.push({ from: from.id, to: to.id, arrow: l.shape === "arrow", ...(label ? { label: label.t.s.text!.trim() } : {}) });
  }
  return { blocks, links };
}

/** The diagram in words: `"MCU" → "CAN transceiver" (CAN); "Buck 12→5 V"`. */
function diagramText(d: InkDiagram): string {
  const name = new Map(d.blocks.map((b) => [b.id, `"${b.label}"`]));
  const linked = new Set(d.links.flatMap((l) => [l.from, l.to]));
  const parts = [
    ...d.links.map((l) => `${name.get(l.from)} ${l.arrow ? "→" : "—"} ${name.get(l.to)}${l.label ? ` (${l.label})` : ""}`),
    ...d.blocks.filter((b) => !linked.has(b.id)).map((b) => name.get(b.id)!),
  ];
  return parts.length ? `As a block diagram: ${parts.join("; ")}.` : "";
}

const anchorKey = (a: Anchor) => JSON.stringify(a);
const boxesMeet = (a: Box, b: Box) => a.min.x <= b.max.x && b.min.x <= a.max.x && a.min.y <= b.max.y && b.min.y <= a.max.y;

/** "the top sheet", "sheet Power": how a sheet is called in ink words. */
export function sheetName(project: Project, path: string): string {
  const parts = path.split("/").filter(Boolean);
  if (parts.length <= 1) return "the top sheet";
  const uuid = parts.at(-1)!;
  for (const d of Object.values(project.sheets)) for (const s of d.sheets) if (s.uuid === uuid) return `sheet ${s.name}`;
  return `sheet ${path}`;
}

type InkInput = Overlay | InkInfo | (Overlay | InkInfo)[];

/**
 * What the app knows about a place that isn't on the design (D0107), for describing ink there:
 * what it's called, how big it is (in its units: for "near the top left"), and the words shown
 * under a box (a PDF's text, a table's cells), read from the screen.
 */
export interface PlaceInfo {
  name?: string;
  size?: { w: number; h: number };
  /** `not`: a CSS selector of what isn't to be read, where the place is part of a page. */
  wordsIn?(box: Box, not?: string): string[];
  /** Someone else's drawn boxes and words under a box, already named (D0128: `agent …'s box "LDO"`). */
  inkIn?(box: Box): string[];
}

/** "near the top left", "in the middle", "near the bottom": where a point is in a place, in thirds. */
function position(p: Point, size: { w: number; h: number } | undefined): string {
  if (!size || size.w <= 0 || size.h <= 0) return "";
  const col = p.x < size.w / 3 ? "left" : p.x > (2 * size.w) / 3 ? "right" : "";
  const row = p.y < size.h / 3 ? "top" : p.y > (2 * size.h) / 3 ? "bottom" : "";
  if (!col && !row) return " in the middle";
  return ` near the ${[row, col].filter(Boolean).join(" ")}`;
}

/** "the top left", "the middle": a point's third of a place, or "" when the place's size isn't known. */
function region(p: Point, size: { w: number; h: number } | undefined): string {
  const w = position(p, size);
  return w ? w.replace(/^ near /, "").replace(/^ in /, "") : "";
}

/** " from the top left to the middle", or " near the bottom" when both ends are in the same third. */
function regionWords(a: Point, b: Point, size: { w: number; h: number } | undefined): string {
  const ra = region(a, size), rb = region(b, size);
  if (!ra || !rb) return "";
  return ra === rb ? position(b, size) : ` from ${ra} to ${rb}`;
}

/** Up to three snippets of words, quoted: `"VIN", "40 V"`. */
function quoted(words: string[]): string {
  const w = [...new Set(words.map((x) => x.replace(/\s+/g, " ").trim()).filter(Boolean))].map((x) => (x.length > 60 ? `${x.slice(0, 57)}…` : x));
  if (!w.length) return "";
  const shown = w.slice(0, 3).map((x) => `"${x}"`);
  return w.length > 3 ? `${shown.join(", ")} and more` : list(shown);
}

/**
 * Ink in a place with no design objects under it (a PDF page, a table, a browser page, the 3D
 * view): its shapes, where they are in the place, and the words under them when the app can read
 * them. "On page 3 of lm317.pdf: circled "Absolute Maximum Ratings" near the top left."
 */
export function describePlace(space: InkSpace, strokes: Stroke[], info: PlaceInfo = {}): InkDescription {
  const name = info.name ?? placeName(space);
  const where = `on ${name}`;
  const words = (b: Box) => {
    const ink = [...new Set(info.inkIn?.(b) ?? [])];
    return [ink.length ? list(ink) : "", quoted(info.wordsIn?.(b) ?? [])].filter(Boolean).join(" and ");
  };
  const pad = (b: Box, k: number): Box => ({ min: { x: b.min.x - k, y: b.min.y - k }, max: { x: b.max.x + k, y: b.max.y + k } });
  const marks: InkMark[] = inkShapes(strokes).map((shape) => {
    const base = { shape: shape.kind, strokes: shape.strokes, targets: [] as InkTarget[] };
    const c = centre(shape.box), at = position(c, info.size);
    const reach = Math.max(4, diag(shape.box) * 0.1);
    switch (shape.kind) {
      case "loop": {
        const verb = shape.marker ? "highlighted" : shape.drawn === "rect" ? "boxed" : "circled";
        const w = words(shape.box);
        return { ...base, text: w ? `${verb} ${w}${at}` : `${verb} an area${at}` };
      }
      case "arrow": {
        const tip = shape.to!, tail = shape.from!;
        const noun = shape.curved ? "a curved arrow" : "an arrow";
        const heading = shape.heading ?? { x: tip.x - tail.x, y: tip.y - tail.y };
        if (shape.double) {
          // D0353: a double arrow is a direction both ways ("this way through"); say its line and where it is.
          const w = words(pad(shape.box, reach));
          const way = `${compassWord({ x: -heading.x, y: -heading.y })}–${compassWord(heading)}`;
          const ends = regionWords(tail, tip, info.size);
          return { ...base, text: `drew a ${shape.curved ? "curved " : ""}double arrow (${way})${w ? ` across ${w}` : ""}${ends}` };
        }
        const w = words(pad({ min: tip, max: tip }, reach * 2));
        if (w) return { ...base, text: `drew ${noun} pointing at ${w}${position(tip, info.size)}` };
        const from = region(tail, info.size), to = region(tip, info.size);
        if (from && to && from !== to) return { ...base, text: `drew ${noun} from ${from} to ${to}` };
        return { ...base, text: `drew ${noun} pointing ${compassWord(heading)}${position(tip, info.size)}` };
      }
      case "line": {
        const w = words(pad(shape.box, reach));
        return { ...base, text: w ? `drew a line under or through ${w}${at}` : `drew a line${at}` };
      }
      case "cross": {
        const w = words(pad({ min: shape.to!, max: shape.to! }, reach * 2));
        return { ...base, text: w ? `crossed out ${w}${at}` : `drew a cross${at}` };
      }
      case "scribble": {
        const w = words(shape.box);
        return { ...base, text: w ? `scribbled over ${w}${at}` : `wrote or drew something${at}` };
      }
      case "text":
        return { ...base, text: `wrote "${shape.text}"${at}` };
      case "step":
        return { ...base, text: `marked step ${shape.text}${at}` };
      case "dot": {
        const w = words(pad(shape.box, reach));
        return { ...base, text: w ? `put a dot on ${w}${at}` : `put a dot${at}` };
      }
      case "curve": {
        const w = words(shape.box);
        return { ...base, text: w ? `drew a curve over ${w}${at}` : `drew a curve${at}` };
      }
    }
  });
  const seen = new Set<string>();
  const anchors = marks.map((m) => inkAnchor(space, { points: strokes.filter((s) => m.strokes.includes(s.id)).flatMap((s) => strokeOutline(s)) })).filter((a) => !seen.has(anchorKey(a)) && !!seen.add(anchorKey(a)));
  const diagram = diagramText(inkDiagram(strokes));
  const text = marks.length ? `${where[0]!.toUpperCase()}${where.slice(1)}: ${marks.map((m) => m.text).join("; ")}.${diagram ? ` ${diagram}` : ""}` : "";
  return { where, marks, text, anchors };
}

/**
 * Someone's drawn boxes, ellipses and words as things ink can point at (D0128 §5): a box with
 * words in it is `agent claude-opus-5-5's box "LDO"`, words alone `agent …'s words "try 2 A"`.
 * Used for the *other* authors' ink, so "crossed out the agent's box "LDO"" can be said.
 */
export function inkTargets(strokes: Stroke[], space: InkSpace): InkTarget[] {
  const texts = strokes.filter((s) => s.shape === "text" && s.text?.trim());
  const used = new Set<string>();
  const out: InkTarget[] = [];
  const boxes = strokes.filter((s) => s.shape === "rect" || s.shape === "ellipse").map((s) => ({ s, box: boxOf(strokeOutline(s)) })).sort((a, b) => area(a.box) - area(b.box));
  for (const { s, box } of boxes) {
    const inside = texts.filter((t) => !used.has(t.id) && inBox(centre(boxOf(strokeOutline(t))), box));
    for (const t of inside) used.add(t.id);
    const words = inside.map((t) => t.text!.trim()).join(" ");
    out.push({ kind: "ink", name: `${authorName(s.by)}'s ${s.shape === "rect" ? "box" : "ellipse"}${words ? ` "${words}"` : ""}`, anchor: inkAnchor(space, { points: strokeOutline(s) }), box });
  }
  for (const t of texts.filter((x) => !used.has(x.id))) {
    out.push({ kind: "ink", name: `${authorName(t.by)}'s words "${t.text!.trim()}"`, anchor: inkAnchor(space, { points: strokeOutline(t) }), box: boxOf(strokeOutline(t)) });
  }
  return out;
}

/** Strokes of one place split by who drew them, in drawing order of each author's first stroke. */
function byAuthor(strokes: Stroke[]): Stroke[][] {
  const groups = new Map<string, Stroke[]>();
  for (const s of strokes) {
    const k = authorKey(s.by);
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(s);
  }
  return [...groups.values()];
}

/** "Ben circled R3" style prefix for marks when more than one author drew in a place, or when an agent did. */
function withAuthors(desc: InkDescription, groups: { strokes: Stroke[]; d: InkDescription }[]): InkDescription {
  const mixed = groups.length > 1 || groups.some((g) => g.strokes[0]?.by?.kind === "agent");
  if (!mixed) return groups[0]?.d ?? desc;
  const marks = groups.flatMap((g) => g.d.marks.map((m) => ({ ...m, by: g.strokes[0]?.by, text: `${authorName(g.strokes[0]?.by)} ${m.text}` })));
  const diagrams = groups.map((g) => {
    const t = diagramText(inkDiagram(g.strokes));
    return t ? `${authorName(g.strokes[0]?.by)}'s ${t[0]!.toLowerCase()}${t.slice(1)}` : "";
  }).filter(Boolean);
  const where = desc.where;
  const text = marks.length ? `${where[0]!.toUpperCase()}${where.slice(1)}: ${marks.map((m) => m.text).join("; ")}.${diagrams.length ? ` ${diagrams.join(" ")}` : ""}` : "";
  const seen = new Set<string>();
  return { where, marks, text, anchors: groups.flatMap((g) => g.d.anchors).filter((a) => !seen.has(anchorKey(a)) && !!seen.add(anchorKey(a))) };
}

/**
 * Describe ink in words: one sentence per mark, and the anchors of what was
 * hit. Takes one ink overlay or several (strokes drawn as separate overlays
 * are joined, so a two-stroke arrow reads as one); ink in different places
 * (two sheets, a sheet and the board) is described place by place. Board ink
 * needs `board`; without it, it is described as shapes only.
 */
/** "Where the marked pads are: J1.1 is at … it extends 1.6 mm past the body outline on the left." (D0306) */
function padsMarked(marks: InkMark[], board: Board): string {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of marks.flatMap((m) => m.targets)) {
    if (t.kind !== "pad" || t.anchor.type !== "pad" || seen.has(t.anchor.key)) continue;
    seen.add(t.anchor.key);
    const f = board.footprints.find((x) => x.refdes === t.part);
    const number = t.anchor.key.slice((t.part?.length ?? 0) + 1);
    const line = f ? padRelativeText(f, number) : undefined;
    if (line) out.push(line);
    if (out.length >= 8) break;
  }
  return out.length ? `Where the marked pads are (board mm, y down, as seen from the top): ${out.join(" ")}` : "";
}

export function describeInk(project: Project, ink: InkInput, netlist: Pick<NetlistResult, "itemNets">, board?: Board, places?: (space: InkSpace) => PlaceInfo | undefined): InkDescription {
  const infos = (Array.isArray(ink) ? ink : [ink]).map((x) => ("kind" in x ? x.ink : x)).filter((x): x is InkInfo => !!x);
  const bySpace = new Map<string, { space: InkInfo["space"]; strokes: Stroke[] }>();
  for (const i of infos) {
    const key = inkSpaceKey(i.space);
    if (!bySpace.has(key)) bySpace.set(key, { space: i.space, strokes: [] });
    bySpace.get(key)!.strokes.push(...i.strokes);
  }
  const parts: InkDescription[] = [];
  for (const { space, strokes: drawn } of bySpace.values()) {
    // Strokes anchored to a part are where the part is now (D0128).
    const strokes = space.type === "sheet" ? followStrokes(project, drawn) : drawn;
    const groups = byAuthor(strokes);
    const others = (g: Stroke[]) => strokes.filter((s) => !g.includes(s));
    // Not on the design (D0107): shapes, where they are, and the words under them (and the other authors' drawn words, D0128).
    if (!isDesignSpace(space)) {
      const info = places?.(space);
      const described = groups.map((g) => {
        const ink = inkTargets(others(g), space);
        const inkIn = (b: Box) => ink.filter((t) => t.box && boxesMeet(t.box, b)).map((t) => t.name);
        return { strokes: g, d: describePlace(space, g, { ...info, inkIn }) };
      });
      parts.push(withAuthors(describePlace(space, [], info), described));
      continue;
    }
    const sheet = space.type === "sheet";
    const design = sheet ? sheetTargets(project, space.path, netlist) : board ? boardTargets(project, board) : [];
    const reach: Reach = sheet ? { pin: 1.6, wire: 1.0 } : { pin: 0.6, wire: 0.6 };
    const where = sheet ? `on ${sheetName(project, space.path)}` : `on the board (${space.side} side)`;
    const described = groups.map((g) => {
      // Someone else's boxes and words come first, so a cross over the agent's box on top of a part reads as crossing out the box.
      const targets = [...inkTargets(others(g), space), ...design];
      const marks = inkShapes(g).map((s) => sentence(s, targets, reach));
      const seen = new Set<string>();
      const anchors = marks.flatMap((m) => m.targets.map((t) => t.anchor)).filter((a) => !seen.has(anchorKey(a)) && !!seen.add(anchorKey(a)));
      const diagram = diagramText(inkDiagram(g));
      // Pads marked on the board: where each is against its part's outline (D0306), so the agent knows what was circled.
      const padNotes = !sheet && board ? padsMarked(marks, board) : "";
      const text = marks.length ? `${where[0]!.toUpperCase()}${where.slice(1)}: ${marks.map((m) => m.text).join("; ")}.${diagram ? ` ${diagram}` : ""}${padNotes ? ` ${padNotes}` : ""}` : "";
      return { strokes: g, d: { where, marks, text, anchors } };
    });
    parts.push(withAuthors({ where, marks: [], text: "", anchors: [] }, described));
  }
  if (parts.length === 1) return parts[0]!;
  const seen = new Set<string>();
  return {
    where: parts.map((p) => p.where).join(", "),
    marks: parts.flatMap((p) => p.marks),
    text: parts.map((p) => p.text).filter(Boolean).join(" "),
    anchors: parts.flatMap((p) => p.anchors).filter((a) => !seen.has(anchorKey(a)) && !!seen.add(anchorKey(a))),
  };
}
