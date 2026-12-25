/**
 * Ink and whiteboards kept in a knowledge base, with no design open (batch 9 contract, D0224). Portable
 * (D0019). Today ink lives in a design's overlays and whiteboards in its `whiteboards/` folder; Niulang has
 * no Zhinü design, only a knowledge base, so these methods keep both there. Not yet part of `Methods`:
 * batch 9's S1 adds them (and their handlers) to the session; S2 builds the web side on the same shapes.
 */
import { z } from "zod";
import { type InkInfo, type Sketch, SketchShape, Stroke } from "./sketch.ts";
import type { InkAcross } from "./ink-across.ts";

// `CameraView` and `ViewInkSpace` live in sketch.ts with the other ink spaces (batch 9, D0227): `InkSpace` includes `view`.
export { CameraView, ViewInkSpace } from "./sketch.ts";

const V3 = z.tuple([z.number(), z.number(), z.number()]);
const SnapWhat = z.enum(["corner", "middle", "centre"]);

/**
 * Where a stroke drawn on a 3D view is in the model (Niulang D0220, batch 25 L4; ink file v2). One per stroke of
 * a mark on a view space, by stroke id; a stroke with none is 2D view ink as before (a ghost from other cameras).
 * `points` are model mm (the item's frame as the view shows it), one per point of the stroke as drawn (a drawn
 * shape's outline: `inkPoints` in the app), so every camera can draw it. Kinds:
 * - `surface`: cast from the drawing camera onto the faces it crosses (a 3D polyline on them);
 * - `hung`: off the part (or ambiguous), on a plane facing the drawing camera at the nearest geometry's depth;
 *   drawn as a ghost from other cameras;
 * - `ring`: a circle round a hole, a ring about its axis; `arrow`: an arrow into / out of a face, along its
 *   normal; `segment`: a line from snap point to snap point, between exactly those; `marker`: a circle round a
 *   corner, a ring hung on it;
 * - `flat`: the person said "keep it flat": 2D view ink, as before L4 (no points).
 * Portable (Zhinü D0019); the reading is code (niulang-core `embedInk`), no model (hard rule 1).
 */
/**
 * What a stroke lies on (Niulang 0222, d3; ink file v3): a face of a body as Niulang's refs and mates name faces (its
 * named ref when it has one, else its fingerprint, as `matchFaces` finds a face again), and the face's frame when the
 * stroke was last placed. After a recompute the face is found again and the stroke moves with its frame.
 */
export const InkFace = z.object({
  /** The body as the view keys it (an assembly: instance and body). */
  body: z.string(),
  /** The face's named ref (Niulang D0003), when it has one: found by id after a recompute. */
  ref: z.string().optional(),
  /** The ref's name, for words ("Top of Plate"). */
  name: z.string().optional(),
  /** The face as Niulang fingerprints it (`FaceFingerprint`): found again by `matchFaces` when there is no ref. */
  face: z.object({ surface: z.enum(["plane", "cylinder", "other"]), area: z.number(), centroid: V3, normal: V3.optional(), axis: V3.optional(), radius: z.number().optional() }),
  /** A cylinder's frame sits at this end of it (so a ring on a hole's top rim stays on the top rim when the plate gets thicker). */
  end: z.enum(["lo", "hi"]).optional(),
  /** The face's frame (origin, x and z axes, model mm) where the stroke's points are now. */
  frame: z.object({ o: V3, x: V3, z: V3 }),
});
export type InkFace = z.infer<typeof InkFace>;

/** Who turned Show through on for a stroke, and when (Niulang 0222; provenance, D0016). */
export const InkThrough = z.object({ by: z.string(), at: z.string(), origin: z.enum(["human", "ai"]).default("human") });

export const InkWorld = z.object({
  stroke: z.string(),
  /** `text` (Niulang 0222): a text or step number lying on a face (`text.on: "face"`) or on the plane it was drawn in;
   * `hole`: a cross, tick or dot drawn on a hole, kept on its axis and drawn at its open end(s). */
  kind: z.enum(["surface", "hung", "ring", "arrow", "segment", "marker", "flat", "text", "hole"]),
  points: z.array(V3).default([]),
  /** What it read, in words with the exact points ("a ring about the Ø6 hole at (10, 0, 20), axis Z"). */
  words: z.string().default(""),
  ring: z.object({ center: V3, axis: V3, radius: z.number(), hole: z.number() }).optional(),
  arrow: z.object({ at: V3, normal: V3, length: z.number(), out: z.boolean() }).optional(),
  segment: z.object({ from: V3, to: V3, fromWhat: SnapWhat, toWhat: SnapWhat, length: z.number() }).optional(),
  marker: z.object({ at: V3, what: SnapWhat }).optional(),
  /** `hung`: the plane it hangs on (through `origin`, facing the drawing camera along `normal`). */
  plane: z.object({ origin: V3, normal: V3 }).optional(),
  /** `text`: where it lies (its top left, or a step's centre), its plane's normal and the text's right, and its size. */
  text: z.object({ at: V3, normal: V3, right: V3, mmPerPx: z.number(), on: z.enum(["face", "plane"]) }).optional(),
  /** `hole`: the hole's centre (at the end drawn on), axis, size, and the ends (centres) the mark is drawn at. */
  hole: z.object({ center: V3, axis: V3, diameter: z.number(), depth: z.number(), through: z.boolean(), ends: z.array(V3) }).optional(),
  /** What it lies on (Niulang 0222; v3): the faces, and per point which one (`on`, -1: none, stays in mm). No `on`:
   * every point follows the first face; a `segment`'s ends follow the first and second. */
  anchors: z.array(InkFace).optional(),
  on: z.array(z.number().int()).optional(),
  /** Its face is gone after a change: it stays where it last was, drawn dimmed, and the agent is told. */
  lost: z.boolean().optional(),
  /** Show through (Niulang 0222): drawn see-through when the part is in front of it, as hung notes are. */
  through: InkThrough.optional(),
});
export type InkWorld = z.infer<typeof InkWorld>;

/** One kept ink mark in a knowledge base (one overlay's worth): strokes, where, who. */
export const KbInk = z.object({
  id: z.string(),
  /** `InkSpace` or `ViewInkSpace` as JSON; the space key (`inkSpaceKey`) files it. */
  space: z.record(z.string(), z.unknown()),
  strokes: z.array(Stroke).min(1),
  /** Who drew it, when, human or agent (D0016). */
  by: z.string(),
  at: z.string(),
  origin: z.enum(["human", "ai"]).default("human"),
  /** Ink on a 3D view: where its strokes are in the model (Niulang D0220, file v2). Absent: 2D view ink. */
  world: z.array(InkWorld).optional(),
});
export type KbInk = z.infer<typeof KbInk>;

export interface KbInkMethods {
  /** Ink kept for one space (by its key), oldest first. */
  "kb.ink.get": { params: { space: string }; result: { ink: KbInk[] } };
  /** Keep ink; the session stamps `by`/`at`/`origin` from the connection's actor. */
  /** `world`: a 3D view's strokes in the model (Niulang D0220), by stroke id; kept as given, checked by shape. */
  "kb.ink.put": { params: { space: string; ink: Pick<InkInfo, "strokes"> & { space: Record<string, unknown>; world?: InkWorld[] }; replaces?: string }; result: { id: string } };
  "kb.ink.remove": { params: { space: string; ids: string[] }; result: { removed: number } };
  /**
   * Spaces that have kept ink (for "ink on this item"), with a count each. `marks: true` (batch 41 v1, additive): each
   * space's ink too, as kb.ink.get answers it, so a page reads all its ink in one call, not one per place.
   */
  "kb.ink.list": { params: { item?: string; marks?: boolean }; result: { spaces: { space: string; title?: string; count: number; ink?: KbInk[] }[] } };
  /**
   * Show through on or off for strokes of kept 3D view ink (Niulang 0222): by mark id, all its strokes or those named.
   * Anyone may set it on anyone's ink (it changes how the ink is drawn, not what was drawn); who and when are kept.
   */
  "kb.ink.through": { params: { space: string; marks: string[]; strokes?: string[]; on: boolean }; result: { changed: number } };
  /**
   * Strokes drawn across places, each kept once in `chat/ink/` (Qixi Q0030): every one, or those touching one of
   * `spaces` (place keys) or drawn on `item`. Additive in zhinu/v3.
   */
  "kb.ink.across.list": {
    params: {
      spaces?: string[];
      item?: string;
      /** Only strokes on one of these cells (`items`) or through one of these places (keys), whatever else is asked (batch 35 fix A, additive). */
      touching?: { items?: string[]; spaces?: string[] };
    };
    result: { across: InkAcross[] } };
  /** Keep a stroke across places (by its id: the same id again replaces it, e.g. redo); `by`/`at`/`origin` from the actor. */
  "kb.ink.across.put": { params: { across: Omit<InkAcross, "by" | "at" | "origin"> & Partial<Pick<InkAcross, "by" | "at" | "origin">> }; result: { id: string } };
  /** Remove strokes across places by id; people remove any, an agent only its own. */
  "kb.ink.across.remove": { params: { ids: string[] }; result: { removed: number } };
}

/** A whiteboard kept in a knowledge base: Zhinü's `Sketch` shape, with no sheet or board link. */
export type KbWhiteboard = Omit<Sketch, "sheet" | "board">;

export interface KbWhiteboardMethods {
  /** `item`: an item folder's whiteboards; none: the knowledge base's own. */
  "kb.whiteboard.list": { params: { item?: string }; result: { whiteboards: { id: string; name: string; item?: string }[] } };
  /**
   * `item` (batch 35 fix W 1, additive): the cell whose board this is; copied cells share board ids (D0468), so with it
   * only that cell is searched, and with none an id two cells hold is refused. The same on put, rename and remove.
   */
  "kb.whiteboard.get": { params: { id: string; item?: string }; result: { whiteboard: KbWhiteboard } };
  /** Create or replace in the caller's cell (`item`); provenance stamped from the actor on new shapes (D0016). */
  "kb.whiteboard.put": { params: { whiteboard: KbWhiteboard; item?: string }; result: { id: string } };
  "kb.whiteboard.rename": { params: { id: string; name: string; item?: string }; result: { id: string } };
  "kb.whiteboard.remove": { params: { id: string; item?: string }; result: { removed: boolean } };
}

/**
 * "Keep this" (Zhinü D0460): what a kept knowledge item came from. `id`: the chat's id, the whiteboard's id, or the
 * ink's space key; `quote`: the words kept from a chat (or a caption a person wrote on the board).
 */
export interface KeepSource {
  kind: "chat" | "whiteboard" | "ink";
  id: string;
  title?: string;
  quote?: string;
}

export interface KbKeepMethods {
  /**
   * Keep a quote from a chat, or ink or a whiteboard, as a knowledge item with a cell (`item`: its folder name; none:
   * the open design's): `knowledge/kept/<slug>.md` + a snapshot of what the source held, with provenance back to it.
   */
  "kb.keep": { params: { caption: string; source: KeepSource; snapshot?: unknown; item?: string }; result: { id: string; path: string; message: string } };
}

// ── Files (Zhinü D0226) ─────────────────────────────────────────────────────

/**
 * Bumped with a migration when a kept ink file changes shape (D0013). v2 (Niulang D0220): a mark may carry `world`
 * (where a 3D view's strokes are in the model); a v1 file reads as v2 with none (its view ink stays 2D: ghosts).
 * v3 (Niulang 0222): a stroke's `world` may carry what it lies on (`anchors`, `on`), `lost`, `through`, and the
 * `text` and `hole` kinds. A v2 file reads as v3 as it is: its strokes have no anchors yet, and the 3D view finds
 * them from the stored points the first time it shows the cell (else they stay in mm, as before).
 */
export const KB_INK_SCHEMA_VERSION = 3;
/** Bumped with a migration when a kept whiteboard file changes shape (D0013). */
export const KB_WHITEBOARD_SCHEMA_VERSION = 1;

/**
 * A whiteboard is a view of a cell (Qixi Q0031, kbSchemaVersion 17): `<cell>/views/whiteboard/<name>.json`, each board
 * a page. One format for both apps (Zhinü's design boards and Niulang's kept ones were two): `format` "qixi-whiteboard",
 * `schemaVersion` 2, the board (id, name, strokes, shapes, mmPerUnit, and Zhinü's `sheet` / `board`) and who made it
 * (`provenance`, when known). No `kind` (so it is no knowledge base node: two cells copied from one another may share
 * board ids, D0468) and no `item` (the folder says whose it is).
 * Version 1 is the two formats before: a kept board (`kind: "whiteboard"`, `schemaVersion: 1`, `item`) and a design's
 * (no `kind`, no version, `item` naming its cell in `chat/whiteboards/`); both read as 2 (`cellWhiteboardOf`).
 */
export const WHITEBOARD_FILE_FORMAT = "qixi-whiteboard";
export const WHITEBOARD_FILE_SCHEMA_VERSION = 2;
const BOARD_META = new Set(["format", "schemaVersion", "kind", "item", "provenance"]);
/** A board file of any version → the board itself (what the apps edit) and its provenance; undefined: not a board. */
export function cellWhiteboardOf(raw: unknown): { board: Record<string, unknown> & { id: string; name: string; strokes: unknown[]; shapes: unknown[] }; provenance?: Record<string, unknown> } | undefined {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return undefined;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string" || typeof r.name !== "string" || !r.id || !r.name) return undefined;
  if ("format" in r && r.format !== WHITEBOARD_FILE_FORMAT) return undefined;
  if ("kind" in r && r.kind !== "whiteboard") return undefined;
  const v = r.schemaVersion;
  if (v !== undefined && v !== 1 && v !== WHITEBOARD_FILE_SCHEMA_VERSION) return undefined;
  const board: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(r)) if (!BOARD_META.has(k)) board[k] = x;
  board.strokes = Array.isArray(r.strokes) ? r.strokes : [];
  board.shapes = Array.isArray(r.shapes) ? r.shapes : [];
  const provenance = r.provenance && typeof r.provenance === "object" && !Array.isArray(r.provenance) ? (r.provenance as Record<string, unknown>) : undefined;
  return { board: board as never, ...(provenance ? { provenance } : {}) };
}
/** A board as its file in a cell's whiteboard view (version 2), keys in a stable order. */
export function cellWhiteboardFile(board: Record<string, unknown>, provenance?: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { format: WHITEBOARD_FILE_FORMAT, schemaVersion: WHITEBOARD_FILE_SCHEMA_VERSION };
  for (const [k, x] of Object.entries(board)) if (!BOARD_META.has(k) && x !== undefined) out[k] = x;
  if (provenance) out.provenance = provenance;
  return out;
}
/** Whether a board has anything on it (strokes or shapes); its pen ink in `chat/ink/` (place `scratch:<id>`) is counted apart. */
export const whiteboardHasContent = (b: { strokes?: unknown; shapes?: unknown }) => (Array.isArray(b.strokes) && b.strokes.length > 0) || (Array.isArray(b.shapes) && b.shapes.length > 0);

/**
 * A kept whiteboard's file name from its name (`whiteboards/<this>.json`): two boards whose names give the same file
 * name collide. One definition for the server (which refuses the second) and the clients (which pick a free name).
 */
export const whiteboardFileName = (name: string) => name.trim().replace(/[/\\:*?"<>|#\u0000-\u001f]+/g, "_").replace(/^\.+/, "").slice(0, /[^\u0020-\u007e]/.test(name) ? 60 : 80) || "whiteboard";

/**
 * One file per space: `ink/<name>.json` at the knowledge base root, or in the folder of the item the space
 * is about (`space.item`, e.g. a Niulang item on a 3D view). One node (kind `ink`); its `marks` each carry
 * who drew them (D0016); the node's own provenance is the last writer's, stamped by `writeNode` (D0111).
 */
export const KbInkFile = z.object({
  schemaVersion: z.literal(KB_INK_SCHEMA_VERSION),
  id: z.string(),
  kind: z.literal("ink"),
  title: z.string().optional(),
  /** The space key (`inkSpaceKey`, or `view:<item>` style keys for spaces S2 adds). */
  space: z.string(),
  item: z.string().optional(),
  marks: z.array(KbInk).default([]),
});
export type KbInkFile = z.infer<typeof KbInkFile>;

/**
 * `whiteboards/<file name>.json` at the knowledge base root or in an item folder, like a design's
 * (D0142); one node (kind `whiteboard`). Strokes and shapes carry `by` (D0128), stamped by the session.
 */
export const KbWhiteboardFile = z.object({
  schemaVersion: z.literal(KB_WHITEBOARD_SCHEMA_VERSION),
  id: z.string(),
  kind: z.literal("whiteboard"),
  name: z.string(),
  item: z.string().optional(),
  strokes: z.array(Stroke).default([]),
  shapes: z.array(SketchShape).default([]),
  mmPerUnit: z.number().positive().optional(),
});
export type KbWhiteboardFile = z.infer<typeof KbWhiteboardFile>;

/** Read either file, migrating older versions (ink v1 → v2 → v3, Niulang D0220, 0222: only the number changes). */
export function parseKbInkFile(raw: unknown): KbInkFile {
  return KbInkFile.parse(migrateKbInkFile(raw));
}
/** An ink file of any known version as the current one (D0013); an unknown version is left for the parse to refuse. */
export function migrateKbInkFile(raw: unknown): unknown {
  const v = raw && typeof raw === "object" ? (raw as { schemaVersion?: unknown }).schemaVersion : undefined;
  if (v === 1 || v === 2) return { ...(raw as object), schemaVersion: 3 };
  return raw;
}
export function parseKbWhiteboardFile(raw: unknown): KbWhiteboardFile {
  return KbWhiteboardFile.parse(raw);
}
