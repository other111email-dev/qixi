/**
 * When a junction dot is needed, ported from KiCad 9.0.8
 * (eeschema/junction_helpers.cpp JUNCTION_HELPERS::AnalyzePoint,
 * sch_screen.cpp SCH_SCREEN::IsExplicitJunctionNeeded): at a point, count the
 * distinct directions in which things leave it. A wire ending there leaves in
 * one direction; every pin counts as its own direction; a wire passing
 * through counts both ways, but only if something else ends there. Three or
 * more directions, with no dot yet, need a junction. Wires and buses are
 * counted apart (KiCad's two layers); a bus entry touching the point counts
 * once on each, and a junction at a bus entry is needed only where it meets
 * several wires (POINT_INFO::hasBusEntryToMultipleWires, D0089).
 */
import { applyTransform, pointKey, symbolTransform } from "./geometry.ts";
import type { Point, SheetDoc } from "./model.ts";

const angleFrom = (p: Point, q: Point) => Math.round((Math.atan2(q.y - p.y, q.x - p.x) * 180) / Math.PI);

/** Connection points of every pin on the sheet (all units' own pins and common pins). */
export function pinPoints(doc: SheetDoc): Point[] {
  const out: Point[] = [];
  for (const s of doc.symbols) {
    const lib = doc.libSymbols[s.libId];
    if (!lib) continue;
    const t = symbolTransform(s.rotation, s.mirror);
    for (const p of lib.pins) {
      if ((p.unit !== 0 && p.unit !== s.unit) || (p.bodyStyle !== 0 && p.bodyStyle !== s.bodyStyle)) continue;
      out.push(applyTransform(s.at, t, p.at));
    }
  }
  for (const sh of doc.sheets) for (const p of sh.pins ?? []) out.push(p.at);
  return out;
}

export function junctionNeeded(doc: SheetDoc, at: Point, pins: Point[] = pinPoints(doc)): boolean {
  const k = pointKey(at);
  if (doc.junctions.some((j) => pointKey(j) === k)) return false; // hasExplicitJunctionDot
  const layers = [{ exits: new Set<string>(), breaks: false, through: [] as [Point, Point][] }, { exits: new Set<string>(), breaks: false, through: [] as [Point, Point][] }];
  const [wires, buses] = layers as [(typeof layers)[0], (typeof layers)[0]];
  let unique = 0;
  for (const [layer, list] of [[wires, doc.wires], [buses, doc.buses ?? []]] as const) {
    for (const w of list) {
      if (pointKey(w.a) === pointKey(w.b)) continue;
      if (pointKey(w.a) === k || pointKey(w.b) === k) {
        layer.breaks = true;
        layer.exits.add(String(angleFrom(at, pointKey(w.a) === k ? w.b : w.a)));
      } else if (onSegmentStrict(at, w.a, w.b)) layer.through.push([w.a, w.b]);
    }
  }
  let busEntry = false;
  for (const e of doc.busEntries ?? []) {
    if (pointKey(e.at) !== k && pointKey(busEntryEnd(e)) !== k) continue;
    busEntry = wires.breaks = buses.breaks = true;
    wires.exits.add(`u${unique++}`);
    buses.exits.add(`u${unique++}`);
  }
  for (const p of pins) {
    if (pointKey(p) !== k) continue;
    wires.breaks = true;
    wires.exits.add(`u${unique++}`);
  }
  for (const l of layers) if (l.breaks) for (const [a, b] of l.through) l.exits.add(String(angleFrom(at, a))).add(String(angleFrom(at, b)));
  const isJunction = wires.exits.size >= 3 || buses.exits.size >= 3;
  const busEntryToMultipleWires = wires.exits.size > 2 && buses.exits.size === 1;
  return isJunction && (!busEntry || busEntryToMultipleWires);
}

/**
 * Every item's connection points on the sheet (KiCad 9.0.8 sch_screen.cpp SCH_SCREEN::GetConnections: each item's
 * GetConnectionPoints): wire and bus ends, pins and sheet pins, labels, junctions, no-connect flags, and both
 * ends of every bus entry.
 */
export function connectionPoints(doc: SheetDoc, pins: Point[] = pinPoints(doc)): Point[] {
  const out = new Map<string, Point>();
  const add = (p: Point) => out.set(pointKey(p), p);
  for (const w of [...doc.wires, ...(doc.buses ?? [])]) add(w.a), add(w.b);
  pins.forEach(add);
  for (const l of doc.labels) add(l.at);
  doc.junctions.forEach(add);
  (doc.noConnects ?? []).forEach(add);
  for (const e of doc.busEntries ?? []) add(e.at), add(busEntryEnd(e));
  return [...out.values()];
}

/**
 * Where KiCad puts junction dots after a wire or bus segment a–b is drawn, pasted or moved (KiCad 9.0.8
 * sch_line_wire_bus_tool.cpp SCH_LINE_WIRE_BUS_TOOL::finishSegments, sch_screen.cpp SCH_SCREEN::GetNeededJunctions):
 * the segment's own ends and every connection point of the sheet lying on it (IsPointOnSegment), each kept where
 * IsExplicitJunctionNeeded says so. So a wire drawn through a point where another wire, a pin or a bus entry
 * ends gets the dot that makes the T connect. Ask with the segment already on the sheet.
 */
export function segmentJunctions(doc: SheetDoc, a: Point, b: Point, pins: Point[] = pinPoints(doc)): Point[] {
  const pts = new Map<string, Point>([[pointKey(a), a], [pointKey(b), b]]);
  for (const p of connectionPoints(doc, pins)) if (onSegmentStrict(p, a, b)) pts.set(pointKey(p), p);
  const out: Point[] = [];
  for (const p of pts.values()) if (junctionNeeded(doc, p, pins) && !out.some((q) => pointKey(q) === pointKey(p))) out.push({ x: p.x, y: p.y });
  return out;
}

/** Where a bus entry's wire end is (KiCad SCH_BUS_ENTRY_BASE::GetEnd: position + size). */
export const busEntryEnd = (e: { at: Point; size: Point }): Point => ({ x: Math.round((e.at.x + e.size.x) * 1e4) / 1e4, y: Math.round((e.at.y + e.size.y) * 1e4) / 1e4 });

/** On the segment, not at either end. */
function onSegmentStrict(p: Point, a: Point, b: Point): boolean {
  const cross = (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);
  if (Math.abs(cross) > 1e-6) return false;
  const dot = (p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y);
  const len = (b.x - a.x) ** 2 + (b.y - a.y) ** 2;
  return dot > 1e-9 && dot < len - 1e-9;
}

/**
 * The sheet's connection points, indexed for junctionNeeded's question at many points (e15, D0487): wire and
 * bus ends by point, pins and bus entries by point, and segments in a coarse grid for "passes through".
 * Built once per tidy; asks exactly what junctionNeeded asks, without a scan of the sheet per point.
 */
class PointIndex {
  private ends = new Map<string, { layer: 0 | 1; other: Point }[]>();
  private pins = new Map<string, number>();
  private entries = new Map<string, number>();
  private segs: [Point, Point][][] = [[], []];
  private cells: Map<string, number[]>[] = [new Map(), new Map()];
  private static CELL = 10.16; // mm: eight 50 mil grid steps
  constructor(doc: SheetDoc, pins: Point[]) {
    const C = PointIndex.CELL, eps = 1e-3;
    ([doc.wires, doc.buses ?? []] as const).forEach((list, layer) => {
      for (const w of list) {
        const a = { x: w.a.x, y: w.a.y }, b = { x: w.b.x, y: w.b.y };
        const ka = pointKey(a), kb = pointKey(b);
        if (ka === kb) continue;
        this.add(this.ends, ka, { layer: layer as 0 | 1, other: b });
        this.add(this.ends, kb, { layer: layer as 0 | 1, other: a });
        const i = this.segs[layer]!.push([a, b]) - 1;
        const x0 = Math.floor((Math.min(a.x, b.x) - eps) / C), x1 = Math.floor((Math.max(a.x, b.x) + eps) / C);
        const y0 = Math.floor((Math.min(a.y, b.y) - eps) / C), y1 = Math.floor((Math.max(a.y, b.y) + eps) / C);
        for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) this.add(this.cells[layer]!, `${x},${y}`, i);
      }
    });
    for (const p of pins) this.count(this.pins, pointKey(p));
    for (const e of doc.busEntries ?? []) {
      const ka = pointKey(e.at), kb = pointKey(busEntryEnd(e));
      this.count(this.entries, ka);
      if (kb !== ka) this.count(this.entries, kb);
    }
  }
  private add<T>(m: Map<string, T[]>, k: string, v: T) {
    const l = m.get(k);
    if (l) l.push(v);
    else m.set(k, [v]);
  }
  private count(m: Map<string, number>, k: string) {
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  /** junctionNeeded(doc, at) for a point with no dot there. */
  needed(at: Point): boolean {
    const k = pointKey(at);
    const layers = [{ exits: new Set<string>(), breaks: false, through: [] as [Point, Point][] }, { exits: new Set<string>(), breaks: false, through: [] as [Point, Point][] }];
    const [wires, buses] = layers as [(typeof layers)[0], (typeof layers)[0]];
    for (const e of this.ends.get(k) ?? []) {
      layers[e.layer]!.breaks = true;
      layers[e.layer]!.exits.add(String(angleFrom(at, e.other)));
    }
    const C = PointIndex.CELL;
    const cell = `${Math.floor(at.x / C)},${Math.floor(at.y / C)}`;
    for (const layer of [0, 1] as const)
      for (const i of this.cells[layer]!.get(cell) ?? []) {
        const [a, b] = this.segs[layer]![i]!;
        if (pointKey(a) !== k && pointKey(b) !== k && onSegmentStrict(at, a, b)) layers[layer]!.through.push([a, b]);
      }
    let unique = 0;
    const n = this.entries.get(k) ?? 0;
    const busEntry = n > 0;
    for (let i = 0; i < n; i++) {
      wires.breaks = buses.breaks = true;
      wires.exits.add(`u${unique++}`);
      buses.exits.add(`u${unique++}`);
    }
    for (let i = 0; i < (this.pins.get(k) ?? 0); i++) {
      wires.breaks = true;
      wires.exits.add(`u${unique++}`);
    }
    for (const l of layers) if (l.breaks) for (const [a, b] of l.through) l.exits.add(String(angleFrom(at, a))).add(String(angleFrom(at, b)));
    const isJunction = wires.exits.size >= 3 || buses.exits.size >= 3;
    const busEntryToMultipleWires = wires.exits.size > 2 && buses.exits.size === 1;
    return isJunction && (!busEntry || busEntryToMultipleWires);
  }
}

/**
 * Junction dots after an edit: drop dots no longer needed, add missing ones at
 * wire and bus ends (KiCad tidies up the same way after moves: SCH_EDIT_FRAME::
 * SchematicCleanUp keeps only junctions IsExplicitJunctionNeeded would add).
 * The same answers as junctionNeeded at every point, from one index of the sheet
 * (e15, D0487: it scanned the whole sheet per point, 74 s on a 2,000-part page).
 */
export function tidyJunctions(doc: SheetDoc): void {
  const idx = new PointIndex(doc, pinPoints(doc));
  // A dot stays if it would be added anew with itself taken away (another dot on the same spot: it goes).
  const dots = new Map<string, number>();
  for (const j of doc.junctions) dots.set(pointKey(j), (dots.get(pointKey(j)) ?? 0) + 1);
  doc.junctions = doc.junctions.filter((j) => dots.get(pointKey(j))! === 1 && idx.needed(j));
  const have = new Set(doc.junctions.map(pointKey));
  for (const w of [...doc.wires, ...(doc.buses ?? [])])
    for (const p of [w.a, w.b]) {
      const k = pointKey(p);
      if (have.has(k) || !idx.needed(p)) continue;
      doc.junctions.push({ x: p.x, y: p.y });
      have.add(k);
    }
}
