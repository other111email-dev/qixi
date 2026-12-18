/**
 * Overlay geometry and drawing. Anchors (part, pin, net, wire, point) are
 * resolved against the current sheet's scene, so overlays follow the design
 * (D0005). Badges and text keep a fixed size on screen at any zoom.
 */
import { type Actor, type Anchor, type Overlay, padToPinAnchor, type Point, type Project, probeLabel, type SheetDoc } from "@zhinu/core";
import { drawProbe, PROBE, PROBE_SCALE, probeColors, type ProbePlacement, placeProbes, type Scene } from "@zhinu/render";
import type { objectBoxes, View } from "./draw.ts";
import { FONT } from "./draw.ts";

type Boxes = ReturnType<typeof objectBoxes>;
type Box = { min: Point; max: Point };

/** Where an anchor is on this sheet: a box and/or line segments. Undefined if it isn't on this sheet. */
export interface Located {
  box?: Box;
  segments: [Point, Point][];
  points: Point[];
}

export function locate(a: Anchor, scene: Scene, boxes: Boxes, itemNets: Map<string, string>, project: Project): Located | undefined {
  const here = (path?: string) => !path || path === scene.path;
  switch (a.type) {
    case "symbol":
    case "wire":
    case "label": {
      if (!here(a.path)) return undefined;
      const b = boxes.get(a.id);
      return b ? { box: { min: b.min, max: b.max }, segments: [], points: [] } : undefined;
    }
    case "pin": {
      if (!here(a.path)) return undefined;
      for (const p of scene.prims) {
        if (p.t === "line" && p.role === "pin" && p.ref?.id === a.id && p.ref.pin === a.pin) return { segments: [[p.pts[0]!, p.pts[1]!]], points: [p.pts[0]!] };
      }
      const b = boxes.get(a.id); // hidden pin: fall back to the part
      return b ? { box: { min: b.min, max: b.max }, segments: [], points: [] } : undefined;
    }
    case "net": {
      const doc = project.sheets[scene.file];
      if (!doc) return undefined;
      const segments: [Point, Point][] = [];
      const points: Point[] = [];
      for (const w of doc.wires) if (w.uuid && itemNets.get(`${scene.path}|${w.uuid}`) === a.name) segments.push([w.a, w.b]);
      for (const p of scene.prims) {
        if (p.t === "line" && p.role === "pin" && p.ref?.pin !== undefined && itemNets.get(`${scene.path}|${p.ref.id}|${p.ref.pin}`) === a.name) {
          segments.push([p.pts[0]!, p.pts[1]!]);
          points.push(p.pts[0]!);
        }
      }
      if (!segments.length) return undefined;
      const xs = segments.flat().map((q) => q.x), ys = segments.flat().map((q) => q.y);
      return { box: { min: { x: Math.min(...xs), y: Math.min(...ys) }, max: { x: Math.max(...xs), y: Math.max(...ys) } }, segments, points };
    }
    case "point":
      return here(a.path) ? { segments: [], points: [a.at], box: { min: a.at, max: a.at } } : undefined;
    case "pad": {
      // A board pad: its schematic pin, when the part is in the schematic (D0067).
      const pin = padToPinAnchor(project, a.key);
      return pin ? locate(pin, scene, boxes, itemNets, project) : undefined;
    }
    case "boardPoint":
      return undefined;
    case "region":
      return here(a.path) ? { box: { min: { x: Math.min(a.a.x, a.b.x), y: Math.min(a.a.y, a.b.y) }, max: { x: Math.max(a.a.x, a.b.x), y: Math.max(a.a.y, a.b.y) } }, segments: [], points: [] } : undefined;
  }
}

/**
 * What to recolour for an anchor on this sheet (keys of draw.ts's Tint): a
 * part's own drawing, one pin, or every wire, label, pin and junction of a net
 * (whole power symbols on that net).
 */
export function tintKeys(a: Anchor, scene: Scene, itemNets: Map<string, string>, project: Project): string[] {
  const here = (path?: string) => !path || path === scene.path;
  /** Drawn inside an exploded box on this sheet (D0081). */
  const boxed = (path?: string) => !!path && !!scene.exploded?.some((e) => e.path === path);
  switch (a.type) {
    case "symbol":
    case "wire":
    case "label":
      return here(a.path) ? [a.id] : boxed(a.path) ? [`${a.path}|${a.id}`] : [];
    case "pin":
      return here(a.path) ? [`${a.id}|${a.pin}`] : boxed(a.path) ? [`${a.path}|${a.id}|${a.pin}`] : [];
    case "net": {
      const keys = new Set<string>();
      const doc = project.sheets[scene.file];
      if (doc) netKeys(doc, scene.path, "", a.name, itemNets, keys);
      // The same net inside exploded sub-sheets (D0081), found through the netlist's per-instance
      // nets: a local net with the same name on another sheet is another net and stays dark.
      for (const e of scene.exploded ?? []) {
        const d = sheetAt(project, e.path);
        if (d) netKeys(d, e.path, `${e.path}|`, a.name, itemNets, keys);
      }
      return [...keys];
    }
    default:
      return [];
  }
}

/**
 * The net of the wire, label or pin drawn inside an exploded box nearest `at` (within `slack`), by
 * that item's own sheet instance and uuid in the netlist (D0081).
 */
export function innerNetAt(scene: Scene, at: Point, slack: number, itemNets: Map<string, string>): string | undefined {
  let best: { d: number; net: string } | undefined;
  for (const p of scene.prims) {
    const r = p.inner?.ref;
    if (!r || (r.kind !== "wire" && r.kind !== "label" && r.kind !== "pin")) continue;
    const net = itemNets.get(r.kind === "pin" ? `${p.inner!.path}|${r.id}|${r.pin}` : `${p.inner!.path}|${r.id}`);
    if (!net) continue;
    const d = p.t === "line" ? Math.min(...p.pts.slice(1).map((q, i) => segDist(at, p.pts[i]!, q))) : p.t === "text" ? Math.hypot(at.x - p.at.x, at.y - p.at.y) : Infinity;
    if (d <= slack && (!best || d < best.d)) best = { d, net };
  }
  return best?.net;
}

function segDist(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
}

/** A net's wires, wire ends, labels and pins on one sheet instance, as tint keys with `prefix`. */
function netKeys(doc: SheetDoc, path: string, prefix: string, name: string, itemNets: Map<string, string>, keys: Set<string>): void {
  for (const w of doc.wires) {
    if (w.uuid && itemNets.get(`${path}|${w.uuid}`) === name) {
      keys.add(prefix + w.uuid);
      keys.add(`${prefix}pt:${w.a.x},${w.a.y}`);
      keys.add(`${prefix}pt:${w.b.x},${w.b.y}`);
    }
  }
  for (const l of doc.labels) if (l.uuid && itemNets.get(`${path}|${l.uuid}`) === name) keys.add(prefix + l.uuid);
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    for (const p of lib?.pins ?? []) {
      if (itemNets.get(`${path}|${s.uuid}|${p.number}`) !== name) continue;
      keys.add(`${prefix}${s.uuid}|${p.number}`);
      if (lib && lib.power !== "none") keys.add(prefix + s.uuid);
    }
  }
}

/** The sheet drawn at an instance path ("/<root uuid>/<sheet uuid>/…"), by following the sheet boxes down. */
export function sheetAt(project: Project, path: string): SheetDoc | undefined {
  let doc = project.sheets[project.rootFile];
  for (const id of path.split("/").filter(Boolean).slice(1)) {
    const s = doc?.sheets.find((x) => x.uuid === id);
    doc = s ? project.sheets[s.file] : undefined;
  }
  return doc;
}

/** Centre of where an anchor is (pins: the connection point). */
export function centreOf(l: Located): Point {
  if (l.points.length === 1) return l.points[0]!;
  if (l.box) return { x: (l.box.min.x + l.box.max.x) / 2, y: (l.box.min.y + l.box.max.y) / 2 };
  return l.points[0] ?? l.segments[0]![0];
}

export interface OverlayColors {
  agent: string;
  human: string;
  attention: string;
  info: string;
  good: string;
  warn: string;
  muted: string;
  text: string;
  card: string;
  /** Theme, for colours that aren't in this palette (probes). */
  dark: boolean;
}

export const overlayColors = (dark: boolean): OverlayColors =>
  dark
    ? { agent: "#b794f6", human: "#f6ad55", attention: "#fc8181", info: "#63b3ed", good: "#68d391", warn: "#f6e05e", muted: "#a0aec0", text: "#f7fafc", card: "#2d3748", dark: true }
    : { agent: "#7c3aed", human: "#dd6b20", attention: "#e53e3e", info: "#3182ce", good: "#2f855a", warn: "#b7791f", muted: "#718096", text: "#1a202c", card: "#ffffff", dark: false };

export function colorFor(o: Pick<Overlay, "color"> & { probe?: Overlay["probe"] }, author: Actor | undefined, c: OverlayColors): string {
  // A probe is red or black unless a colour was set on it (its find pill, D0491).
  if (o.color && o.color !== "auto") return c[o.color];
  if (o.probe) return probeColors(o.probe.polarity, c.dark).body;
  return author?.kind === "human" ? c.human : c.agent;
}

export interface DrawOverlay {
  /** Overlay uuid (absent for walkthrough decorations). */
  id?: string;
  overlay: Pick<Overlay, "kind" | "label" | "text" | "color"> & { group?: string | undefined } & { probe?: Overlay["probe"] };
  at: Located;
  to?: Located;
  color: string;
  /** Small tag shown on badges/cards, e.g. "AI". */
  tag?: string;
  /** A region drawn as a ring (ellipse) round its anchor, not a dashed box: a find pill's Circle (batch 27 e1, Q0002). */
  ring?: boolean;
  /** An arrow at least this long on screen (px), its tail moved back along it when the zoom would make it shorter. */
  minPx?: number;
}

/** A ring's or region's smallest size on screen (px across), at any zoom (batch 27 e1: a pin's box is a point). */
export const MIN_MARK_PX = 28;
/** Space between a part's box and its ring (px). */
const RING_PAD = 6;

/**
 * Where a ring goes on screen: an ellipse through the corners of the anchor's box (plus padding), at least
 * MIN_MARK_PX across; a pin or a point gets the minimum circle. Exported for the tests.
 */
export function ringOnScreen(v: View, at: Located): { cx: number; cy: number; rx: number; ry: number } {
  const r0 = MIN_MARK_PX / 2;
  if (at.box && (at.box.max.x > at.box.min.x || at.box.max.y > at.box.min.y)) {
    const a = SX(v, at.box.min), b = SX(v, at.box.max);
    const w = Math.abs(b.x - a.x), h = Math.abs(b.y - a.y);
    return { cx: (a.x + b.x) / 2, cy: (a.y + b.y) / 2, rx: Math.max(r0, (w / 2) * Math.SQRT2 + RING_PAD), ry: Math.max(r0, (h / 2) * Math.SQRT2 + RING_PAD) };
  }
  const c = SX(v, centreOf(at));
  return { cx: c.x, cy: c.y, rx: r0, ry: r0 };
}

/** An arrow's ends on screen, its tail moved back so it is at least `minPx` long (the head stays on the target). */
export function arrowOnScreen(v: View, it: Pick<DrawOverlay, "at" | "to" | "minPx">): { p: Point; q: Point } {
  const p = SX(v, centreOf(it.at)), q = SX(v, centreOf(it.to!));
  const min = it.minPx ?? 0;
  const l = Math.hypot(q.x - p.x, q.y - p.y);
  if (l >= min || !min) return { p, q };
  // From up and to the left, as the pill's arrow is placed, when the two ends meet.
  const ux = l > 1e-9 ? (p.x - q.x) / l : -0.8, uy = l > 1e-9 ? (p.y - q.y) / l : -0.6;
  return { p: { x: q.x + ux * min, y: q.y + uy * min }, q };
}

const SX = (v: View, p: Point) => ({ x: p.x * v.scale + v.ox, y: p.y * v.scale + v.oy });

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxW: number): string[] {
  const lines: string[] = [];
  for (const para of text.split("\n")) {
    let line = "";
    for (const word of para.split(" ")) {
      const t = line ? `${line} ${word}` : word;
      if (ctx.measureText(t).width > maxW && line) {
        lines.push(line);
        line = word;
      } else line = t;
    }
    lines.push(line);
  }
  return lines;
}

function badge(ctx: CanvasRenderingContext2D, x: number, y: number, label: string, color: string, c: OverlayColors) {
  ctx.save();
  ctx.font = `bold 13px ${FONT}`;
  const w = Math.max(24, ctx.measureText(label).width + 12);
  roundRect(ctx, x - w / 2, y - 12, w, 24, 12);
  ctx.fillStyle = color;
  ctx.fill();
  ctx.strokeStyle = c.card;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, x, y + 0.5);
  ctx.restore();
}

function card(ctx: CanvasRenderingContext2D, x: number, y: number, text: string, color: string, c: OverlayColors, tag?: string) {
  ctx.save();
  ctx.font = `13px ${FONT}`;
  const lines = wrap(ctx, text, 240);
  const w = Math.min(260, Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20 + (tag ? 0 : 0));
  const h = lines.length * 17 + 14 + (tag ? 16 : 0);
  const bx = x + 14, by = y - h - 14;
  // Leader line from the anchor to the card
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(bx + 8, by + h);
  ctx.stroke();
  roundRect(ctx, bx, by, w, h, 8);
  ctx.fillStyle = c.card;
  ctx.globalAlpha = 0.96;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = c.text;
  ctx.textBaseline = "top";
  let ty = by + 7;
  if (tag) {
    ctx.font = `bold 11px ${FONT}`;
    ctx.fillStyle = color;
    ctx.fillText(tag, bx + 10, ty);
    ty += 16;
    ctx.font = `13px ${FONT}`;
    ctx.fillStyle = c.text;
  }
  for (const l of lines) {
    ctx.fillText(l, bx + 10, ty);
    ty += 17;
  }
  ctx.restore();
}

/** Where a note's text belongs (sheet coordinates): pins at their tip, parts at their top-left corner, arrows halfway. */
export function noteAnchor(it: DrawOverlay): Point {
  if (it.overlay.kind === "arrow" && it.to) {
    const p = centreOf(it.at), q = centreOf(it.to);
    return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
  }
  return it.at.points.length === 1 ? it.at.points[0]! : it.at.box ? it.at.box.min : centreOf(it.at);
}

/** Overlay kinds whose text is shown as a note card. */
export const hasNote = (it: DrawOverlay) => !!it.overlay.text && ["callout", "comment", "highlight", "step", "arrow"].includes(it.overlay.kind);

/** Draw regions, arrows and step badges (highlights recolour the schematic itself, see tintKeys). Note cards are HTML (Notes.tsx), so they can be dragged and minimised. */
export function drawOverlays(ctx: CanvasRenderingContext2D, v: View, items: DrawOverlay[], c: OverlayColors, opts: { cards?: boolean; valuesStale?: boolean; scene?: Scene } = {}): void {
  // Highlights and steps are drawn by recolouring the schematic itself (tintKeys); here: regions, arrows, badges.
  // For tests (e2e pill-markers.spec): the rings and arrows just drawn, in canvas px.
  const drawn: { id?: string; kind: "ring" | "arrow"; cx: number; cy: number; rx?: number; ry?: number; length?: number }[] = [];
  (globalThis as { zhinuSchematicMarks?: unknown }).zhinuSchematicMarks = drawn;
  for (const it of items) {
    if (it.overlay.kind === "region" && it.ring) {
      const r = ringOnScreen(v, it.at);
      drawn.push({ ...(it.id ? { id: it.id } : {}), kind: "ring", ...r });
      ctx.save();
      ctx.strokeStyle = c.card;
      ctx.lineWidth = 5;
      ctx.beginPath();
      ctx.ellipse(r.cx, r.cy, r.rx, r.ry, 0, 0, 2 * Math.PI);
      ctx.stroke();
      ctx.strokeStyle = it.color;
      ctx.lineWidth = 2.5;
      ctx.stroke();
      ctx.restore();
    } else if (it.overlay.kind === "region" && it.at.box) {
      let a = SX(v, it.at.box.min), b = SX(v, it.at.box.max);
      // Never smaller than MIN_MARK_PX on screen (a region on a pin or a point would be nothing).
      const grow = (lo: number, hi: number) => {
        const m = (MIN_MARK_PX - (hi - lo)) / 2;
        return m > 0 ? [lo - m, hi + m] as const : [lo, hi] as const;
      };
      const [x0, x1] = grow(a.x, b.x), [y0, y1] = grow(a.y, b.y);
      a = { x: x0, y: y0 };
      b = { x: x1, y: y1 };
      ctx.save();
      ctx.setLineDash([8, 6]);
      ctx.strokeStyle = it.color;
      ctx.lineWidth = 2;
      roundRect(ctx, a.x, a.y, b.x - a.x, b.y - a.y, 8);
      ctx.stroke();
      ctx.restore();
    }
    if (it.overlay.kind === "arrow" && it.to) {
      const { p, q } = arrowOnScreen(v, it);
      drawn.push({ ...(it.id ? { id: it.id } : {}), kind: "arrow", cx: q.x, cy: q.y, length: Math.hypot(q.x - p.x, q.y - p.y) });
      const ang = Math.atan2(q.y - p.y, q.x - p.x);
      ctx.save();
      ctx.strokeStyle = ctx.fillStyle = it.color;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
      ctx.lineTo(q.x - Math.cos(ang) * 10, q.y - Math.sin(ang) * 10);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(q.x, q.y);
      ctx.lineTo(q.x - Math.cos(ang - 0.45) * 16, q.y - Math.sin(ang - 0.45) * 16);
      ctx.lineTo(q.x - Math.cos(ang + 0.45) * 16, q.y - Math.sin(ang + 0.45) * 16);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }
  const probes = items.filter((it) => it.overlay.kind === "probe" && it.overlay.probe);
  const leans = opts.scene && probes.length ? probeLeans(ctx, opts.scene, v.scale, probes) : [];
  // A find pill's probe takes the pill's colour (D0458); the agent's are red / black (D0067).
  // The agent's, once restyled from its pill (D0491), take the colour and label set there.
  const styled = (it: DrawOverlay) => it.id?.startsWith("pill:") ? { color: it.color, label: it.overlay.label ?? "" } : (it.overlay.color && it.overlay.color !== "auto") || it.overlay.label ? { color: it.overlay.color && it.overlay.color !== "auto" ? it.color : probeColors(it.overlay.probe!.polarity, c.dark).body, label: it.overlay.label || probeLabel(it.overlay.probe!) } : undefined;
  probes.forEach((it, i) => drawProbeOverlay(ctx, SX(v, probeTip(it.at)), it.overlay.probe!, c, leans[i], styled(it)));
  // Readings (simulated operating point, D0099): a small tag on the net's longest wire, or beside a part.
  for (const it of items) if (it.overlay.kind === "value" && it.overlay.label) valueTag(ctx, SX(v, valueSpot(it.at)), it.overlay.label, opts.valuesStale ? c.warn : it.color, c);
  for (const it of items) {
    const anchorPt = SX(v, it.at.points.length === 1 ? it.at.points[0]! : it.at.box ? it.at.box.min : centreOf(it.at));
    if (it.overlay.kind === "step" && it.overlay.label) badge(ctx, anchorPt.x, anchorPt.y, it.overlay.label, it.color, c);
    if (opts.cards && it.overlay.text && (it.overlay.kind === "callout" || it.overlay.kind === "comment" || it.overlay.kind === "highlight" || it.overlay.kind === "step")) {
      const p = it.overlay.kind === "step" ? { x: anchorPt.x + 10, y: anchorPt.y - 8 } : anchorPt;
      card(ctx, p.x, p.y, it.overlay.text, it.color, c, it.tag);
    }
    if (opts.cards && it.overlay.kind === "arrow" && it.to && it.overlay.text) {
      const { p, q } = arrowOnScreen(v, it);
      card(ctx, (p.x + q.x) / 2, (p.y + q.y) / 2, it.overlay.text, it.color, c, it.tag);
    }
  }
}

/** Where a value tag goes: the middle of a net's longest wire (else a pin end), or a part's top-right corner. */
export function valueSpot(l: Located): Point {
  if (l.segments.length) {
    const long = l.segments.reduce((a, b) => (Math.hypot(b[1].x - b[0].x, b[1].y - b[0].y) > Math.hypot(a[1].x - a[0].x, a[1].y - a[0].y) ? b : a));
    return { x: (long[0].x + long[1].x) / 2, y: (long[0].y + long[1].y) / 2 };
  }
  // A part: beside it, right of its middle (net tags sit on wires, usually above or below parts).
  if (l.box) return { x: l.box.max.x + 3, y: (l.box.min.y + l.box.max.y) / 2 + 2 };
  return l.points[0] ?? centreOf(l);
}

function valueTag(ctx: CanvasRenderingContext2D, p: Point, text: string, color: string, c: OverlayColors) {
  ctx.save();
  ctx.font = `bold 11px ${FONT}`;
  const w = ctx.measureText(text).width + 10, h = 16;
  const x = p.x - w / 2, y = p.y - h - 3;
  roundRect(ctx, x, y, w, h, 8);
  ctx.fillStyle = c.card;
  ctx.globalAlpha = 0.92;
  ctx.fill();
  ctx.globalAlpha = 1;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = color;
  ctx.textBaseline = "middle";
  ctx.fillText(text, x + 5, y + h / 2 + 0.5);
  ctx.restore();
}

/** Where a probe touches on the schematic: a pin's connection point, a net's first pin (else its first wire end). */
export function probeTip(l: Located): Point {
  return l.points[0] ?? (l.segments[0] ? l.segments[0][0] : centreOf(l));
}

/**
 * Which way each probe leans so it and its label stay off the text (D0340, packages/render probe-place.ts).
 * Kept per scene until the probes or the zoom step change: a pan, a redraw or a hover reuse it; an edit
 * (a part moved) makes a new scene and so a new placement. Zoom is taken in steps of ~19 % (the glyph is
 * a fixed size on screen, the text grows), so zooming recomputes a few times, not every frame.
 */
const leanCache = new WeakMap<Scene, { key: string; out: ProbePlacement[] }>();
function probeLeans(ctx: CanvasRenderingContext2D, scene: Scene, scale: number, probes: DrawOverlay[]): ProbePlacement[] {
  const step = Math.round(Math.log2(scale) * 4);
  const list = probes.map((it) => ({ tip: probeTip(it.at), polarity: it.overlay.probe!.polarity, label: it.id?.startsWith("pill:") ? (it.overlay.label ?? "") : (it.overlay.label || probeLabel(it.overlay.probe!)) }));
  const key = `${step}|${list.map((p) => `${p.tip.x},${p.tip.y},${p.polarity},${p.label}`).join(";")}`;
  const hit = leanCache.get(scene);
  if (hit?.key === key) return hit.out;
  ctx.save();
  ctx.font = `bold ${Math.round(PROBE.font * PROBE_SCALE)}px ${FONT}`;
  const out = placeProbes(scene, 2 ** (step / 4), list.map((p) => ({ tip: p.tip, polarity: p.polarity, labelWidth: p.label ? ctx.measureText(p.label).width : 0 })));
  ctx.restore();
  leanCache.set(scene, { key, out });
  // For tests (e2e probes.spec): the last placement, with what it still covers.
  (globalThis as { zhinuProbeLeans?: unknown }).zhinuProbeLeans = out;
  return out;
}

/** A red or black probe: packages/render's one glyph (item 10), fixed size on screen, with its label (expected reading, "COM"), leaning clear of text (D0340). */
function drawProbeOverlay(ctx: CanvasRenderingContext2D, tip: Point, probe: NonNullable<Overlay["probe"]>, c: OverlayColors, lean?: ProbePlacement, pill?: { color: string; label: string }) {
  drawProbe(ctx, tip, probe.polarity, { label: pill ? pill.label : probeLabel(probe), darkBackdrop: c.dark, fontFamily: FONT, ...(lean ? { angle: lean.angle, labelAlign: lean.labelAlign } : {}), ...(pill ? { color: pill.color } : {}) });
}
