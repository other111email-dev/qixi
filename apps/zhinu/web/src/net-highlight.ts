/**
 * Highlight net (D0586): which separate pieces of a net are drawn on a sheet, and the shortest lines that join them, so
 * the eye is led from one label to the other. Pure geometry; the colouring itself is overlays.ts's `tintKeys`.
 *
 * A piece is what touches on the sheet: wires, pin ends and label anchors that meet, as they are drawn. Pieces of one net
 * are joined only by name (labels, power symbols, a sub-sheet's pin). The lines are never in the design or an export.
 */
import { placedLibPins, type Point, type Project, type SheetDoc } from "@zhinu/core";
import { clipPolyline, clipRect, flattenBezier, type Prim, readablePx, type Scene, textWidth, type Theme } from "@zhinu/render";
import { drawScene, type Tint, type View } from "./draw.ts";
import { sheetAt } from "./overlays.ts";

type Seg = [Point, Point];
type Box = { min: Point; max: Point };
/** What touches on the sheet, as segments (a label or a pin end alone is one of no length), in the shown sheet's mm. */
export interface NetPiece {
  segs: Seg[];
  box: Box;
}
/** A line to draw between two pieces, from and to where they are nearest. */
export interface NetLink {
  from: Point;
  to: Point;
}

/**
 * Above this many pieces a net is only coloured. A tree of n pieces has n − 1 lines and never more, so a ground with
 * dozens of symbols stays readable; the limit is for the time it takes (every pair is measured once).
 */
export const MAX_JOINED = 400;

const EPS = 1e-3; // mm: KiCad's files have 1e-4
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

function nearestOn(p: Point, [a, b]: Seg): Point {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return { x: a.x + t * dx, y: a.y + t * dy };
}

/** Where two segments cross, if they do. */
function crossing([a, b]: Seg, [c, d]: Seg): Point | undefined {
  const rx = b.x - a.x, ry = b.y - a.y, sx = d.x - c.x, sy = d.y - c.y, k = rx * sy - ry * sx;
  if (Math.abs(k) < 1e-12) return undefined;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / k, u = ((c.x - a.x) * ry - (c.y - a.y) * rx) / k;
  return t >= 0 && t <= 1 && u >= 0 && u <= 1 ? { x: a.x + t * rx, y: a.y + t * ry } : undefined;
}

/** The nearest points of two pieces. */
function nearest(p: NetPiece, q: NetPiece): NetLink & { d: number } {
  let best = { from: p.segs[0]![0], to: q.segs[0]![0], d: Infinity };
  const take = (from: Point, to: Point) => {
    const d = dist(from, to);
    if (d < best.d - 1e-9) best = { from, to, d };
  };
  for (const s of p.segs) for (const t of q.segs) {
    const x = crossing(s, t);
    if (x) return { from: x, to: x, d: 0 };
    for (const e of s) take(e, nearestOn(e, t));
    for (const e of t) take(nearestOn(e, s), e);
  }
  return best;
}

/** At least how far apart two boxes are. */
const apart = (a: Box, b: Box) => Math.hypot(Math.max(a.min.x - b.max.x, 0, b.min.x - a.max.x), Math.max(a.min.y - b.max.y, 0, b.min.y - a.max.y));

const boxOf = (segs: Seg[]): Box => {
  const box = { min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } };
  for (const p of segs.flat()) (box.min.x = Math.min(box.min.x, p.x)), (box.min.y = Math.min(box.min.y, p.y)), (box.max.x = Math.max(box.max.x, p.x)), (box.max.y = Math.max(box.max.y, p.y));
  return box;
};

/** One sheet instance's own wires, label anchors and pin ends on the net, in its own coordinates. */
function netSegs(doc: SheetDoc, path: string, name: string, itemNets: ReadonlyMap<string, string>): Seg[] {
  const out: Seg[] = [];
  for (const w of doc.wires) if (w.uuid && itemNets.get(`${path}|${w.uuid}`) === name) out.push([w.a, w.b]);
  for (const l of doc.labels) if (l.uuid && itemNets.get(`${path}|${l.uuid}`) === name) out.push([l.at, l.at]);
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib?.pins.some((p) => itemNets.get(`${path}|${s.uuid}|${p.number}`) === name)) continue;
    const unit = s.annotations.find((a) => a.path === path)?.unit ?? s.unit;
    // A part's hidden pin isn't drawn: a line to it would end in nothing.
    for (const { pin, at } of placedLibPins(lib, { ...s, unit })) if ((!pin.hidden || lib.power !== "none") && itemNets.get(`${path}|${s.uuid}|${pin.number}`) === name) out.push([at, at]);
  }
  return out;
}

/** Segments that touch (an end of one on the other), as pieces. */
function touching(segs: Seg[]): Seg[][] {
  const up = segs.map((_, i) => i);
  const root = (i: number): number => {
    while (up[i] !== i) i = up[i] = up[up[i]!]!;
    return i;
  };
  // Ends at the same spot first: what is left to measure is only an end on the middle of a wire.
  const at = new Map<string, number>();
  const ends: { p: Point; i: number }[] = [];
  segs.forEach((s, i) => {
    for (const p of s) {
      const key = `${Math.round(p.x / EPS)},${Math.round(p.y / EPS)}`, first = at.get(key);
      if (first === undefined) at.set(key, i), ends.push({ p, i });
      else up[root(i)] = root(first);
    }
  });
  segs.forEach((s, j) => {
    if (s[0].x === s[1].x && s[0].y === s[1].y) return;
    const x0 = Math.min(s[0].x, s[1].x) - EPS, x1 = Math.max(s[0].x, s[1].x) + EPS, y0 = Math.min(s[0].y, s[1].y) - EPS, y1 = Math.max(s[0].y, s[1].y) + EPS;
    for (const { p, i } of ends) if (p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1 && root(i) !== root(j) && dist(p, nearestOn(p, s)) <= EPS) up[root(i)] = root(j);
  });
  const out = new Map<number, Seg[]>();
  segs.forEach((s, i) => {
    const r = root(i), l = out.get(r);
    if (l) l.push(s);
    else out.set(r, [s]);
  });
  return [...out.values()];
}

/** The net's separate pieces as drawn in this scene: on the sheet shown and inside its exploded boxes (D0081). */
export function netPieces(name: string, scene: Scene, itemNets: ReadonlyMap<string, string>, project: Project): NetPiece[] {
  const out: NetPiece[] = [];
  const put = (doc: SheetDoc | undefined, path: string, f: (p: Point) => Point) => {
    if (!doc) return;
    for (const piece of touching(netSegs(doc, path, name, itemNets))) {
      const segs = piece.map((s): Seg => [f(s[0]), f(s[1])]);
      out.push({ segs, box: boxOf(segs) });
    }
  };
  put(project.sheets[scene.file], scene.path, (p) => p);
  for (const e of scene.exploded ?? []) put(sheetAt(project, e.path), e.path, (p) => ({ x: p.x * e.place.k + e.place.dx, y: p.y * e.place.k + e.place.dy }));
  return out;
}

/**
 * The lines that join the pieces with the least length in all (a minimum spanning tree, Prim's): one fewer than the
 * pieces. Pieces that already cross or touch on the sheet need no line.
 */
export function joinPieces(pieces: readonly NetPiece[]): NetLink[] {
  if (pieces.length < 2 || pieces.length > MAX_JOINED) return [];
  const best: (ReturnType<typeof nearest> | undefined)[] = pieces.map(() => undefined);
  const left = new Set(pieces.keys());
  left.delete(0);
  const out: NetLink[] = [];
  let last = 0;
  while (left.size) {
    let next = -1;
    for (const i of left) {
      const had = best[i]?.d ?? Infinity;
      if (apart(pieces[last]!.box, pieces[i]!.box) < had) {
        const n = nearest(pieces[last]!, pieces[i]!);
        if (n.d < had) best[i] = n;
      }
      if (next < 0 || best[i]!.d < best[next]!.d) next = i;
    }
    left.delete(next);
    const { from, to, d } = best[next]!;
    if (d > EPS) out.push({ from, to });
    last = next;
  }
  return out;
}

/** The other sheets the net is on, in the order its items come; what this scene already shows is left out. */
export function netElsewhere(name: string, scene: Scene, itemNets: ReadonlyMap<string, string>): string[] {
  const here = new Set([scene.path, ...(scene.exploded ?? []).map((e) => e.path)]);
  const out = new Set<string>();
  for (const [key, net] of itemNets) if (net === name) out.add(key.slice(0, key.indexOf("|")));
  return [...out].filter((p) => !here.has(p));
}

/* ---------- what was clicked ---------- */

function textBox(p: Extract<Prim, { t: "text" }>): Box {
  const w = textWidth(p.text, p.size), h = p.size * 1.2;
  const x0 = p.h === "left" ? 0 : p.h === "right" ? -w : -w / 2, y0 = p.v === "top" ? 0 : p.v === "bottom" ? -h : -h / 2;
  return p.angle === 90
    ? { min: { x: p.at.x + y0, y: p.at.y - x0 - w }, max: { x: p.at.x + y0 + h, y: p.at.y - x0 } }
    : { min: { x: p.at.x + x0, y: p.at.y + y0 }, max: { x: p.at.x + x0 + w, y: p.at.y + y0 + h } };
}

function toPrim(at: Point, p: Prim): number {
  const spot = { min: at, max: at };
  if (p.t === "text") return apart(spot, textBox(p));
  if (p.t === "circle") return Math.max(0, dist(at, p.c) - p.r);
  if (p.t === "arc") return Math.abs(dist(at, p.c) - p.r);
  if (p.t === "line" && p.closed) return apart(spot, boxOf([p.pts as unknown as Seg]));
  let d = Infinity;
  for (let i = 1; i < p.pts.length; i++) d = Math.min(d, dist(at, nearestOn(at, [p.pts[i - 1]!, p.pts[i]!])));
  return d;
}

/**
 * The net of the wire, pin, label, sub-sheet pin or power symbol nearest `at`, within `slack` mm: its text counts too,
 * and so does what is drawn inside an exploded box.
 */
export function netAt(at: Point, slack: number, scene: Scene, itemNets: ReadonlyMap<string, string>, project: Project): string | undefined {
  const docs = new Map<string, SheetDoc | undefined>([[scene.path, project.sheets[scene.file]]]);
  const docAt = (path: string) => {
    if (!docs.has(path)) docs.set(path, sheetAt(project, path));
    return docs.get(path);
  };
  let best: { d: number; net: string } | undefined;
  for (const p of scene.prims) {
    const path = p.inner?.path ?? scene.path, r = p.inner ? p.inner.ref : p.ref;
    if (!r || !["wire", "label", "pin", "symbol", "sheetPin"].includes(r.kind)) continue;
    const d = toPrim(at, p);
    if (d > slack || (best && d >= best.d)) continue;
    let net: string | undefined;
    if (r.kind === "wire" || r.kind === "label") net = itemNets.get(`${path}|${r.id}`);
    else if (r.kind === "pin") net = itemNets.get(`${path}|${r.id}|${r.pin}`);
    else if (r.kind === "symbol") net = powerNet(docAt(path), path, r.id, itemNets);
    else {
      // A sub-sheet's pin: what ends on it.
      const doc = docAt(path), pin = doc?.sheets.find((s) => s.uuid === r.id)?.pins.find((q) => q.name === r.pin);
      const on = pin && [...doc!.wires.filter((w) => dist(pin.at, nearestOn(pin.at, [w.a, w.b])) <= EPS), ...doc!.labels.filter((l) => dist(l.at, pin.at) <= EPS)].find((x) => x.uuid);
      net = on && itemNets.get(`${path}|${on.uuid}`);
    }
    if (net) best = { d, net };
  }
  return best?.net;
}

/** A power symbol's net (GND, +5V); any other part has several, and its body none. */
export function powerNet(doc: SheetDoc | undefined, path: string, id: string, itemNets: ReadonlyMap<string, string>): string | undefined {
  const s = doc?.symbols.find((x) => x.uuid === id), lib = s && doc!.libSymbols[s.libId];
  if (!lib || lib.power === "none") return undefined;
  for (const p of lib.pins) {
    const net = itemNets.get(`${path}|${id}|${p.number}`);
    if (net) return net;
  }
  return undefined;
}

/* ---------- drawing ---------- */

/** A line's curve (sheet mm): bowed to one side, so it reads as a pointer and not as a wire. */
export function linkCurve({ from, to }: NetLink): [Point, Point, Point, Point] {
  const dx = to.x - from.x, dy = to.y - from.y, l = Math.hypot(dx, dy) || 1;
  const bow = Math.min(l * 0.22, 14);
  // Upwards (or to the left, for an upright one), whichever end comes first.
  let nx = dy / l, ny = -dx / l;
  if (ny > 1e-9 || (Math.abs(ny) <= 1e-9 && nx > 0)) (nx = -nx), (ny = -ny);
  const c = (t: number): Point => ({ x: from.x + dx * t + nx * bow, y: from.y + dy * t + ny * bow });
  return [from, c(0.25), c(0.75), to];
}

/** The texts a line runs over: drawn again on top of it, so it never hides one. */
export function textsUnder(links: readonly NetLink[], scene: Scene): Prim[] {
  if (!links.length) return [];
  const curves = links.map((l) => flattenBezier(...linkCurve(l), 24)).map((pts) => ({ pts, box: boxOf([pts as unknown as Seg]) }));
  return scene.prims.filter((p) => {
    if (p.t !== "text") return false;
    const b = textBox(p);
    const c = { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 }, diagonals: Seg[] = [[b.min, b.max], [{ x: b.min.x, y: b.max.y }, { x: b.max.x, y: b.min.y }]];
    return curves.some(({ pts, box }) => apart(box, b) === 0 && pts.some((q, i) => i > 0 && (dist(c, nearestOn(c, [pts[i - 1]!, q])) < p.size || diagonals.some((s) => crossing(s, [pts[i - 1]!, q])))));
  });
}

export interface NetLines {
  links: readonly NetLink[];
  texts: readonly Prim[];
  color: string;
}

/** The joining lines over the schematic, and the texts they cross again over them. */
export function drawNetLines(ctx: CanvasRenderingContext2D, v: View, { links, texts, color }: NetLines, scene: Scene, theme: Theme, tint: Tint): void {
  const S = (p: Point) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });
  const clip = clipRect(ctx.canvas.clientWidth || ctx.canvas.width, ctx.canvas.clientHeight || ctx.canvas.height);
  ctx.save();
  ctx.lineCap = ctx.lineJoin = "round";
  const runs = links.flatMap((l) => {
    const [a, b, c, d] = linkCurve(l).map(S) as [Point, Point, Point, Point];
    return clipPolyline(flattenBezier(a, b, c, d), clip);
  });
  // An edge in the page's colour lifts a line off the wires it crosses; see-through, so a small part under it stays there.
  for (const [width, stroke, alpha] of [[5, theme.background, 0.5], [2, color, 1]] as const) {
    ctx.globalAlpha = alpha;
    ctx.lineWidth = width;
    ctx.strokeStyle = stroke;
    ctx.beginPath();
    for (const r of runs) r.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
    ctx.stroke();
  }
  ctx.fillStyle = color;
  for (const p of links.flatMap((l) => [S(l.from), S(l.to)])) {
    if (p.x < clip.x0 || p.x > clip.x1 || p.y < clip.y0 || p.y > clip.y1) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4, 0, 2 * Math.PI);
    ctx.fill();
  }
  ctx.restore();
  const seen = texts.filter((p) => p.t === "text" && p.size * v.scale >= readablePx(ctx.canvas.ownerDocument.defaultView?.devicePixelRatio || 1));
  if (seen.length) drawScene(ctx, { ...scene, prims: seen }, v, theme, undefined, tint);
}
