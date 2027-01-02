/**
 * Approximate outlines of what's drawn on a sheet (sheet mm), for keeping
 * things on the page and finding free space to place parts (D0037). Not exact
 * text metrics: field text is counted as a small box around its anchor.
 */
import { shownText } from "./shown-texts.ts";
import { applyTransform, symbolTransform } from "./geometry.ts";
import type { LibSymbol, Point, SheetDoc, SymbolInstance } from "./model.ts";

export interface Box {
  min: Point;
  max: Point;
}

const grow = (b: Box | undefined, p: Point): Box => (b ? { min: { x: Math.min(b.min.x, p.x), y: Math.min(b.min.y, p.y) }, max: { x: Math.max(b.max.x, p.x), y: Math.max(b.max.y, p.y) } } : { min: { ...p }, max: { ...p } });
export const union = (a: Box | undefined, b: Box | undefined): Box | undefined => (!a ? b : !b ? a : grow(grow(a, b.min), b.max));
export const overlaps = (a: Box, b: Box, margin = 0) => a.min.x - margin < b.max.x && a.max.x + margin > b.min.x && a.min.y - margin < b.max.y && a.max.y + margin > b.min.y;
export const inside = (inner: Box, outer: Box) => inner.min.x >= outer.min.x && inner.min.y >= outer.min.y && inner.max.x <= outer.max.x && inner.max.y <= outer.max.y;

/** Outline of a library symbol placed at `at` (graphics and pins; no fields). */
export function libSymbolBox(lib: LibSymbol, at: Point, rotation: SymbolInstance["rotation"], mirror: SymbolInstance["mirror"], unit = 1): Box {
  const t = symbolTransform(rotation, mirror);
  const P = (p: Point) => applyTransform(at, t, p);
  let b: Box | undefined;
  const inUnit = (u: number) => u === 0 || u === unit;
  for (const g of lib.graphics) {
    if (!inUnit(g.unit)) continue;
    switch (g.kind) {
      case "circle":
        b = grow(grow(b, P({ x: g.center.x - g.radius, y: g.center.y - g.radius })), P({ x: g.center.x + g.radius, y: g.center.y + g.radius }));
        break;
      case "rect":
        b = grow(grow(b, P(g.a)), P(g.b));
        break;
      case "arc":
        for (const p of [g.start, g.mid, g.end]) b = grow(b, P(p));
        break;
      case "polyline":
      case "bezier":
        for (const p of g.pts) b = grow(b, P(p));
        break;
      case "text":
        b = grow(b, P(g.at));
        break;
    }
  }
  for (const p of lib.pins) {
    if (!inUnit(p.unit)) continue;
    const a = (p.angle * Math.PI) / 180;
    b = grow(b, P(p.at));
    b = grow(b, P({ x: p.at.x + Math.cos(a) * p.length, y: p.at.y + Math.sin(a) * p.length }));
  }
  return b ?? { min: { ...at }, max: { ...at } };
}

/** A placed symbol: body, pins and visible fields. */
export function symbolBox(doc: SheetDoc, s: SymbolInstance): Box {
  const lib = doc.libSymbols[s.libId];
  let b: Box | undefined = lib ? libSymbolBox(lib, s.at, s.rotation, s.mirror, s.unit) : { min: { ...s.at }, max: { ...s.at } };
  for (const [name, fs] of Object.entries(s.fieldStyles)) {
    if (fs.style.hidden || !s.fields[name]) continue;
    const w = (shownText(name, s.fields[name]!).length * fs.style.size * 0.8) / 2, h = fs.style.size / 2;
    b = union(b, { min: { x: fs.at.x - w, y: fs.at.y - h }, max: { x: fs.at.x + w, y: fs.at.y + h } });
  }
  return b!;
}

/** Everything drawn on the sheet (parts, wires, labels), or undefined if empty. */
export function contentBox(doc: SheetDoc): Box | undefined {
  let b: Box | undefined;
  for (const s of doc.symbols) b = union(b, symbolBox(doc, s));
  for (const w of doc.wires) b = union(b, grow(grow(undefined, w.a), w.b));
  for (const l of doc.labels) b = union(b, grow(undefined, l.at));
  return b;
}

export const paperBox = (doc: SheetDoc): Box => ({ min: { x: 0, y: 0 }, max: { x: doc.paper.x, y: doc.paper.y } });

/**
 * Where a part of size w×h can go without overlapping anything: on the
 * 2.54 mm grid, as close to the existing circuit as possible (just beside it,
 * not squeezed into gaps), inside the page when `bounded`. Returns the top-left
 * corner, or undefined if a bounded page has no room.
 */
export function findFreeSpot(doc: SheetDoc, w: number, h: number, bounded: boolean, margin = 2.54): Point | undefined {
  const step = 2.54;
  const taken = [...doc.symbols.map((s) => symbolBox(doc, s)), ...doc.wires.map((x) => grow(grow(undefined, x.a), x.b)), ...doc.labels.map((l) => grow(undefined, l.at))];
  const content = contentBox(doc);
  const page = paperBox(doc);
  const area = bounded ? page : content ? { min: { x: content.min.x - w - 50.8, y: content.min.y - h - 50.8 }, max: { x: content.max.x + w + 50.8, y: content.max.y + h + 50.8 } } : page;
  const target = content ?? { min: { x: page.max.x / 2, y: page.max.y / 2 }, max: { x: page.max.x / 2, y: page.max.y / 2 } };
  let best: { p: Point; score: number } | undefined;
  for (let y = Math.ceil(area.min.y / step) * step; y + h <= area.max.y; y += step) {
    for (let x = Math.ceil(area.min.x / step) * step; x + w <= area.max.x; x += step) {
      const box = { min: { x, y }, max: { x: x + w, y: y + h } };
      if (taken.some((t) => overlaps(box, t, margin))) continue;
      // Distance from the circuit; right of it and below it are the natural places to grow.
      const dx = Math.max(target.min.x - box.max.x, 0, box.min.x - target.max.x);
      const dy = Math.max(target.min.y - box.max.y, 0, box.min.y - target.max.y);
      const inGap = content && dx === 0 && dy === 0 ? 20 : 0;
      const score = Math.hypot(dx, dy) + inGap + (box.min.x < target.min.x ? 5 : 0) + (box.min.y < target.min.y ? 5 : 0);
      if (!best || score < best.score) best = { p: { x: Math.round(x * 1e4) / 1e4, y: Math.round(y * 1e4) / 1e4 }, score };
    }
  }
  return best?.p;
}
