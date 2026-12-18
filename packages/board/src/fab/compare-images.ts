/**
 * Compare two Gerber images or two drill files object by object (D0275), the oracle for Zhinü's own fab
 * writers against `kicad-cli pcb export gerbers|drill`: both are read with our readers (`gerber.ts`,
 * `excellon.ts`) and every flash, draw, region and hole must have a partner within the tolerance
 * (default 1 µm).
 *
 * What is compared is the geometry, not how it was written: a flash by its position and the bounding box
 * of its aperture's dark outlines (so KiCad's RoundRect macro and ours, or a rotated-rectangle macro and an
 * outline macro, compare equal when they draw the same shape); a draw by its ends (either order), its
 * width and, for arcs, the point halfway along; a region by its bounding box, area and vertex count; a
 * hole by its position, slot ends, diameter and plating.
 */
import type { DrillFile, DrillHit } from "./excellon.ts";
import type { GerberImage, GerberObject } from "./gerber.ts";
import type { Point } from "../model.ts";

export interface ObjectKey {
  kind: "flash" | "draw" | "arc" | "region" | "hole" | "slot";
  /** Reference point used for matching (flash position, draw midpoint, region box centre). */
  at: Point;
  /** Numbers that must agree within the tolerance (sizes, ends, …). */
  values: number[];
  /** Readable description for reports. */
  text: string;
}

export interface ImageComparison {
  matched: number;
  /** In the reference only / in the candidate only. */
  onlyReference: ObjectKey[];
  onlyCandidate: ObjectKey[];
  byKind: Record<string, { reference: number; candidate: number; matched: number }>;
}

const f = (v: number) => (Math.round(v * 1e4) / 1e4).toString();
const p = (q: Point) => `(${f(q.x)}, ${f(q.y)})`;

function bbox(pts: Point[]) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const q of pts) {
    if (q.x < x0) x0 = q.x;
    if (q.y < y0) y0 = q.y;
    if (q.x > x1) x1 = q.x;
    if (q.y > y1) y1 = q.y;
  }
  return { x0, y0, x1, y1 };
}

function area(ring: Point[]) {
  let a = 0;
  for (let i = 0; i < ring.length; i++) {
    const u = ring[i]!, v = ring[(i + 1) % ring.length]!;
    a += u.x * v.y - v.x * u.y;
  }
  return Math.abs(a) / 2;
}

/** Remove a closing point equal to the first, and points that repeat the one before. */
function clean(ring: Point[]): Point[] {
  const out: Point[] = [];
  for (const q of ring) {
    const l = out.at(-1);
    if (!l || Math.abs(l.x - q.x) > 1e-7 || Math.abs(l.y - q.y) > 1e-7) out.push(q);
  }
  while (out.length > 1 && Math.abs(out[0]!.x - out.at(-1)!.x) < 1e-7 && Math.abs(out[0]!.y - out.at(-1)!.y) < 1e-7) out.pop();
  return out;
}

export function objectKey(o: GerberObject): ObjectKey {
  if (o.kind === "flash") {
    const r = (o.rotation * Math.PI) / 180;
    const pts = o.aperture.outlines.flat().map((q) => ({ x: q.x * Math.cos(r) - q.y * Math.sin(r), y: q.x * Math.sin(r) + q.y * Math.cos(r) }));
    const b = pts.length ? bbox(pts) : { x0: 0, y0: 0, x1: 0, y1: 0 };
    // Outlines are y up; the box's width and height don't depend on that, its centre offset does (negate y).
    const cx = (b.x0 + b.x1) / 2, cy = -(b.y0 + b.y1) / 2;
    return { kind: "flash", at: o.at, values: [b.x1 - b.x0, b.y1 - b.y0, cx, cy], text: `flash at ${p(o.at)} ${f(b.x1 - b.x0)}×${f(b.y1 - b.y0)} (${o.aperture.template})` };
  }
  if (o.kind === "draw") {
    const w = o.aperture.params[0] ?? 0;
    const [a, b] = o.a.x < o.b.x || (o.a.x === o.b.x && o.a.y <= o.b.y) ? [o.a, o.b] : [o.b, o.a];
    const mid = o.mid ?? { x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 };
    // A full circle: start = end; its midpoint depends on the direction, so use the centre instead.
    const full = !!o.mid && Math.hypot(o.a.x - o.b.x, o.a.y - o.b.y) < 1e-6;
    const ref = full ? { x: (o.a.x + o.mid!.x) / 2, y: (o.a.y + o.mid!.y) / 2 } : mid;
    const values = full ? [w, Math.hypot(o.a.x - ref.x, o.a.y - ref.y) * 2] : [w, a.x, a.y, b.x, b.y];
    return { kind: o.mid ? "arc" : "draw", at: ref, values, text: `${o.mid ? (full ? "circle" : "arc") : "draw"} ${p(a)}→${p(b)}${o.mid && !full ? ` via ${p(o.mid)}` : ""} width ${f(w)}` };
  }
  const rings = o.contours.map(clean).filter((r) => r.length >= 3);
  const b = bbox(rings.flat());
  const a = rings.reduce((t, r) => t + area(r), 0);
  return { kind: "region", at: { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 }, values: [b.x1 - b.x0, b.y1 - b.y0], text: `region box ${p({ x: b.x0, y: b.y0 })}–${p({ x: b.x1, y: b.y1 })} area ${f(a)} (${rings.reduce((t, r) => t + r.length, 0)} vertices)`, ...{ area: a } } as ObjectKey;
}

export function holeKey(h: DrillHit): ObjectKey {
  if (h.end) {
    const [a, b] = h.at.x < h.end.x || (h.at.x === h.end.x && h.at.y <= h.end.y) ? [h.at, h.end] : [h.end, h.at];
    return { kind: "slot", at: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, values: [h.diameter, a.x, a.y, b.x, b.y, h.plated === false ? 0 : 1], text: `${h.plated === false ? "NPTH" : "PTH"} slot ${p(a)}→${p(b)} ⌀${f(h.diameter)}` };
  }
  return { kind: "hole", at: h.at, values: [h.diameter, h.plated === false ? 0 : 1], text: `${h.plated === false ? "NPTH" : "PTH"} hole ${p(h.at)} ⌀${f(h.diameter)}` };
}

/** Match two lists of keys: same kind, reference points and values within `tol` (mm); region areas within tol × perimeter. */
export function matchKeys(reference: ObjectKey[], candidate: ObjectKey[], tol = 0.001): ImageComparison {
  const cell = Math.max(tol * 4, 0.01);
  const grid = new Map<string, number[]>();
  const used = new Uint8Array(candidate.length);
  const gk = (x: number, y: number) => `${Math.floor(x / cell)},${Math.floor(y / cell)}`;
  candidate.forEach((c, i) => {
    const k = `${c.kind}|${gk(c.at.x, c.at.y)}`;
    const l = grid.get(k);
    if (l) l.push(i);
    else grid.set(k, [i]);
  });
  const byKind: ImageComparison["byKind"] = {};
  const kind = (k: string) => (byKind[k] ??= { reference: 0, candidate: 0, matched: 0 });
  for (const c of candidate) kind(c.kind).candidate++;
  const onlyReference: ObjectKey[] = [];
  let matched = 0;
  const areaOf = (k: ObjectKey) => (k as ObjectKey & { area?: number }).area;
  for (const r of reference) {
    kind(r.kind).reference++;
    const cx = Math.floor(r.at.x / cell), cy = Math.floor(r.at.y / cell);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++) {
      for (let dy = -1; dy <= 1 && found < 0; dy++) {
        for (const i of grid.get(`${r.kind}|${cx + dx},${cy + dy}`) ?? []) {
          if (used[i]) continue;
          const c = candidate[i]!;
          if (Math.abs(c.at.x - r.at.x) > tol || Math.abs(c.at.y - r.at.y) > tol) continue;
          if (c.values.length !== r.values.length || c.values.some((v, k) => Math.abs(v - r.values[k]!) > tol)) continue;
          const ra = areaOf(r), ca = areaOf(c);
          if (ra !== undefined && ca !== undefined && Math.abs(ra - ca) > tol * 2 * (r.values[0]! + r.values[1]!) + 1e-9) continue;
          found = i;
          break;
        }
      }
    }
    if (found >= 0) {
      used[found] = 1;
      matched++;
      kind(r.kind).matched++;
    } else onlyReference.push(r);
  }
  const onlyCandidate = candidate.filter((_, i) => !used[i]);
  return { matched, onlyReference, onlyCandidate, byKind };
}

/** Compare two Gerber images (dark objects only; clear-polarity objects are compared as their own kind). */
export function compareGerberImages(reference: GerberImage, candidate: GerberImage, tol = 0.001): ImageComparison {
  return matchKeys(reference.objects.map(objectKey), candidate.objects.map(objectKey), tol);
}

/** Compare two sets of drill files (all hits together, plating compared). */
export function compareDrills(reference: DrillFile[], candidate: DrillFile[], tol = 0.001): ImageComparison {
  return matchKeys(reference.flatMap((d) => d.hits.map(holeKey)), candidate.flatMap((d) => d.hits.map(holeKey)), tol);
}

/** True when nothing differs. */
export const imagesAgree = (c: ImageComparison) => !c.onlyReference.length && !c.onlyCandidate.length;
