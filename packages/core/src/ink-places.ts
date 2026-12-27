/**
 * One Draw for the whole app (D0107): a stroke is drawn over whatever is on
 * screen and split into one piece per *place* it crosses. A place is a
 * schematic sheet, a board side, a PDF page, a window with no coordinates of
 * its own, or the app window (InkSpace). Each piece is stored in its place's
 * own units, so it pans, zooms and scrolls with what it was drawn on.
 *
 * Plain geometry, portable (D0019): the app says which place a screen point is
 * in and how to map it (`InkPlaces`); this file does the splitting and the
 * bookkeeping that doesn't need a screen.
 */
import type { Anchor } from "./overlays.ts";
import type { InkPoint, InkSpace, Stroke } from "./sketch.ts";

type Pt = { x: number; y: number };

/**
 * Text files (D0142): ink in a file is kept in px of the file viewer at 100 % zoom: x from the start of
 * the text, y from the top of line 1, one line FILE_LINE_PX high and one character about FILE_CHAR_PX wide
 * (the viewer's 12.5 px DejaVu Sans Mono, 0.6 em; FITTED). So ink stays on its lines when the
 * file scrolls, and an agent can say "lines 2–3".
 */
export const FILE_LINE_PX = 18;
export const FILE_CHAR_PX = 7.5;
/** The 1-based line a file-space y is on. */
export const fileLineAt = (y: number) => Math.max(1, Math.floor(y / FILE_LINE_PX) + 1);
/** The box round lines `from`…`to` (1-based) of a file, `cols` characters wide, with a little room. */
export function fileLinesBox(from: number, to: number, cols: number): { x: number; y: number; w: number; h: number } {
  const a = Math.max(1, Math.min(from, to)), b = Math.max(from, to);
  return { x: -6, y: (a - 1) * FILE_LINE_PX - 2, w: Math.max(4, cols) * FILE_CHAR_PX + 12, h: (b - a + 1) * FILE_LINE_PX + 4 };
}

/** A stable key per place: ink in the same place is described and shown together. */
export function inkSpaceKey(s: InkSpace): string {
  switch (s.type) {
    case "sheet":
      return `sheet:${s.path}`;
    case "board":
      return `board:${s.side}`;
    case "pdf":
      return `pdf:${s.doc}#${s.page}`;
    case "panel":
      return `panel:${s.panel}`;
    case "screen":
      return "screen";
    case "scratch":
      return `scratch:${s.page}`;
    case "file":
      return `file:${s.path}`;
    case "web":
      return `web:${webInkUrl(s.url)}`;
    case "view":
      return viewInkKey(s);
  }
}

/**
 * The key of ink on a 3D view (D0227): the item and the camera it was drawn from (position and target,
 * to 0.01 mm), so ink drawn from two cameras is two places, and the same camera is the same place.
 */
export function viewInkKey(s: Extract<InkSpace, { type: "view" }>): string {
  const n = (v: number) => String(Math.round(v * 100) / 100);
  return `view:${s.item}@${[...s.camera.position, ...s.camera.target].map(n).join(",")}`;
}

/**
 * The address ink on a web page is kept under (D0146): the page's address without its `#…`
 * part (a jump within the page is the same page, scrolled). Not a URL: as given.
 */
export function webInkUrl(url: string): string {
  const i = url.indexOf("#");
  return i < 0 ? url : url.slice(0, i);
}

export const sameInkSpace = (a: InkSpace, b: InkSpace) => inkSpaceKey(a) === inkSpaceKey(b);

/** Ink on the design itself (a sheet or the board): described by what it marks, saved with the design. */
export const isDesignSpace = (s: InkSpace): s is Extract<InkSpace, { type: "sheet" | "board" }> => s.type === "sheet" || s.type === "board";

/**
 * How long ink in a place is kept: on the design and on a PDF page it is saved with the design;
 * over a window or the app window it is kept while the design is open, not saved (window ids
 * change from one visit to the next, so it couldn't be put back where it was).
 */
export const inkLifetime = (s: InkSpace): "persisted" | "session" => (s.type === "panel" || s.type === "screen" ? "session" : "persisted");

function boxOfPoints(points: Pt[]): { a: Pt; b: Pt } {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  return { a: { x: Math.min(...xs), y: Math.min(...ys) }, b: { x: Math.max(...xs), y: Math.max(...ys) } };
}

/** The overlay anchor for a stroke in a place: its box on a sheet, its centre elsewhere. */
export function inkAnchor(space: InkSpace, s: Pick<Stroke, "points">): Anchor {
  const { a, b } = boxOfPoints(s.points);
  const at = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
  switch (space.type) {
    case "sheet":
      return { type: "region", a, b, path: space.path };
    case "board":
      return { type: "boardPoint", at, side: space.side };
    case "pdf":
      return { type: "page", doc: space.doc, page: space.page, at };
    case "panel":
      return { type: "screen", panel: space.panel, at };
    case "screen":
      return { type: "screen", at };
    case "scratch":
      return { type: "scratch", page: space.page, at };
    case "file":
      return { type: "file", path: space.path, line: fileLineAt(at.y), at };
    case "web":
      return { type: "webPage", url: webInkUrl(space.url), at };
    case "view":
      // A 3D view's ink is on the view, not the model (D0224 §5): anchored like a window's, by the item shown.
      return { type: "screen", panel: `view:${space.item}`, at };
  }
}

/** What the app knows about the places on screen, for splitting a stroke drawn in screen px. */
export interface InkPlaces {
  /** The place a screen point is in (a key the other functions take), or none (a gap between windows). */
  at(p: Pt): string | undefined;
  space(key: string): InkSpace;
  /** Screen px → the place's units; works outside the place too (a rectangle's far corner). */
  toSpace(key: string, p: Pt): Pt;
  /** Screen px per unit of the place, now (for widths and text sizes). */
  pxPerUnit(key: string): number;
}

export interface InkPiece {
  key: string;
  space: InkSpace;
  /** In the place's units. */
  stroke: Stroke;
}

const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);
const lerp = (a: InkPoint, b: InkPoint, t: number): InkPoint => {
  const p: InkPoint = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
  if (a.p !== undefined || b.p !== undefined) p.p = ((a.p ?? b.p)! + ((b.p ?? a.p)! - (a.p ?? b.p)!) * t);
  return p;
};

/** The last point on a → b still in place `key` (a is in it, b isn't): where the stroke leaves it. */
function edge(a: InkPoint, b: InkPoint, key: string, places: InkPlaces, from: "a" | "b"): InkPoint {
  let lo = 0, hi = 1; // lo: in `key` (from a's side), hi: not
  for (let i = 0; i < 10; i++) {
    const m = (lo + hi) / 2;
    const inside = places.at(lerp(a, b, from === "a" ? m : 1 - m)) === key;
    if (inside) lo = m;
    else hi = m;
  }
  return lerp(a, b, from === "a" ? lo : 1 - lo);
}

type Run = { key: string; points: InkPoint[] };

/** Consecutive points in the same place, extended to where the stroke crosses each place's edge. */
function runsOf(points: InkPoint[], places: InkPlaces): Run[] {
  const keys = points.map((p) => places.at(p));
  const runs: Run[] = [];
  let cur: Run | undefined;
  for (let i = 0; i < points.length; i++) {
    const k = keys[i], p = points[i]!;
    if (cur && k === cur.key) {
      cur.points.push(p);
      continue;
    }
    // Leaving a place: end its run at the edge.
    if (cur) {
      cur.points.push(edge(points[i - 1]!, p, cur.key, places, "a"));
      cur = undefined;
    }
    if (k === undefined) continue;
    // Entering a place: start at its edge.
    cur = { key: k, points: i > 0 ? [edge(points[i - 1]!, p, k, places, "b"), p] : [p] };
    runs.push(cur);
  }
  return runs;
}

/** Screen px of a stroke over a minor place (a window's toolbar) between two views, below which it's only passing through (FITTED). */
const PASSING_PX = 80;
const runLength = (pts: Pt[]) => pts.reduce((s, p, i) => (i ? s + dist(pts[i - 1]!, p) : 0), 0);

/**
 * Split a stroke drawn in screen px into pieces, one per place it crosses, each in that place's
 * units. Freehand strokes and lines/arrows are cut where they cross a window's edge (an arrow keeps
 * its head on the piece with the tip; the others become lines). Rectangles, ellipses, steps and
 * text aren't cut: they go to the place their middle is in. Bits in no place (the gap between two
 * windows) are dropped, unless the whole stroke is in none: then it goes to `fallback`, if given.
 * With `minor` (places that are a window's chrome around a view, e.g. its toolbar), short bits
 * over a minor place are dropped when the stroke also crosses real views.
 * Pieces of one stroke share its id with ".1", ".2"… after it, so they can be told apart and
 * recognised as one stroke later (inkCrossings).
 */
export function splitStroke(s: Stroke, places: InkPlaces, fallback?: string, opts: { minor?(key: string): boolean } = {}): InkPiece[] {
  const piece = (key: string, points: InkPoint[], extra: Partial<Stroke> = {}) => pieceIn(s, places, key, points, extra);
  let parts: (ReturnType<typeof piece> & { px?: number })[] = [];
  const shape = s.shape;
  if (shape === "rect" || shape === "ellipse" || shape === "step" || shape === "text") {
    const a = s.points[0]!, b = s.points[1] ?? a;
    const key = places.at({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }) ?? places.at(a) ?? places.at(b) ?? fallback;
    if (key !== undefined) parts = [piece(key, s.points)];
  } else if (shape === "line" || shape === "arrow") {
    const a = s.points[0]!, b = s.points[1] ?? a;
    const n = Math.max(2, Math.min(96, Math.ceil(dist(a, b) / 4)));
    const runs = runsOf(Array.from({ length: n + 1 }, (_, i) => lerp(a, b, i / n)), places).filter((r) => dist(r.points[0]!, r.points.at(-1)!) >= 4);
    parts = runs.map((r, i) => ({ ...piece(r.key, [r.points[0]!, r.points.at(-1)!], shape === "arrow" && i < runs.length - 1 ? { shape: "line" } : {}), px: runLength(r.points) }));
    if (!parts.length && fallback !== undefined) parts = [piece(fallback, s.points)];
  } else {
    let runs = runsOf(s.points, places);
    // Stray bits at an edge (a pixel or two in the next window) aren't worth a piece of their own.
    if (runs.length > 1) runs = runs.filter((r) => runLength(r.points) >= 3) as Run[];
    if (!runs.length) {
      const k = places.at(s.points[0]!) ?? fallback;
      if (k !== undefined) parts = [piece(k, s.points)];
    } else parts = runs.map((r) => ({ ...piece(r.key, r.points), px: runLength(r.points) }));
  }
  // A stroke from one view to another passing over a toolbar or a title bar on its way: that bit isn't a place it was drawn on.
  if (opts.minor && parts.some((p) => !opts.minor!(p.key))) parts = parts.filter((p) => !opts.minor!(p.key) || (p.px ?? Infinity) >= PASSING_PX);
  return parts.map(({ px: _px, ...p }, i) => ({ ...p, stroke: { ...p.stroke, id: parts.length > 1 ? `${s.id}.${i + 1}` : s.id } as Stroke }));
}

/** Points of a stroke in one place's units. */
function pieceIn(s: Stroke, places: InkPlaces, key: string, points: InkPoint[], extra: Partial<Stroke> = {}): Omit<InkPiece, "stroke"> & { stroke: Omit<Stroke, "id"> } {
  const k = places.pxPerUnit(key) || 1;
  const { id: _id, ...rest } = s;
  void _id;
  const out: Omit<Stroke, "id"> = { ...rest, ...extra, width: s.width / k, points: points.map((p) => ({ ...places.toSpace(key, p), ...(p.p !== undefined ? { p: p.p } : {}) })) };
  if (s.size !== undefined) out.size = s.size / k;
  return { key, space: places.space(key), stroke: out };
}

/** The whole stroke in one place, also where it runs out of it (Qixi Q0088: one started on a 3D window is that window's). */
export function wholeStroke(s: Stroke, places: InkPlaces, key: string): InkPiece {
  const p = pieceIn(s, places, key, s.points);
  return { ...p, stroke: { ...p.stroke, id: s.id } as Stroke };
}

/** The stroke a piece came from (pieces of one stroke are "<id>.1", "<id>.2"…). */
export const strokeOrigin = (id: string) => id.replace(/\.\d+$/, "");

/**
 * Strokes that cross from one place into another, in words: `One stroke goes from the top sheet
 * to the board (top side).` Places are given in the order they're shown; `name` is how each is
 * called ("the top sheet", "page 2 of lm317.pdf").
 */
export function inkCrossings(places: { name: string; strokes: Pick<Stroke, "id">[] }[]): string {
  const where = new Map<string, { names: string[]; order: number[] }>();
  places.forEach((pl) => {
    for (const s of pl.strokes) {
      if (!/\.\d+$/.test(s.id)) continue;
      const o = strokeOrigin(s.id), n = Number(s.id.slice(o.length + 1));
      const w = where.get(o) ?? { names: [], order: [] };
      if (!w.names.includes(pl.name)) (w.names.push(pl.name), w.order.push(n));
      where.set(o, w);
    }
  });
  const routes = new Map<string, number>();
  for (const w of where.values()) {
    if (w.names.length < 2) continue;
    const names = w.names.map((n, i) => ({ n, o: w.order[i]! })).sort((a, b) => a.o - b.o).map((x) => x.n);
    const route = names.length === 2 ? `from ${names[0]} to ${names[1]}` : `across ${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
    routes.set(route, (routes.get(route) ?? 0) + 1);
  }
  return [...routes].map(([r, n]) => `${n === 1 ? "One stroke goes" : `${n} strokes go`} ${r}.`).join(" ");
}

/** "page 3 of lm317.pdf", "the BOM table window", "the app window": a place that isn't on the design. */
export function placeName(s: InkSpace): string {
  switch (s.type) {
    case "sheet":
      return `sheet ${s.path}`;
    case "board":
      return `the board (${s.side} side)`;
    case "pdf":
      return `page ${s.page} of ${s.name ?? s.doc}`;
    case "panel":
      return `the ${s.title ?? s.view} window`;
    case "screen":
      return "the app window";
    case "scratch":
      return `whiteboard ${s.name ? `"${s.name}"` : s.page}`;
    case "file":
      return `the file ${s.name ?? s.path.replace(/^(disk:(design|workspace|source):|folder:)/, "")}`;
    case "web":
      return `the web page ${s.title ? `"${s.title}" (${s.url})` : s.url}`;
    case "view":
      return `the 3D view of ${s.title ?? s.item}`;
  }
}

/** A word shown on a web page and its box, in the page's CSS px from the document's top-left (D0146). */
export interface PageWord {
  t: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The words on a web page under a box (in page px), as lines top to bottom: the words whose middle
 * is in the box, joined when they're on the same line. For describing ink on a web page (D0146):
 * the desktop app reads the words and their boxes from the page when the drawing is shown to the chat.
 */
export function wordsInBox(words: PageWord[], box: { min: Pt; max: Pt }, max = 12): string[] {
  const hit = words
    .filter((w) => {
      const cx = w.x + w.w / 2, cy = w.y + w.h / 2;
      return cx >= box.min.x && cx <= box.max.x && cy >= box.min.y && cy <= box.max.y;
    })
    .sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: { y: number; h: number; words: PageWord[] }[] = [];
  for (const w of hit) {
    const line = lines.find((l) => Math.abs(l.y + l.h / 2 - (w.y + w.h / 2)) < Math.max(4, Math.min(l.h, w.h) / 2));
    if (line) line.words.push(w);
    else lines.push({ y: w.y, h: w.h, words: [w] });
  }
  return lines.slice(0, max).map((l) => l.words.sort((a, b) => a.x - b.x).map((w) => w.t).join(" "));
}
