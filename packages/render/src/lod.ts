/**
 * Level of detail tied to perception (D0149): draw only what a person can see at the current zoom.
 *
 * The scene (scene.ts) is built once per design change and holds everything, in sheet millimetres:
 * hit testing, find, overlays, SVG export and printing use it whole. For drawing a frame, `lodPlan`
 * walks an index of that scene (built once per scene) and returns only what is visible and big
 * enough to perceive, with an opacity for each item so details fade in and out instead of popping:
 *
 * - text below a readable height on screen isn't drawn (pin names, pin numbers and extra fields go
 *   first, at a slightly larger size);
 * - a part smaller than a few pixels becomes its outline box, then a dot, then nothing; its pins go
 *   before its body;
 * - an exploded sub-sheet (D0081) whose box is small on screen shows as its box only: the plan never
 *   walks into what is inside it, so a fully exploded deep design zoomed out costs about as much as
 *   its top sheet;
 * - anything outside the viewport is culled by bounding box, per object and per exploded sub-sheet;
 * - things that are pointed at (highlights, tints, selection) always show, as a marker when they're
 *   too small, so nothing pointed at disappears.
 *
 * Sub-sheet names (item 14 of the 2026-11-20 batch): at normal zoom they stay where scene.ts draws
 * them, KiCad's place (above the box's top-left corner, unchanged here); once that would be too small to read they move
 * inside the box at the readable size, wrapped or shrunk to fit between its lines and pin names, and
 * are dropped once they can't fit at that size (`placeSheetName`). Their size is `LOD.sheetNamePx` (12 px,
 * item 21 of the 2026-11-21 batch), larger than other text's readable minimum.
 *
 * All the thresholds here are Zhinü's own, FITTED by eye (D0149), not KiCad behaviour: KiCad scales
 * all text with zoom and draws it at any size. At zooms where text is readable nothing changes, so
 * KiCad content draws as KiCad draws it. Pure and portable (D0019): no DOM, no Node.
 */
import type { Point } from "@zhinu/core";
import { type Prim, type Role, type Scene, type SceneRef, textWidth } from "./scene.ts";

/** The perception thresholds, in CSS pixels on screen. FITTED (D0149); tune here, nowhere else. */
export const LOD = {
  /** Text whose height on screen is below this isn't drawn (≈ 6 px: below it letters can't be told apart). */
  readablePx: 6,
  /** Pin names, pin numbers, extra fields and sheet file names go first: they need this much more. */
  minorFactor: 1.25,
  /** Details fade in from their threshold to threshold × this, so nothing pops. */
  fadeBand: 1.4,
  /** A part whose body is smaller than this (largest side, px) is drawn as its outline box. */
  partBoxPx: 10,
  /** Below this it is a dot. */
  partDotPx: 3,
  /** Below this it isn't drawn at all. */
  partNonePx: 0.6,
  /**
   * Power symbols (GND, +5V, …) are never an outline box or a dot (batch 14 item 21): a box there reads
   * as a small part or a pad. They draw their own few lines down to this size, then fade out.
   * Ben, 2026-11-27: "when you zoom out certain amount, pwr and gnd symbols become boxes, looks misleading".
   */
  powerNonePx: 1.5,
  /** Pins are drawn while the part is at least this big. */
  pinPx: 16,
  /** Junction dots are drawn while at least this wide. */
  junctionPx: 2.5,
  /** Wires and other lines are drawn while they span at least this many pixels. */
  linePx: 0.5,
  /** An exploded sub-sheet's contents are walked only while its box is at least this big. */
  sheetInsidePx: 48,
  /** Size of the marker drawn for a pointed-at thing that is too small to see. */
  markerPx: 6,
  /**
   * Labels drawn at a fixed screen size (whiteboard blocks and notes, board-sketch regions) show only
   * while their shape is at least this big: below it the label would bury the drawing it names.
   */
  labelBoxPx: 24,
  /**
   * Sub-sheet names only (next-batch item 21): never drawn smaller than this. Ben, 2026-11-21: "what's
   * the current min font size? it's kind of small", then "yes please add to batch for sheetname part".
   * 12 px like the app's own labels. Other text keeps `readablePx`.
   */
  sheetNamePx: 12,
} as const;

export type Box = { min: Point; max: Point };

/** 0 below `lo`, 1 above `hi`, smooth in between (smoothstep). */
export function fade(x: number, lo: number, hi: number): number {
  if (x <= lo) return 0;
  if (x >= hi) return 1;
  const t = (x - lo) / (hi - lo);
  return t * t * (3 - 2 * t);
}

/**
 * The readable minimum for a device pixel ratio. A CSS pixel is the same visual angle on any screen,
 * so the threshold stays in CSS pixels; sharper screens (dpr ≥ 2) render small glyphs legibly a
 * little smaller. FITTED.
 */
export function readablePx(dpr = 1): number {
  return dpr >= 2 ? LOD.readablePx * 0.85 : LOD.readablePx;
}

const MINOR: ReadonlySet<Role> = new Set<Role>(["pinName", "pinNumber", "field", "sheetFile"]);

/** How visible a text of `px` CSS pixels is (0 = not drawn). */
export function textAlpha(px: number, role?: Role, dpr = 1): number {
  const min = readablePx(dpr) * (role && MINOR.has(role) ? LOD.minorFactor : 1);
  return fade(px, min, min * LOD.fadeBand);
}

/**
 * The same rule for drawings that aren't scenes (whiteboards, board sketches, D0149): how visible a
 * shape `px` CSS pixels big is, and its fixed-size label.
 */
export function shapeDetail(px: number): { shape: number; label: number } {
  return { shape: fade(px, LOD.partNonePx, LOD.partDotPx), label: fade(px, LOD.labelBoxPx, LOD.labelBoxPx * LOD.fadeBand) };
}

/** A view: `scale` px per mm, sheet origin at (ox, oy), a viewport of w × h CSS px. */
export interface LodView {
  scale: number;
  ox: number;
  oy: number;
  w: number;
  h: number;
  dpr?: number;
}

/** One object of the scene: a part with its pins and fields, a wire, a label, a sub-sheet box, … */
export interface LodGroup {
  kind: "part" | "sheet" | "wire" | "label" | "junction" | "mark" | "note" | "paper";
  /** Key used for tints: the object id on the shown sheet, "<path>|id" inside an exploded sub-sheet. */
  key: string;
  prims: Prim[];
  /** Everything it draws. */
  box: Box;
  /** Its body (symbols: graphics and pins, not fields; sheets: the box). */
  body: Box;
  /** A name to show when hovering it while it's too small to read (reference + value, sheet name, label text). */
  label?: string;
  ref?: SceneRef;
  inner?: Prim["inner"];
  node: LodNode;
  /** A power symbol: keeps its shape when small (never a box, `LOD.powerNonePx`). */
  power?: true;
  /** Sub-sheet boxes: their name prim and, when exploded, the node drawn inside them. */
  name?: Extract<Prim, { t: "text" }>;
  child?: LodNode;
}

/** The shown sheet, or one exploded sub-sheet drawn inside it (D0081). */
export interface LodNode {
  path: string;
  /** Its box on the shown sheet (the root: everything). */
  box: Box;
  /** What its contents actually cover. */
  content?: Box;
  groups: LodGroup[];
  children: LodNode[];
}

export interface LodIndex {
  root: LodNode;
  /** Groups by tint key ("id", "<path>|id", "pt:x,y", "<path>|pt:x,y"). */
  byKey: Map<string, LodGroup[]>;
  /** Exploded sub-sheet nodes by instance path. */
  nodes: Map<string, LodNode>;
  groupCount: number;
}

const emptyBox = (): Box => ({ min: { x: Infinity, y: Infinity }, max: { x: -Infinity, y: -Infinity } });
function grow(b: Box, x: number, y: number) {
  if (x < b.min.x) b.min.x = x;
  if (y < b.min.y) b.min.y = y;
  if (x > b.max.x) b.max.x = x;
  if (y > b.max.y) b.max.y = y;
}
function growPrim(b: Box, p: Prim) {
  if (p.t === "line" || p.t === "bezier") for (const q of p.pts) grow(b, q.x, q.y);
  else if (p.t === "circle" || p.t === "arc") (grow(b, p.c.x - p.r, p.c.y - p.r), grow(b, p.c.x + p.r, p.c.y + p.r));
  else {
    const w = textWidth(p.text, p.size), h = p.size;
    const [ww, hh] = p.angle === 90 ? [h, w] : [w, h];
    const x0 = p.angle === 90 ? (p.v === "top" ? p.at.x : p.v === "bottom" ? p.at.x - ww : p.at.x - ww / 2) : p.h === "left" ? p.at.x : p.h === "right" ? p.at.x - ww : p.at.x - ww / 2;
    const y0 = p.angle === 90 ? (p.h === "left" ? p.at.y - hh : p.h === "right" ? p.at.y : p.at.y - hh / 2) : p.v === "top" ? p.at.y : p.v === "bottom" ? p.at.y - hh : p.at.y - hh / 2;
    grow(b, x0, y0);
    grow(b, x0 + ww, y0 + hh);
  }
}

function kindOf(p: Prim): LodGroup["kind"] {
  const r = p.inner?.ref ?? p.ref;
  switch (p.role) {
    case "paper": return "paper";
    case "junction": return "junction";
    case "noConnect": return "mark";
    case "note": return "note";
    case "wire": case "bus": return "wire";
    case "label": case "globalLabel": case "hierLabel": return "label";
    case "sheet": case "sheetName": case "sheetFile": case "sheetPin": return "sheet";
    default: return r?.kind === "symbol" || r?.kind === "pin" ? "part" : "note";
  }
}

/** The key a prim's object is tinted by (draw.ts `Tint`): its own id, prefixed by its sheet path when exploded. */
function keyOf(p: Prim): string | undefined {
  const at = p.inner ? `${p.inner.path}|` : "";
  const r = p.inner ? p.inner.ref : p.ref;
  if (r) return r.kind === "junction" ? `${at}pt:${r.id}` : `${at}${r.id}`;
  if (p.t === "circle" && p.role === "junction") return `${at}pt:${p.c.x},${p.c.y}`;
  return undefined;
}

const cache = new WeakMap<Scene, LodIndex>();
/** Sub-sheet name placements of the last frame, per box (D0149: a pan doesn't place them again). */
const nameCache = new WeakMap<LodGroup, { scale: number; dpr: number; contents: Box | undefined; items: ReturnType<typeof placeSheetName> }>();

/** The index `lodPlan` walks; built once per scene (cached), O(prims). */
export function lodIndex(scene: Scene): LodIndex {
  const hit = cache.get(scene);
  if (hit) return hit;
  const all: Box = { min: { x: -Infinity, y: -Infinity }, max: { x: Infinity, y: Infinity } };
  const root: LodNode = { path: scene.path, box: all, groups: [], children: [] };
  const nodes = new Map<string, LodNode>();
  for (const e of scene.exploded ?? []) nodes.set(e.path, { path: e.path, box: e.box, groups: [], children: [] });
  for (const n of nodes.values()) {
    let parent: LodNode | undefined;
    for (let i = n.path.lastIndexOf("/"); i > 0 && !parent; i = n.path.lastIndexOf("/", i - 1)) parent = nodes.get(n.path.slice(0, i));
    (parent ?? root).children.push(n);
  }
  const byKey = new Map<string, LodGroup[]>();
  let last: LodGroup | undefined;
  let count = 0;
  for (const p of scene.prims) {
    const key = keyOf(p);
    const node = p.inner ? (nodes.get(p.inner.path) ?? root) : root;
    // Prims of one object come one after another (scene.ts emits them per object).
    let g = key !== undefined && last && last.key === key && last.node === node ? last : undefined;
    if (!g) {
      g = { kind: kindOf(p), key: key ?? "", prims: [], box: emptyBox(), body: emptyBox(), node, ...(p.ref ? { ref: p.ref } : {}), ...(p.inner ? { inner: p.inner } : {}) };
      node.groups.push(g);
      count++;
      if (key !== undefined) {
        const l = byKey.get(key);
        if (l) l.push(g);
        else byKey.set(key, [g]);
      }
    }
    g.prims.push(p);
    if ((p.inner?.ref ?? p.ref)?.power) g.power = true;
    growPrim(g.box, p);
    if (g.kind === "part" ? p.t !== "text" || p.role === "body" : g.kind === "sheet" ? p.role === "sheet" : true) growPrim(g.body, p);
    if (node !== root) growPrim((node.content ??= emptyBox()), p);
    if (p.t === "text") {
      if (p.role === "reference") g.label = g.label ? `${p.text} ${g.label}` : p.text;
      else if (p.role === "value") g.label = g.label ? `${g.label} ${p.text}` : p.text;
      else if (p.role === "sheetName" || ((g.kind === "label" || g.kind === "note") && !g.label)) g.label = p.text;
    }
    last = g;
  }
  for (const g of byKey.values()) for (const x of g) if (!Number.isFinite(x.body.min.x)) x.body = x.box;
  for (const g of byKey.values()) for (const x of g) {
    if (x.kind !== "sheet") continue;
    const name = x.prims.find((p) => p.role === "sheetName");
    if (name && name.t === "text") x.name = name;
    const child = nodes.get(`${x.inner?.path ?? scene.path}/${(x.inner ? x.inner.ref?.id : x.ref?.id) ?? ""}`);
    if (child) x.child = child;
  }
  const idx: LodIndex = { root, byKey, nodes, groupCount: count };
  cache.set(scene, idx);
  return idx;
}

/** What to draw for one frame. `a` is the opacity (0 < a ≤ 1). */
export type DrawItem =
  | { t: "prim"; p: Prim; a: number }
  /** A part (or sub-sheet) too small for its drawing: its outline box. */
  | { t: "box"; box: Box; role: Role; a: number; g: LodGroup }
  /** Smaller still: a dot (radius in px) at its centre. */
  | { t: "dot"; c: Point; px: number; role: Role; a: number; g: LodGroup }
  /** A pointed-at thing too small to see: a marker (drawn in its tint colour). */
  | { t: "marker"; c: Point; px: number; g: LodGroup };

export interface PlanStats {
  /** Groups looked at (culled or drawn). */
  visited: number;
  /** Exploded sub-sheets whose contents weren't walked (too small, or off screen). */
  skippedSheets: number;
  items: number;
}

export interface PlanOptions {
  /** Tint / highlight keys: these always show (as a marker when too small). */
  marked?: Iterable<string>;
  /** Fills in what the plan did (for tests and the frame-time readout). */
  stats?: PlanStats;
}

/** Nothing else on `g`'s sheet is drawn in `b`, and it stays inside that sheet's box (exploded). */
function freeIn(g: LodGroup, b: Box): boolean {
  const n = g.node;
  if (Number.isFinite(n.box.min.x) && (b.min.x < n.box.min.x || b.max.x > n.box.max.x || b.min.y < n.box.min.y || b.max.y > n.box.max.y)) return false;
  for (const o of n.groups) {
    if (o === g || o.kind === "paper") continue;
    const c = o.kind === "sheet" ? o.body : o.box;
    if (c.max.x > b.min.x && c.min.x < b.max.x && c.max.y > b.min.y && c.min.y < b.max.y) return false;
  }
  return true;
}

function push(out: DrawItem[], p: Prim, a: number) {
  if (a > 0.01) out.push({ t: "prim", p, a });
}

const sizeOf = (b: Box) => Math.max(b.max.x - b.min.x, b.max.y - b.min.y);
const centre = (b: Box): Point => ({ x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });

/**
 * Everything to draw for `view`, in drawing order (the scene's order, nested sub-sheets after the
 * objects of their parent sheet as scene.ts puts them is not needed: they don't overlap).
 */
export function lodPlan(scene: Scene, view: LodView, opts: PlanOptions = {}): DrawItem[] {
  const idx = lodIndex(scene);
  const { scale } = view;
  const dpr = view.dpr ?? 1;
  // The viewport in sheet mm, with a little slack for line widths.
  const slack = 4 / scale;
  const vp: Box = { min: { x: -view.ox / scale - slack, y: -view.oy / scale - slack }, max: { x: (view.w - view.ox) / scale + slack, y: (view.h - view.oy) / scale + slack } };
  const onScreen = (b: Box) => b.max.x >= vp.min.x && b.min.x <= vp.max.x && b.max.y >= vp.min.y && b.min.y <= vp.max.y;
  const out: DrawItem[] = [];
  const stats = opts.stats;
  // Only needed to find pointed-at things that weren't drawn in full.
  const shown = opts.marked ? new Set<LodGroup>() : undefined;
  // How visible each exploded node's contents are (1 = fully walked).
  const nodeAlpha = new Map<LodNode, number>();

  const walk = (node: LodNode, alpha: number) => {
    nodeAlpha.set(node, alpha);
    for (const g of node.groups) {
      if (stats) stats.visited++;
      if (!onScreen(g.box)) continue;
      if (drawGroup(g, alpha) && shown) shown.add(g);
    }
    for (const c of node.children) {
      const px = sizeOf(c.box) * scale;
      const a = alpha * fade(px, LOD.sheetInsidePx, LOD.sheetInsidePx * LOD.fadeBand);
      if (a <= 0 || !onScreen(c.box)) {
        if (stats) stats.skippedSheets++;
        continue;
      }
      walk(c, a);
    }
  };

  /** Draws one object at the detail its size allows; true when something of it was drawn in full. */
  const drawGroup = (g: LodGroup, alpha: number): boolean => {
    switch (g.kind) {
      case "paper":
        for (const p of g.prims) push(out, p, alpha);
        return true;
      case "wire":
      case "note": {
        const px = sizeOf(g.box) * scale;
        for (const p of g.prims) {
          if (p.t === "text") push(out, p, alpha * textAlpha(p.size * scale, p.role, dpr));
          else if (px >= LOD.linePx) push(out, p, alpha);
        }
        return px >= LOD.linePx;
      }
      case "junction":
      case "mark": {
        const px = sizeOf(g.box) * scale;
        const a = alpha * fade(px, LOD.junctionPx, LOD.junctionPx * LOD.fadeBand);
        for (const p of g.prims) push(out, p, a);
        return a >= 1;
      }
      case "label": {
        const px = sizeOf(g.box) * scale;
        const shape = alpha * fade(px, LOD.partBoxPx, LOD.partBoxPx * LOD.fadeBand);
        for (const p of g.prims) push(out, p, p.t === "text" ? alpha * textAlpha(p.size * scale, p.role, dpr) : shape);
        return shape >= 1;
      }
      case "part":
      case "sheet": {
        const d = sizeOf(g.body) * scale;
        if (g.power) {
          // Its own lines at any size above the floor, never a box (a handful of segments: cheap).
          const shape = alpha * fade(d, LOD.powerNonePx, LOD.powerNonePx * LOD.fadeBand);
          for (const p of g.prims) {
            if (p.t === "text") push(out, p, alpha * textAlpha(p.size * scale, p.role, dpr));
            else push(out, p, shape);
          }
          return shape >= 1;
        }
        const full = fade(d, LOD.partBoxPx, LOD.partBoxPx * LOD.fadeBand);
        const asBox = (1 - full) * fade(d, LOD.partDotPx, LOD.partDotPx * LOD.fadeBand);
        const asDot = (1 - full) * (1 - fade(d, LOD.partDotPx, LOD.partDotPx * LOD.fadeBand)) * fade(d, LOD.partNonePx, LOD.partNonePx * 2);
        const role: Role = g.kind === "sheet" ? "sheet" : "body";
        // A sheet's own box line is its body: it stays drawn as a line while it is a box.
        if (asBox > 0.01) out.push({ t: "box", box: g.body, role, a: alpha * asBox, g });
        if (asDot > 0.01) out.push({ t: "dot", c: centre(g.body), px: 1, role, a: alpha * asDot, g });
        if (full <= 0) return false;
        const pins = full * fade(d, LOD.pinPx, LOD.pinPx * LOD.fadeBand);
        for (const p of g.prims) {
          if (p.role === "sheetName") continue;
          const isPin = p.role === "pin" || (p.role === "sheetPin" && p.t !== "text");
          if (p.t === "text") push(out, p, alpha * full * textAlpha(p.size * scale, p.role, dpr));
          else push(out, p, alpha * (isPin ? pins : full));
        }
        if (g.kind === "sheet") {
          const name = g.name;
          if (name) {
            // Its exploded contents, when they're drawn at this zoom (the name then goes above them).
            const node = g.child;
            const contents = node && onScreen(node.box) && sizeOf(node.box) * scale > LOD.sheetInsidePx ? node.content : undefined;
            // Same zoom as last frame (a pan): the placement hasn't changed.
            let names = nameCache.get(g);
            if (!names || names.scale !== scale || names.dpr !== dpr || names.contents !== contents) {
              names = { scale, dpr, contents, items: placeSheetName(name, g.body, g.prims, scale, { dpr, free: (b) => freeIn(g, b), ...(contents ? { contents } : {}) }) };
              nameCache.set(g, names);
            }
            for (const t of names.items) push(out, t.p, alpha * full * t.a);
          }
        }
        return full >= 1;
      }
    }
  };

  walk(idx.root, 1);

  // Pointed-at things always show: full detail when visible, else a marker.
  if (opts.marked) {
    for (const key of opts.marked) {
      for (const g of idx.byKey.get(lookupKey(key)) ?? []) {
        if (shown!.has(g) || !onScreen(g.box)) continue;
        shown!.add(g);
        const visibleNode = nodeAlpha.get(g.node) ?? 0;
        if (visibleNode >= 1 && sizeOf(g.body) * scale >= LOD.markerPx) {
          // Its sheet is walked and it's big enough: draw it in full, whatever its own fade says.
          for (const p of g.prims) if (p.t !== "text" || p.size * scale >= readablePx(dpr)) out.push({ t: "prim", p, a: 1 });
        } else out.push({ t: "marker", c: centre(g.body), px: LOD.markerPx, g });
      }
    }
  }
  if (stats) stats.items += out.length;
  return out;
}

/** Tint keys name pins as "id|pin" (or "<path>|id|pin"); the index has whole objects. */
function lookupKey(key: string): string {
  if (key.startsWith("/")) {
    const i = key.indexOf("|");
    const j = key.indexOf("|", i + 1);
    return j > 0 ? key.slice(0, j) : key;
  }
  const i = key.indexOf("|");
  return i > 0 ? key.slice(0, i) : key;
}

/** Line height for wrapped names, as a fraction of the text size. FITTED. */
const LINE = 1.3;

/**
 * Where a sub-sheet's name is drawn at this zoom (item 14, D0149). `name` is the scene's sheetName
 * prim (KiCad's place: above the box's top-left corner, at the sheet's name size), `box` the sheet
 * box, `prims` the box's other prims (its pin names are kept clear of).
 *
 * The size here is `LOD.sheetNamePx` (12 px, any screen), not the general readable minimum.
 *
 * - At least 12 px where KiCad puts it: drawn there, unchanged.
 * - Smaller there: drawn inside the box, centred, at 12 px (or at KiCad's size while
 *   that is still bigger), wrapped at spaces or shrunk to fit between the box lines and the pin names,
 *   above the exploded contents when there are some. The two cross-fade over the fade band.
 * - Can't fit inside at 12 px: not drawn, the box alone shows (hover still names it).
 */
export function placeSheetName(
  name: Extract<Prim, { t: "text" }>,
  box: Box,
  prims: Prim[],
  scale: number,
  o: { dpr?: number; contents?: Box; free?: (b: Box) => boolean } = {},
): { p: Extract<Prim, { t: "text" }>; a: number }[] {
  // Sub-sheet names have their own minimum (item 21); `dpr` is kept for callers but doesn't lower it.
  void o.dpr;
  const R = LOD.sheetNamePx;
  const kicadPx = name.size * scale;
  // 0 at KiCad's place, 1 inside the box.
  const t = 1 - fade(kicadPx, R, R * LOD.fadeBand);
  const out: { p: Extract<Prim, { t: "text" }>; a: number }[] = [];
  const outside = (1 - t) * fade(kicadPx, R * 0.999, R);
  if (outside > 0) out.push({ p: name, a: outside });
  if (t <= 0) return out;
  const want = Math.max(name.size, R / scale);
  // The biggest it could be: as that nears the readable minimum (zooming out), it fades out.
  const room = fitInside(name.text, box, prims, scale, Infinity, o.contents);
  if (!room || room.size * scale < R) {
    // No room inside an exploded box (its contents fill it): KiCad's place, at the readable size,
    // when nothing else is drawn there.
    const above = { ...name, size: want };
    const w = textWidth(name.text, want);
    const x0 = name.h === "left" ? name.at.x : name.h === "right" ? name.at.x - w : name.at.x - w / 2;
    // Only for an exploded box: one with nothing inside it has its name dropped instead (Ben's rule).
    if (o.contents && o.free?.({ min: { x: x0, y: name.at.y - want }, max: { x: x0 + w, y: name.at.y } })) out.push({ p: above, a: t });
    return out;
  }
  const fit = room.size > want ? fitInside(name.text, box, prims, scale, want, o.contents)! : room;
  const a = t * fade(room.size * scale, R, R * 1.25);
  if (a <= 0) return out;
  fit.lines.forEach((text, i) => {
    out.push({ p: { ...name, text, size: fit.size, at: { x: fit.cx, y: fit.cy + (i - (fit.lines.length - 1) / 2) * fit.size * LINE }, h: "center", v: "center" }, a });
  });
  return out;
}

/** The biggest size ≤ `want` (mm) at which `text` fits inside the box's free area, and its lines. */
export function fitInside(text: string, box: Box, prims: Prim[], scale: number, want: number, contents?: Box): { size: number; lines: string[]; cx: number; cy: number } | undefined {
  // Clear of the box's own line by a few pixels.
  const pad = Math.max(3 / scale, 0.3);
  let left = box.min.x + pad, right = box.max.x - pad;
  let top = box.min.y + pad, bottom = box.max.y - pad;
  // Pin names and pin markers sit along the left and right edges: keep their columns clear.
  for (const p of prims) {
    if (p.role !== "sheetPin") continue;
    const b = emptyBox();
    growPrim(b, p);
    // Pins on the top or bottom edge (taller than wide): keep a band clear there instead.
    if (b.max.y - b.min.y > b.max.x - b.min.x) {
      if (b.max.y - box.min.y < box.max.y - b.min.y) top = Math.max(top, b.max.y + pad);
      else bottom = Math.min(bottom, b.min.y - pad);
    } else if (b.max.x - box.min.x < box.max.x - b.min.x) left = Math.max(left, b.max.x + pad);
    else right = Math.min(right, b.min.x - pad);
  }
  // Exploded contents fill the middle: the name goes in the band above them.
  if (contents && Number.isFinite(contents.min.y)) bottom = Math.min(bottom, contents.min.y - pad);
  const w = right - left, h = bottom - top;
  if (w <= 0 || h <= 0) return undefined;
  const words = text.split(/\s+/).filter(Boolean);
  let best: { size: number; lines: string[] } | undefined;
  for (let k = 1; k <= Math.max(words.length, 1); k++) {
    const lines = wrap(words, k);
    const longest = Math.max(...lines.map((l) => textWidth(l, 1)));
    const size = Math.min(want, w / Math.max(longest, 1e-9), h / (lines.length * LINE));
    if (!best || size > best.size + 1e-9) best = { size, lines };
    if (size >= want) break;
  }
  if (!best || best.size <= 0) return undefined;
  return { ...best, cx: (left + right) / 2, cy: (top + bottom) / 2 };
}

/** Words into `k` lines of about equal length (greedy on the target width). */
function wrap(words: string[], k: number): string[] {
  if (k <= 1 || words.length <= 1) return [words.join(" ")];
  const total = words.join(" ").length;
  const target = total / k;
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    if (cur && (cur.length + 1 + w.length > target * 1.15) && lines.length < k - 1) (lines.push(cur), (cur = w));
    else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

/** What is under a point (sheet mm), the smallest, including objects inside exploded sub-sheets; `named`: only things with a name (hover names). */
export function lodHit(scene: Scene, at: Point, slackMm = 0, named = false): LodGroup | undefined {
  const idx = lodIndex(scene);
  let best: { g: LodGroup; area: number } | undefined;
  const inside = (b: Box) => at.x >= b.min.x - slackMm && at.x <= b.max.x + slackMm && at.y >= b.min.y - slackMm && at.y <= b.max.y + slackMm;
  const walk = (n: LodNode) => {
    for (const g of n.groups) {
      if (g.kind === "paper" || (named && !g.label) || !inside(g.body)) continue;
      const area = (g.body.max.x - g.body.min.x + slackMm) * (g.body.max.y - g.body.min.y + slackMm);
      if (!best || area < best.area) best = { g, area };
    }
    for (const c of n.children) if (inside(c.box)) walk(c);
  };
  walk(idx.root);
  return best?.g;
}
