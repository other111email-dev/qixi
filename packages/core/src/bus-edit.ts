/**
 * Helpers for editing buses (D0089): which bus a point is on, and which
 * member nets that bus carries (for KiCad's "Unfold from Bus", C).
 *
 * KiCad 9.0.8 (eeschema/tools/sch_line_wire_bus_tool.cpp BUS_UNFOLD_MENU::update)
 * offers the members of the bus's connection, i.e. of the bus labels on it;
 * SCH_LINE_WIRE_BUS_TOOL::doUnfoldBus puts the entry on the nearest point of
 * the bus segment (SEG::NearestPoint). Bus wires join as in connectivity.ts
 * connectBuses: at their ends and at junctions.
 */
import { busMembers, isBusName } from "./buses.ts";
import { onSegment, pointKey } from "./geometry.ts";
import type { Point, Project, SheetDoc } from "./model.ts";

const r4 = (v: number) => Math.round(v * 1e4) / 1e4;

/** The point of segment a–b nearest to p (KiCad SEG::NearestPoint), on 1e-4 mm. */
export function nearestOnSegment(p: Point, a: Point, b: Point): Point {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len = dx * dx + dy * dy;
  const t = len ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len)) : 0;
  return { x: r4(a.x + t * dx), y: r4(a.y + t * dy) };
}

/** Index of the bus segment under p (within `tol` mm), nearest first. */
export function busAt(doc: SheetDoc, p: Point, tol = 1e-6): number | undefined {
  let best: number | undefined, bestD = tol;
  doc.buses.forEach((b, i) => {
    const q = nearestOnSegment(p, b.a, b.b);
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d <= bestD) (best = i), (bestD = d);
  });
  return best;
}

/** Indices of every bus segment joined to segment `i` (ends meeting, or a junction on it). */
export function connectedBus(doc: SheetDoc, i: number): number[] {
  const seen = new Set([i]);
  const queue = [i];
  const meets = (x: SheetDoc["buses"][number], y: SheetDoc["buses"][number]) =>
    [x.a, x.b].some((p) => [y.a, y.b].some((q) => pointKey(p) === pointKey(q))) ||
    doc.junctions.some((j) => onSegment(j, x.a, x.b) && onSegment(j, y.a, y.b));
  while (queue.length) {
    const cur = doc.buses[queue.pop()!]!;
    doc.buses.forEach((b, k) => {
      if (!seen.has(k) && meets(cur, b)) (seen.add(k), queue.push(k));
    });
  }
  return [...seen];
}

/** Bus labels (and bus sheet pins) on the bus through segment `i`: the names it carries. */
export function busNames(doc: SheetDoc, i: number): string[] {
  const segs = connectedBus(doc, i).map((k) => doc.buses[k]!);
  const on = (p: Point) => segs.some((b) => onSegment(p, b.a, b.b));
  return [
    ...doc.labels.filter((l) => isBusName(l.text) && on(l.at)).map((l) => l.text),
    ...doc.sheets.flatMap((s) => s.pins).filter((p) => isBusName(p.name) && on(p.at)).map((p) => p.name),
  ];
}

/** Member nets of the bus through segment `i`, in order, without repeats (aliases expanded). */
export function busMembersOf(project: Project, doc: SheetDoc, i: number): string[] {
  const aliases: Record<string, string[]> = {};
  for (const d of Object.values(project.sheets)) Object.assign(aliases, d.busAliases ?? {});
  return [...new Set(busNames(doc, i).flatMap((n) => busMembers(n, aliases)))];
}
