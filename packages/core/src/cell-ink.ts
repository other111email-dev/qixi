/**
 * A cell's ink by place (Qixi Q0024, batch 33 m2; finishes D0460 point 5): ink drawn on a cell (Draw on its schematic
 * sheets, its board, or anywhere else while the cell is open) is raw conversation, so it is no longer part of the
 * design's `overlays.json`. From design format v29 a save writes it as one file per *place* (InkSpace, `inkSpaceKey`):
 * `ink/<place>.json` in the design's file map. The host keeps those files in the knowledge base's `chat/ink/`, each
 * naming its cell (`item`), beside the knowledge base's and Niulang's ink (server cell-ink.ts); a design folder outside
 * a knowledge base keeps them in its own `ink/`.
 *
 * In memory nothing changes: the ink is still `Project.overlays` of kind `ink`, drawn on the sheet, described to the
 * agent and removed as before. Only overlays saved with the cell (`lifetime: "persisted"`) are written, as before.
 *
 * The file keeps the design's overlay shape (no `kind`, so it isn't a knowledge base node and `kb.ink.*`, which files
 * marks under node ids, never reads it as its own): `{ format, schemaVersion, space, overlays }`.
 *
 * Portable (D0019).
 */
import { inkSpaceKey } from "./ink-places.ts";
import type { Overlay } from "./overlays.ts";

export const CELL_INK_FORMAT = "zhinu-cell-ink";
/** Bumped with a migration when a cell ink file changes shape (D0013). */
export const CELL_INK_SCHEMA_VERSION = 1;
/** The ink files' folder in the design's file map. */
export const CELL_INK_DIR = "ink";

export interface CellInkFile {
  format: typeof CELL_INK_FORMAT;
  schemaVersion: number;
  /** The place's key (`inkSpaceKey`). */
  space: string;
  /** The cell it was drawn on (the host adds it in `chat/ink/`). */
  item?: string;
  overlays: Overlay[];
}

/**
 * Which cell a file in `chat/ink/` or `chat/whiteboards/` belongs to (`item`; batch 33 M review fix 1): the cell's path
 * under `projects/` (`<project>/<cell>`), since two projects may each have a cell of the same folder name. Files written
 * before name the folder only (`<cell>`): those are still the cell's when no other project has a cell of that name
 * (`unique`); with two such cells neither claims them, so nothing of one cell is shown, saved over or cleared as the
 * other's (the files stay as they are). A save rewrites a cell's files with its path.
 */
export interface ChatCell {
  /** `<project>/<cell>`: written as `item`. */
  key: string;
  /** The cell's folder name. */
  name: string;
  /** No other project has a cell of this folder name. */
  unique: boolean;
}
export const isChatCellItem = (item: unknown, c: ChatCell): boolean => typeof item === "string" && (item === c.key || (c.unique && item === c.name));

/** Whether an overlay is ink saved with the cell (what moves out of `overlays.json`). */
export const isCellInk = (o: Overlay): boolean => o.kind === "ink" && o.lifetime === "persisted" && !!o.ink;

/** A short stable hash (FNV-1a, 32 bit, hex) for file names. */
function hash32(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** A place's file name (no folder): a readable slug of its key and a hash of it, so two keys never share a file. */
export function cellInkFileName(space: string): string {
  const slug = space.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "ink";
  return `${slug}-${hash32(space).slice(0, 6)}.json`;
}

/** A cell's ink file name in the knowledge base's chat/ink/: the cell's name first (so a person can find it), then the place's. */
export const chatInkFileName = (cell: string, space: string) => `${cell.replace(/[^\w.-]+/g, "_").slice(0, 60)}--${cellInkFileName(space)}`;

/** The place an ink overlay was drawn in (the sheet it is on when it says no space: ink before D0107 was the sheet's). */
export const cellInkSpace = (o: Overlay): string => (o.ink ? inkSpaceKey(o.ink.space) : "sheet:/");

const stable = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(stable) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, stable((v as Record<string, unknown>)[k])])) : v;

/** A place's file text (overlays in uuid order, keys sorted, as the design's other files). */
export function cellInkText(space: string, overlays: readonly Overlay[], item?: string): string {
  const file: CellInkFile = { format: CELL_INK_FORMAT, schemaVersion: CELL_INK_SCHEMA_VERSION, space, ...(item ? { item } : {}), overlays: [...overlays].sort((a, b) => a.uuid.localeCompare(b.uuid)) };
  return `${JSON.stringify(stable(file), null, 2)}\n`;
}

/**
 * Split saved overlays into those that stay in `overlays.json` and the ink files by place (`ink/<place>.json` keys).
 * `overlays` are the persisted ones.
 */
export function splitCellInk(overlays: Record<string, Overlay>): { rest: Record<string, Overlay>; files: Record<string, string> } {
  const rest: Record<string, Overlay> = {};
  const byPlace = new Map<string, Overlay[]>();
  for (const [id, o] of Object.entries(overlays)) {
    if (!isCellInk(o)) {
      rest[id] = o;
      continue;
    }
    const k = cellInkSpace(o);
    (byPlace.get(k) ?? byPlace.set(k, []).get(k)!).push(o);
  }
  const files: Record<string, string> = {};
  for (const [space, list] of byPlace) files[`${CELL_INK_DIR}/${cellInkFileName(space)}`] = cellInkText(space, list);
  return { rest, files };
}

/** A cell ink file's contents, or undefined when the text isn't one (another tool's file, a `kb.ink` node). */
export function parseCellInk(text: string): CellInkFile | undefined {
  try {
    const f = JSON.parse(text) as Partial<CellInkFile> & Record<string, unknown>;
    if (!f || f.format !== CELL_INK_FORMAT || "kind" in f || typeof f.space !== "string" || !Array.isArray(f.overlays)) return undefined;
    return f as CellInkFile;
  } catch {
    return undefined;
  }
}

export const isCellInkKey = (key: string): boolean => new RegExp(`^${CELL_INK_DIR}/[^/]+\\.json$`).test(key);

/** The ink overlays held by a design's `ink/…` files (a file that isn't a cell ink file is skipped). */
export function readCellInk(files: Record<string, string>): Record<string, Overlay> {
  const out: Record<string, Overlay> = {};
  for (const key of Object.keys(files).filter(isCellInkKey).sort()) {
    const f = parseCellInk(files[key]!);
    if (!f) continue;
    for (const o of f.overlays) if (o && typeof o.uuid === "string" && !out[o.uuid]) out[o.uuid] = o;
  }
  return out;
}
