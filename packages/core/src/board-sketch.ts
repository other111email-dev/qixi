/**
 * Board sketches (D0085, on D0073): what hand-drawn strokes mean on a rough
 * board, worked out by plain code (no model, D0009), and the sketch read as
 * placement intent in millimetres.
 *
 * Sketch coordinates are sketch units with y down (like KiCad); a board
 * sketch's `mmPerUnit` (from one typed dimension) turns them into mm. Hole
 * diameters are real mm (the default 3.2 is an M3 clearance hole), so they
 * don't change when the scale does.
 *
 * Recognition, in order (see `recognizeBoardStroke`):
 * 1. No outline yet: a closed stroke is the outline (a rectangle when it
 *    looks like one, else a simplified polygon).
 * 2. A small closed round stroke inside the outline is a mounting hole.
 * 3. A small mark on or near the outline is a connector on that edge.
 * 4. A zig-zag (hatching) or a closed stroke inside is a keep-out.
 * Anything else stays ink.
 */
import type { Project, SymbolInstance } from "./model.ts";
import { hasBoardShapes, type Sketch, type SketchShape, type Stroke } from "./sketch.ts";

export type Pt = { x: number; y: number };
export type BoxT = { x: number; y: number; w: number; h: number };
export type BoardEdge = "left" | "right" | "top" | "bottom";

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

export function bbox(points: Pt[]): BoxT {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const p of points) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}

const diag = (b: BoxT) => Math.hypot(b.w, b.h);

export function pathLength(points: Pt[]): number {
  let n = 0;
  for (let i = 1; i < points.length; i++) n += dist(points[i - 1]!, points[i]!);
  return n;
}

/** Shoelace area; positive when the polygon runs clockwise on screen (y down). */
export function signedArea(poly: Pt[]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i]!, q = poly[(i + 1) % poly.length]!;
    a += p.x * q.y - q.x * p.y;
  }
  return a / 2;
}

function segDist(p: Pt, a: Pt, b: Pt): { d: number; t: number; at: Pt } {
  const dx = b.x - a.x, dy = b.y - a.y;
  const L2 = dx * dx + dy * dy;
  const t = L2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / L2)) : 0;
  const at = { x: a.x + t * dx, y: a.y + t * dy };
  return { d: dist(p, at), t, at };
}

/** Ramer–Douglas–Peucker simplification of an open path. */
function simplify(points: Pt[], tol: number): Pt[] {
  if (points.length < 3) return points.slice();
  let worst = 0, idx = 0;
  const a = points[0]!, b = points[points.length - 1]!;
  for (let i = 1; i < points.length - 1; i++) {
    const d = segDist(points[i]!, a, b).d;
    if (d > worst) (worst = d), (idx = i);
  }
  if (worst <= tol) return [a, b];
  const left = simplify(points.slice(0, idx + 1), tol);
  return [...left.slice(0, -1), ...simplify(points.slice(idx), tol)];
}

/** Does the stroke end near where it started (relative to its size)? */
export function isClosed(points: Pt[]): boolean {
  if (points.length < 4) return false;
  const size = diag(bbox(points));
  if (size === 0) return false;
  const gap = dist(points[0]!, points[points.length - 1]!);
  return gap <= Math.max(0.2 * size, 0.08 * pathLength(points));
}

/** A closed stroke as a polygon: simplified, with the closing point dropped. */
export function closedPolygon(points: Pt[], tolFraction = 0.04): Pt[] {
  const size = diag(bbox(points));
  const pts = [...points, points[0]!];
  let poly = simplify(pts, tolFraction * size);
  if (poly.length > 1 && dist(poly[0]!, poly[poly.length - 1]!) < tolFraction * size * 2) poly = poly.slice(0, -1);
  // Merge near-collinear neighbours the simplification left (e.g. at the start point).
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const prev = poly[(i - 1 + poly.length) % poly.length]!, cur = poly[i]!, next = poly[(i + 1) % poly.length]!;
    if (poly.length > 3 && segDist(cur, prev, next).d < tolFraction * size) continue;
    out.push(cur);
  }
  return out.length >= 3 ? out : poly;
}

/**
 * A rectangle, if the closed stroke looks like one: four corners near 90°
 * with roughly axis-aligned sides, or a polygon that fills its bounding box.
 */
export function fitRectangle(points: Pt[]): BoxT | undefined {
  if (!isClosed(points)) return undefined;
  const b = bbox(points);
  if (b.w === 0 || b.h === 0) return undefined;
  const poly = closedPolygon(points, 0.05);
  const fill = Math.abs(signedArea(poly)) / (b.w * b.h);
  if (poly.length >= 4 && poly.length <= 6 && fill > 0.82) return b;
  return undefined;
}

/** A circle, if the closed stroke is round: its centre and radius. */
export function fitCircle(points: Pt[]): { center: Pt; r: number } | undefined {
  if (!isClosed(points) || points.length < 8) return undefined;
  const b = bbox(points);
  const aspect = b.h ? b.w / b.h : 0;
  if (aspect < 0.65 || aspect > 1.55) return undefined;
  const center = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const radii = points.map((p) => dist(p, center));
  const mean = radii.reduce((a, r) => a + r, 0) / radii.length;
  if (mean === 0) return undefined;
  const sd = Math.sqrt(radii.reduce((a, r) => a + (r - mean) ** 2, 0) / radii.length);
  if (sd / mean > 0.2) return undefined;
  // A rectangle also has a fairly even radius; a circle fills π/4 of its box.
  const fill = Math.abs(signedArea(points)) / (b.w * b.h || 1);
  if (fill > 0.9) return undefined;
  return { center, r: mean };
}

/** Times the stroke turns back on itself (hatching zig-zags turn back a lot). */
export function reversals(points: Pt[]): number {
  const size = diag(bbox(points));
  const pts = simplify(points, 0.03 * size);
  let n = 0;
  for (let i = 1; i < pts.length - 1; i++) {
    const a = pts[i - 1]!, b = pts[i]!, c = pts[i + 1]!;
    const u = { x: b.x - a.x, y: b.y - a.y }, v = { x: c.x - b.x, y: c.y - b.y };
    const cos = (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y) || 1);
    if (cos < -0.5) n++;
  }
  return n;
}

export const rectPoints = (b: BoxT): Pt[] => [
  { x: b.x, y: b.y },
  { x: b.x + b.w, y: b.y },
  { x: b.x + b.w, y: b.y + b.h },
  { x: b.x, y: b.y + b.h },
];

/** A rectangle with rounded corners as a polygon (`segments` straight pieces per corner). */
export function roundedRect(b: BoxT, r: number, segments = 6): Pt[] {
  const rr = Math.max(0, Math.min(r, b.w / 2, b.h / 2));
  if (rr === 0) return rectPoints(b);
  const corners = [
    { c: { x: b.x + b.w - rr, y: b.y + rr }, a0: -90 },
    { c: { x: b.x + b.w - rr, y: b.y + b.h - rr }, a0: 0 },
    { c: { x: b.x + rr, y: b.y + b.h - rr }, a0: 90 },
    { c: { x: b.x + rr, y: b.y + rr }, a0: 180 },
  ];
  const out: Pt[] = [];
  for (const { c, a0 } of corners)
    for (let i = 0; i <= segments; i++) {
      const a = ((a0 + (90 * i) / segments) * Math.PI) / 180;
      out.push({ x: round6(c.x + rr * Math.cos(a)), y: round6(c.y + rr * Math.sin(a)) });
    }
  return out;
}

const round6 = (v: number) => Math.round(v * 1e6) / 1e6;

/** Which way a connector faces, as the footprint rotation KiCad uses (degrees, counter-clockwise on screen): local "up" points out of the board. */
export const EDGE_ROTATION: Record<BoardEdge, number> = { top: 0, left: 90, bottom: 180, right: 270 };

/** The nearest point on the outline, the edge it's on (by the side's outward normal) and the distance. */
export function nearestOnOutline(outline: Pt[], p: Pt): { at: Pt; edge: BoardEdge; dist: number; segment: number } {
  const cw = signedArea(outline) > 0;
  let best = { at: outline[0]!, edge: "top" as BoardEdge, dist: Infinity, segment: 0 };
  for (let i = 0; i < outline.length; i++) {
    const a = outline[i]!, b = outline[(i + 1) % outline.length]!;
    const s = segDist(p, a, b);
    if (s.d < best.dist) best = { at: s.at, edge: edgeOfSegment(a, b, cw), dist: s.d, segment: i };
  }
  return best;
}

/** A side's outward normal, named: clockwise on screen (y down), outward is to the left of travel. */
export function edgeOfSegment(a: Pt, b: Pt, clockwise: boolean): BoardEdge {
  const dx = b.x - a.x, dy = b.y - a.y;
  const n = clockwise ? { x: dy, y: -dx } : { x: -dy, y: dx };
  return Math.abs(n.x) >= Math.abs(n.y) ? (n.x < 0 ? "left" : "right") : n.y < 0 ? "top" : "bottom";
}

export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i]!, b = poly[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/** Mounting-hole diameters in KiCad's MountingHole library (mm): M2, M2.5, M3, M4, M5, M6 clearance. */
const HOLE_SIZES = [2.2, 2.7, 3.2, 4.3, 5.3, 6.4];

/** A drawn circle's diameter in mm, snapped to a standard hole when it's close; 3.2 (M3) without a scale. */
export function holeDiameter(rUnits: number, mmPerUnit: number | undefined): number {
  if (!mmPerUnit) return 3.2;
  const d = 2 * rUnits * mmPerUnit;
  const near = HOLE_SIZES.reduce((a, s) => (Math.abs(s - d) < Math.abs(a - d) ? s : a));
  return Math.abs(near - d) / near < 0.4 ? near : Math.round(d * 10) / 10;
}

export function outlineOf(sketch: Pick<Sketch, "shapes">): Pt[] | undefined {
  const o = sketch.shapes.find((s) => s.kind === "outline");
  return o?.kind === "outline" ? o.points : undefined;
}

/**
 * What one new stroke means on this board sketch, by plain code. Returns the
 * shapes to put (with `source: "recognized"` and the stroke's id), or none.
 */
export function recognizeBoardStroke(sketch: Pick<Sketch, "shapes" | "mmPerUnit">, stroke: Pick<Stroke, "id" | "points">, newId: () => string): SketchShape[] {
  const pts = stroke.points;
  const b = bbox(pts);
  const from = { strokes: [stroke.id], source: "recognized" as const };
  const outline = outlineOf(sketch);
  if (!outline) {
    if (!isClosed(pts) || diag(b) === 0) return [];
    const rect = fitRectangle(pts);
    return [{ id: newId(), kind: "outline", points: rect ? rectPoints(rect) : closedPolygon(pts), ...from }];
  }
  const size = diag(bbox(outline));
  const center = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  const near = nearestOnOutline(outline, center);
  const inside = pointInPolygon(center, outline);
  const small = diag(b) < 0.2 * size;
  const circle = fitCircle(pts);
  if (circle && small && inside && near.dist > 0.8 * circle.r) {
    return [{ id: newId(), kind: "hole", at: circle.center, diameter: holeDiameter(circle.r, sketch.mmPerUnit), ...from }];
  }
  if (small && near.dist < Math.max(0.08 * size, diag(b))) {
    return [{ id: newId(), kind: "connector", at: near.at, rotation: EDGE_ROTATION[near.edge], edge: near.edge, label: nextConnectorLabel(sketch), ...from }];
  }
  if (inside && reversals(pts) >= 3) {
    return [{ id: newId(), kind: "keepout", points: rectPoints(b), ...from }];
  }
  if (inside && isClosed(pts) && diag(b) > 0) {
    const rect = fitRectangle(pts);
    return [{ id: newId(), kind: "keepout", points: rect ? rectPoints(rect) : closedPolygon(pts), ...from }];
  }
  return [];
}

/** "Connector 3": a placeholder until a schematic connector is picked. */
function nextConnectorLabel(sketch: Pick<Sketch, "shapes">): string {
  return `Connector ${sketch.shapes.filter((s) => s.kind === "connector").length + 1}`;
}

/** Snap a point onto the outline (for placing a connector by hand): where, which edge, which way it faces. */
export function snapToEdge(outline: Pt[], p: Pt): { at: Pt; edge: BoardEdge; rotation: number } {
  const n = nearestOnOutline(outline, p);
  return { at: n.at, edge: n.edge, rotation: EDGE_ROTATION[n.edge] };
}

/** Lengths of the outline's sides (sketch units), each with the edge it faces: for "this edge = 50 mm". */
export function outlineSides(outline: Pt[]): { index: number; edge: BoardEdge; length: number; a: Pt; b: Pt }[] {
  const cw = signedArea(outline) > 0;
  return outline.map((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    return { index: i, edge: edgeOfSegment(a, b, cw), length: dist(a, b), a, b };
  });
}

/** Millimetres per unit so that `lengthUnits` measures `mm`. */
export function scaleFor(lengthUnits: number, mm: number): number {
  if (!(lengthUnits > 0) || !(mm > 0)) throw new Error("A dimension needs a length and a positive number of mm");
  return mm / lengthUnits;
}

// --- Parts the sketch can refer to ---

export interface SketchPart {
  /** Designator, e.g. J1. */
  ref: string;
  value: string;
  /** KiCad footprint library id ("Connector_PinHeader_2.54mm:PinHeader_1x04_P2.54mm_Vertical"), if assigned. */
  footprint?: string;
  /** KiCad's footprint path: the symbol's sheet path without the root sheet, then its uuid ("/<sheet>/<symbol>"). */
  path: string;
  /** Sheet name path ("/" or "/power/") and file, as KiCad writes them on footprints. */
  sheetName: string;
  sheetFile: string;
  /** The `Block` field a sketch-built schematic tags parts with (D0075). */
  block?: string;
  /** Every symbol unit of the part (multi-unit parts are one footprint). */
  symbol: SymbolInstance;
}

/**
 * The design's parts as the board sees them: one per designator and sheet
 * instance, with the KIID path KiCad's Update PCB from Schematic matches
 * footprints by (pcbnew/netlist_reader/board_netlist_updater.cpp,
 * BOARD_NETLIST_UPDATER::UpdateNetlist: `footprint->GetPath() ==
 * component->GetPath() + uuid` unless "re-link by reference" is ticked).
 * The root sheet isn't part of the path (SCH_SHEET_PATH::Path).
 */
export function sketchParts(project: Project): SketchPart[] {
  const root = project.sheets[project.rootFile];
  if (!root) return [];
  const out = new Map<string, SketchPart>();
  const walk = (file: string, path: string, names: string) => {
    const doc = project.sheets[file];
    if (!doc) return;
    for (const s of doc.symbols) {
      if (!s.onBoard) continue;
      const ann = s.annotations.find((a) => a.path === path) ?? (s.annotations.length === 1 ? s.annotations[0] : undefined);
      const ref = ann?.reference ?? s.fields.Reference ?? "";
      if (!ref || ref.startsWith("#") || ref.endsWith("?")) continue;
      const key = `${path}|${ref}`;
      if (out.has(key)) continue;
      const kiPath = `${path.split("/").slice(2).map((x) => `/${x}`).join("")}/${s.uuid}`;
      const fp = s.fields.Footprint?.trim();
      out.set(key, {
        ref,
        value: s.fields.Value ?? "",
        ...(fp ? { footprint: fp } : {}),
        path: kiPath,
        sheetName: names,
        sheetFile: file,
        ...(s.fields.Block ? { block: s.fields.Block } : {}),
        symbol: s,
      });
    }
    for (const sh of doc.sheets) walk(sh.file, `${path}/${sh.uuid}`, `${names}${sh.name}/`);
  };
  walk(project.rootFile, `/${root.uuid}`, "/");
  return [...out.values()].sort((a, b) => a.ref.localeCompare(b.ref, undefined, { numeric: true }));
}

/** Connectors among the parts: designators J… or P… (KiCad's and IPC's connector prefixes), plus anything whose library or footprint says connector. */
export function sketchConnectorParts(project: Project): SketchPart[] {
  return sketchParts(project).filter((p) => /^(J|P|CN|X)\d/i.test(p.ref) || /^Connector/i.test(p.symbol.libId) || /^Connector/i.test(p.footprint ?? ""));
}

// --- The sketch in millimetres (for the starter board and the agent) ---

export interface BoardSketchMm {
  name: string;
  /** Outline polygon in mm (y down), relative to the outline's top-left. */
  outline: Pt[];
  size: { w: number; h: number };
  connectors: { id: string; label: string; ref?: string; footprint?: string; at: Pt; edge?: BoardEdge; rotation: number; /** mm from the start of its edge (left end of top/bottom, top end of left/right). */ along?: number }[];
  holes: { id: string; at: Pt; diameter: number }[];
  keepouts: { id: string; label?: string; points: Pt[] }[];
  regions: { id: string; ref: string; box: BoxT }[];
  notes: { id: string; at: Pt; text: string }[];
}

/** The board sketch in mm, origin at the outline's top-left corner; undefined until it has an outline and a scale. */
export function boardSketchMm(sketch: Sketch): BoardSketchMm | undefined {
  const outline = outlineOf(sketch);
  const k = sketch.mmPerUnit;
  if (!outline || !k) return undefined;
  const ob = bbox(outline);
  const mm = (p: Pt): Pt => ({ x: round6((p.x - ob.x) * k), y: round6((p.y - ob.y) * k) });
  const out: BoardSketchMm = { name: sketch.name, outline: outline.map(mm), size: { w: round6(ob.w * k), h: round6(ob.h * k) }, connectors: [], holes: [], keepouts: [], regions: [], notes: [] };
  for (const s of sketch.shapes) {
    if (s.kind === "connector") {
      const at = mm(s.at);
      const along = s.edge === "top" || s.edge === "bottom" ? at.x : s.edge ? at.y : undefined;
      out.connectors.push({ id: s.id, label: s.label, ...(s.ref ? { ref: s.ref } : {}), ...(s.footprint ? { footprint: s.footprint } : {}), at, ...(s.edge ? { edge: s.edge } : {}), rotation: s.rotation, ...(along !== undefined ? { along: round6(along) } : {}) });
    } else if (s.kind === "hole") out.holes.push({ id: s.id, at: mm(s.at), diameter: s.diameter });
    else if (s.kind === "keepout") out.keepouts.push({ id: s.id, ...(s.label ? { label: s.label } : {}), points: s.points.map(mm) });
    else if (s.kind === "region") {
      const p = mm(s.box);
      out.regions.push({ id: s.id, ref: s.ref, box: { x: p.x, y: p.y, w: round6(s.box.w * k), h: round6(s.box.h * k) } });
    } else if (s.kind === "note") out.notes.push({ id: s.id, at: mm(s.at), text: s.text });
  }
  return out;
}

/**
 * Whiteboards with board shapes (D0142), best first: the board's whiteboard, then scaled ones with an
 * outline, then the rest.
 */
export function boardSketches(project: Project): Sketch[] {
  const all = Object.values(project.sketches ?? {}).filter(hasBoardShapes);
  return all.sort((a, b) => Number(!!b.board) - Number(!!a.board) || Number(!!boardSketchMm(b)) - Number(!!boardSketchMm(a)));
}

/** A shape moved by (dx, dy) sketch units. */
export function moveShape(s: SketchShape, dx: number, dy: number): SketchShape {
  const m = (p: Pt) => ({ x: p.x + dx, y: p.y + dy });
  switch (s.kind) {
    case "outline":
    case "keepout":
      return { ...s, points: s.points.map(m) };
    case "region":
    case "block":
    case "image":
      return { ...s, box: { ...s.box, x: s.box.x + dx, y: s.box.y + dy } };
    case "connector":
    case "hole":
    case "note":
    case "sticky":
    case "ref":
      return { ...s, at: m(s.at) };
    case "link":
      return { ...s, path: s.path.map(m) };
  }
}

/**
 * Shapes dragged by (dx, dy) on a board sketch (`sketch.shapes.move`): each
 * moves, with the ink it was read from. A connector slides along the outline
 * (snapped to the nearest edge, facing it, as the old Board sketch panel did);
 * moving the outline brings the connectors on it along. Returns the sketch's
 * new shapes and strokes; ids that aren't there are an error for the caller.
 */
export function moveSketchShapes(sketch: Pick<Sketch, "shapes" | "strokes">, ids: string[], dx: number, dy: number): Pick<Sketch, "shapes" | "strokes"> {
  const want = new Set(ids);
  const outlineMoves = sketch.shapes.some((s) => s.kind === "outline" && want.has(s.id));
  if (outlineMoves) for (const s of sketch.shapes) if (s.kind === "connector") want.add(s.id);
  const moved = sketch.shapes.map((s) => (want.has(s.id) ? moveShape(s, dx, dy) : s));
  const outline = outlineOf({ shapes: moved });
  /** Ink offset per stroke id: the shape's own move (a snapped connector's differs). */
  const by = new Map<string, Pt>();
  const shapes = moved.map((s, i) => {
    if (!want.has(s.id)) return s;
    let out = s;
    if (s.kind === "connector" && outline && !outlineMoves) {
      const snap = snapToEdge(outline, s.at);
      out = { ...s, at: snap.at, edge: snap.edge, rotation: snap.rotation };
    }
    const was = sketch.shapes[i]!;
    const d = out.kind === "connector" && was.kind === "connector" ? { x: out.at.x - was.at.x, y: out.at.y - was.at.y } : { x: dx, y: dy };
    for (const st of s.strokes) by.set(st, d);
    return out;
  });
  const strokes = sketch.strokes.map((st) => {
    const d = by.get(st.id);
    return d ? { ...st, points: st.points.map((p) => ({ ...p, x: p.x + d.x, y: p.y + d.y })) } : st;
  });
  return { shapes, strokes };
}
