/**
 * Drawings of a part (Niulang D0174–D0177, batch 20 item E; PLAN Phase 4, §5.4). Portable (Zhinü D0019): the
 * format, the standard views, the sheet layout, dimensions and the sheet's primitives that the SVG, DXF and
 * PDF writers (drawing-out.ts) draw. The views' lines come from the engine's hidden-line removal (`hlr`,
 * engine.ts); the host (kb-niulang drawing.ts) asks for them and resolves dimension anchors to geometry.
 *
 * **Format** (`<cell>/views/drawing/drawings.json`, a root-level map id → node like refs.json; schemaVersion 5,
 * D0175; v2 adds `notes`, D0201; v3 adds `of`, the view it draws, and the file moves from the 3D view to the cell's own
 * Drawing view, Niulang 0231, kbSchemaVersion 15): a drawing is a part, a sheet, the views wanted, the dimensions and the notes, never the lines themselves: the
 * lines are made again from the part as it is now, so a drawing follows the part (D0176). Dimensions are kept
 * against named refs (D0003), so they follow too, and say `lost` when a ref goes.
 *
 * **Views** (D0174), FreeCAD TechDraw's directions (src/Mod/TechDraw/App/DrawViewPart.cpp: the constructor's
 * Direction (0,−1,0) and XDirection (1,0,0) for Front; `DrawViewPart::getDirsFromFront` for the others: Right
 * turns the front's axes +90° about its up direction, Top looks along the front's Y, Rear reverses Direction
 * and X; FrontTopRight's Direction = Dir + X + Y, XDirection = X − Dir). `dir` points from the part to the eye.
 *
 * **Sections, details, broken-out sections** (Niulang 0245, format v5): views made from another view, worked out in
 * drawing-views.ts; each may have its own scale.
 *
 * **Layout** (D0177): third-angle projection by default (top above front, right view on the right; ASME
 * Y14.3), first angle (ISO, FreeCAD's default, `Preferences::projectionAngle`) as an option: top below, right
 * view on the left (`DrawProjGroup::getViewIndex`). The isometric goes in the free top corner. The scale is the
 * largest of the standard ones (ISO 5455) that fits the views in the sheet above the title block.
 */
import { deviationsOf, type DimTolerance, limitWords, toleranceWords } from "./tolerance.ts";
import { z } from "zod";
import type { HlrLine, HlrView } from "./engine.ts";
import type { Vec3 } from "./format.ts";
import { cross, dot, norm } from "./geom.ts";
import { hatchLines, type ResolvedView, resolveViews, type ViewFrame, viewScale, viewTitle, withDetails } from "./drawing-views.ts";

export const DRAWINGS_SCHEMA_VERSION = 5; // 5: section, detail and broken-out views, a scale per view (batch 43 n3, Niulang 0245); 2: `notes` (batch 22 item J, D0201); 3: `of` (batch 34 d2, Niulang 0231); 4: `of: "harness"` + `harness` (batch 36 Y, Niulang 0235)

/** The views a drawing can draw (Niulang 0231): a part's 3D view, an assembly's assembly view. */
/** v4 (Niulang 0235): `harness`, a cable route of an assembly laid flat (harness.ts). */
export const DRAWN_VIEWS = ["3d", "assembly", "harness"] as const;
export type DrawnView = (typeof DRAWN_VIEWS)[number];

export const VIEW_KINDS = ["front", "top", "right", "left", "bottom", "rear", "iso"] as const;
export type ViewKind = (typeof VIEW_KINDS)[number];

/** A drawing's views: the standard ones, and those made from another view of the drawing (v5, Niulang 0245). */
export const DRAWING_VIEW_KINDS = [...VIEW_KINDS, "section", "detail"] as const;
export type DrawingViewKind = (typeof DRAWING_VIEW_KINDS)[number];
export const isStandardView = (k: DrawingViewKind): k is ViewKind => k !== "section" && k !== "detail";

/** Each standard view: `dir` toward the eye, `xDir` the view's right (see the top of the file). */
export const VIEW_DIRS: Record<ViewKind, { dir: Vec3; xDir: Vec3; title: string }> = {
  front: { dir: [0, -1, 0], xDir: [1, 0, 0], title: "Front" },
  top: { dir: [0, 0, 1], xDir: [1, 0, 0], title: "Top" },
  right: { dir: [1, 0, 0], xDir: [0, 1, 0], title: "Right" },
  left: { dir: [-1, 0, 0], xDir: [0, -1, 0], title: "Left" },
  bottom: { dir: [0, 0, -1], xDir: [1, 0, 0], title: "Bottom" },
  rear: { dir: [0, 1, 0], xDir: [-1, 0, 0], title: "Rear" },
  iso: { dir: norm([1, -1, 1]), xDir: norm([1, 1, 0]), title: "Isometric" },
};

/** ISO 216 A sheets, landscape (mm). */
export const SHEETS = { A4: [297, 210], A3: [420, 297], A2: [594, 420], A1: [841, 594] } as const;
export type SheetSize = keyof typeof SHEETS;

/** ISO 5455 scales, largest first (model mm × scale = sheet mm). */
export const SCALES = [10, 5, 2, 1, 0.5, 0.2, 0.1, 0.05, 0.02, 0.01] as const;
export const scaleWords = (s: number) => (s >= 1 ? `${+s.toFixed(3)}:1` : `1:${+(1 / s).toFixed(3)}`);

const V3 = z.tuple([z.number(), z.number(), z.number()]);
const P2 = z.tuple([z.number(), z.number()]);

/** What a dimension is kept against: a named ref (a face seen edge-on, a hole's axis), or a fixed point. */
export const DimAnchor = z.union([z.object({ ref: z.string() }), z.object({ point: V3 })]);
export type DimAnchor = z.infer<typeof DimAnchor>;

/**
 * What a command may point at in a view (Niulang 0245): an anchor, a line of the view as picked on the sheet (`at`: where
 * it was clicked, used when the line isn't a face's), or a place in the view (its 2D, model mm). `view`: when it isn't
 * the view the command is about (a broken-out section's depth picked in another view).
 */
export type ViewPick = DimAnchor | { line: number; at?: [number, number]; view?: string } | { at: [number, number]; view?: string };

export const DrawingDim = z.looseObject({
  id: z.string(),
  type: z.enum(["linear", "diameter", "radius"]),
  /** The view it is drawn in (a view id of the drawing; not the isometric). */
  view: z.string(),
  a: DimAnchor,
  b: DimAnchor.optional(),
  /** Linear between two points: along the sheet's x, y, or the line between them (default: the way they differ). */
  orient: z.enum(["horizontal", "vertical", "aligned"]).optional(),
  /** Where the dimension line sits: sheet mm out from the view's edge (linear), or the leader's angle in degrees (Ø, R). */
  offset: z.number().optional(),
  by: z.string().optional(),
});
export type DrawingDim = z.infer<typeof DrawingDim>;

/** A broken-out section (v5): inside the outline (a closed polygon in the view's 2D, model mm, or a circle) cut away down to `to` (absent: the part's middle). */
export const BrokenOut = z
  .looseObject({ id: z.string(), outline: z.array(P2).min(3).optional(), around: DimAnchor.optional(), radius: z.number().positive().optional(), to: DimAnchor.optional(), by: z.string().optional() })
  .refine((b) => !!b.outline !== (!!b.around && !!b.radius), "a broken-out section has an outline, or a circle (around and radius)");
export type BrokenOut = z.infer<typeof BrokenOut>;

export const DrawingViewSpec = z.looseObject({
  id: z.string(),
  kind: z.enum(DRAWING_VIEW_KINDS),
  /** Its own scale (model mm × scale = sheet mm); absent: the drawing's (a detail: twice its parent's, the next standard one). v5. */
  scale: z.number().positive().optional(),
  /** A section's or a detail's parent view (a view id of the drawing), and its letter. v5. */
  of: z.string().optional(),
  letter: z.string().regex(/^[A-Z]{1,2}$/, "a view's letter is one or two capitals").optional(),
  /**
   * A section (v5): the cut stands on the parent as a line through `through` (upright unless `line` is horizontal; along
   * the axis when `through` is a hole or a shaft seen from the side and no `line` is said), or through `through` and `to`.
   * Looked at from the parent's right (an upright cut) or from above (in the top view from the front); `flip`: from the other side.
   */
  section: z.looseObject({ through: DimAnchor, to: DimAnchor.optional(), line: z.enum(["vertical", "horizontal"]).optional(), flip: z.boolean().optional() }).optional(),
  /** A detail (v5): the circle of the parent drawn again (radius in model mm). */
  detail: z.looseObject({ around: DimAnchor, radius: z.number().positive() }).optional(),
  /** Broken-out sections in this view (v5; standard views but the isometric). */
  breakouts: z.array(BrokenOut).optional(),
  by: z.string().optional(),
  /** Its centre on the sheet (mm, from the bottom-left corner); absent: laid out (D0177). */
  at: P2.optional(),
  /** Show hidden lines dashed (default: on in the orthographic views, off in the isometric and in sections; a detail as its parent). */
  hidden: z.boolean().optional(),
}).superRefine((v, c) => {
  const bad = (message: string) => c.addIssue({ code: "custom", message: `view ${v.id}: ${message}` });
  if (v.kind === "section" && (!v.section || !v.of || !v.letter)) bad("a section needs its parent view (of), a letter and where it cuts (section)");
  if (v.kind === "detail" && (!v.detail || !v.of || !v.letter)) bad("a detail needs its parent view (of), a letter and its circle (detail)");
  if (v.breakouts?.length && (!isStandardView(v.kind) || v.kind === "iso")) bad("broken-out sections go in the front, top and side views");
});
export type DrawingViewSpec = z.infer<typeof DrawingViewSpec>;

export const TitleBlock = z.looseObject({
  title: z.string(),
  number: z.string().optional(),
  material: z.string().optional(),
  revision: z.string().optional(),
  drawnBy: z.string().optional(),
  date: z.string().optional(),
  company: z.string().optional(),
});
export type TitleBlock = z.infer<typeof TitleBlock>;

/** A general note on the sheet ("Break sharp edges", "未注倒角 C0.5"), numbered in the notes block (D0201). */
export const DrawingNote = z.looseObject({ text: z.string().min(1), by: z.string().optional() });
export type DrawingNote = z.infer<typeof DrawingNote>;

/** What a drawing id may be (drawing.create checks the same). */
export const DRAWING_ID = /^[A-Za-z0-9_-]+$/;

/** One drawing (a node of the Drawing view's drawings.json). */
export const DrawingNode = z.looseObject({
  /** Letters, digits, - and _ as drawing.create makes them: exports are named after it, so a hand-edited `../x` is refused on read (batch 36 Y review). */
  id: z.string().regex(DRAWING_ID, "a drawing id is letters, digits, - and _"),
  kind: z.literal("drawing"),
  schemaVersion: z.literal(DRAWINGS_SCHEMA_VERSION),
  title: z.string(),
  /** The part's item id, and its body ids drawn (all of the item's bodies when absent). */
  item: z.string(),
  bodies: z.array(z.string()).optional(),
  /** The view of the cell it draws (v3, Niulang 0231): `3d` (a part) or `assembly`. */
  of: z.enum(DRAWN_VIEWS).default("3d"),
  sheet: z.enum(Object.keys(SHEETS) as [SheetSize, ...SheetSize[]]).default("A4"),
  projection: z.enum(["third", "first"]).default("third"),
  /** Fixed scale; absent: the largest standard one that fits. */
  scale: z.number().positive().optional(),
  views: z.array(DrawingViewSpec),
  dimensions: z.array(DrawingDim).default([]),
  /** General notes, in order (v2). */
  notes: z.array(DrawingNote).default([]),
  titleBlock: TitleBlock,
  /**
   * v4 (Niulang 0235): a harness drawing's route, `of: "harness"`: the assembly (its item id) and the route's id in it;
   * `angles` straight (each branch a straight line, the nail board's usual form) or kept (each segment turned as the
   * route turns, seen in the plane the route spreads most in).
   */
  harness: z.looseObject({ assembly: z.string(), route: z.string(), angles: z.enum(["straight", "kept"]).default("straight") }).optional(),
  /** The STEP hash(es) of the part when it was last exported, to say "the part changed since". */
  exported: z.looseObject({ hash: z.string(), date: z.string(), files: z.array(z.string()) }).optional(),
  about: z.array(z.record(z.string(), z.unknown())).default([]),
  provenance: z.record(z.string(), z.unknown()).optional(),
});
export type DrawingNode = z.infer<typeof DrawingNode>;

/**
 * Read a stored node at any version (Zhinü D0013), one step at a time: v1 → v2 gains an empty `notes`; v2 → v3 gains
 * `of` (the view it draws: `3d`, as every drawing before v3 was of a part's 3D view, Niulang 0231). A node with
 * no schemaVersion is taken as v1 (hand-written); a newer one than this code knows is refused in words rather than
 * half-read.
 */
export function migrateDrawing(raw: unknown): DrawingNode {
  const o = { ...(raw as Record<string, unknown>) };
  let v = o.schemaVersion ?? 1;
  if (typeof v !== "number" || v > DRAWINGS_SCHEMA_VERSION) throw new Error(`drawing ${String(o.id)} is format v${String(v)}; this Niulang reads up to v${DRAWINGS_SCHEMA_VERSION}`);
  if (v === 1) {
    o.notes ??= [];
    v = 2;
  }
  if (v === 2) {
    o.of ??= "3d";
    v = 3;
  }
  if (v === 3) v = 4; // v4 only adds `of: "harness"` and `harness` (Niulang 0235): a v3 node reads as it was
  if (v === 4) v = 5; // v5 only adds optional things to views (Niulang 0245): a v4 node reads as it was
  o.schemaVersion = v;
  return DrawingNode.parse(o);
}

/** The views a new drawing gets: front, top, right and the isometric (step 1's four). */
export function defaultViews(kinds: readonly ViewKind[] = ["front", "top", "right", "iso"]): DrawingViewSpec[] {
  return kinds.map((k) => ({ id: k, kind: k }));
}

// ── projection ───────────────────────────────────────────────────────────────

type Pt = [number, number];

const frameOf = (k: ViewKind | ViewFrame): ViewFrame => (typeof k === "string" ? VIEW_DIRS[k] : k);

/** The view's up direction (dir × xDir), as gp_Ax2 makes its Y. A view: a standard one's name, or a frame (a section's). */
export const viewUp = (k: ViewKind | ViewFrame): Vec3 => cross(frameOf(k).dir, frameOf(k).xDir).map((x) => x || 0) as Vec3;

/** A model point in a view's 2D coordinates (model mm), as the engine's hlr gives its lines. */
export function viewPoint(p: Vec3, k: ViewKind | ViewFrame): Pt {
  return [dot(p, frameOf(k).xDir), dot(p, viewUp(k))];
}

/** A model direction in a view (2D, not normalised; zero when it is along the view direction). */
export function viewDir(d: Vec3, k: ViewKind | ViewFrame): Pt {
  return [dot(d, frameOf(k).xDir), dot(d, viewUp(k))];
}

// ── layout ───────────────────────────────────────────────────────────────────

/** Space kept round the sheet and for the title block (mm). */
export const BORDER = 10;
export const TITLE_W = 180;
export const TITLE_H = 36;
const GAP = 18;
/** The gap when a view has a section's line past its edges (its ends, arrows and letters). */
const GAP_CUT = 28;

/** Each view's grid cell [column, row] (row 0 at the top) for third and first angle (D0177). */
const CELLS: Record<"third" | "first", Record<ViewKind, Pt>> = {
  third: { top: [1, 0], left: [0, 1], front: [1, 1], right: [2, 1], rear: [3, 1], bottom: [1, 2], iso: [2, 0] },
  first: { bottom: [1, 0], right: [0, 1], front: [1, 1], left: [2, 1], rear: [3, 1], top: [1, 2], iso: [2, 0] },
};

export interface PlacedView {
  id: string;
  kind: DrawingViewKind;
  title: string;
  /** Its own scale (v5), when the caller laid the views out; absent: the sheet's. */
  scale?: number;
  /** Where it looks from, when it isn't a standard view (a section, a detail of one). */
  frame?: ViewFrame;
  /** A detail's circle, in the view's 2D: what is outside isn't drawn. */
  clip?: { c: Pt; r: number };
  /** Sheet mm of the view's centre, and the model point (view 2D) that sits there. */
  at: Pt;
  centre: Pt;
  /** The view's box on the sheet. */
  box: [Pt, Pt];
  hidden: boolean;
}

export interface Layout { sheet: [number, number]; scale: number; views: PlacedView[]; fits: boolean }

/** Model view 2D → sheet mm. */
export const toSheet = (v: PlacedView, sheet: number, p: Pt): Pt => {
  const scale = v.scale ?? sheet;
  return [v.at[0] + (p[0] - v.centre[0]) * scale, v.at[1] + (p[1] - v.centre[1]) * scale];
};

/**
 * Place the views (D0177): a grid by projection angle, columns and rows as wide as their widest view, centred
 * in the drawing area (the sheet inside the border, above the title block's band). The scale is the drawing's,
 * or the largest standard one at which the grid fits. A section or a detail (v5) takes a free place in the grid the
 * standard views make: a section first where projection puts it (on its parent's row or column), else any free one, else
 * a new column on its parent's row; `resolved` says which side each section is looked at from.
 */
export function layout(d: Pick<DrawingNode, "sheet" | "projection" | "scale" | "views">, boxes: Record<string, [Pt, Pt]>, resolved: Record<string, ResolvedView> = {}): Layout {
  const sheet = [...SHEETS[d.sheet]] as [number, number];
  const area = { x0: BORDER, y0: BORDER + TITLE_H + 4, x1: sheet[0] - BORDER, y1: sheet[1] - BORDER };
  const cells = CELLS[d.projection];
  const size = (id: string): Pt => {
    const b = boxes[id] ?? [[0, 0], [0, 0]];
    return [b[1][0] - b[0][0], b[1][1] - b[0][1]];
  };
  const auto = d.views.filter((v) => !v.at);
  // A view whose cell is taken (two isos, a second front) goes to the next free column on its row.
  const taken = new Set<string>();
  const cellOf = new Map<string, Pt>();
  const take = (id: string, [c, r]: Pt) => { taken.add(`${c},${r}`); cellOf.set(id, [c, r]); };
  for (const v of auto) {
    if (!isStandardView(v.kind)) continue;
    let [c, r] = cells[v.kind];
    while (taken.has(`${c},${r}`)) c++;
    take(v.id, [c, r]);
  }
  for (const v of auto) {
    if (isStandardView(v.kind)) continue;
    const used = [...cellOf.values()];
    const c0 = Math.min(...used.map((c) => c[0]), 1), c1 = Math.max(...used.map((c) => c[0]), 1), r0 = Math.min(...used.map((c) => c[1]), 1), r1 = Math.max(...used.map((c) => c[1]), 1);
    const p = cellOf.get(v.of ?? "") ?? ([1, 1] as Pt);
    const free = (c: number, r: number) => c >= c0 && c <= c1 && r >= r0 && r <= r1 && !taken.has(`${c},${r}`);
    const places: Pt[] = [];
    const eye = resolved[v.id]?.line?.eye;
    if (eye) {
      // Third angle: on the side it is looked at from (rows count down); first angle: on the other.
      const s = d.projection === "third" ? 1 : -1;
      const [dc, dr] = Math.abs(eye[0]) >= Math.abs(eye[1]) ? [Math.sign(eye[0]) * s, 0] : [0, -Math.sign(eye[1]) * s];
      for (let k = 1; k <= Math.max(c1 - c0, r1 - r0); k++) places.push([p[0] + dc * k, p[1] + dr * k]);
    }
    for (let c = c1; c >= c0; c--) for (let r = r1; r >= r0; r--) places.push([c, r]);
    take(v.id, places.find(([c, r]) => free(c, r)) ?? [c1 + 1, p[1]]);
  }
  const GAP_ = Object.values(resolved).some((r) => r.line) ? GAP_CUT : GAP;
  const cols = Math.max(0, ...[...cellOf.values()].map((c) => c[0] + 1));
  const rows = Math.max(0, ...[...cellOf.values()].map((c) => c[1] + 1));
  const grid = (s: number) => {
    const w = Array(cols).fill(0) as number[], h = Array(rows).fill(0) as number[];
    for (const v of auto) {
      const [c, r] = cellOf.get(v.id)!;
      const [sw, sh] = size(v.id);
      const k = viewScale(d, v, s);
      w[c] = Math.max(w[c]!, sw * k);
      h[r] = Math.max(h[r]!, sh * k);
    }
    const usedC = w.map((x, i) => (x > 0 || [...cellOf.values()].some((c) => c[0] === i) ? 1 : 0));
    const usedR = h.map((x, i) => (x > 0 || [...cellOf.values()].some((c) => c[1] === i) ? 1 : 0));
    const W = w.reduce((a, b) => a + b, 0) + GAP_ * Math.max(0, usedC.reduce((a: number, b) => a + b, 0) - 1);
    const H = h.reduce((a, b) => a + b, 0) + GAP_ * Math.max(0, usedR.reduce((a: number, b) => a + b, 0) - 1);
    return { w, h, W, H };
  };
  const fitsAt = (s: number) => {
    const g = grid(s);
    return g.W <= area.x1 - area.x0 && g.H <= area.y1 - area.y0;
  };
  const scale = d.scale ?? SCALES.find(fitsAt) ?? SCALES[SCALES.length - 1]!;
  const g = grid(scale);
  const left = area.x0 + (area.x1 - area.x0 - g.W) / 2;
  const top = area.y1 - (area.y1 - area.y0 - g.H) / 2;
  const colX = (c: number) => left + g.w.slice(0, c).reduce((a, b) => a + b + (b > 0 ? GAP_ : 0), 0) + g.w[c]! / 2;
  const rowY = (r: number) => top - g.h.slice(0, r).reduce((a, b) => a + b + (b > 0 ? GAP_ : 0), 0) - g.h[r]! / 2;
  const views: PlacedView[] = d.views.map((v) => {
    const b = boxes[v.id] ?? [[0, 0], [0, 0]];
    const centre: Pt = [(b[0][0] + b[1][0]) / 2, (b[0][1] + b[1][1]) / 2];
    const cell = cellOf.get(v.id);
    const at: Pt = v.at ? [v.at[0], v.at[1]] : [colX(cell![0]), rowY(cell![1])];
    const [sw, sh] = size(v.id);
    const k = viewScale(d, v, scale), R = resolved[v.id];
    const shown = (x: DrawingViewSpec): boolean => x.hidden ?? (x.kind === "detail" ? shown(d.views.find((y) => y.id === x.of) ?? { id: "", kind: "iso" }) : x.kind !== "iso" && x.kind !== "section");
    return {
      id: v.id, kind: v.kind, title: viewTitle(v), at, centre, scale: k,
      box: [[at[0] - (sw * k) / 2, at[1] - (sh * k) / 2], [at[0] + (sw * k) / 2, at[1] + (sh * k) / 2]],
      hidden: shown(v),
      ...(R && !isStandardView(v.kind) ? { frame: R.frame } : {}),
      ...(R?.circle ? { clip: { c: R.circle.c, r: R.circle.r } } : {}),
    };
  });
  return { sheet, scale, views, fits: fitsAt(scale) };
}

// ── what a dimension anchor is in 3D, and in a view ──────────────────────────

/** An anchor resolved by the host to geometry in the part now (model mm). */
export type AnchorGeom =
  | { kind: "plane"; origin: Vec3; normal: Vec3; name: string }
  | { kind: "axis"; origin: Vec3; dir: Vec3; radius?: number; name: string }
  | { kind: "point"; at: Vec3; name: string };

/** In a view: a line (a plane seen edge-on, an axis across the view) or a point (an axis along it, a point). */
type Seen = { kind: "line"; p: Pt; d: Pt; name: string } | { kind: "point"; p: Pt; name: string; radius?: number };

const n2 = (v: Pt): Pt => {
  const l = Math.hypot(v[0], v[1]);
  return l > 0 ? [v[0] / l, v[1] / l] : [0, 0];
};
const d2 = (a: Pt, b: Pt) => a[0] * b[0] + a[1] * b[1];
const s2 = (a: Pt, b: Pt): Pt => [a[0] - b[0], a[1] - b[1]];
const perp = (v: Pt): Pt => [-v[1], v[0]];

function seen(g: AnchorGeom, k: ViewFrame, title: string): Seen {
  const view = k.dir;
  if (g.kind === "point") return { kind: "point", p: viewPoint(g.at, k), name: g.name };
  if (g.kind === "plane") {
    if (Math.abs(dot(norm(g.normal), view)) > 1e-6) throw new Error(`${g.name} isn't seen edge-on in the ${title.toLowerCase()} view (it faces the viewer); dimension it in a view where it is a line`);
    const nd = n2(viewDir(g.normal, k));
    return { kind: "line", p: viewPoint(g.origin, k), d: perp(nd), name: g.name };
  }
  if (Math.abs(Math.abs(dot(norm(g.dir), view)) - 1) < 1e-6) return { kind: "point", p: viewPoint(g.origin, k), name: g.name, ...(g.radius !== undefined ? { radius: g.radius } : {}) };
  return { kind: "line", p: viewPoint(g.origin, k), d: n2(viewDir(g.dir, k)), name: g.name };
}

// ── the sheet's primitives ──────────────────────────────────────────────────

/** Line weights (ISO 128: 0.5 visible, 0.25 hidden and thin). `chain`, `cut`: a section's line and its thick ends; `hatch` (v5). */
export type Pen = "visible" | "hidden" | "thin" | "frame" | "chain" | "cut" | "hatch";
export type Prim =
  | { t: "line"; a: Pt; b: Pt; pen: Pen }
  | { t: "path"; pts: Pt[]; pen: Pen; closed?: boolean }
  | { t: "circle"; c: Pt; r: number; pen: Pen }
  | { t: "arrow"; pts: [Pt, Pt, Pt] }
  | { t: "text"; at: Pt; text: string; size: number; anchor?: "start" | "middle" | "end"; angle?: number; bold?: boolean; /** A view's title or letter: the view it names (the app picks views by it). */ view?: string };

/** What one view line is on the sheet, for clicks (the app hit-tests these; `index` is its line in the view). */
export interface SheetLine { view: string; index: number; pts: Pt[]; visible: boolean; circle?: { c: Pt; r: number }; /** Drawn with this pen (absent: by `visible`). */ pen?: Pen; /** The broken-out section it is the border of. */ broken?: string }

export interface DimAnswer {
  id: string;
  view: string;
  type: DrawingDim["type"];
  /** mm (Ø: the diameter). */
  value?: number;
  text: string;
  state: "ok" | "lost";
  why?: string;
  by?: string;
  /** The size's own tolerance (Niulang 0246): its limits under the number ("8.000 to 8.015 mm"), or why a class gives none. */
  limits?: string;
  noLimits?: string;
  /** A tolerance an agent proposed for it, not on the drawing until a person keeps it. */
  waiting?: string;
}

export interface RenderedDrawing {
  sheet: [number, number];
  scale: number;
  prims: Prim[];
  lines: SheetLine[];
  views: PlacedView[];
  dims: DimAnswer[];
  fits: boolean;
  /** Views worked out against the part (v5): what each is kept against, and why one is lost. */
  resolved?: Record<string, ResolvedView>;
  /** The cut material's area per view (mm²), over all its cuts. */
  cutAreas?: Record<string, number>;
  /** The part's general tolerance, printed with "Dimensions in mm" (Niulang 0246). */
  general?: string;
}

/** The part's tolerances for its drawing (Niulang 0246): each dimension's, and the general one. */
export interface PartTolerances { of?: (dim: DrawingDim) => DimTolerance | undefined; general?: string }

const TEXT = 3.5; // ISO 3098 lettering height for dimensions
const LIMITS = 2.5; // a dimension's limits, under its number
const ROOM = 0.4; // of a dimension's 7 mm step: more for one with limits, so they clear the next one
const ARROW = 3;
export const fmtDim = (v: number) => {
  const r = Math.round(v * 100) / 100;
  return Number.isInteger(r) ? String(r) : r.toFixed(2).replace(/0$/, "");
};

export function dimArrow(tip: Pt, toward: Pt): Prim {
  const u = n2(s2(toward, tip));
  const w = perp(u);
  const base: Pt = [tip[0] + u[0] * ARROW, tip[1] + u[1] * ARROW];
  return { t: "arrow", pts: [tip, [base[0] + w[0] * ARROW * 0.18, base[1] + w[1] * ARROW * 0.18], [base[0] - w[0] * ARROW * 0.18, base[1] - w[1] * ARROW * 0.18]] };
}

/** Text along a direction, kept readable (never upside down). */
export function textAngle(u: Pt): number {
  let a = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
  if (a > 90.001) a -= 180;
  if (a <= -90) a += 180;
  return Math.round(a * 1000) / 1000;
}

/**
 * A dimension's drawing and value (D0176): `resolve` turns an anchor into geometry (the host reads the part
 * now; it throws in words when a ref is gone). Linear: between two lines that are parallel in the view (their
 * gap), a point and a line, or two points (horizontal, vertical or aligned). Ø and R: a hole's axis seen
 * end-on (a leader at `offset`° from the centre), or across (Ø between its two outlines).
 */
export function drawDimension(dim: DrawingDim, v: PlacedView, scale: number, resolve: (a: DimAnchor) => AnchorGeom, stack: number, tolerance?: DimTolerance): { prims: Prim[]; answer: DimAnswer } {
  // The size's tolerance (Niulang 0246), set on the part: beside the number, its limits under it.
  const tol = (value: number) => {
    const t = tolerance?.value, size = Math.round(value * 1e4) / 1e4;
    const d = t && deviationsOf(t, size);
    return {
      text: t ? ` ${toleranceWords(t)}` : "",
      limits: t && limitWords(t, size),
      answer: { ...(t && limitWords(t, size) ? { limits: limitWords(t, size) } : {}), ...(d && "why" in d ? { noLimits: d.why } : {}), ...(tolerance?.waiting ? { waiting: tolerance.waiting } : {}) },
    };
  };
  const by = dim.by ? { by: dim.by } : {};
  const fail = (why: string): { prims: Prim[]; answer: DimAnswer } => ({ prims: [], answer: { id: dim.id, view: dim.view, type: dim.type, text: `${dim.type} (lost: ${why})`, state: "lost", why, ...by } });
  const frame: ViewFrame = v.frame ?? (isStandardView(v.kind) ? VIEW_DIRS[v.kind] : VIEW_DIRS.front);
  if (v.kind === "iso" || frame.dir.filter((x) => Math.abs(x) > 1e-9).length === 3) return fail("dimensions go in the front, top and side views, not the isometric");
  /** In a detail only what its circle shows can be dimensioned; a line's point is moved along it to the circle's middle. */
  const within = (s: Seen): Seen => {
    if (!v.clip) return s;
    const { c, r } = v.clip;
    const p: Pt = s.kind === "line" ? [s.p[0] + s.d[0] * d2(s2(c, s.p), s.d), s.p[1] + s.d[1] * d2(s2(c, s.p), s.d)] : s.p;
    if (Math.hypot(p[0] - c[0], p[1] - c[1]) > r + 1e-6) throw new Error(`${s.name} is outside ${v.title.toLowerCase()}'s circle`);
    return { ...s, p };
  };
  scale = v.scale ?? scale;
  let A: Seen, B: Seen | undefined;
  try {
    A = within(seen(resolve(dim.a), frame, v.title));
    B = dim.b ? within(seen(resolve(dim.b), frame, v.title)) : undefined;
  } catch (e) {
    return fail((e as Error).message);
  }
  const S = (p: Pt) => toSheet(v, scale, p);
  const prims: Prim[] = [];
  if (dim.type === "diameter" || dim.type === "radius") {
    const g = resolve(dim.a);
    if (g.kind !== "axis" || g.radius === undefined) return fail(`${g.name} isn't a hole or a round face (Ø and R need a cylinder)`);
    const r = g.radius;
    const value = dim.type === "diameter" ? 2 * r : r;
    // A tolerance is on the diameter: a radius dimension doesn't carry it.
    const T = dim.type === "diameter" ? tol(value) : { text: "", limits: undefined, answer: {} };
    const text = dim.type === "diameter" ? `Ø${fmtDim(value)}${T.text}` : `R${fmtDim(r)}`;
    if (A.kind === "point") {
      const ang = ((dim.offset ?? 45) * Math.PI) / 180;
      const u: Pt = [Math.cos(ang), Math.sin(ang)];
      const c = S(A.p);
      const rim: Pt = [c[0] + u[0] * r * scale, c[1] + u[1] * r * scale];
      const out: Pt = [rim[0] + u[0] * 8, rim[1] + u[1] * 8];
      const shelf: Pt = [out[0] + (u[0] >= 0 ? 1 : -1) * (Math.max(text.length * TEXT, (T.limits?.length ?? 0) * LIMITS) * 0.6 + 2), out[1]];
      if (dim.type === "diameter") {
        const far: Pt = [c[0] - u[0] * r * scale, c[1] - u[1] * r * scale];
        prims.push({ t: "line", a: far, b: out, pen: "thin" }, dimArrow(rim, c), dimArrow(far, c));
      } else prims.push({ t: "line", a: c, b: out, pen: "thin" }, dimArrow(rim, c));
      prims.push({ t: "line", a: out, b: shelf, pen: "thin" }, { t: "text", at: [(out[0] + shelf[0]) / 2, out[1] + 1], text, size: TEXT, anchor: "middle" });
      if (T.limits) prims.push({ t: "text", at: [(out[0] + shelf[0]) / 2, out[1] - LIMITS - 0.8], text: T.limits, size: LIMITS, anchor: "middle" });
    } else {
      // Seen across: Ø between its two outlines, perpendicular to the axis, outside the view.
      const n = perp(A.d);
      const p1: Pt = [A.p[0] + n[0] * r, A.p[1] + n[1] * r], p2: Pt = [A.p[0] - n[0] * r, A.p[1] - n[1] * r];
      prims.push(...linear(S(p1), S(p2), A.d, n, v, text, stack, dim.offset, T.limits));
    }
    return { prims, answer: { id: dim.id, view: dim.view, type: dim.type, value, text, state: "ok", ...by, ...T.answer } };
  }
  if (!B) return fail("a linear dimension needs two things (b)");
  let u: Pt, p1: Pt, p2: Pt;
  if (A.kind === "line" && B.kind === "line") {
    if (Math.abs(d2(A.d, perp(B.d))) > 1e-6) return fail(`${A.name} and ${B.name} aren't parallel in this view (angles come later)`);
    u = perp(A.d);
    // Each extension line starts at its own face's centre, so both touch the part.
    p1 = A.p;
    p2 = B.p;
  } else if (A.kind === "line" || B.kind === "line") {
    const L = (A.kind === "line" ? A : B) as Extract<Seen, { kind: "line" }>;
    u = perp(L.d);
    p1 = A.p;
    p2 = B.p;
  } else {
    const dd = s2(B.p, A.p);
    const o = dim.orient ?? (Math.abs(dd[0]) < 1e-6 ? "vertical" : Math.abs(dd[1]) < 1e-6 ? "horizontal" : "aligned");
    u = o === "horizontal" ? [1, 0] : o === "vertical" ? [0, 1] : n2(dd);
    p1 = A.p;
    p2 = B.p;
  }
  const value = Math.abs(d2(s2(p2, p1), u));
  if (value < 1e-6) return fail(`${A.name} and ${B.name} are at the same place in this view`);
  const T = tol(value);
  const text = `${fmtDim(value)}${T.text}`;
  prims.push(...linear(S(p1), S(p2), perp(u), u, v, text, stack, dim.offset, T.limits));
  return { prims, answer: { id: dim.id, view: dim.view, type: "linear", value, text, state: "ok", ...by, ...T.answer } };
}

/**
 * A linear dimension on the sheet: extension lines from p1 and p2 along n to a dimension line along u, outside
 * the view's box by `offset` (default 8 mm, then 7 more per dimension already on that side), arrows, the value.
 */
function linear(p1: Pt, p2: Pt, nIn: Pt, u: Pt, v: PlacedView, text: string, stack: number, offset?: number, limits?: string): Prim[] {
  // Out of the view: n points away from the view's centre.
  const mid: Pt = [(p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2];
  let n = n2(nIn);
  if (d2(s2(mid, v.at), n) < 0) n = [-n[0], -n[1]];
  const corners: Pt[] = [v.box[0], [v.box[1][0], v.box[0][1]], v.box[1], [v.box[0][0], v.box[1][1]]];
  const edge = Math.max(...corners.map((c) => d2(c, n)));
  const s = edge + (offset ?? 8 + 7 * (stack + (limits ? ROOM : 0)));
  const d1: Pt = [p1[0] + n[0] * (s - d2(p1, n)), p1[1] + n[1] * (s - d2(p1, n))];
  const dd2: Pt = [p2[0] + n[0] * (s - d2(p2, n)), p2[1] + n[1] * (s - d2(p2, n))];
  const ext = (p: Pt, d: Pt): Prim => ({ t: "line", a: [p[0] + n[0] * 1, p[1] + n[1] * 1], b: [d[0] + n[0] * 2, d[1] + n[1] * 2], pen: "thin" });
  const at: Pt = [(d1[0] + dd2[0]) / 2 + n[0] * 1.2, (d1[1] + dd2[1]) / 2 + n[1] * 1.2];
  const ang = textAngle(u);
  // The limits under the number: across the dimension line from it, or under both when the number itself reads below the line.
  const a = (ang * Math.PI) / 180, up: Pt = [-Math.sin(a), Math.cos(a)], m: Pt = d2(n, up) > 0 ? [(d1[0] + dd2[0]) / 2, (d1[1] + dd2[1]) / 2] : at;
  const under: Prim[] = limits ? [{ t: "text", at: [m[0] - up[0] * (LIMITS + 0.8), m[1] - up[1] * (LIMITS + 0.8)], text: limits, size: LIMITS, anchor: "middle", angle: ang }] : [];
  return [ext(p1, d1), ext(p2, dd2), { t: "line", a: d1, b: dd2, pen: "thin" }, dimArrow(d1, dd2), dimArrow(dd2, d1), { t: "text", at, text, size: TEXT, anchor: "middle", angle: ang }, ...under];
}

const LETTER = 5; // the letters of sections and details on their parent view, mm (not 3.5: the app takes 3.5 for a dimension)

/** The view lines as sheet primitives and click targets; its cut faces hatched. */
function viewPrims(v: PlacedView, scale: number, hv: HlrView | undefined, prims: Prim[], lines: SheetLine[], low: boolean, lost?: string) {
  const at = (p: Pt) => toSheet(v, scale, p);
  const k = v.scale ?? scale;
  (hv?.lines ?? []).forEach((l: HlrLine, index) => {
    if (!l.visible && !v.hidden) return;
    const pts = l.pts.map(at);
    const pen: Pen = !l.visible ? "hidden" : l.kind === "smooth" || l.broken ? "thin" : "visible";
    lines.push({ view: v.id, index, pts, visible: l.visible, pen, ...(l.broken ? { broken: l.broken } : {}), ...(l.circle ? { circle: { c: at(l.circle.c), r: l.circle.r * k } } : {}) });
  });
  if (hv?.faces) for (const [a, b] of hatchLines(hv.faces, k, v.clip)) prims.push({ t: "line", a: at(a), b: at(b), pen: "hatch" });
  if (v.clip) prims.push({ t: "circle", c: at(v.clip.c), r: v.clip.r * k, pen: "thin" });
  // Under a section's line end the title goes lower, clear of the arrow and the letter.
  const y = v.box[0][1] - (low ? 20 : 7);
  const standard = isStandardView(v.kind);
  prims.push({ t: "text", at: [v.at[0], y], text: `${v.title.toUpperCase()}${lost && !standard ? " (LOST)" : ""}`, size: standard ? 2.5 : 3, anchor: "middle", view: v.id });
  if (Math.abs(k - scale) > 1e-9) prims.push({ t: "text", at: [v.at[0], y - 4], text: `SCALE ${scaleWords(k)}`, size: 2.5, anchor: "middle" });
}

/** Does the segment a → b come within `m` of the box round `c` (half sizes w, h)? */
function nearBox(a: Pt, b: Pt, c: Pt, w: number, h: number, m: number): boolean {
  let t0 = 0, t1 = 1;
  for (const [p, q, lo, hi] of [[a[0], b[0], c[0] - w - m, c[0] + w + m], [a[1], b[1], c[1] - h - m, c[1] + h + m]] as const) {
    if (Math.abs(q - p) < 1e-12) { if (p < lo || p > hi) return false; continue; }
    const x = (lo - p) / (q - p), y = (hi - p) / (q - p);
    t0 = Math.max(t0, Math.min(x, y));
    t1 = Math.min(t1, Math.max(x, y));
  }
  return t0 <= t1;
}

/** A detail's letter: at the end of a short line from its circle, up and right if that is clear of the view's lines and marks, else the first way round (then further out) that is. */
function letterPlace(c: Pt, R: number, letter: string, lines: readonly SheetLine[], prims: readonly Prim[]): { rim: Pt; out: Pt; mid: Pt } {
  const w = textWidth(letter, LETTER) / 2, h = LETTER / 2, CLEAR = 1.5; // mm on the sheet, more than half the width a line takes a click in
  const segs: [Pt, Pt][] = [
    ...lines.flatMap((l) => l.pts.slice(1).map((p, i) => [l.pts[i]!, p] as [Pt, Pt])),
    ...prims.flatMap((p) => (p.t === "line" && p.pen !== "hatch" ? [[p.a, p.b] as [Pt, Pt]] : p.t === "text" ? [[[p.at[0] - (p.anchor === "middle" ? textWidth(p.text, p.size) / 2 : 0), p.at[1] + p.size / 2], [p.at[0] + textWidth(p.text, p.size) / (p.anchor === "middle" ? 2 : 1), p.at[1] + p.size / 2]] as [Pt, Pt]] : [])),
  ];
  const place = (deg: number, L: number) => {
    const n: Pt = [Math.cos((deg * Math.PI) / 180), Math.sin((deg * Math.PI) / 180)];
    const far = L + w * Math.abs(n[0]) + h * Math.abs(n[1]) + 0.8;
    const on = (k: number): Pt => [c[0] + n[0] * (R + k), c[1] + n[1] * (R + k)];
    return { rim: on(0), out: on(L), mid: on(far) };
  };
  for (const L of [4, 8, 14, 20]) for (const deg of [45, 135, -45, -135, 60, 30, 120, 150, -60, -30, -120, -150]) {
    const p = place(deg, L);
    if (!segs.some(([a, b]) => nearBox(a, b, p.mid, w, h, CLEAR))) return p;
  }
  return place(45, 4);
}

/** What a section or a detail leaves on its parent view: the cut's line with its arrows, the circle; its letter on both. */
function markOnParent(r: ResolvedView, letter: string, parent: PlacedView, scale: number, prims: Prim[], lines: readonly SheetLine[]): void {
  const at = (p: Pt) => toSheet(parent, scale, p);
  if (r.circle) {
    const c = at(r.circle.c), R = r.circle.r * (parent.scale ?? scale);
    prims.push({ t: "circle", c, r: R, pen: "thin" });
    const { out, mid, rim } = letterPlace(c, R, letter, lines.filter((l) => l.view === parent.id), prims);
    prims.push({ t: "line", a: rim, b: out, pen: "thin" }, { t: "text", at: [mid[0], mid[1] - LETTER * 0.36], text: letter, size: LETTER, anchor: "middle", view: r.id });
    return;
  }
  if (!r.line) return;
  const { u, eye } = r.line, p = at(r.line.p);
  // How far the line runs each way to pass the view's box, then out to its thick ends.
  const ts = [parent.box[0], parent.box[1], [parent.box[0][0], parent.box[1][1]] as Pt, [parent.box[1][0], parent.box[0][1]] as Pt].map((c) => d2(s2(c, p), u));
  const ends: [number, number][] = [[Math.min(...ts), -1], [Math.max(...ts), 1]];
  const on = (t: number): Pt => [p[0] + u[0] * t, p[1] + u[1] * t];
  prims.push({ t: "line", a: on(ends[0]![0] - 3), b: on(ends[1]![0] + 3), pen: "chain" });
  for (const [t, s] of ends) {
    const tail = on(t + s * 8);
    // The arrow points the way the section is looked at.
    const tip: Pt = [tail[0] - eye[0] * 7, tail[1] - eye[1] * 7];
    prims.push({ t: "line", a: on(t + s * 3), b: tail, pen: "cut" }, { t: "line", a: tail, b: tip, pen: "thin" }, dimArrow(tip, tail));
    const l: Pt = [tail[0] + eye[0] * 4, tail[1] + eye[1] * 4];
    prims.push({ t: "text", at: [l[0], l[1] - LETTER * 0.36], text: letter, size: LETTER, anchor: "middle", view: r.id });
  }
}

/** The frame and the title block (bottom right, ISO 7200's fields, simplified). */
export function sheetFrame(d: DrawingNode, sheet: [number, number], scale: number, prims: Prim[], general?: string) {
  const [W, H] = sheet;
  prims.push({ t: "path", pts: [[BORDER, BORDER], [W - BORDER, BORDER], [W - BORDER, H - BORDER], [BORDER, H - BORDER]], pen: "frame", closed: true });
  const x0 = W - BORDER - TITLE_W, y0 = BORDER, x1 = W - BORDER, y1 = BORDER + TITLE_H;
  prims.push({ t: "path", pts: [[x0, y0], [x1, y0], [x1, y1], [x0, y1]], pen: "frame", closed: true });
  const row = TITLE_H / 3;
  for (let i = 1; i < 3; i++) prims.push({ t: "line", a: [x0, y0 + row * i], b: [x1, y0 + row * i], pen: "thin" });
  const cx = [x0 + 60, x0 + 120];
  for (const x of cx) prims.push({ t: "line", a: [x, y0], b: [x, y0 + row * 2], pen: "thin" });
  const tb = d.titleBlock;
  const cell = (x: number, y: number, label: string, value: string, big = false) => {
    prims.push({ t: "text", at: [x + 1.5, y + row - 3], text: label, size: 1.8 });
    if (value) prims.push({ t: "text", at: [x + 1.5, y + 2.2], text: value, size: big ? 5 : 3, ...(big ? { bold: true } : {}) });
  };
  cell(x0, y0 + row * 2, "Title", tb.title, true);
  cell(x0, y0 + row, "Drawing number", tb.number ?? "");
  cell(cx[0]!, y0 + row, "Material", tb.material ?? "");
  cell(cx[1]!, y0 + row, "Revision", tb.revision ?? "");
  cell(x0, y0, "Drawn by", tb.drawnBy ?? "");
  cell(cx[0]!, y0, "Date", tb.date ?? "");
  cell(cx[1]!, y0, "Scale / sheet / projection", `${scaleWords(scale)}  ${d.sheet}  ${d.of === "harness" ? "flattened" : d.projection === "third" ? "3rd angle" : "1st angle"}`);
  prims.push({ t: "text", at: [x1 - 1.5, y0 + row * 3 - 3], text: tb.company ?? "牛郎 Niulang", size: 1.8, anchor: "end" });
  // Units note.
  prims.push({ t: "text", at: [BORDER + 3, BORDER + 3], text: `Dimensions in mm${general ? `. Unless noted: ${general}` : ""}`, size: 2.5 });
  notesBlock(d.notes, sheet, prims);
}

const NOTE = 3; // note lettering height, mm (ISO 3098's 3.5 is for dimensions; notes a step down)

/**
 * A text's width on the sheet, FITTED: CJK characters a full em, others 0.55 em (Helvetica's average, as the PDF
 * writer centres by). For wrapping notes; the PDF and SVG draw the real glyphs.
 */
export function textWidth(text: string, size: number): number {
  let w = 0;
  for (const ch of text) w += (ch.codePointAt(0)! >= 0x2e80 ? 1 : 0.55) * size;
  return w;
}

/** Break a note into lines of at most `width` mm: at spaces, or between any two CJK characters. */
export function wrapText(text: string, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  // Tokens: a word with its trailing space, or one CJK character.
  for (const tok of text.match(/[\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]|[^\s\u2e80-\u9fff\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]+\s*|\s+/g) ?? []) {
    if (line && textWidth((line + tok).trimEnd(), size) > width) {
      out.push(line.trimEnd());
      line = tok.trimStart();
    } else line += tok;
  }
  if (line.trim()) out.push(line.trimEnd());
  return out;
}

/**
 * The notes block (D0201): "NOTES" and the numbered notes, bottom left beside the title block, below the views'
 * area, as ISO 7200 / ASME Y14.100 drawings carry general notes near the title block. Lines wrap at the block's
 * width; notes that don't fit in the band are said in `notesFit` (drawingWords), not drawn over the frame.
 */
function notesBlock(notes: DrawingNote[], sheet: [number, number], prims: Prim[]): boolean {
  if (!notes.length) return true;
  const x0 = BORDER + 3, width = sheet[0] - 2 * BORDER - TITLE_W - 8;
  const top = BORDER + TITLE_H + 2, bottom = BORDER + 8;
  const step = NOTE * 1.45;
  let y = top - 2.5;
  prims.push({ t: "text", at: [x0, y], text: "NOTES", size: 2.5, bold: true });
  y -= step;
  for (const [i, n] of notes.entries()) {
    const lines = wrapText(n.text, NOTE, width - 6);
    for (const [j, l] of lines.entries()) {
      if (y < bottom) return false;
      if (j === 0) prims.push({ t: "text", at: [x0, y], text: `${i + 1}.`, size: NOTE });
      prims.push({ t: "text", at: [x0 + 5, y], text: l, size: NOTE });
      y -= step;
    }
  }
  return true;
}

/** Do the drawing's notes fit in the notes block? */
export function notesFit(d: Pick<DrawingNode, "notes" | "sheet">): boolean {
  return notesBlock(d.notes, [...SHEETS[d.sheet]] as [number, number], []);
}

/**
 * The whole sheet (D0176): views placed, their lines, dimensions (each resolved against the part now), the
 * frame and title block. `projections` come from the engine's hlr, by view id; `resolved` is `resolveViews`'
 * answer (worked out here when absent); a detail's lines are made from its parent's here.
 */
export function renderDrawing(d: DrawingNode, projections: Record<string, HlrView>, resolve: (a: DimAnchor) => AnchorGeom, resolved: Record<string, ResolvedView> = resolveViews(d, resolve), part: PartTolerances = {}): RenderedDrawing {
  const proj = withDetails(resolved, projections);
  const boxes = Object.fromEntries(Object.entries(proj).map(([k, v]) => [k, v.box]));
  const L = layout(d, boxes, resolved);
  const prims: Prim[] = [];
  const lines: SheetLine[] = [];
  const marks = Object.values(resolved).filter((r) => (r.line || r.circle) && !r.lost);
  for (const v of L.views) viewPrims(v, L.scale, proj[v.id], prims, lines, marks.some((r) => r.line?.parent === v.id && Math.abs(r.line.u[1]) > 0.3), resolved[v.id]?.lost);
  for (const r of marks) {
    const parent = L.views.find((v) => v.id === (r.line ?? r.circle)!.parent);
    if (parent) markOnParent(r, d.views.find((v) => v.id === r.id)?.letter ?? "", parent, L.scale, prims, lines);
  }
  const cutAreas = Object.fromEntries(Object.entries(projections).filter(([, v]) => v.faces).map(([k, v]) => [k, v.faces!.reduce((s, f) => s + f.area, 0)]));
  const dims: DimAnswer[] = [];
  const perView = new Map<string, number>();
  for (const dim of d.dimensions) {
    const v = L.views.find((x) => x.id === dim.view);
    if (!v) {
      dims.push({ id: dim.id, view: dim.view, type: dim.type, text: `${dim.type} (lost: no view ${dim.view})`, state: "lost", why: `the drawing has no view ${dim.view}` });
      continue;
    }
    const k = perView.get(v.id) ?? 0;
    const r = drawDimension(dim, v, L.scale, resolve, k, part.of?.(dim));
    if (r.answer.state === "ok" && dim.type === "linear") perView.set(v.id, k + 1 + (r.answer.limits ? ROOM : 0));
    prims.push(...r.prims);
    dims.push(r.answer);
  }
  sheetFrame(d, L.sheet, L.scale, prims, part.general);
  return { sheet: L.sheet, scale: L.scale, prims, lines, views: L.views, dims, fits: L.fits, resolved, cutAreas, ...(part.general ? { general: part.general } : {}) };
}

/** What the drawing commands answer (api.ts `drawing.*`). */
export interface DrawingAnswer {
  drawing: DrawingNode;
  /** The sheet as SVG, ids on (`data-view` / `data-line` on view lines), drawn in `currentColor` on no paper. */
  svg: string;
  sheet: [number, number];
  scale: number;
  /** Each view: its box on the sheet, its scale, and `at` (sheet mm) where the view's 2D point `centre` (model mm) sits; a lost one says why. */
  views: { id: string; kind: DrawingViewKind; title: string; box: [[number, number], [number, number]]; scale: number; at: [number, number]; centre: [number, number]; of?: string; letter?: string; lost?: string }[];
  dims: DimAnswer[];
  /** The part changed since the drawing was last exported (its files are older than the part). */
  partChanged?: boolean;
  /** A harness drawing's route laid flat (v4, Niulang 0235; harness.ts). */
  harness?: import("./harness.ts").HarnessAnswer;
  text: string;
}

/** One view in words: a section says its cut and how much material it goes through, a detail its place and scale. */
function viewWords(d: DrawingNode, r: RenderedDrawing, v: PlacedView): string {
  const spec = d.views.find((x) => x.id === v.id), R = r.resolved?.[v.id];
  const own = v.scale && Math.abs(v.scale - r.scale) > 1e-9 ? ` at ${scaleWords(v.scale)}` : "";
  const area = r.cutAreas?.[v.id];
  const cut = area === undefined ? "" : area > 0 ? `, cutting ${fmtDim(area)} mm² of material` : ", cutting no material";
  const lost = R?.lost ? ` LOST (${R.lost})` : "";
  if (!spec || isStandardView(spec.kind)) return `${v.title.toLowerCase()}${own}${spec?.breakouts?.length ? ` with ${spec.breakouts.map((b) => `broken-out section ${b.id}`).join(" and ")}${cut}` : ""}${lost}`;
  if (spec.kind === "section") return `section ${spec.letter}-${spec.letter} (${spec.id}) of ${spec.of}${R?.about ? ` through ${R.about}` : ""}${own}${lost ? "" : cut}${lost}`;
  return `detail ${spec.letter} (${spec.id}) of ${spec.of}${R?.about ? ` round ${R.about}` : ""}${own}${lost}`;
}

/** The drawing in words, for the agent and the CLI. */
export function drawingWords(d: DrawingNode, r: RenderedDrawing): string {
  const views = r.views.map((v) => viewWords(d, r, v)).join(", ");
  const dims = r.dims.length ? r.dims.map((x) => `${x.id} ${x.state === "ok" ? `${x.text}${x.limits ? ` (${x.limits})` : x.noLimits ? ` (${x.noLimits})` : ""}` : `LOST (${x.why})`} in ${x.view}${x.waiting ? ` (${x.waiting})` : ""}`).join("; ") : "no dimensions yet";
  const notes = d.notes.length ? `; notes: ${d.notes.map((n, i) => `${i + 1}. ${n.text}`).join(" ")}${notesFit(d) ? "" : " (they don't all fit beside the title block: fewer or shorter notes, or a bigger sheet)"}` : "";
  return `${d.title} (${d.id}): ${d.sheet} ${d.projection === "third" ? "third" : "first"}-angle, scale ${scaleWords(r.scale)}${r.fits ? "" : " (the views don't fit at this scale: a bigger sheet or a smaller scale)"}; views ${views}; dimensions: ${dims}${r.general ? `; unless noted: ${r.general}` : ""}${notes}.`;
}

