/**
 * A cell's layout view on disk (batch 27 e17, D0483; writing rules Qixi Q0011): every reader and writer of the layout
 * database goes through here (the layout editor, DRC, the cell's items, the CLI's fab writer, the kb v7 migration's
 * checks).
 *
 *   views/layout/
 *     layout.jsonl         the header (unit nm, technology, top cell, the schematic's layout settings and placement
 *                          proposals) and the cell's own objects, one per line (`@zhinu/board` layout-jsonl.ts)
 *     technology.json      the board's own copy of its technology (D0449)
 *     history/YYYY-MM.jsonl   the layout's history (D0318): edits, proposals, keeps, drops; id = time + random
 *     imported/            GDS / OASIS brought in: read-only source (not written here)
 *     derived/footprints.json  library footprints nobody changed, as a load cache (git-ignored, rebuilt from the
 *                          library); any other sub-cell is a `cell` line in layout.jsonl (tracked)
 *     derived/fills.json   the zones' fills (rebuilt by the filler when missing or stale), and how each stands to the
 *                          layout (`pours`, pour-state.ts), for the objects it was written with
 *   chat/proposals/layout/<cell id>.json   pending agent proposals: the person's drafts (git-ignored)
 *
 * Old format (layout format v7, before kbSchemaVersion 7): `layout.json` (everything in one), `proposals.json`,
 * `history.jsonl` (numbered `n`); still read when there's no `layout.jsonl` (D0013), and the first save writes the new
 * files (the old `layout.json` goes to `derived/layout.v7.json`, nothing deleted).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import {
  BLOCK_CELL, type Cell, checkLayoutHeader, ensureLayoutIds, FLIPS_RIGHT_SINCE, flipOriginals, readOldLayout, repairFlips, footprintLibId, layoutHash, sameFootprint, fillZones, pourFailedText, headerHasLayout, LAYOUT_JSONL, LAYOUT_TECHNOLOGY_JSON, type Layout, type LayoutHeader, layoutFromLines, layoutToLines, namedCells, resolveRules, type Technology, timeIdBase, zoneFillKey, zonesWithoutFill,
} from "@zhinu/board";
import { CHAT_LAYOUT_PROPOSALS_DIR, KB_CONFIG_PATH, readHistory, type HistoryEntry } from "@zhinu/kb";
import { type CellEntry, relKey, appendHistoryFile, cellIdentity, cellIndexOnce, findCellByRef, readJsonlFile, setLayoutFootprintSource, writeJsonlFile } from "@zhinu/kb-host";
import { isPartFootprint, type PartFootprint, SCHEMATIC_FILE } from "@zhinu/core";
import { kicadFootprintReader } from "./export.ts";
import { poursAfterReading, type PourStates, zoneKey } from "./pour-state.ts";
import { importKicadLayout, writeFootprint, writeStarterPcb } from "@zhinu/kicad-io";

/** The old (v7) files. */
export const LEGACY_LAYOUT_JSON = "layout.json";
export const LEGACY_PROPOSALS_JSON = "proposals.json";
export const LEGACY_HISTORY_JSONL = "history.jsonl";
export const LAYOUT_HISTORY_DIR = "history";
export const LAYOUT_FOOTPRINTS_CACHE = "derived/footprints.json";
export const LAYOUT_FILLS_CACHE = "derived/fills.json";

const readJson = <T>(p: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
};
function writeAtomic(path: string, text: string): boolean {
  try {
    if (readFileSync(path, "utf8") === text) return false;
  } catch {
    /* new */
  }
  mkdirSync(dirname(path), { recursive: true });
  const tmp = join(dirname(path), `.${basename(path)}.tmp-${process.pid}`);
  writeFileSync(tmp, text);
  renameSync(tmp, path);
  return true;
}
const sortDeep = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(sortDeep) : v && typeof v === "object" ? Object.fromEntries(Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => [k, sortDeep((v as Record<string, unknown>)[k])])) : v;
/** Technology files and caches: sorted keys, 2-space indent (the shipped technologies' style). */
const stableJson = (v: unknown) => `${JSON.stringify(sortDeep(v), null, 2)}\n`;
/** Caches in derived/: sorted keys, one line (rebuildable, never read by people). */
const compactJson = (v: unknown) => `${JSON.stringify(sortDeep(v))}\n`;

/** Whether the view holds a layout in either format. */
export function hasLayout(viewDir: string): boolean {
  if (existsSync(join(viewDir, LEGACY_LAYOUT_JSON))) return true;
  const doc = existsSync(join(viewDir, LAYOUT_JSONL)) ? safeHeader(viewDir) : undefined;
  return headerHasLayout(doc);
}
function safeHeader(viewDir: string): LayoutHeader | undefined {
  try {
    // Only line 1: a big layout isn't read for this.
    const text = readFileSync(join(viewDir, LAYOUT_JSONL), "utf8");
    const nl = text.indexOf("\n");
    const h = JSON.parse(nl < 0 ? text : text.slice(0, nl)) as LayoutHeader;
    return h && typeof h === "object" && !("id" in h) ? h : undefined;
  } catch {
    return undefined;
  }
}
/** The header of `layout.jsonl` (line 1 only), if there is one. */
export const layoutHeaderOf = (viewDir: string): LayoutHeader | undefined => (existsSync(join(viewDir, LAYOUT_JSONL)) ? safeHeader(viewDir) : undefined);

/** The technology's kind and name without reading the whole layout (the cell's items list, D0236). */
export function layoutTechnologyOf(viewDir: string): { kind: string; name: string; file: string } | undefined {
  const h = layoutHeaderOf(viewDir);
  if (h && headerHasLayout(h)) {
    const t = readJson<Technology>(join(viewDir, LAYOUT_TECHNOLOGY_JSON));
    return { kind: t?.kind ?? "pcb", name: t?.name ?? h.technology?.name ?? "board", file: LAYOUT_JSONL };
  }
  if (!existsSync(join(viewDir, LEGACY_LAYOUT_JSON))) return undefined;
  try {
    const db = JSON.parse(readFileSync(join(viewDir, LEGACY_LAYOUT_JSON), "utf8")) as { technology?: { kind?: string; name?: string } };
    return { kind: db.technology?.kind ?? "pcb", name: db.technology?.name ?? "board", file: LEGACY_LAYOUT_JSON };
  } catch {
    return { kind: "pcb", name: "board", file: LEGACY_LAYOUT_JSON };
  }
}

// ---------------------------------------------------------------------------------------------------------------------
// Sub-cells: where a footprint or a sub-cell comes from.

/** Finds a sub-cell the cache doesn't have: a project or library cell by id, a KiCad library footprint by its "Lib:Name". */
export type CellSource = (name: string, technology: Technology) => Cell | undefined;

/** The knowledge base a folder is in (the nearest parent with `_kb/kb.json`), if any. */
export function kbRootOf(dir: string): string | undefined {
  let d = dir;
  for (let i = 0; i < 40; i++) {
    if (existsSync(join(d, KB_CONFIG_PATH))) return d;
    const up = dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}
/** The cell folder of a layout view (`<cell>/views/layout` → `<cell>`), if it is one. */
const cellOfView = (viewDir: string) => (basename(dirname(viewDir)) === "views" ? dirname(dirname(viewDir)) : undefined);

/**
 * A KiCad library footprint ("Resistor_SMD:R_0603_1608Metric") as a layout cell, the way the layout editor makes one
 * (layout-edit.ts fromSchematic: writeStarterPcb, then importKicadLayout), so a board's copy and the library's compare
 * equal when nobody changed the footprint.
 */
export function kicadFootprintCell(libId: string, footprint: (id: string) => string | undefined, technology: Technology): Cell | undefined {
  if (!footprint(libId)) return undefined;
  try {
    const { text } = writeStarterPcb(
      { name: "footprint", outline: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }], holes: [], connectors: [], keepouts: [], regions: [], notes: [], parts: [{ ref: "X1", label: "X1", at: { x: 0, y: 0 }, rotation: 0, anchor: "center", footprint: libId }] },
      { footprint, origin: { x: 0, y: 0 } },
    );
    const db = importKicadLayout(text, "footprint.kicad_pcb", { technology });
    const cell = db.cells.find((c) => c.name === libId);
    if (!cell) return undefined;
    // A pad through every copper layer (KiCad's `*.Cu`) on every copper layer of this board's technology: the starter
    // file is 2-layer, a 4-layer board's pads go through In1.Cu and In2.Cu too (as set_technology makes them, D0322).
    const copper = technology.layers.filter((l) => l.role === "conductor").sort((a, b) => a.order - b.order).map((l) => l.id);
    const COPPER = /^(F|B|In\d+)\.Cu$/;
    return {
      ...cell,
      pads: cell.pads?.map((p) => (p.layers.includes("F.Cu") && p.layers.includes("B.Cu") ? { ...p, layers: [...copper, ...p.layers.filter((l) => !COPPER.test(l))] } : p)),
    };
  } catch {
    return undefined;
  }
}

/**
 * A cell of the knowledge base by id (a project cell made from a footprint changed on one board, a library cell's
 * footprint) as a layout cell named `name`: its own `views/layout/layout.jsonl`.
 */
export function kbLayoutCell(kb: string, id: string, technology: Technology, index?: CellEntry[]): Cell | undefined {
  const hit = findCellByRef(kb, id, index);
  if (!hit) return undefined;
  const view = join(kb, hit.dir, "views", "layout");
  if (!existsSync(join(view, LAYOUT_JSONL))) return undefined;
  try {
    const r = readLayoutView(view, { refill: false });
    if (!r.db) return undefined;
    const top = r.db.cells.find((c) => c.name === r.db!.top);
    return top ? { ...top, name: id, ...(r.db.technology.id !== technology.id ? { technology: r.db.technology.id } : {}) } : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Let night B's migration tell an unchanged footprint copy from one changed on the board (kb-host layout-v7.ts): it
 * compares each copy with the KiCad library's footprint, made the way the layout editor makes it. Call before
 * `migrateKbV7`. Without a KiCad library here, nothing is set and the copies stay in `derived/` uncompared.
 */
export function installLayoutFootprintSource(): void {
  const read = kicadFootprintReader();
  setLayoutFootprintSource(read ? (libId, technology) => kicadFootprintCell(libId, read, technology) : undefined);
}

/** A library part's own footprint (D0556) as the cell's schematic carries it, beside its layout view. */
function cellFootprintText(viewDir: string, libId: string): string | undefined {
  const file = join(dirname(viewDir), "schematic", SCHEMATIC_FILE);
  if (!existsSync(file)) return undefined;
  const id = `~fp:${libId}`, line = readFileSync(file, "utf8").split("\n").find((l) => l.includes(id) && l.includes('"kind":"footprint"'));
  try {
    const l = line && (JSON.parse(line) as PartFootprint & { id: string });
    return l && l.id === id ? writeFootprint(l) : undefined;
  } catch {
    return undefined; // not readable as it stands: the next source, or drawn empty and said
  }
}

/** The default source: the knowledge base's cells by id, then KiCad's library (when the host can read it). For one read or write of a layout: it looks at the cells once. */
export function defaultCellSource(viewDir: string, footprint?: (libId: string) => string | undefined): CellSource {
  const kb = kbRootOf(viewDir), index = kb ? cellIndexOnce(kb) : undefined;
  const read = (libId: string) => (isPartFootprint(libId) ? cellFootprintText(viewDir, libId) : undefined) ?? footprint?.(libId);
  return (name, technology) => (kb ? kbLayoutCell(kb, name, technology, index!()) : undefined) ?? ((footprint || isPartFootprint(name)) && name.includes(":") ? kicadFootprintCell(name, read, technology) : undefined);
}

// ---------------------------------------------------------------------------------------------------------------------
// Read.

export interface LayoutViewRead {
  db: Layout | null;
  header?: LayoutHeader;
  /** What was read: the new file, the old one, or nothing. */
  from: "jsonl" | "json" | "none";
  /** The file read, relative to the view. */
  file?: string;
  /** Sub-cells found nowhere (drawn as empty cells), zones refilled. */
  notes: string[];
  /** Sub-cells found nowhere: they are empty in `db`. */
  missing: string[];
  /** In words, the pours without a kept fill that couldn't be filled either: they are without copper in `db`. */
  unfilled?: string[];
  /** How each pour's copper stands to the layout, by zone id (pour-state.ts); a zone not in it isn't known. */
  pours: PourStates;
  /** In words, the parts whose pads an older version flipped wrong: corrected in `db` (the file follows at the next save), or only said (`repairFlips`). */
  flips?: string;
}

/** A layout.json as it is read: ids given, and parts flipped by an older version put right and said. */
function readWhole(path: string): Pick<LayoutViewRead, "db" | "pours" | "flips"> & { db: Layout } {
  const r = readOldLayout(JSON.parse(readFileSync(path, "utf8"))), db = withSaid(ensureLayoutIds(r.db), r.said);
  return { db, pours: r.copper ? allOld(db) : {}, ...(r.said.length ? { flips: r.said.join(" ") } : {}) };
}
/** What was done to a layout on reading it stays with it, in its warnings. */
const withSaid = (db: Layout, said: readonly string[]): Layout => {
  const add = said.filter((x) => !db.warnings.includes(x));
  return add.length ? { ...db, warnings: [...db.warnings, ...add] } : db;
};
/** Every pour as older than the layout: the pads it was worked out for were wrong. */
const allOld = (db: Layout): PourStates => Object.fromEntries(topZones(db).map((z, i) => [zoneKey(z, i), "old" as const]));

/**
 * Read a layout view. `source` resolves sub-cells the cache doesn't have; `refill` (default true) rebuilds fills that
 * are missing or stale (deterministic, pour.ts) and writes them to the cache.
 */
export function readLayoutView(viewDir: string, opts: { source?: CellSource; refill?: boolean } = {}): LayoutViewRead {
  const notes: string[] = [];
  const jsonl = join(viewDir, LAYOUT_JSONL);
  if (existsSync(jsonl)) {
    const doc = readJsonlFile(jsonl, { fill: true });
    const header = doc?.header as LayoutHeader | undefined;
    checkLayoutHeader(header);
    if (!headerHasLayout(header)) {
      // Only the schematic's settings so far: an old layout.json beside it is still the layout (review of F2).
      if (existsSync(join(viewDir, LEGACY_LAYOUT_JSON))) return { ...readWhole(join(viewDir, LEGACY_LAYOUT_JSON)), header, from: "json", file: LEGACY_LAYOUT_JSON, notes, missing: [] };
      return { db: null, header, from: "jsonl", file: LAYOUT_JSONL, notes, missing: [], pours: {} };
    }
    const techFile = readJson<{ technologies?: Technology[] } & Technology>(join(viewDir, LAYOUT_TECHNOLOGY_JSON));
    if (!techFile) throw new Error(`${relKey(process.cwd(), join(viewDir, LAYOUT_TECHNOLOGY_JSON))} is missing or unreadable: the layout's technology (D0449)`);
    const { technologies, ...technology } = techFile;
    const objects = doc!.objects;
    // Sub-cells: the cache first, then the source; recursively (a sub-cell may place others).
    const cache = readJson<{ cells?: Cell[] }>(join(viewDir, LAYOUT_FOOTPRINTS_CACHE))?.cells ?? [];
    const cached = new Map(cache.map((c) => [c.name, c]));
    const cells = new Map<string, Cell>();
    const want = [...namedCells(objects)];
    const inFile = new Set(objects.filter((o) => o.kind === "cell").map((o) => String(o.name)));
    const missing = new Set<string>();
    let fresh = false;
    while (want.length) {
      const name = want.shift()!;
      if (cells.has(name) || inFile.has(name)) continue;
      let c = cached.get(name);
      if (!c) {
        c = opts.source?.(name, technology as Technology);
        if (c) fresh = true;
      }
      if (!c) {
        notes.push(`sub-cell "${name}" isn't in this layout's cache and wasn't found in the knowledge base or a library: drawn empty`);
        c = { name, shapes: [], instances: [] };
        missing.add(name);
      }
      cells.set(name, c);
      for (const i of c.instances) want.push(i.cell);
    }
    const fillsFile = readJson<FillsFile>(join(viewDir, LAYOUT_FILLS_CACHE)), fills = fillsFile?.fills ?? {};
    // Kept with other objects (a pull, an edit outside Zhinü): the copper is from before that.
    const same = fillsFile?.pours?.at === objectsHash(viewDir);
    let pours: PourStates = !fillsFile?.pours ? {} : same ? fillsFile.pours.states : Object.fromEntries(objects.filter((o) => o.kind === "zone").map((o) => [String(o.id), "old" as const]));
    if (missing.size) standIns.set(viewDir, missing);
    else standIns.delete(viewDir);
    let db = layoutFromLines(header, objects, { technology: technology as Technology, ...(technologies?.length ? { technologies } : {}), cells: [...cells.values()], fills });
    let flips: string | undefined;
    if (Number(header.schemaVersion) < FLIPS_RIGHT_SINCE) {
      // What a flipped footprint was made from is in the file only while a part still uses it: else from the cache or a library.
      const originals = flipOriginals(db).flatMap((n) => cached.get(n) ?? opts.source?.(n, technology as Technology) ?? []);
      const r = repairFlips(db, originals);
      db = withSaid(r.db, r.said);
      if (r.said.length) (flips = r.said.join(" ")), notes.push(...r.said);
      if (r.copper) pours = allOld(db);
    }
    const stale = zonesWithoutFill(objects, fills);
    let unfilled: string[] = [];
    if (stale.length && opts.refill !== false) {
      try {
        const top = db.cells.find((c) => c.name === db.top)!;
        const idx = (top.zones ?? []).map((z, i) => (stale.includes(z.id ?? "") ? i : -1)).filter((i) => i >= 0);
        const r = fillZones(db, resolveRules(db), { zones: idx }), refilled = new Set(r.zones.map((z) => z.index)), done = refilled.size;
        db = r.db;
        if (done) notes.push(`refilled ${done} zone${done === 1 ? "" : "s"} (no fill in derived/ or the zone changed)`);
        notes.push(...r.failed.map(pourFailedText));
        unfilled = r.failed.map(pourFailedText);
        // A zone that couldn't be filled isn't kept as one without copper: the next reading tries again.
        const failed = new Set(r.failed.map((f) => zoneFillKey(topZones(db)[f.index]!)));
        couldntFill.set(viewDir, failed);
        // Only the technology's rules are known here, not the knowledge's or a KiCad project's: "read", not "current".
        pours = poursAfterReading(db, pours, refilled, new Set(r.failed.map((f) => f.index)));
        writeCaches(viewDir, withoutFailed(viewDir, fillsOf(db)), [...cells.values()], pours);
      } catch (e) {
        notes.push(`couldn't refill the zones: ${(e as Error).message}`);
        pours = { ...pours, ...Object.fromEntries(stale.map((id) => [id, "failed" as const])) };
      }
    } else if (fresh) writeCaches(viewDir, fillsOf(db), [...cells.values()], pours);
    return { db, header, from: "jsonl", file: LAYOUT_JSONL, notes, missing: [...missing], ...(unfilled.length ? { unfilled } : {}), ...(flips ? { flips } : {}), pours };
  }
  const legacy = join(viewDir, LEGACY_LAYOUT_JSON);
  // The old file: ids as the migration gives them (each object's place in its list), so its order survives the first save.
  if (existsSync(legacy)) return { ...readWhole(legacy), from: "json", file: LEGACY_LAYOUT_JSON, notes, missing: [] };
  return { db: null, header: layoutHeaderOf(viewDir), from: "none", notes, missing: [], pours: {} };
}

/** Read a layout from a file the person names (`zhinu fab write`): `layout.jsonl`, its view folder, or an old `layout.json`. */
export function readLayoutPath(path: string, footprint?: (libId: string) => string | undefined): Layout {
  return readLayoutPathPours(path, footprint).db;
}
/** The same, with how its pours stand (for `poursForFab`). */
export function readLayoutPathPours(path: string, footprint?: (libId: string) => string | undefined): { db: Layout; pours: PourStates } {
  const view = basename(path) === LAYOUT_JSONL ? dirname(path) : existsSync(join(path, LAYOUT_JSONL)) || existsSync(join(path, LEGACY_LAYOUT_JSON)) ? path : undefined;
  if (view) {
    const r = readLayoutView(view, { source: defaultCellSource(view, footprint) });
    if (!r.db) throw new Error(`${path} holds no layout yet`);
    // What reads a file this way makes files for a fab from it: not with a pour's copper missing.
    if (r.unfilled) throw new Error(`${path} can't be used as it is, a pour's copper would be missing. ${r.unfilled.join(" ")}`);
    return { db: r.db, pours: r.pours };
  }
  const { db, pours } = readWhole(path);
  return { db, pours };
}

// ---------------------------------------------------------------------------------------------------------------------
// Write.

const topZones = (db: Layout) => db.cells.find((c) => c.name === db.top)?.zones ?? [];

/** Each zone's fill by its cache key (the zone's id and a hash of its definition). */
function fillsOf(db: Layout): Record<string, NonNullable<Cell["zones"]>[number]["fills"]> {
  return Object.fromEntries(topZones(db).filter((z) => z.id).map((z) => [zoneFillKey(z), z.fills]));
}

/** The caches in `derived/`: the fills, and the sub-cells kept out of the file (a library gives them back). */
interface FillsFile {
  fills?: Record<string, NonNullable<Cell["zones"]>[number]["fills"]>;
  /** How each pour stands to the layout, for the objects with this hash. Absent: written before it was kept. */
  pours?: { at: string; states: PourStates };
}
/** The layout's objects and technology as they are on disk; the header isn't in it (the schematic's settings change there). */
function objectsHash(viewDir: string): string {
  const read = (f: string) => {
    try {
      return readFileSync(join(viewDir, f), "utf8");
    } catch {
      return "";
    }
  };
  const text = read(LAYOUT_JSONL), nl = text.indexOf("\n");
  return createHash("sha1").update(nl < 0 ? "" : text.slice(nl + 1)).update("\0").update(read(LAYOUT_TECHNOLOGY_JSON)).digest("hex");
}
/** Keep how the pours stand when nothing else is saved (a refill that couldn't fill any). */
export function writePourStates(viewDir: string, states: PourStates): void {
  const f = join(viewDir, LAYOUT_FILLS_CACHE), was = readJson<FillsFile>(f);
  if (was && existsSync(join(viewDir, LAYOUT_JSONL))) writeAtomic(f, compactJson({ ...was, pours: { at: objectsHash(viewDir), states } }));
}
function writeCaches(viewDir: string, fills: Record<string, unknown>, subcells: Cell[], pours?: PourStates) {
  writeAtomic(join(viewDir, LAYOUT_FOOTPRINTS_CACHE), compactJson({ kind: "layout-cells", note: "A load cache of the library footprints this layout names (D0483): rebuilt from the library when missing.", cells: subcells }));
  writeAtomic(join(viewDir, LAYOUT_FILLS_CACHE), compactJson({ kind: "layout-fills", note: "Pour fills as last computed (D0483): derived; the filler rebuilds them.", fills, ...(pours ? { pours: { at: objectsHash(viewDir), states: pours } } : {}) }));
}

/** Per layout view, the sub-cells read as empty stand-ins (found nowhere): never written into the file as if real. */
const standIns = new Map<string, Set<string>>();

/** Per layout view, the fill keys of the zones that couldn't be filled when it was read: without copper they aren't kept as filled. */
const couldntFill = new Map<string, Set<string>>();
const withoutFailed = <T extends readonly unknown[]>(viewDir: string, fills: Record<string, T>): Record<string, T> => {
  const failed = couldntFill.get(viewDir);
  return failed?.size ? Object.fromEntries(Object.entries(fills).filter(([k, f]) => f.length || !failed.has(k))) : fills;
};

/** Library comparisons already made (a save compares each footprint once per content, not once per save). */
const libraryVerdicts = new Map<string, boolean>();
/**
 * Whether a sub-cell can be rebuilt from its library as it is (a KiCad footprint nobody changed): then it lives only in
 * the `derived/` cache. Anything else (changed on this board, no library behind it, an IC block, or no source to ask)
 * is written into `layout.jsonl` as a `cell` line, so a clone has it (review of F2).
 */
function fromLibrary(c: Cell, db: Layout, source: CellSource | undefined): boolean {
  // Part of another cell's layout placed here (D0541): a copy, kept as it was then.
  if (BLOCK_CELL.test(c.name)) return false;
  const libId = footprintLibId(c);
  if (!libId || !source || c.instances.length) return false;
  const tech = (c.technology && db.technologies?.find((t) => t.id === c.technology)) || db.technology;
  const key = `${libId}|${tech.id}|${layoutHash(JSON.stringify(c))}`;
  let v = libraryVerdicts.get(key);
  if (v === undefined) {
    const lib = source(libId, tech);
    v = !!lib && sameFootprint(lib, c);
    libraryVerdicts.set(key, v);
  }
  return v;
}

/**
 * Write a layout view: `layout.jsonl` (no write when nothing changed), `technology.json`, the caches. The header keeps
 * what the schematic put there (settings, placements). Objects without an id get time-based ids, written back into the
 * returned layout (keep it, so the next save gives the same ids). An old `layout.json` beside it moves to `derived/`.
 * `source` tells which sub-cells a library gives back unchanged (only those stay out of the file, in the cache).
 */
export function writeLayoutView(viewDir: string, db: Layout, opts: { source?: CellSource; /** How its pours stand (asked with the ids given); without it they count as not known. */ pours?: (db: Layout) => PourStates } = {}): Layout {
  const before = layoutHeaderOf(viewDir);
  const keep: Partial<LayoutHeader> = {};
  if (before?.settings !== undefined) keep.settings = before.settings;
  if (before?.placements !== undefined) keep.placements = before.placements;
  const withIds = ensureLayoutIds(db, timeIdBase());
  const stand = standIns.get(viewDir);
  const isStandIn = (c: Cell) => !!stand?.has(c.name) && !c.shapes.length && !c.instances.length && !c.pads?.length;
  const parts = layoutToLines(withIds, { extra: keep, keepInFile: (c) => !isStandIn(c) && !fromLibrary(c, withIds, opts.source) });
  parts.subcells = parts.subcells.filter((c) => !isStandIn(c));
  mkdirSync(viewDir, { recursive: true });
  const tech = parts.technologies?.length ? { ...parts.technology, technologies: parts.technologies } : parts.technology;
  writeAtomic(join(viewDir, LAYOUT_TECHNOLOGY_JSON), stableJson(tech));
  writeJsonlFile(join(viewDir, LAYOUT_JSONL), { header: parts.header, objects: parts.objects });
  writeCaches(viewDir, withoutFailed(viewDir, parts.fills), parts.subcells, opts.pours?.(withIds));
  retireLegacy(viewDir);
  return withIds;
}

/** The old single-file layout, once the new files are written: to `derived/layout.v7.json` (rebuildable; nothing deleted). */
function retireLegacy(viewDir: string) {
  const legacy = join(viewDir, LEGACY_LAYOUT_JSON);
  if (!existsSync(legacy)) return;
  mkdirSync(join(viewDir, "derived"), { recursive: true });
  renameSync(legacy, join(viewDir, "derived", "layout.v7.json"));
}

/** Remove the layout (a board taken away, D0327): the file's objects go, the schematic's settings stay in the header. */
export function layoutViewRemoved(viewDir: string): void {
  const h = layoutHeaderOf(viewDir);
  if (!h || (h.settings === undefined && h.placements === undefined)) return;
  writeJsonlFile(join(viewDir, LAYOUT_JSONL), { header: settingsHeader(h.settings, h.placements), objects: [] });
}

const settingsHeader = (settings: unknown, placements: unknown): LayoutHeader => {
  const h: LayoutHeader = { kind: "layout", schemaVersion: 8, unit: "nm" };
  if (settings !== undefined) h.settings = settings;
  if (placements !== undefined) h.placements = placements;
  return h;
};

// ---------------------------------------------------------------------------------------------------------------------
// The schematic's layout settings and placement proposals (core `Project.layout`, saved as `layout.json` in the
// design's file map): in a v7 knowledge base they live in `layout.jsonl`'s header (e17: one layout file, not two).

/** The design's `layout.json` text (core's stableJson of `Project.layout`) from the header, if it has settings. */
export function projectLayoutFromHeader(viewDir: string): string | undefined {
  const h = layoutHeaderOf(viewDir);
  if (!h || (h.settings === undefined && h.placements === undefined)) return undefined;
  return `${JSON.stringify(sortDeep({ placements: h.placements ?? {}, ...(h.settings !== undefined ? { settings: h.settings } : {}) }), null, 2)}\n`;
}

/** Put the design's `layout.json` (or its absence) into the header; the layout's objects stay as they are. */
export function projectLayoutToHeader(viewDir: string, text: string | undefined): void {
  const v = text === undefined ? undefined : (JSON.parse(text) as { settings?: unknown; placements?: Record<string, unknown> });
  const settings = v?.settings;
  const placements = v?.placements && Object.keys(v.placements).length ? v.placements : undefined;
  const file = join(viewDir, LAYOUT_JSONL);
  const doc = existsSync(file) ? readJsonlFile(file) : undefined;
  if (!doc && settings === undefined && placements === undefined) return;
  const header = { ...((doc?.header as LayoutHeader | undefined) ?? settingsHeader(undefined, undefined)) };
  if (settings === undefined) delete header.settings;
  else header.settings = settings;
  if (placements === undefined) delete header.placements;
  else header.placements = placements;
  writeJsonlFile(file, { header, objects: doc?.objects ?? [] });
}

// ---------------------------------------------------------------------------------------------------------------------
// Proposals (the person's drafts, in `chat/`) and history (month files).

/** Where a layout view's pending proposals are: `chat/proposals/layout/<cell id>.json`, or beside it outside a knowledge base. */
export function layoutProposalsPath(viewDir: string): string {
  const kb = kbRootOf(viewDir);
  const cell = cellOfView(viewDir);
  if (!kb || !cell) return join(viewDir, LEGACY_PROPOSALS_JSON);
  const id = cellIdentity(kb, relative(kb, cell).split("\\").join("/")).id;
  return join(kb, CHAT_LAYOUT_PROPOSALS_DIR, `${id.replace(/[\\/:*?"<>|]/g, "_")}.json`);
}

export function readLayoutProposals<T>(viewDir: string): T[] {
  const p = layoutProposalsPath(viewDir);
  // The person's file once it exists; before that an old proposals.json beside the layout.
  const v = existsSync(p) ? readJson<T[]>(p) : p !== join(viewDir, LEGACY_PROPOSALS_JSON) ? readJson<T[]>(join(viewDir, LEGACY_PROPOSALS_JSON)) : undefined;
  return Array.isArray(v) ? v : [];
}

export function writeLayoutProposals(viewDir: string, proposals: unknown[]): void {
  const p = layoutProposalsPath(viewDir);
  const legacy = join(viewDir, LEGACY_PROPOSALS_JSON);
  const retire = p !== legacy && existsSync(legacy);
  if (proposals.length || existsSync(p) || retire) writeAtomic(p, `${JSON.stringify(proposals, null, 1)}\n`);
  // An old proposals.json beside the layout is retired once the person's file is written, so decided proposals don't
  // come back from it (review of F2).
  if (retire) {
    mkdirSync(join(viewDir, "derived"), { recursive: true });
    renameSync(legacy, join(viewDir, "derived", "proposals.v7.json"));
  }
}

/** A history line as the layout editor knows it (D0318), `n` counted on reading. */
export interface LayoutHistoryLine {
  n: number;
  at: string;
  actor: unknown;
  kind: string;
  text: string;
  why?: string;
  proposal?: string;
  quote?: string;
}

/** The layout's history: the month files (`history/YYYY-MM.jsonl`) and, before them, an old `history.jsonl`. */
export function readLayoutHistory<T extends LayoutHistoryLine>(viewDir: string): T[] {
  const out: T[] = [];
  const legacy = join(viewDir, LEGACY_HISTORY_JSONL);
  if (existsSync(legacy)) {
    for (const line of readFileSync(legacy, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as T);
      } catch {
        /* a torn last line */
      }
    }
  }
  const dir = join(viewDir, LAYOUT_HISTORY_DIR);
  let months: string[] = [];
  try {
    months = readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.jsonl$/.test(f)).sort();
  } catch {
    /* none */
  }
  const { entries } = readHistory(months.map((m) => readFileSync(join(dir, m), "utf8")));
  for (const e of entries) {
    const { id: _id, by, ...rest } = e as HistoryEntry & { id: string; at?: string };
    out.push({ ...rest, actor: by } as unknown as T);
  }
  // In time order (an old file's lines first when times tie), numbered 1, 2, 3…
  return out.map((e, i) => ({ e, i })).sort((a, b) => (a.e.at < b.e.at ? -1 : a.e.at > b.e.at ? 1 : a.i - b.i)).map(({ e }, i) => ({ ...e, n: i + 1 }));
}

/** Append one history line (its month file; id = time + random). */
export function appendLayoutHistory(viewDir: string, e: Omit<LayoutHistoryLine, "n">): void {
  const { actor, ...rest } = e;
  appendHistoryFile(join(viewDir, LAYOUT_HISTORY_DIR), { ...rest, by: actor } as HistoryEntry, e.at);
}

