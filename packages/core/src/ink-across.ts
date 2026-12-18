/**
 * A stroke drawn across windows, kept once (Qixi Q0030, batch 35 t9; amends Q0024 and D0460).
 *
 * Draw lays one see-through canvas over each OS window, and a stroke is drawn whole wherever it goes (over a
 * window's title bar, the gap between two windows). When it's finished, the app works out every place it touches
 * (core `splitStroke`: each window and, in it, the sheet, board, page, file or 3D view under it) and what it marks
 * there (its part, net, pad, line…). A stroke that touches **two or more places** is kept once, as one file in the
 * knowledge base's `chat/ink/` (`across--<id>.json`), with:
 *
 *  - `anchors`, in the order the stroke went through them: each place, the piece of the stroke over it in that
 *    place's own units (as a one-place stroke is kept), its name in words, what it marks, and where the piece was
 *    on screen when it was drawn;
 *  - `stroke`: the whole stroke in the window's px as drawn (people's strokes; an agent's has none);
 *  - the "drawn across" link is the record itself: one id, so the agent reads it as one mark, both places in order.
 *
 * While every place is where it was when the stroke was drawn, the whole stroke shows (`acrossIsWhole`); once one
 * moves, scrolls, zooms or closes, each window shows the piece over its own content.
 *
 * The file has no `kind`, so the knowledge base engine doesn't index it as a node, and the other readers of
 * `chat/ink/` (a cell's ink, `kb.ink`) skip it: they read only their own `format`. Plain data, portable (D0019).
 */
import { z } from "zod";
import { Anchor } from "./overlays.ts";
import { InkSpace, Stroke } from "./sketch.ts";
import { inkSpaceKey } from "./ink-places.ts";

export const INK_ACROSS_FORMAT = "qixi-ink-across";
export const INK_ACROSS_SCHEMA_VERSION = 1;
/** At most this many places per stroke, and points in all (a stroke is drawn by hand: far fewer). */
export const ACROSS_MAX_ANCHORS = 16;
export const ACROSS_MAX_POINTS = 20_000;
/** A kept file is at most this many bytes (batch 35 fix A): a put that would be bigger is refused, a bigger file isn't read. */
export const ACROSS_MAX_BYTES = 1024 * 1024;
/**
 * The longest string anywhere in a stroke across places (batch 35 fix A): a web address or a stroke's words may be
 * long, every other string (ids, names, colours, paths, anchors) short. The shared schemas (`InkSpace`, `Stroke`,
 * `Anchor`) are used elsewhere without limits, so the limits are checked here, on the whole record.
 */
export const ACROSS_MAX_STRING = 1024;
export const ACROSS_MAX_LONG_STRING = 4096;
const LONG_KEYS = new Set(["url", "text"]);
/** The first string longer than allowed, as a path ("anchors.1.space.url"), or undefined. */
export function acrossLongString(v: unknown, path = ""): string | undefined {
  if (typeof v === "string") return v.length > (LONG_KEYS.has(path.split(".").at(-1) ?? "") ? ACROSS_MAX_LONG_STRING : ACROSS_MAX_STRING) ? path || "(value)" : undefined;
  if (Array.isArray(v)) {
    for (let i = 0; i < v.length; i++) {
      const r = acrossLongString(v[i], path ? `${path}.${i}` : String(i));
      if (r) return r;
    }
  } else if (v && typeof v === "object") {
    for (const [k, x] of Object.entries(v)) {
      if (k.length > ACROSS_MAX_STRING) return path ? `${path}.(key)` : "(key)";
      const r = acrossLongString(x, path ? `${path}.${k}` : k);
      if (r) return r;
    }
  }
  return undefined;
}

const Pt = z.object({ x: z.number().finite(), y: z.number().finite() });
/** An id that is safe as part of a file name: letters, digits and dashes. */
export const ACROSS_ID = /^[A-Za-z0-9][A-Za-z0-9-]{5,63}$/;

/** One place a stroke touches. */
export const InkAcrossAnchor = z.object({
  /** The place (a sheet, the board, a PDF page, a window, a file, a 3D view at its camera…). */
  space: InkSpace,
  /** How the place is called ("sheet /root", "the BOM window", "the 3D view of Lid"). */
  name: z.string().max(300),
  /** The piece of the stroke over this place, in the place's units (as a one-place stroke is kept). */
  piece: Stroke,
  /** Where the piece's first point was on screen (window px) and the place's px per unit, when it was drawn. */
  drawnAt: Pt.optional(),
  scale: z.number().positive().finite().optional(),
  /** What the piece marks there, in words ("circled R1", "lines 3–4"). */
  touches: z.array(z.string().max(300)).max(32).default([]),
  /** The parts, pins, nets, pads, lines it marks (core `Anchor`: ids and names only, never a path on disk). */
  marks: z.array(Anchor).max(32).default([]),
});
export type InkAcrossAnchor = z.infer<typeof InkAcrossAnchor>;

/** A stroke across places, as kept. */
export const InkAcross = z.object({
  id: z.string().max(64).regex(ACROSS_ID),
  /** Who drew it, when, a person or an agent (D0016); stamped by the session, never taken from the client. */
  by: z.string().max(200),
  at: z.string().max(40),
  origin: z.enum(["human", "ai"]).default("human"),
  /**
   * Someone other than who drew it changed its shape, words or places (batch 35 fix A, D0016): who and when, stamped
   * by the session. A colour or width change by someone else isn't recorded (it doesn't change what was drawn).
   */
  editedBy: z.string().max(200).optional(),
  editedAt: z.string().max(40).optional(),
  /** The cells it was drawn on (a cell's ink list is a filter on this, D0460). */
  items: z.array(z.string().max(300)).max(ACROSS_MAX_ANCHORS).default([]),
  /** The whole stroke in window px, as drawn; `window` its size then. An agent's stroke has none. */
  stroke: Stroke.optional(),
  window: z.object({ w: z.number().positive(), h: z.number().positive() }).optional(),
  anchors: z.array(InkAcrossAnchor).min(2).max(ACROSS_MAX_ANCHORS),
}).refine((a) => acrossLongString(a) === undefined, { message: `A stroke across windows has a string longer than allowed (${ACROSS_MAX_STRING} characters; addresses and words ${ACROSS_MAX_LONG_STRING})` })
  .refine((a) => (a.stroke?.points.length ?? 0) + a.anchors.reduce((n, x) => n + x.piece.points.length, 0) <= ACROSS_MAX_POINTS, { message: `A stroke across windows has at most ${ACROSS_MAX_POINTS} points` });
export type InkAcross = z.infer<typeof InkAcross>;

export type InkAcrossFile = InkAcross & { format: typeof INK_ACROSS_FORMAT; schemaVersion: number };

/** The file of a stroke across places in `chat/ink/`. */
export const acrossFileName = (id: string) => {
  if (!ACROSS_ID.test(id)) throw new Error(`Not an ink id: ${JSON.stringify(id)}`);
  return `across--${id}.json`;
};
export const isAcrossFileName = (n: string) => /^across--[A-Za-z0-9][A-Za-z0-9-]{5,63}\.json$/.test(n);

/** A file's stroke, or undefined when it isn't one (another format, broken, a newer version). */
export function parseInkAcrossFile(text: string): InkAcross | undefined {
  try {
    const f = JSON.parse(text) as Record<string, unknown>;
    if (!f || f.format !== INK_ACROSS_FORMAT || "kind" in f || f.schemaVersion !== INK_ACROSS_SCHEMA_VERSION) return undefined;
    const { format: _f, schemaVersion: _v, ...rest } = f;
    const r = InkAcross.safeParse(rest);
    return r.success ? r.data : undefined;
  } catch {
    return undefined;
  }
}

/** The id in a file name `across--<id>.json` (undefined when the name isn't one). */
export const acrossIdOfFileName = (n: string): string | undefined => (isAcrossFileName(n) ? n.slice("across--".length, -".json".length) : undefined);

/**
 * What a stroke is, without who drew it or changed it and when (the stamps), as one canonical string: to tell a
 * stroke kept again unchanged (undo, redo) from a changed one. `looks: false` also leaves out colour and width.
 */
export function acrossContent(a: InkAcross, opts: { looks?: boolean } = {}): string {
  const looks = opts.looks ?? true;
  const piece = (s: Stroke) => {
    const { by: _b, color, width, ...rest } = s;
    return looks ? { ...rest, color, width } : rest;
  };
  const body = {
    items: a.items,
    stroke: a.stroke ? piece(a.stroke) : null,
    window: a.window ?? null,
    anchors: a.anchors.map((x) => ({ ...x, piece: piece(x.piece) })),
  };
  return stableJson(body);
}
function stableJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stableJson).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${stableJson((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v);
}

export const inkAcrossText = (a: InkAcross): string => `${JSON.stringify({ format: INK_ACROSS_FORMAT, schemaVersion: INK_ACROSS_SCHEMA_VERSION, ...a }, null, 1)}\n`;

/** A piece's id as the ink layer shows it: the stroke's id, then ".1", ".2"… in the order drawn (as `splitStroke`). */
export const acrossPieceId = (a: Pick<InkAcross, "id">, i: number) => `${a.id}.${i + 1}`;

/** The places a stroke touches, by key, in order (a place it went through twice counts once). */
export const acrossPlaces = (a: Pick<InkAcross, "anchors">): string[] => [...new Set(a.anchors.map((x) => inkSpaceKey(x.space)))];

/** Where a piece is now: its first point on screen and its place's px per unit; undefined when the place isn't shown. */
export type AcrossNow = (anchor: InkAcrossAnchor, i: number) => { at: { x: number; y: number }; scale: number } | undefined;

/**
 * Whether the stroke shows whole: it has its whole stroke, and every piece is where it was drawn, to `tol` px
 * (FITTED: a re-layout of a px or so isn't a move) and its place at the same zoom (1 %). Otherwise each window
 * shows its own piece.
 */
export function acrossIsWhole(a: InkAcross, now: AcrossNow, tol = 1.5): boolean {
  if (!a.stroke) return false;
  return a.anchors.every((x, i) => {
    if (!x.drawnAt || !x.scale) return false;
    const n = now(x, i);
    return !!n && Math.hypot(n.at.x - x.drawnAt.x, n.at.y - x.drawnAt.y) <= tol && Math.abs(n.scale - x.scale) <= x.scale * 0.01;
  });
}

/**
 * The stroke as the agent reads it: one mark, the places in order. E.g. `One stroke by Ben (2026-12-12 21:04)
 * drawn across 2 places, in order: 1. sheet /root: circled R1; 2. the board (top side): near pad R1.1.`
 */
export function acrossWords(a: InkAcross): string {
  const when = a.at.slice(0, 16).replace("T", " ");
  const places = a.anchors.map((x, i) => `${i + 1}. ${x.name}${x.touches.length ? `: ${x.touches.join("; ")}` : ""}`);
  const arrow = (a.stroke ?? a.anchors.at(-1)?.piece)?.shape === "arrow";
  const edited = a.editedBy ? `, changed by ${a.editedBy}${a.editedAt ? ` (${a.editedAt.slice(0, 16).replace("T", " ")})` : ""}` : "";
  return `One ${arrow ? "arrow" : "stroke"} by ${a.by}${a.origin === "ai" ? " (an agent)" : ""} (${when}${edited}) drawn across ${acrossPlaces(a).length} places, in order: ${places.join("; ")}. [ink ${a.id}]`;
}

/** Cut down to what a reader needs: the places it touches match `keep` (a place key), or `items` names the cell. */
export const acrossIn = (a: InkAcross, keep: (key: string) => boolean, item?: string) => a.anchors.some((x) => keep(inkSpaceKey(x.space))) || (item !== undefined && a.items.includes(item));
