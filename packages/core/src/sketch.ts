/**
 * Hand drawing (D0073): ink strokes and sketches.
 *
 * - **Ink** is drawn over the schematic or the board and shown to the chat,
 *   like annotating a page: an overlay of kind "ink" holding strokes in the
 *   view's own coordinates (sheet mm, board mm).
 * - **Whiteboards** (D0142, once D0073's typed "sketches") are their own documents: named pages that
 *   hold anything, mixed: blocks and links, board shapes (outline, connectors, holes, keep-outs), sticky
 *   notes, pictures, links to parts, nets and files. Strokes are kept
 *   as drawn; **shapes** are what they mean, recognised by a model or typed by
 *   the person, each with provenance (D0016). A board sketch's shapes are
 *   placement intent: the agent reads them, and they're written into a
 *   starter .kicad_pcb.
 *
 * Mouse, pen and touch all produce the same strokes (Pointer Events); `p` is
 * pen pressure when the device gives it.
 */
import { z } from "zod";

const Point = z.object({ x: z.number(), y: z.number() });

export const InkPoint = z.object({ x: z.number(), y: z.number(), p: z.number().min(0).max(1).optional() });
export type InkPoint = z.infer<typeof InkPoint>;

/**
 * Who drew a stroke (D0128, format v15): a person or an agent. The server sets it from whoever
 * sent the stroke, so it can't be claimed. Ink from before v15 is the person's (`{ kind: "human" }`).
 */
export const StrokeAuthor = z.object({
  kind: z.enum(["human", "agent"]),
  /** The person's handle, or the agent's session id. */
  id: z.string().optional(),
  /** Agents: the model id, e.g. "claude-opus-5-5". */
  model: z.string().optional(),
});
export type StrokeAuthor = z.infer<typeof StrokeAuthor>;

/**
 * What a stroke is about on the design (D0128): a part, a pin or a net. A stroke anchored to a part
 * or pin follows it when it moves: `at` is where the part was (its sheet position, sheet mm) when the
 * stroke was drawn, and the stroke is drawn shifted by however far the part has moved since
 * (`followStrokes`). A net anchor is only meaning (nets don't move).
 */
export const StrokeAnchor = z.object({
  to: z.discriminatedUnion("type", [
    z.object({ type: z.literal("symbol"), id: z.string() }),
    z.object({ type: z.literal("pin"), id: z.string(), pin: z.string() }),
    z.object({ type: z.literal("net"), name: z.string() }),
  ]),
  at: z.object({ x: z.number(), y: z.number() }).optional(),
});
export type StrokeAnchor = z.infer<typeof StrokeAnchor>;

export const Stroke = z.object({
  id: z.string(),
  points: z.array(InkPoint).min(1),
  /** Line width in the space's units (mm). */
  width: z.number().positive(),
  /** A CSS colour, or a theme token ("ink", "red", "blue"). */
  color: z.string().default("ink"),
  tool: z.enum(["pen", "marker"]).default("pen"),
  /**
   * A drawn shape instead of a freehand line (D0084), with its points as the shape needs them:
   * line, arrow (from → tip), rect and ellipse (two opposite corners) take two; step and text take one
   * (the step's centre, the text's top-left). Without it the points are a freehand line.
   */
  shape: z.enum(["line", "arrow", "rect", "ellipse", "step", "text"]).optional(),
  /** Text: the words; step: its number. */
  text: z.string().optional(),
  /** Text and step: letter height (step: circle diameter), in the space's units. */
  size: z.number().positive().optional(),
  /** Who drew it (D0128). Absent only in strokes not yet stored; the server fills it in. */
  by: StrokeAuthor.optional(),
  /** What it marks on the design, so it follows a part that moves (D0128). */
  anchor: StrokeAnchor.optional(),
});
export type Stroke = z.infer<typeof Stroke>;

/** Whether a stroke was drawn by an agent (D0128). */
export const isAgentStroke = (s: Pick<Stroke, "by">) => s.by?.kind === "agent";

/** Text width in units, roughly: for hit tests and boxes, not for drawing. */
export const textWidth = (text: string, size: number) => Math.max(1, text.length) * size * 0.6;

/**
 * A stroke as a plain polyline (D0084): freehand strokes as drawn, shapes as their outline
 * (a rectangle's four sides, an ellipse's curve, an arrow's shaft and head, text and steps as their box).
 * Everything that measures ink (the eraser, describing it, boxes) works on this.
 */
export function strokeOutline(s: Pick<Stroke, "points" | "shape" | "text" | "size" | "width">): { x: number; y: number }[] {
  const pts = s.points;
  if (!s.shape) return pts;
  const a = pts[0]!, b = pts[1] ?? a;
  switch (s.shape) {
    case "line":
      return [a, b];
    case "arrow": {
      const len = Math.hypot(b.x - a.x, b.y - a.y) || 1, ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
      const h = Math.min(len * 0.35, Math.max(2.5, s.width * 6));
      const l = { x: b.x - h * (ux * 0.87 - uy * 0.5), y: b.y - h * (uy * 0.87 + ux * 0.5) };
      const r = { x: b.x - h * (ux * 0.87 + uy * 0.5), y: b.y - h * (uy * 0.87 - ux * 0.5) };
      return [a, b, l, b, r];
    }
    case "rect":
      return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
    case "ellipse": {
      const cx = (a.x + b.x) / 2, cy = (a.y + b.y) / 2, rx = Math.abs(b.x - a.x) / 2, ry = Math.abs(b.y - a.y) / 2;
      return Array.from({ length: 33 }, (_, i) => ({ x: cx + rx * Math.cos((i / 32) * 2 * Math.PI), y: cy + ry * Math.sin((i / 32) * 2 * Math.PI) }));
    }
    case "step": {
      const r = (s.size ?? 4) / 2;
      return Array.from({ length: 17 }, (_, i) => ({ x: a.x + r * Math.cos((i / 16) * 2 * Math.PI), y: a.y + r * Math.sin((i / 16) * 2 * Math.PI) }));
    }
    case "text": {
      const size = s.size ?? 3, w = textWidth(s.text ?? "", size);
      return [a, { x: a.x + w, y: a.y }, { x: a.x + w, y: a.y + size }, { x: a.x, y: a.y + size }, a];
    }
  }
}

const Box = z.object({ x: z.number(), y: z.number(), w: z.number(), h: z.number() });
const Edge = z.enum(["left", "right", "top", "bottom"]);
/** Shapes record which strokes they came from, so the ink and its meaning stay linked. */
const from = {
  strokes: z.array(z.string()).default([]),
  source: z.enum(["recognized", "typed", "drawn"]).default("typed"),
  /** Who drew the ink it came from (D0128, v15), when it came from drawn ink: an agent's block expands only as a proposal. */
  by: StrokeAuthor.optional(),
};

export const SketchShape = z.discriminatedUnion("kind", [
  /** A block in a schematic sketch: "buck 12→5 V", "MCU". `role` is what the block is, for expansion (e.g. "buck", "mcu", "can-transceiver"). */
  z.object({ id: z.string(), kind: z.literal("block"), box: Box, label: z.string(), role: z.string().optional(), ...from }),
  /** A connection between two blocks (or a block and a connector), with an optional signal name ("5V", "CAN"). */
  z.object({ id: z.string(), kind: z.literal("link"), from: z.string(), to: z.string(), label: z.string().optional(), path: z.array(Point).default([]), ...from }),
  /** A board outline (closed polygon). */
  z.object({ id: z.string(), kind: z.literal("outline"), points: z.array(Point).min(3), ...from }),
  /** A connector placed on the board: where it is and which edge it faces; `ref` ties it to a schematic part (J1) or a block. */
  z.object({ id: z.string(), kind: z.literal("connector"), at: Point, rotation: z.number().default(0), edge: Edge.optional(), label: z.string(), ref: z.string().optional(), footprint: z.string().optional(), ...from }),
  /** A mounting hole. */
  z.object({ id: z.string(), kind: z.literal("hole"), at: Point, diameter: z.number().positive().default(3.2), ...from }),
  /** An area to keep parts (or copper) out of. */
  z.object({ id: z.string(), kind: z.literal("keepout"), points: z.array(Point).min(3), label: z.string().optional(), ...from }),
  /** Where a block or part should roughly go on the board (`ref`: a block id or a designator). */
  z.object({ id: z.string(), kind: z.literal("region"), box: Box, ref: z.string(), ...from }),
  /** Free text written on the sketch. */
  z.object({ id: z.string(), kind: z.literal("note"), at: Point, text: z.string(), ...from }),
  /** A sticky note on a whiteboard (D0142): a coloured square of words; `color` is an ink colour token or CSS colour. */
  z.object({ id: z.string(), kind: z.literal("sticky"), at: Point, text: z.string(), w: z.number().positive().default(40), h: z.number().positive().default(30), color: z.string().default("yellow"), ...from }),
  /**
   * A picture on a whiteboard (D0142): pasted or dropped images and screenshots, PDF snippets. `src` is a
   * data: URL (kept in the whiteboard file) or a path in the design's folder; `box` is where it sits, in mm.
   */
  z.object({ id: z.string(), kind: z.literal("image"), box: Box, src: z.string().min(1), alt: z.string().optional(), ...from }),
  /** A link from a whiteboard to something in the design or workspace (D0142): a part (U3), a net (VBUS) or a file (sims/x.cir, with a line). */
  z.object({
    id: z.string(),
    kind: z.literal("ref"),
    at: Point,
    to: z.discriminatedUnion("type", [
      z.object({ type: z.literal("part"), ref: z.string().min(1) }),
      z.object({ type: z.literal("net"), name: z.string().min(1) }),
      z.object({ type: z.literal("file"), path: z.string().min(1), line: z.number().int().positive().optional() }),
    ]),
    label: z.string().optional(),
    ...from,
  }),
]);
export type SketchShape = z.infer<typeof SketchShape>;

/**
 * A whiteboard (D0142, format v16; superseding D0073's three sketch kinds): a named, infinite page for
 * exchanging ideas, like a whiteboard in a meeting. Anything goes on it, mixed: ink (pen, shapes, text),
 * sticky notes, pictures, links, sketched blocks (D0133, expandable into a schematic) and board shapes
 * (D0085: outline, connectors, holes, keep-outs, regions; mm scale `mmPerUnit`). Stored as
 * `whiteboards/<name>.json`. The type keeps its old name (`Sketch`) in code: the commands are
 * still `sketch.*`, so agents and scripts written for them keep working.
 */
export const Sketch = z.object({
  /** Stable id: a migrated sketch keeps its old id, so links, proposals and placements still resolve. */
  id: z.string(),
  /** The name people chose ("Power ideas"); unique in the design, and the file name. */
  name: z.string(),
  strokes: z.array(Stroke).default([]),
  shapes: z.array(SketchShape).default([]),
  /**
   * Board shapes on it: millimetres per whiteboard unit, set by the person typing one real
   * dimension ("this edge is 50 mm"). Until set, its board shapes are proportions only and aren't exported.
   */
  mmPerUnit: z.number().positive().optional(),
  /**
   * Blocks drawn on a sheet (D0077): that sheet's hierarchy path ("/<root uuid>/…", as ink uses). Its
   * coordinates are then sheet mm, so expansion places each block's parts where the block was drawn,
   * and the schematic shows its blocks over the sheet. One whiteboard per sheet.
   */
  sheet: z.string().optional(),
  /**
   * The board's whiteboard (D0142): the one drawn over the board view (D0085) and read first by
   * "Place from sketch" (D0094) and the starter board. At most one per design.
   */
  board: z.boolean().optional(),
});
export type Sketch = z.infer<typeof Sketch>;

/**
 * Where ink was drawn, and what its units are (D0107: one Draw for the whole app).
 * - `sheet`: a schematic sheet by hierarchy path; sheet mm.
 * - `board`: a side of the design's board; board mm.
 * - `pdf`: a page of a PDF (`doc` is its file id or address, `name` what it's called); CSS px of
 *   the page at 100 % zoom from its top-left corner, so ink follows the page when it scrolls or zooms.
 * - `panel`: a window with no coordinates of its own (table, browser, plot, 3D, files, chat…);
 *   CSS px from the window's top-left corner. `panel` is the window's id, `view` what it shows.
 * - `screen`: anywhere else (the header); CSS px from the app window's top-left corner.
 * - `scratch`: a whiteboard (D0142; scratch page in D0128, the name stays in the format); mm on an unbounded page.
 * - `file`: a text file in the workspace or design (D0142, item 10): `path` as the file viewer opens it
 *   ("disk:design:sims/x.cir"); x in characters, y in lines (line n spans n−1 … n), so ink follows the
 *   lines when the file scrolls.
 * - `web`: a web page in the desktop app's browser tile (D0146), by its address without the `#…`
 *   part (`webInkUrl`); CSS px of the page at 100 % zoom from the document's top-left corner, so
 *   ink scrolls with the page, hides when another page is shown and comes back with it.
 */
/** Where a 3D camera looked from (Niulang's viewer, three.js conventions, mm, y up). */
export const CameraView = z.object({
  position: z.tuple([z.number(), z.number(), z.number()]),
  target: z.tuple([z.number(), z.number(), z.number()]),
  up: z.tuple([z.number(), z.number(), z.number()]).default([0, 1, 0]),
  /** Vertical field of view in degrees (perspective); absent for an orthographic camera. */
  fov: z.number().optional(),
  /** Orthographic zoom, when the camera is orthographic. */
  zoom: z.number().optional(),
});
export type CameraView = z.infer<typeof CameraView>;

/**
 * Ink drawn on a 3D view (D0224 §5): kept with the camera it was drawn from, in CSS px of the view at that
 * camera. Turning the camera fades it and offers "Back to this view"; it never claims to stick to the
 * model. FITTED: a markup on a viewpoint, as CAD review tools do. Part of the `InkSpace` union (design format v21, D0227).
 */
export const ViewInkSpace = z.object({
  type: z.literal("view"),
  /** The item shown (Niulang item id), so the ink is listed with it. */
  item: z.string(),
  camera: CameraView,
  /** The view's size when drawn, CSS px: the ink scales with the view. */
  size: z.tuple([z.number(), z.number()]),
  title: z.string().optional(),
});
export type ViewInkSpace = z.infer<typeof ViewInkSpace>;

export const InkSpace = z.union([
  z.object({ type: z.literal("sheet"), path: z.string() }),
  z.object({ type: z.literal("board"), side: z.enum(["top", "bottom"]) }),
  z.object({ type: z.literal("pdf"), doc: z.string(), name: z.string().optional(), page: z.number().int().positive() }),
  z.object({ type: z.literal("panel"), panel: z.string(), view: z.string(), title: z.string().optional() }),
  z.object({ type: z.literal("screen") }),
  /** A whiteboard (D0142; D0128's scratch page): `page` is its id; its own unbounded mm, y down. */
  z.object({ type: z.literal("scratch"), page: z.string(), name: z.string().optional() }),
  /** A text file (D0142): `path` is its file id ("disk:design:sims/x.cir"); characters across, lines down. */
  z.object({ type: z.literal("file"), path: z.string().min(1), name: z.string().optional() }),
  /** A web page (D0146): `url` without its fragment, `title` the page's title when drawn. */
  z.object({ type: z.literal("web"), url: z.string().url(), title: z.string().optional() }),
  /** A 3D view (D0224 §5, D0227): ink kept with the camera it was drawn from, in px of the view at that camera. */
  ViewInkSpace,
]);
export type InkSpace = z.infer<typeof InkSpace>;

/** Ink over a view (overlay kind "ink"). */
export const InkInfo = z.object({
  strokes: z.array(Stroke).min(1),
  /** Where it was drawn (InkSpace). */
  space: InkSpace,
});
export type InkInfo = z.infer<typeof InkInfo>;

/** The whiteboard of blocks drawn on a sheet (D0077), if any: one per sheet. */
export function sheetSketch(sketches: Record<string, Sketch> | undefined, path: string): Sketch | undefined {
  return Object.values(sketches ?? {}).find((k) => k.sheet === path);
}

/** Board shapes (D0085) as opposed to blocks, ink, notes and pictures. */
export const BOARD_SHAPE_KINDS = ["outline", "connector", "hole", "keepout", "region"] as const;
export const isBoardShape = (s: SketchShape) => (BOARD_SHAPE_KINDS as readonly string[]).includes(s.kind);
export const hasBoardShapes = (k: Sketch) => k.board === true || k.shapes.some(isBoardShape);
export const hasBlocks = (k: Sketch) => k.shapes.some((s) => s.kind === "block");

/** Whiteboards in name order. */
export const whiteboards = (sketches: Record<string, Sketch> | undefined) => Object.values(sketches ?? {}).sort((a, b) => a.name.localeCompare(b.name));

/** A whiteboard by id or name (case-insensitive). */
export function findWhiteboard(sketches: Record<string, Sketch> | undefined, which: string): Sketch | undefined {
  const all = Object.values(sketches ?? {});
  return sketches?.[which] ?? all.find((k) => k.name.toLowerCase() === which.toLowerCase()) ?? all.find((k) => k.sheet === which);
}

/** The board's whiteboard (D0142): marked as the board's, else the only one with board shapes. */
export function boardWhiteboard(sketches: Record<string, Sketch> | undefined): Sketch | undefined {
  const all = Object.values(sketches ?? {});
  const marked = all.find((k) => k.board);
  if (marked) return marked;
  const withBoard = all.filter((k) => k.shapes.some(isBoardShape));
  return withBoard.length === 1 ? withBoard[0] : undefined;
}

/**
 * A whiteboard narrowed to the shapes someone selected (D0142): "Expand into schematic" and "Place from
 * sketch" read what's selected. Links between selected shapes come along; board selections keep the
 * outline, holes and keep-outs when none were selected, since placement needs the board's edge.
 */
export function selectedPart(k: Sketch, ids: readonly string[] | undefined): Sketch {
  if (!ids?.length) return k;
  const pick = new Set(ids);
  const picked = k.shapes.filter((s) => pick.has(s.id));
  const keepEdge = picked.some((s) => s.kind === "region" || s.kind === "connector") && !picked.some((s) => s.kind === "outline");
  const shapes = k.shapes.filter((s) => pick.has(s.id) || (s.kind === "link" && pick.has(s.from) && pick.has(s.to)) || (keepEdge && (s.kind === "outline" || s.kind === "hole" || s.kind === "keepout")));
  return { ...k, shapes };
}

/** A file name for a whiteboard's name: what a file system takes, unique among `used`. */
export function whiteboardFile(name: string, used: Set<string>): string {
  const base = name.trim().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, "_").replace(/^\.+/, "_").slice(0, 80) || "Whiteboard";
  let p = `whiteboards/${base}.json`;
  for (let i = 2; used.has(p.toLowerCase()); i++) p = `whiteboards/${base} ${i}.json`;
  used.add(p.toLowerCase());
  return p;
}

/** Each whiteboard's file (D0142): whiteboards/<name>.json, a clash resolved the same way every save (name, then id order). */
export function whiteboardPaths(sketches: Record<string, Sketch> | undefined): Map<string, Sketch> {
  const used = new Set<string>(), out = new Map<string, Sketch>();
  for (const k of Object.values(sketches ?? {}).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))) out.set(whiteboardFile(k.name, used), k);
  return out;
}

/** A whiteboard name not yet used: `base` itself when free and `numbered` is off, else "base N" ("Idea 3"). */
export function freeWhiteboardName(sketches: Record<string, Sketch> | undefined, base = "Idea", numbered = true): string {
  const names = new Set(Object.values(sketches ?? {}).map((k) => k.name.toLowerCase()));
  if (!numbered && !names.has(base.toLowerCase())) return base;
  let n = numbered ? 1 : 2;
  while (names.has(`${base} ${n}`.toLowerCase())) n++;
  return `${base} ${n}`;
}

/** Bounding box of strokes (for anchoring and hit-testing). */
export function strokesBox(strokes: Stroke[]): { x: number; y: number; w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of strokes) for (const p of strokeOutline(s)) (x0 = Math.min(x0, p.x)), (y0 = Math.min(y0, p.y)), (x1 = Math.max(x1, p.x)), (y1 = Math.max(y1, p.y));
  return Number.isFinite(x0) ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : { x: 0, y: 0, w: 0, h: 0 };
}

/** The sketch field naming the block a part came from (D0075; the `BlockRef` of PLAN §5.8). */
export const BLOCK_FIELD = "Block";

/** Ids of blocks drawn by an agent (D0128): parts built for them always land as a proposal. */
export function agentBlockIds(sketches: Record<string, Sketch>): Set<string> {
  const out = new Set<string>();
  for (const k of Object.values(sketches)) for (const sh of k.shapes) if (sh.kind === "block" && sh.by?.kind === "agent") out.add(sh.id);
  return out;
}

/**
 * Does a batch of commands build parts for an agent's block (D0128 §6)? Placing a part with that
 * block's Block field, or setting the field to it.
 */
export function buildsAgentBlock(sketches: Record<string, Sketch>, commands: { type: string; args?: unknown }[]): boolean {
  const ids = agentBlockIds(sketches);
  if (!ids.size) return false;
  return commands.some((c) => {
    const a = (c.args ?? {}) as { fields?: Record<string, string>; name?: string; value?: string };
    if (c.type === "symbol.place" || c.type === "libraries.place") return !!a.fields?.[BLOCK_FIELD] && ids.has(a.fields[BLOCK_FIELD]!);
    if (c.type === "symbol.setField") return a.name === BLOCK_FIELD && !!a.value && ids.has(a.value);
    return false;
  });
}

/** Strokes kept in px of one size of a 3D view, in px of another at the same camera (its picture scales with the height, about the middle). */
export function fitStrokes(strokes: Stroke[], drawn: InkSpace, to: InkSpace): Stroke[] {
  if (drawn.type !== "view" || to.type !== "view" || (drawn.size[0] === to.size[0] && drawn.size[1] === to.size[1])) return strokes;
  const a = drawn.size, b = to.size, k = b[1] / (a[1] || 1);
  return strokes.map((st) => ({ ...st, width: st.width * k, ...(st.size ? { size: st.size * k } : {}), points: st.points.map((p) => ({ ...p, x: b[0] / 2 + (p.x - a[0] / 2) * k, y: b[1] / 2 + (p.y - a[1] / 2) * k })) }));
}
