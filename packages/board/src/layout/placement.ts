/**
 * Placement edits on the layout database (D0236 step 2, D0260): what the placement editor, the agent
 * tools and the session's `layout.edit` method all call. Each op is checked and turned into the
 * primitive commands of commands.ts (D0004), so a whole batch of ops is one undo step: apply the
 * returned `inverse` commands in order to get the database back.
 *
 * General for PCB and IC (Ben, 2026-11-26: "compatible with ic, pcb, and in future chiplets"): move,
 * rotate, mirror, lock, align and distribute work on any instance in any cell. Flip to the other side
 * is PCB only on top (it needs layer pairs: F.Cu ↔ B.Cu), and refuses on an IC technology.
 *
 * KiCad behaviour, read from KiCad 9.0.8's source (D0023), reimplemented, not copied:
 * - Flip: pcbnew/footprint.cpp FOOTPRINT::Flip. With TOP_BOTTOM (pcbnew_settings.cpp: PCBNEW_SETTINGS'
 *   constructor sets m_FlipDirection = TOP_BOTTOM) only y is mirrored about the centre, the layer goes
 *   to its pair (BOARD::FlipLayer), the orientation becomes −θ (then Normalize180), and every child
 *   (pads: pad.cpp PAD::Flip, which also negates the pad's footprint-relative orientation and flips its
 *   layer set; texts; drawings) is mirrored about the new anchor. pcbnew/tools/edit_tool.cpp
 *   EDIT_TOOL::Flip flips one footprint about its own anchor and several about the selection's centre,
 *   each one individually. Layer pairs: common/lset.cpp LSET::FlipStandardLayers (F.x ↔ B.x for
 *   Cu, SilkS, Adhes, Mask, Paste, CrtYd, Fab; inner copper In_k ↔ In_(N+1−k) when there are ≥ 4
 *   copper layers; anything else unchanged).
 *   Bottom-side parts are their own cells here (layout-database-limits.md), so a flip makes (or reuses)
 *   the mirrored cell "<cell>~flip" with the layers swapped, and flipping back finds the original.
 * - Rotate: pcbnew/footprint.cpp FOOTPRINT::Rotate: the anchor turns about the rotation centre and
 *   the orientation grows by the same angle; one footprint turns about its anchor, several about the
 *   selection's centre (edit_tool.cpp EDIT_TOOL::Rotate via updateModificationPoint). Angles are
 *   counter-clockwise as seen from the top with y down (geometry.ts rotateExact, trigo.cpp RotatePoint).
 * - Align / distribute: FITTED from using KiCad's Align/Distribute (pcbnew/tools/placement_tool.cpp
 *   not read yet): align moves each item so its bounding box's edge or centre meets the outermost one;
 *   distribute keeps the first and last and makes the gaps between bounding boxes equal.
 *
 * Portable (D0019).
 */
import { z } from "zod";
import { applyLayoutCommand, type LayoutCommand, type LayoutProvenance } from "./commands.ts";
import { followCommands, followingTracks, followSummary } from "./drag.ts";
import { resolveRules, type RuleSet } from "./rules.ts";
import { syncTeardrops } from "./teardrops.ts";
import { reviewReading } from "./board-reading.ts";
import { instanceXform, kiround, rotateExact } from "./geometry.ts";
import { blockCannotFlip, blockOf, expandBlocks } from "./blocks.ts";
import { flippedFootprint, flipPlaced } from "./flip.ts";
import { tentingWords, viasToCover } from "./via-mask.ts";
import { type Cell, type CellPad, type Geom, Instance, type Layout, LayoutShape, LayoutVia, LayoutZone, NmPoint, topCell } from "./model.ts";

/**
 * Where the sender had each part when it picked them up (Zhinü D0524): what someone else moved meanwhile goes back there
 * first, so the drop lands where the sender put it and the later of two moves wins, instead of both offsets adding up.
 */
const PickedUp = z.record(z.string(), NmPoint).optional();

/** One placement edit. Lengths in nm (the database's unit), angles in degrees counter-clockwise. `cell` defaults to the top cell. */
export const PlaceOp = z.discriminatedUnion("op", [
  /** Move by an offset (the parts alone: tracks stay; KiCad's Move). */
  z.object({ op: z.literal("move"), names: z.array(z.string()).min(1), by: NmPoint, from: PickedUp, cell: z.string().optional() }),
  /** PCB: drag by an offset with the tracks on their pads following (KiCad's Drag, drag.ts; batch 36 q1). Elsewhere as `move`. */
  z.object({ op: z.literal("drag"), names: z.array(z.string()).min(1), by: NmPoint, from: PickedUp, cell: z.string().optional() }),
  /** Put one instance's anchor at a point; `rotation` too if given. */
  z.object({ op: z.literal("move_to"), name: z.string(), at: NmPoint, rotation: z.number().optional(), cell: z.string().optional() }),
  /** Turn by an angle: one instance about its anchor, several about their bounding box's centre. */
  z.object({ op: z.literal("rotate"), names: z.array(z.string()).min(1), by: z.number(), cell: z.string().optional() }),
  /** PCB: put on the other side (KiCad's Flip, F). */
  z.object({ op: z.literal("flip"), names: z.array(z.string()).min(1), cell: z.string().optional() }),
  /** Any technology: toggle the instance's reflection (mirror about its x axis, GDS STRANS); on a PCB use flip. */
  z.object({ op: z.literal("mirror"), names: z.array(z.string()).min(1), cell: z.string().optional() }),
  z.object({ op: z.literal("lock"), names: z.array(z.string()).min(1), locked: z.boolean(), cell: z.string().optional() }),
  z.object({ op: z.literal("align"), names: z.array(z.string()).min(2), to: z.enum(["left", "right", "top", "bottom", "centre-x", "centre-y"]), cell: z.string().optional() }),
  z.object({ op: z.literal("distribute"), names: z.array(z.string()).min(3), axis: z.enum(["x", "y"]), cell: z.string().optional() }),
  /**
   * PCB: one of a footprint's texts (reference, value, …; `index` in `pcb.labels`) on its own (D0326): moved by
   * `by` or to `at`, turned to `rotation` (absolute, degrees), resized to `size`. It stays where it is relative
   * to its footprint afterwards (the footprint's moves carry it).
   */
  z.object({ op: z.literal("move_label"), name: z.string(), index: z.number().int().min(0).optional(), which: z.enum(["reference", "value"]).optional(), by: NmPoint.optional(), at: NmPoint.optional(), rotation: z.number().optional(), size: z.number().positive().optional(), cell: z.string().optional() }),
  /**
   * PCB: put the parts' reference (and value) texts where they read, KiCad-style (D0326): the reference above
   * the part's courtyard, else below, left or right, the first spot clear of pads and other texts; the value
   * below on its own layer. `only: "misplaced"` touches only texts that are far from their part, over pads or
   * over other texts (what a placement leaves wrong); default all of the named parts' texts. `only: "unclear"`
   * (D0596) puts the references a person would misread (board-reading.ts) at the free places the check offers.
   */
  z.object({ op: z.literal("place_labels"), names: z.array(z.string()).min(1), only: z.enum(["all", "misplaced", "unclear"]).optional(), cell: z.string().optional() }),
  /** A general shape on a layer (Box, Polygon, Path, Circle, Text): PCB and IC alike. */
  z.object({ op: z.literal("add_shape"), shape: LayoutShape, cell: z.string().optional() }),
  z.object({ op: z.literal("remove_shape"), id: z.string(), cell: z.string().optional() }),
  z.object({ op: z.literal("move_shape"), ids: z.array(z.string()).min(1), by: NmPoint, cell: z.string().optional() }),
  z.object({ op: z.literal("add_via"), via: LayoutVia, cell: z.string().optional() }),
  z.object({ op: z.literal("remove_via"), index: z.number().int().min(0), cell: z.string().optional() }),
  /**
   * PCB: solder mask over vias that are there, on the sides in `tented` (D0597): those of `nets`, or all. They are found when
   * it is applied, so a proposal kept later brings back none that went meanwhile. Locked ones stay (unless `force`).
   */
  z.object({ op: z.literal("cover_vias"), tented: z.array(z.enum(["top", "bottom"])), nets: z.array(z.string()).min(1).optional(), cell: z.string().optional() }),
  /** Any primitive command (commands.ts), for what the ops above don't cover. */
  /** Zones (D0287): a pour is a polygon with fill rules on a layer; `set_zone` changes settings (fields given replace, `null` clears one). */
  z.object({ op: z.literal("add_zone"), zone: LayoutZone, cell: z.string().optional() }),
  z.object({ op: z.literal("set_zone"), index: z.number().int().min(0), settings: z.record(z.string(), z.unknown()), cell: z.string().optional() }),
  z.object({ op: z.literal("remove_zone"), index: z.number().int().min(0), cell: z.string().optional() }),
  z.object({ op: z.literal("command"), command: z.custom<LayoutCommand>((v) => typeof v === "object" && v !== null && "op" in v) }),
]);
export type PlaceOp = z.infer<typeof PlaceOp>;

export interface PlaceResult {
  db: Layout;
  /** The primitive commands done, in order. */
  commands: LayoutCommand[];
  /** Apply these in order to undo the whole batch. */
  inverse: LayoutCommand[];
  /** One line per op, in words and mm (what an agent reads back). */
  text: string[];
  /** Ids of shapes added. */
  shapeIds: string[];
}

const mm = (nm: number) => `${+(nm / 1e6).toFixed(4)}`;
const at = (p: NmPoint) => `(${mm(p.x)}, ${mm(p.y)}) mm`;
/** Degrees into KiCad's Normalize180 range (−180, 180]. */
export const normalize180 = (d: number): number => {
  let a = d % 360;
  if (a <= -180) a += 360;
  if (a > 180) a -= 360;
  return Math.round(a * 1e6) / 1e6 + 0;
};

// ---- Bounding boxes and hit testing -------------------------------------------------------------

export interface Box {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}
const grow = (b: Box | undefined, p: { x: number; y: number }, r = 0): Box =>
  b ? { x0: Math.min(b.x0, p.x - r), y0: Math.min(b.y0, p.y - r), x1: Math.max(b.x1, p.x + r), y1: Math.max(b.y1, p.y + r) } : { x0: p.x - r, y0: p.y - r, x1: p.x + r, y1: p.y + r };

/** A geometry's bounding box (with half its stroke width). */
export function geomBox(g: Geom): Box | undefined {
  let b: Box | undefined;
  switch (g.type) {
    case "path":
      for (const p of g.points) b = grow(b, p, g.width / 2);
      return b;
    case "arc":
      for (const p of [g.start, g.mid, g.end]) b = grow(b, p, g.width / 2);
      return b;
    case "circle":
      return { x0: g.center.x - g.radius - g.width / 2, y0: g.center.y - g.radius - g.width / 2, x1: g.center.x + g.radius + g.width / 2, y1: g.center.y + g.radius + g.width / 2 };
    case "polygon":
      for (const p of g.points) b = grow(b, p, g.width / 2);
      return b;
    case "text": {
      const w = g.text.length * g.size * 0.6;
      return { x0: g.at.x - w / 2, y0: g.at.y - g.size / 2, x1: g.at.x + w / 2, y1: g.at.y + g.size / 2 };
    }
  }
}

const padBox = (p: CellPad): Box => {
  const r = Math.hypot(p.size.w, p.size.h) / 2;
  const a = (((p.rotation % 180) + 180) % 180);
  // Axis-aligned pads (most) keep their real size; others their circumscribed circle.
  if (a === 0) return { x0: p.at.x - p.size.w / 2, y0: p.at.y - p.size.h / 2, x1: p.at.x + p.size.w / 2, y1: p.at.y + p.size.h / 2 };
  if (a === 90) return { x0: p.at.x - p.size.h / 2, y0: p.at.y - p.size.w / 2, x1: p.at.x + p.size.h / 2, y1: p.at.y + p.size.w / 2 };
  return { x0: p.at.x - r, y0: p.at.y - r, x1: p.at.x + r, y1: p.at.y + r };
};

/**
 * A cell's box in its own frame: its courtyard if it has one (what placement keeps apart), else
 * everything (pads, shapes, sub-cells).
 */
export function cellBox(db: Layout, cell: Cell, opts: { courtyard?: boolean } = {}, depth = 0): Box | undefined {
  if (depth > 64) return undefined;
  const role = (id: string) => db.technology.layers.find((l) => l.id === id)?.role;
  if (opts.courtyard !== false) {
    let cy: Box | undefined;
    for (const s of cell.shapes) if (role(s.layer) === "courtyard") for (const c of corners(geomBox(s.geom))) cy = grow(cy, c);
    if (cy) return cy;
  }
  let b: Box | undefined;
  for (const s of cell.shapes) for (const c of corners(geomBox(s.geom))) b = grow(b, c);
  for (const p of cell.pads ?? []) for (const c of corners(padBox(p))) b = grow(b, c);
  for (const i of cell.instances) for (const c of corners(instanceBox(db, i, opts, depth + 1))) b = grow(b, c);
  // A block's cell (D0541) has vias and pours too; a footprint's box stays as it was.
  if (cell.vias) {
    for (const v of cell.vias) for (const c of corners({ x0: v.at.x - v.diameter / 2, y0: v.at.y - v.diameter / 2, x1: v.at.x + v.diameter / 2, y1: v.at.y + v.diameter / 2 })) b = grow(b, c);
    for (const z of cell.zones ?? []) for (const p of z.outline ?? []) b = grow(b, p);
  }
  return b;
}

const corners = (b: Box | undefined): { x: number; y: number }[] => (b ? [{ x: b.x0, y: b.y0 }, { x: b.x1, y: b.y0 }, { x: b.x1, y: b.y1 }, { x: b.x0, y: b.y1 }] : []);

/** An instance's box in its parent's frame (its cell's box, turned and moved). */
export function instanceBox(db: Layout, inst: Instance, opts: { courtyard?: boolean } = {}, depth = 0): Box | undefined {
  const cell = db.cells.find((c) => c.name === inst.cell);
  const b = cell && cellBox(db, cell, opts, depth);
  if (!b) return { x0: inst.at.x, y0: inst.at.y, x1: inst.at.x, y1: inst.at.y };
  const t = instanceXform(inst);
  let out: Box | undefined;
  for (const c of corners(b)) out = grow(out, t(c));
  // Arrays: the far corner element too.
  if (inst.array) {
    const a = inst.array;
    const far = instanceXform(inst, { x: (a.cols - 1) * a.col.x + (a.rows - 1) * a.row.x, y: (a.cols - 1) * a.col.y + (a.rows - 1) * a.row.y });
    for (const c of corners(b)) out = grow(out, far(c));
  }
  return out;
}

const centre = (b: Box) => ({ x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 });
const unionBox = (bs: (Box | undefined)[]): Box | undefined => bs.reduce<Box | undefined>((acc, b) => (b ? corners(b).reduce<Box | undefined>((x, c) => grow(x, c), acc) : acc), undefined);

/** The instances under a point (top cell), smallest box first: what a click picks. `pickable` filters by layer (the 👆 Select column). */
export function instancesAt(db: Layout, p: NmPoint, opts: { cell?: string; tolerance?: number; pickable?: (inst: Instance) => boolean } = {}): string[] {
  const cell = opts.cell ? db.cells.find((c) => c.name === opts.cell) : topCell(db);
  if (!cell) return [];
  const tol = opts.tolerance ?? 0;
  return cell.instances
    .filter((i) => !opts.pickable || opts.pickable(i))
    .map((i) => ({ i, b: instanceBox(db, i, { courtyard: false }) }))
    .filter(({ b }) => b && p.x >= b.x0 - tol && p.x <= b.x1 + tol && p.y >= b.y0 - tol && p.y <= b.y1 + tol)
    .sort((a, b) => (a.b!.x1 - a.b!.x0) * (a.b!.y1 - a.b!.y0) - (b.b!.x1 - b.b!.x0) * (b.b!.y1 - b.b!.y0))
    .map(({ i }) => i.name);
}

/** Instances whose box lies inside a rectangle (box select: KiCad's left-to-right window select). */
export function instancesIn(db: Layout, r: Box, opts: { cell?: string; pickable?: (inst: Instance) => boolean } = {}): string[] {
  const cell = opts.cell ? db.cells.find((c) => c.name === opts.cell) : topCell(db);
  if (!cell) return [];
  return cell.instances.filter((i) => (!opts.pickable || opts.pickable(i)) && (() => {
    const b = instanceBox(db, i, { courtyard: false });
    return !!b && b.x0 >= r.x0 && b.x1 <= r.x1 && b.y0 >= r.y0 && b.y1 <= r.y1;
  })()).map((i) => i.name);
}

/** Shapes (with ids) under a point on the given layers, nearest stroke first. */
export function shapesAt(db: Layout, p: NmPoint, opts: { cell?: string; tolerance?: number; layers?: (id: string) => boolean } = {}): string[] {
  const cell = opts.cell ? db.cells.find((c) => c.name === opts.cell) : topCell(db);
  if (!cell) return [];
  const tol = opts.tolerance ?? 0;
  return cell.shapes
    .filter((s) => s.id && (!opts.layers || opts.layers(s.layer)))
    .flatMap((s) => {
      const d = distanceToGeom(s.geom, p);
      return d <= tol ? [{ id: s.id!, d }] : [];
    })
    .sort((a, b) => a.d - b.d)
    .map((x) => x.id);
}

const segDist = (p: NmPoint, a: NmPoint, b: NmPoint) => {
  const dx = b.x - a.x, dy = b.y - a.y, l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l)) : 0;
  return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
};
const inPolygon = (p: NmPoint, pts: NmPoint[]) => {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const a = pts[i]!, b = pts[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};

/** Distance from a point to a shape (0 inside a filled one). */
export function distanceToGeom(g: Geom, p: NmPoint): number {
  switch (g.type) {
    case "path":
      return Math.max(0, Math.min(...g.points.slice(1).map((b, i) => segDist(p, g.points[i]!, b))) - g.width / 2);
    case "arc":
      return Math.max(0, Math.min(segDist(p, g.start, g.mid), segDist(p, g.mid, g.end)) - g.width / 2);
    case "circle": {
      const d = Math.hypot(p.x - g.center.x, p.y - g.center.y);
      return g.filled && d <= g.radius ? 0 : Math.max(0, Math.abs(d - g.radius) - g.width / 2);
    }
    case "polygon": {
      if (g.filled && inPolygon(p, g.points)) return 0;
      const ring = [...g.points, g.points[0]!];
      return Math.max(0, Math.min(...ring.slice(1).map((b, i) => segDist(p, ring[i]!, b))) - g.width / 2);
    }
    case "text": {
      const b = geomBox(g)!;
      return p.x >= b.x0 && p.x <= b.x1 && p.y >= b.y0 && p.y <= b.y1 ? 0 : Math.min(Math.abs(p.x - centre(b).x), Math.abs(p.y - centre(b).y));
    }
  }
}

// ---- Footprint texts (D0326) ----------------------------------------------------------------------

type TextGeom = Extract<Geom, { type: "text" }>;

/**
 * A text's outline: the box its glyphs fill, turned and justified (KiCad's text box: EDA_TEXT::GetTextBox,
 * centred unless justified). FITTED metrics, as pour.ts's text outline: a character `width` (else the size)
 * wide, a line about 1.7 × size apart, the stroke's thickness on each side. Corners in board nm.
 */
export function textCorners(g: TextGeom): NmPoint[] {
  const lines = g.text.split("\n");
  const cw = (g.width ?? g.size) * 0.8, th = g.thickness ?? Math.round(g.size / 8);
  const w = Math.max(...lines.map((l) => l.length)) * cw + 2 * th, h = (lines.length - 1) * g.size * 1.7 + g.size + 2 * th;
  let jx = g.justify?.includes("left") ? 0 : g.justify?.includes("right") ? -w : -w / 2;
  if (g.mirrored) jx = -w - jx;
  const jy = g.justify?.includes("top") ? 0 : g.justify?.includes("bottom") ? -h : -h / 2;
  const a = (-(g.rotation ?? 0) * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return [[jx, jy], [jx + w, jy], [jx + w, jy + h], [jx, jy + h]].map(([x, y]) => ({ x: Math.round(g.at.x + x! * ca - y! * sa), y: Math.round(g.at.y + x! * sa + y! * ca) }));
}
export function textBox(g: TextGeom): Box {
  let b: Box | undefined;
  for (const c of textCorners(g)) b = grow(b, c);
  return b!;
}

/** Footprint texts under a point (smallest first), as { name, index } of `pcb.labels`; hidden layers left out by `layers`. */
export function labelsAt(db: Layout, p: NmPoint, opts: { tolerance?: number; layers?: (id: string) => boolean } = {}): { name: string; index: number }[] {
  const tol = opts.tolerance ?? 0;
  const out: { name: string; index: number; a: number }[] = [];
  for (const i of topCell(db).instances) {
    (i.pcb?.labels ?? []).forEach((s, index) => {
      if (s.geom.type !== "text" || !s.geom.text.trim() || (opts.layers && !opts.layers(s.layer))) return;
      const b = textBox(s.geom);
      if (p.x >= b.x0 - tol && p.x <= b.x1 + tol && p.y >= b.y0 - tol && p.y <= b.y1 + tol) out.push({ name: i.name, index, a: (b.x1 - b.x0) * (b.y1 - b.y0) });
    });
  }
  return out.sort((a, b) => a.a - b.a).map(({ name, index }) => ({ name, index }));
}

const overlaps = (a: Box, b: Box, gap = 0) => a.x0 < b.x1 + gap && b.x0 < a.x1 + gap && a.y0 < b.y1 + gap && b.y0 < a.y1 + gap;
/** Gap between a text and what it must clear (FITTED: JLC's pad-to-silkscreen 0.15 mm, rounded up). */
const TEXT_GAP = 200_000;
/** A text farther than this from its part's box was left behind (an earlier move that didn't carry it). FITTED: library texts sit within about 2 mm. */
const STRAY = 5_000_000;

/** Which of an instance's texts is its reference, which its value (by text or template). */
function labelRoles(i: Instance): { ref?: number; value?: number } {
  const labels = i.pcb?.labels ?? [];
  const find = (want: (g: TextGeom) => boolean) => {
    const k = labels.findIndex((s) => s.geom.type === "text" && want(s.geom));
    return k >= 0 ? k : undefined;
  };
  const ref = find((g) => g.template === "${REFERENCE}" || g.text === i.name);
  const value = find((g) => g.template === "${VALUE}" || (!!i.pcb?.value && g.text === i.pcb.value));
  return { ...(ref !== undefined ? { ref } : {}), ...(value !== undefined && value !== ref ? { value } : {}) };
}

/** The pads' boxes (board nm) of every footprint, and every visible footprint text's box, except those `skip` names. */
function obstacles(db: Layout, skip: (name: string, index: number) => boolean): { pads: Box[]; texts: Box[] } {
  const pads: Box[] = [], texts: Box[] = [];
  db = expandBlocks(db);
  for (const i of topCell(db).instances) {
    const cell = db.cells.find((c) => c.name === i.cell);
    const t = instanceXform(i);
    for (const p of cell?.pads ?? []) {
      let b: Box | undefined;
      for (const c of corners(padBox(p))) b = grow(b, t(c));
      pads.push(b!);
    }
    (i.pcb?.labels ?? []).forEach((s, k) => {
      if (s.geom.type === "text" && s.geom.text.trim() && !skip(i.name, k)) texts.push(textBox(s.geom));
    });
  }
  return { pads, texts };
}

/** Texts that are misplaced: far from their part, over a pad, or over another text (what place_labels "misplaced" fixes). */
export function misplacedLabels(db: Layout, names?: string[]): { name: string; index: number; why: string }[] {
  const out: { name: string; index: number; why: string }[] = [];
  const { pads, texts } = obstacles(db, () => false);
  for (const i of topCell(db).instances) {
    if (names && !names.includes(i.name)) continue;
    const box = instanceBox(db, i);
    const roles = labelRoles(i);
    for (const k of [roles.ref, roles.value]) {
      if (k === undefined) continue;
      const g = i.pcb!.labels[k]!.geom as TextGeom;
      const b = textBox(g);
      const far = box && Math.max(box.x0 - b.x1, b.x0 - box.x1, box.y0 - b.y1, b.y0 - box.y1) > STRAY;
      const silk = /SilkS$|silk/i.test(i.pcb!.labels[k]!.layer);
      const onPad = silk && pads.some((p) => overlaps(p, b));
      const onText = texts.filter((t) => overlaps(t, b)).length > 1; // itself, and another
      if (far) out.push({ name: i.name, index: k, why: "far from its part" });
      else if (onPad) out.push({ name: i.name, index: k, why: "over a pad" });
      else if (onText && silk) out.push({ name: i.name, index: k, why: "over another text" });
    }
  }
  return out;
}

// ---- Applying ops -------------------------------------------------------------------------------

/**
 * Apply placement ops in order; throws (nothing changed) if any one doesn't fit: a missing name, a
 * locked instance (unless `force`), a flip on an IC. The result's `inverse` undoes them all.
 */
export function applyPlaceOps(db0: Layout, ops: PlaceOp[], prov: LayoutProvenance, opts: { force?: boolean; /** The design check's rules, for a drag's clearance check and for teardrops made again (default: the layout's own, resolveRules); a function is asked only when they are needed. */ rules?: RuleSet | ((db: Layout) => RuleSet) } = {}): PlaceResult {
  let db = db0, known: RuleSet | undefined;
  const rules = (): RuleSet => (known ??= typeof opts.rules === "function" ? opts.rules(db) : (opts.rules ?? resolveRules(db)));
  const commands: LayoutCommand[] = [], inverse: LayoutCommand[] = [], text: string[] = [], shapeIds: string[] = [];
  // Teardrops and stitching vias come by the hundred: told as one line each (D0551).
  const many = { dropsOn: 0, dropsOff: 0, viasOn: 0, viasOff: 0 };
  const tallied = (c: LayoutCommand): boolean => {
    const cell = "cell" in c && typeof c.cell === "string" ? db.cells.find((x) => x.name === c.cell) : undefined;
    if (c.op === "add_zone" && c.zone.teardrop) return !!++many.dropsOn;
    if (c.op === "remove_zone" && cell?.zones?.[c.index]?.teardrop) return !!++many.dropsOff;
    if (c.op === "add_vias") return (many.viasOn += c.vias.length), true;
    if (c.op === "remove_vias") return (many.viasOff += c.indices.length), true;
    return false;
  };
  const run = (c: LayoutCommand) => {
    const r = applyLayoutCommand(db, c, prov);
    db = r.db;
    commands.push(c);
    inverse.push(r.inverse);
    if (r.shapeId) shapeIds.push(r.shapeId);
  };
  const cellOf = (name?: string): Cell => {
    const c = name ? db.cells.find((x) => x.name === name) : topCell(db);
    if (!c) throw new Error(`No cell "${name}" in the layout`);
    return c;
  };
  const inst = (cell: Cell, name: string, moving = true): Instance => {
    const found = cell.instances.filter((i) => i.name === name);
    if (!found.length) {
      const b = blockOf(db, name);
      if (b) throw new Error(`${name} is inside ${b.name}, the layout of ${b.block!.name}: change it there, then update it here`);
      const near = cell.instances.filter((i) => i.name.toLowerCase() === name.toLowerCase()).map((i) => i.name);
      throw new Error(`No part "${name}" on ${cell.name === db.top ? "the board" : `cell "${cell.name}"`}${near.length ? ` (did you mean ${near.join(", ")}?)` : ""}`);
    }
    const i = found[0]!;
    if (moving && i.locked && !opts.force) throw new Error(`${name} is locked: unlock it first (L, or lock with locked: false)`);
    return i;
  };
  // Top-cell shapes a `move_shape` in this edit moves: a drag leaves them to it, so a track selected with its part
  // moves once, whole, its pad end staying on the pad (q1 review).
  const shapeMoved = new Set(ops.flatMap((o) => {
    const p = PlaceOp.safeParse(o);
    return p.success && p.data.op === "move_shape" && (p.data.cell ?? db.top) === db.top ? p.data.ids : [];
  }));
  const todo = [...ops];
  for (let k = 0; k < todo.length; k++) {
    const op = PlaceOp.parse(todo[k]);
    if ((op.op === "move" || op.op === "drag") && op.from) {
      const { from, ...rest } = op;
      const back = new Map<string, { names: string[]; by: NmPoint }>();
      for (const n of new Set(op.names)) {
        const was = Object.hasOwn(from, n) ? from[n] : undefined;
        if (!was) continue;
        const now = inst(cellOf(op.cell), n).at, by = { x: was.x - now.x, y: was.y - now.y };
        if (!by.x && !by.y) continue;
        const key = `${by.x},${by.y}`;
        (back.get(key) ?? back.set(key, { names: [], by }).get(key)!).names.push(n);
      }
      todo.splice(k--, 1, ...[...back.values()].map((g) => ({ ...rest, ...g })), rest);
      continue;
    }
    if (op.op === "command") {
      const before = db.technology;
      // A zone set whole is the one with its id (a teardrop taken off in between moves the places in the list, D0551).
      const c = op.command;
      const at = c.op === "set_zone" && c.zone.id ? (cellOf(c.cell).zones ?? []).findIndex((x) => x.id === c.zone.id) : -1;
      const quiet = tallied(c);
      run(c.op === "set_zone" && at >= 0 ? { ...c, index: at } : c);
      if (op.command.op === "set_technology") {
        const cu = (t: typeof before) => t.layers.filter((l) => l.role === "conductor").length;
        const added = db.technology.layers.filter((l) => l.role === "conductor" && !before.layers.some((x) => x.id === l.id)).map((l) => l.id);
        const removed = before.layers.filter((l) => l.role === "conductor" && !db.technology.layers.some((x) => x.id === l.id)).map((l) => l.id);
        text.push(`Technology ${before.name} → ${db.technology.name} (${cu(before)} → ${cu(db.technology)} copper layers${added.length ? `; added ${added.join(", ")}, empty` : ""}${removed.length ? `; removed ${removed.join(", ")}` : ""}).`);
      } else if (c.op === "set_shape") {
        const s = cellOf(c.cell).shapes.find((x) => x.id === c.id)!;
        text.push(`Changed ${drawnWord(s)} on ${s.layer} (${c.id}).`);
      } else if (!quiet) text.push(`Did ${op.command.op}.`);
      continue;
    }
    const cell = cellOf(op.cell);
    const cname = cell.name;
    switch (op.op) {
      case "move": {
        op.names = [...new Set(op.names)]; // a part named twice moves once (q1 review)
        for (const n of op.names) {
          const i = inst(cell, n);
          run({ op: "move_instance", cell: cname, name: n, at: { x: i.at.x + op.by.x, y: i.at.y + op.by.y } });
        }
        text.push(`Moved ${op.names.join(", ")} by ${at(op.by).replace(" mm", "")} mm.`);
        break;
      }
      case "drag": {
        op.names = [...new Set(op.names)]; // a part named twice moves once (q1 review)
        const list = op.names.map((n) => inst(cell, n));
        // Tracks are the top cell's: work them out on the pads where they are now, then move the parts.
        // The reshaped pieces are checked for clearance (s5): a breach goes in the history line, the drop goes through.
        const follow = cname === db.top ? followingTracks(db, op.names, op.by, shapeMoved, opts.rules ? rules() : undefined) : [];
        for (const i of list) run({ op: "move_instance", cell: cname, name: i.name, at: { x: i.at.x + op.by.x, y: i.at.y + op.by.y } });
        for (const c of followCommands(cname, follow)) run(c);
        const { bent, whole, gone, clashes } = followSummary(follow);
        const parts = [bent ? `${bent} track${bent === 1 ? "" : "s"} followed` : "", whole ? `${whole} moved with ${list.length === 1 ? "it" : "them"}` : "", gone ? `${gone} removed (nothing left of ${gone === 1 ? "it" : "them"})` : ""].filter(Boolean);
        text.push(`Dragged ${op.names.join(", ")} by ${at(op.by).replace(" mm", "")} mm${parts.length ? `; ${parts.join(", ")}` : ""}.${clashes.length ? ` Too close: ${clashes.slice(0, 3).join("; ")}${clashes.length > 3 ? ` and ${clashes.length - 3} more` : ""}.` : ""}`);
        break;
      }
      case "move_to": {
        inst(cell, op.name);
        run({ op: "move_instance", cell: cname, name: op.name, at: op.at, ...(op.rotation !== undefined ? { rotation: normalize180(op.rotation) } : {}) });
        text.push(`${op.name} at ${at(op.at)}${op.rotation !== undefined ? `, ${normalize180(op.rotation)}°` : ""}.`);
        break;
      }
      case "rotate": {
        const list = op.names.map((n) => inst(cell, n));
        const about = list.length === 1 ? list[0]!.at : centre(unionBox(list.map((i) => instanceBox(db, i)))!);
        for (const i of list) {
          const off = rotateExact({ x: i.at.x - about.x, y: i.at.y - about.y }, op.by);
          run({ op: "move_instance", cell: cname, name: i.name, at: { x: kiround(about.x + off.x), y: kiround(about.y + off.y) }, rotation: normalize180((i.rotation ?? 0) + op.by) });
        }
        text.push(`Turned ${op.names.join(", ")} by ${op.by}°${list.length > 1 ? ` about ${at({ x: kiround(about.x), y: kiround(about.y) })}` : ""}.`);
        break;
      }
      case "flip": {
        if (db.technology.kind !== "pcb") throw new Error(`Flip to the other side is PCB only (${db.technology.name} is an IC process): use mirror on a chip`);
        const list = op.names.map((n) => inst(cell, n));
        const about = list.length === 1 ? list[0]!.at : centre(unionBox(list.map((i) => instanceBox(db, i)))!);
        for (const i of list) {
          // KiCad flips each item about the same centre: the anchor's y mirrors about it.
          const next: Instance = { ...i, at: { x: i.at.x, y: kiround(2 * about.y - i.at.y) }, rotation: normalize180(-(i.rotation ?? 0)) };
          if (i.block) {
            // A cell's layout goes over as one (D0541): `mirror` says it is on the other side; blocks.ts turns what is in it.
            const why = blockCannotFlip(db, i);
            if (why) throw new Error(`${i.name} (the layout of ${i.block.name}) can't go on the other side: ${why}`);
            next.mirror = !i.mirror;
          } else {
            const { cell: target, add } = flippedFootprint(db.technology, db.cells, cellOf(i.cell));
            if (add) run({ op: "add_cell", cell: target });
            next.cell = target.name;
            if (i.pcb) {
              // Texts are in board coordinates: mirrored about the same centre (y → 2·c − y).
              const pcb = flipPlaced(db.technology, i.pcb);
              next.pcb = { ...pcb, labels: pcb.labels.map((s) => ({ ...s, geom: moveGeom(s.geom, (p) => ({ x: p.x, y: kiround(p.y + 2 * about.y) })) })) };
            }
          }
          run({ op: "set_instance", cell: cname, name: i.name, instance: next });
        }
        text.push(`Flipped ${op.names.join(", ")} to the ${list[0]!.pcb?.side === "bottom" || (list[0]!.block && list[0]!.mirror) ? "top" : "bottom"} side.`);
        break;
      }
      case "mirror": {
        for (const n of op.names) {
          const i = inst(cell, n);
          if (i.block) throw new Error(`${n} is the layout of ${i.block.name}: flip it to put it on the other side`);
          run({ op: "move_instance", cell: cname, name: n, at: i.at, mirror: !i.mirror });
        }
        text.push(`Mirrored ${op.names.join(", ")}.`);
        break;
      }
      case "lock": {
        for (const n of op.names) {
          const i = inst(cell, n, false);
          const next: Instance = { ...i };
          if (op.locked) next.locked = true;
          else delete next.locked;
          run({ op: "set_instance", cell: cname, name: n, instance: next });
        }
        text.push(`${op.locked ? "Locked" : "Unlocked"} ${op.names.join(", ")}.`);
        break;
      }
      case "align": {
        const list = op.names.map((n) => ({ i: inst(cell, n), b: instanceBox(db, inst(cell, n))! }));
        const edge = (b: Box) => (op.to === "left" ? b.x0 : op.to === "right" ? b.x1 : op.to === "top" ? b.y0 : op.to === "bottom" ? b.y1 : op.to === "centre-x" ? (b.x0 + b.x1) / 2 : (b.y0 + b.y1) / 2);
        const vals = list.map((x) => edge(x.b));
        const goal = op.to === "left" || op.to === "top" ? Math.min(...vals) : op.to === "right" || op.to === "bottom" ? Math.max(...vals) : vals.reduce((a, b) => a + b, 0) / vals.length;
        const horizontal = op.to === "left" || op.to === "right" || op.to === "centre-x";
        for (const { i, b } of list) {
          const d = kiround(goal - edge(b));
          if (d) run({ op: "move_instance", cell: cname, name: i.name, at: horizontal ? { x: i.at.x + d, y: i.at.y } : { x: i.at.x, y: i.at.y + d } });
        }
        text.push(`Aligned ${op.names.join(", ")} ${op.to.startsWith("centre") ? `on their ${op.to === "centre-x" ? "vertical" : "horizontal"} centre line` : `to the ${op.to}`}.`);
        break;
      }
      case "distribute": {
        const x = op.axis === "x";
        const list = op.names.map((n) => ({ i: inst(cell, n), b: instanceBox(db, inst(cell, n))! })).sort((a, b) => (x ? a.b.x0 - b.b.x0 : a.b.y0 - b.b.y0));
        const size = (b: Box) => (x ? b.x1 - b.x0 : b.y1 - b.y0);
        const first = list[0]!.b, last = list[list.length - 1]!.b;
        const span = (x ? last.x1 - first.x0 : last.y1 - first.y0) - list.reduce((s, v) => s + size(v.b), 0);
        const gap = span / (list.length - 1);
        let pos = x ? first.x1 : first.y1;
        for (const { i, b } of list.slice(1, -1)) {
          pos += gap;
          const d = kiround(pos - (x ? b.x0 : b.y0));
          if (d) run({ op: "move_instance", cell: cname, name: i.name, at: x ? { x: i.at.x + d, y: i.at.y } : { x: i.at.x, y: i.at.y + d } });
          pos += size(b);
        }
        text.push(`Spread ${op.names.join(", ")} evenly along ${op.axis} (${mm(kiround(gap))} mm between).`);
        break;
      }
      case "add_shape": {
        run({ op: "add_shape", cell: cname, shape: op.shape });
        const b = geomBox(op.shape.geom);
        text.push(`Added a ${shapeWord(op.shape.geom)} on ${op.shape.layer} (${shapeIds[shapeIds.length - 1]})${b ? ` at ${at({ x: kiround(b.x0), y: kiround(b.y0) })}–${at({ x: kiround(b.x1), y: kiround(b.y1) })}` : ""}.`);
        break;
      }
      case "remove_shape": {
        const s = cell.shapes.find((x) => x.id === op.id);
        run({ op: "remove_shape", cell: cname, id: op.id });
        text.push(`Removed shape ${op.id}${s ? `: ${drawnWord(s)} on ${s.layer}` : ""}.`);
        break;
      }
      case "move_label": {
        const i = inst(cell, op.name, false);
        const index = op.index ?? (op.which ? labelRoles(i)[op.which === "reference" ? "ref" : "value"] : undefined);
        if (index === undefined) throw new Error(`${op.name} has no ${op.which ?? "such"} text${op.which ? "" : " (give index or which: reference / value)"}`);
        const s0 = i.pcb?.labels[index];
        if (!i.pcb || !s0) throw new Error(`${op.name} has no text ${index} (it has ${i.pcb?.labels.length ?? 0})`);
        if (s0.geom.type !== "text") throw new Error(`${op.name}'s label ${op.index} isn't a text`);
        let g: TextGeom = s0.geom;
        if (op.by) g = { ...g, at: { x: g.at.x + op.by.x, y: g.at.y + op.by.y } };
        if (op.at) g = { ...g, at: op.at };
        if (op.rotation !== undefined) g = { ...g, rotation: normalize180(op.rotation) };
        if (op.size !== undefined) g = { ...g, size: Math.round(op.size), ...(g.width !== undefined ? { width: Math.round(op.size) } : {}), ...(g.thickness !== undefined ? { thickness: Math.max(1, Math.round((g.thickness * op.size) / g.size)) } : {}) };
        const labels = i.pcb.labels.map((s, k) => (k === index ? { ...s, geom: g } : s));
        run({ op: "set_instance", cell: cname, name: i.name, instance: { ...i, pcb: { ...i.pcb, labels } } });
        text.push(`${op.name}'s text "${g.text}" at ${at(g.at)}${op.rotation !== undefined ? `, ${g.rotation}°` : ""}${op.size !== undefined ? `, ${mm(g.size)} mm high` : ""}.`);
        break;
      }
      case "place_labels": {
        if (db.technology.kind !== "pcb") throw new Error("Placing reference texts is PCB only");
        if (op.only === "unclear") {
          for (const n of op.names) inst(cell, n, false);
          const spots = new Map(reviewReading(db).findings.flatMap((f) => (f.fix && op.names.includes(f.fix.part) ? [[f.fix.part, f.fix] as const] : [])));
          for (const [name, { index, to }] of spots) {
            const i = inst(cellOf(cname), name, false), labels = i.pcb!.labels.map((s, k) => (k === index && s.geom.type === "text" ? { ...s, geom: { ...s.geom, at: { x: to.x, y: to.y }, rotation: to.rotation } } : s));
            run({ op: "set_instance", cell: cname, name, instance: { ...i, pcb: { ...i.pcb!, labels } } });
          }
          const left = reviewReading(db).findings.filter((f) => f.fix || f.severity === "warn").filter((f) => op.names.includes(f.parts[0]!));
          text.push(`${spots.size ? `Names moved to where they read: ${[...spots].map(([n, { to }]) => `${n} ${at(to)}${to.rotation ? `, ${to.rotation}\u00b0` : ""}`).join("; ")}.` : "No name to move, or no free place for it."}${left.length ? ` Still unclear: ${left.map((f) => f.text).join("; ")}.` : ""}`);
          break;
        }
        const want = op.only === "misplaced" ? misplacedLabels(db, op.names) : undefined;
        const moved: string[] = [];
        // Each part in turn, so later texts clear the ones just placed.
        for (const n of op.names) {
          // The cell as it is now: earlier parts' texts were just moved (G46: a stale cell let two texts share a spot).
          const now = cellOf(cname);
          const i0 = inst(now, n, false);
          if (!i0.pcb) continue;
          const roles = labelRoles(i0);
          const todo = [roles.ref, roles.value].filter((k): k is number => k !== undefined && (!want || want.some((w) => w.name === n && w.index === k)));
          if (!todo.length) continue;
          const box = instanceBox(db, i0) ?? { x0: i0.at.x, y0: i0.at.y, x1: i0.at.x, y1: i0.at.y };
          const cx = Math.round((box.x0 + box.x1) / 2), cy = Math.round((box.y0 + box.y1) / 2);
          let labels = [...i0.pcb.labels];
          const placed = new Set<number>();
          for (const k of todo) {
            // This part's texts still to be placed don't block (they move next); those placed already do.
            const { pads, texts } = obstacles({ ...db, cells: db.cells.map((c) => (c.name === cname ? { ...c, instances: c.instances.map((x) => (x.name === n ? { ...x, pcb: { ...x.pcb!, labels } } : x)) } : c)) }, (nm, kk) => nm === n && (kk === k || (todo.includes(kk) && !placed.has(kk))));
            const g0 = labels[k]!.geom as TextGeom;
            // Upright and centred (KiCad's library convention: reference above, value below).
            const base: TextGeom = { ...g0, rotation: 0 };
            delete base.justify;
            const h = textBox({ ...base, at: { x: 0, y: 0 } });
            const hh = (h.y1 - h.y0) / 2, hw = (h.x1 - h.x0) / 2;
            const above = { x: cx, y: Math.round(box.y0 - TEXT_GAP - hh) }, below = { x: cx, y: Math.round(box.y1 + TEXT_GAP + hh) };
            const left = { x: Math.round(box.x0 - TEXT_GAP - hw), y: cy }, right = { x: Math.round(box.x1 + TEXT_GAP + hw), y: cy };
            const spots = k === roles.value ? [below, above, right, left] : [above, below, left, right];
            const silk = /SilkS$|silk/i.test(labels[k]!.layer);
            const clear = (p: NmPoint) => {
              const b = textBox({ ...base, at: p });
              return !texts.some((t) => overlaps(t, b, TEXT_GAP / 2)) && (!silk || !pads.some((q) => overlaps(q, b, TEXT_GAP)));
            };
            let spot = spots.find(clear);
            // None clear: step further out above (then below) until one is, up to 5 mm.
            for (let d = TEXT_GAP; !spot && d <= 5_000_000; d += 250_000) spot = [{ x: above.x, y: above.y - d }, { x: below.x, y: below.y + d }].find(clear);
            const g: TextGeom = { ...base, at: spot ?? spots[0]! };
            labels = labels.map((s, kk) => (kk === k ? { ...s, geom: g } : s));
            placed.add(k);
            moved.push(`${n} "${g.text}"`);
          }
          run({ op: "set_instance", cell: cname, name: n, instance: { ...i0, pcb: { ...i0.pcb, labels } } });
        }
        // Said by the same check get_layout_parts uses (misplacedLabels), never "clear" when it isn't (G46, D0409).
        const still = misplacedLabels(db, op.names);
        const stillText = still.length ? ` Still misplaced (no clear spot within 5 mm): ${still.map((w) => `${w.name} "${(cellOf(cname).instances.find((x) => x.name === w.name)?.pcb?.labels[w.index]?.geom as TextGeom | undefined)?.text ?? w.index}" ${w.why}`).join(", ")}: move ${still.length === 1 ? "it" : "them"} by hand (move_text) or make room.` : "";
        text.push(moved.length ? `Placed texts: ${moved.join(", ")} (reference above its part, value below${still.length ? "" : ", each clear of pads and other texts"}).${stillText}` : still.length ? `Nothing moved.${stillText}` : "Every text is in place already.");
        break;
      }
      case "move_shape": {
        for (const id of op.ids) {
          const s = cell.shapes.find((x) => x.id === id);
          if (!s) throw new Error(`No shape "${id}" in "${cname}"`);
          run({ op: "set_shape", cell: cname, id, geom: moveGeom(s.geom, (p) => ({ x: p.x + op.by.x, y: p.y + op.by.y })) });
        }
        text.push(`Moved shape${op.ids.length > 1 ? "s" : ""} ${op.ids.join(", ")} by ${at(op.by)}.`);
        break;
      }
      case "add_via":
        run({ op: "add_via", cell: cname, via: op.via });
        text.push(`Via at ${at(op.via.at)} (${mm(op.via.diameter)}/${mm(op.via.drill)} mm, ${op.via.from}–${op.via.to}${op.via.net ? `, net ${op.via.net}` : ""}).`);
        break;
      case "remove_via":
        run({ op: "remove_via", cell: cname, index: op.index });
        text.push(`Removed via ${op.index}.`);
        break;
      case "cover_vias": {
        const vias = cell.vias ?? [];
        const unknown = op.nets?.filter((n) => !vias.some((v) => v.net === n));
        if (unknown?.length) throw new Error(`No via on ${unknown.join(", ")}`);
        const found = viasToCover(vias, op.tented, op.nets);
        const change = opts.force ? [...found.change, ...found.locked].sort((a, b) => a - b) : found.change, left = opts.force ? 0 : found.locked.length;
        if (change.length) {
          run({ op: "remove_vias", cell: cname, indices: change });
          run({ op: "add_vias", cell: cname, vias: change.map((i) => ({ ...vias[i]!, tented: op.tented })), at: change });
        }
        const of = op.nets ? ` of ${op.nets.join(", ")}` : "";
        text.push(`${change.length ? `${change.length} via${change.length === 1 ? "" : "s"}${of} now ${tentingWords(op.tented)}` : left ? `No via${of} changed` : `Every via${of} is ${tentingWords(op.tented)} already`}${left ? `; ${left} locked, left as ${left === 1 ? "it is" : "they are"}` : ""}.`);
        break;
      }
      case "add_zone": {
        run({ op: "add_zone", cell: cname, zone: op.zone });
        const n = cell.zones?.length ?? 0;
        text.push(`${op.zone.keepout ? "Keep-out" : "Zone"} ${n + 1}${op.zone.name ? ` "${op.zone.name}"` : ""} on ${op.zone.layers.join(", ")}${op.zone.net ? `, net ${op.zone.net}` : ""}${op.zone.outline ? `, ${op.zone.outline.length} corners` : ""} (not filled yet: Refill, B).`);
        break;
      }
      case "set_zone": {
        const old = cell.zones?.[op.index];
        if (!old) throw new Error(`No zone ${op.index} in cell "${cname}" (it has ${cell.zones?.length ?? 0})`);
        const next: Record<string, unknown> = { ...old };
        for (const [k, v] of Object.entries(op.settings)) {
          if (k === "fills") continue; // fills come from Refill only
          if (v === null && k !== "net") delete next[k];
          else next[k] = v;
        }
        const zone = LayoutZone.parse(next);
        run({ op: "set_zone", cell: cname, index: op.index, zone });
        text.push(`Zone ${op.index + 1}: ${Object.keys(op.settings).filter((k) => k !== "fills").join(", ")} changed${old.fills.length ? " (fill out of date: Refill, B)" : ""}.`);
        break;
      }
      case "remove_zone":
        run({ op: "remove_zone", cell: cname, index: op.index });
        text.push(`Removed zone ${op.index + 1}.`);
        break;
    }
  }
  const list = (on: number, off: number, what: string) => {
    if (on || off) text.push(`${what}: ${[on ? `${on} put on` : "", off ? `${off} taken off` : ""].filter(Boolean).join(", ")}.`);
  };
  list(many.dropsOn, many.dropsOff, "Teardrops");
  list(many.viasOn, many.viasOff, "Stitching vias");
  // Teardrops follow what they sit on (D0551), in this same step.
  const synced = syncTeardrops(db0, db, () => ((known = undefined), rules()));
  for (const c of synced.ops) run(c);
  if (synced.text) text.push(synced.text);
  return { db, commands, inverse: inverse.reverse(), text, shapeIds };
}

/** Undo or redo a batch: apply its commands in order (they're checked again). */
export function applyCommands(db0: Layout, commands: LayoutCommand[], prov: LayoutProvenance): { db: Layout; inverse: LayoutCommand[] } {
  let db = db0;
  const inverse: LayoutCommand[] = [];
  for (const c of commands) {
    const r = applyLayoutCommand(db, c, prov);
    db = r.db;
    inverse.push(r.inverse);
  }
  return { db, inverse: inverse.reverse() };
}

export function moveGeom(g: Geom, t: (p: NmPoint) => NmPoint): Geom {
  switch (g.type) {
    case "path":
      return { ...g, points: g.points.map(t) };
    case "arc":
      return { ...g, start: t(g.start), mid: t(g.mid), end: t(g.end) };
    case "circle":
      return { ...g, center: t(g.center) };
    case "polygon":
      return { ...g, points: g.points.map(t), ...(g.holes ? { holes: g.holes.map((h) => h.map(t)) } : {}) };
    case "text":
      return { ...g, at: t(g.at) };
  }
}

/** A drawn shape named for a person: `the text "TP26"`, `the box` (D0597). */
const drawnWord = (s: LayoutShape) => (s.geom.type === "text" ? `the text "${s.geom.text}"` : `the ${s.purpose === "track" ? "track" : shapeWord(s.geom)}`);

export const shapeWord = (g: Geom): string =>
  g.type === "polygon" ? (g.points.length === 4 && isBox(g.points) ? "box" : "polygon") : g.type === "path" ? "path" : g.type;
const isBox = (p: NmPoint[]) => (p[0]!.x === p[1]!.x || p[0]!.y === p[1]!.y) && (p[1]!.x === p[2]!.x || p[1]!.y === p[2]!.y);

/** A box (rectangle polygon) from two corners: the general shape B draws (PCB and IC alike). */
export function boxGeom(a: NmPoint, b: NmPoint): Extract<Geom, { type: "polygon" }> {
  const x0 = Math.min(a.x, b.x), x1 = Math.max(a.x, b.x), y0 = Math.min(a.y, b.y), y1 = Math.max(a.y, b.y);
  return { type: "polygon", points: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], width: 0, filled: true };
}

/** Where an instance is, in words: for agents and the info pane. */
export function describeInstance(db: Layout, inst: Instance): string {
  const b = instanceBox(db, inst);
  const parts = [inst.block ? `${inst.name} (the layout of ${inst.block.name}, one block)` : `${inst.name} (${inst.cell}${inst.pcb?.value ? `, ${inst.pcb.value}` : ""})`, `at ${at(inst.at)}`, `${normalize180(inst.rotation ?? 0)}°`];
  if (inst.pcb) parts.push(`${inst.pcb.side} side`);
  else if (inst.block) parts.push(inst.mirror ? "bottom" : "top");
  else if (inst.mirror) parts.push("mirrored");
  if (inst.locked) parts.push("locked");
  if (b) parts.push(`box ${mm(kiround(b.x1 - b.x0))} × ${mm(kiround(b.y1 - b.y0))} mm`);
  return parts.join(", ");
}

/** Every instance as a line (the agent's view of the placement). */
export function describePlacementDb(db: Layout, opts: { cell?: string; names?: string[] } = {}): string {
  const cell = opts.cell ? db.cells.find((c) => c.name === opts.cell) : topCell(db);
  if (!cell) return `No cell "${opts.cell}"`;
  const list = opts.names ? cell.instances.filter((i) => opts.names!.includes(i.name)) : cell.instances;
  const outline = cell.shapes.filter((s) => db.technology.layers.find((l) => l.id === s.layer)?.role === "outline");
  const ob = unionBox(outline.map((s) => geomBox(s.geom)));
  return [
    `${db.technology.name} (${db.technology.kind === "pcb" ? "PCB" : "IC"}), cell "${cell.name}": ${cell.instances.length} placed, ${cell.shapes.length} shapes${cell.vias?.length ? `, ${cell.vias.length} vias` : ""}.`,
    ob ? `Outline from ${at({ x: kiround(ob.x0), y: kiround(ob.y0) })} to ${at({ x: kiround(ob.x1), y: kiround(ob.y1) })} (${mm(kiround(ob.x1 - ob.x0))} × ${mm(kiround(ob.y1 - ob.y0))} mm).` : "No outline yet.",
    ...list.map((i) => describeInstance(db, i)),
    ...(db.technology.kind === "pcb" ? [misplacedWords(db, opts.names)] : []),
  ].join("\n");
}

/** The misplaced footprint texts in words (D0326), for the board summary. */
function misplacedWords(db: Layout, names?: string[]): string {
  const bad = misplacedLabels(db, names);
  if (!bad.length) return "Reference / value texts: all by their parts.";
  const word = (b: (typeof bad)[number]) => {
    const i = topCell(db).instances.find((x) => x.name === b.name);
    const g = i?.pcb?.labels[b.index]?.geom;
    return `${b.name} "${g?.type === "text" ? g.text : "?"}" ${b.why}`;
  };
  return `Reference / value texts misplaced: ${bad.slice(0, 12).map(word).join(", ")}${bad.length > 12 ? ` … ${bad.length - 12} more` : ""} (place_texts puts them by their parts; O in the board view).`;
}
