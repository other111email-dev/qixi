/**
 * The layout database as the knowledge base's `views/layout/layout.jsonl` (batch 27 e17, D0483; writing rules Qixi
 * Q0011). This file splits a `Layout` (model.ts) into what the file holds and what lives beside it, and puts it back
 * together; the host turns the objects into text with `@zhinu/kb`'s writer (`JSONL_FORMATS["layout.jsonl"]`).
 *
 * What goes where:
 *   - `layout.jsonl`: line 1 the header (kind, schemaVersion, **unit** nm, the technology's id and name, the top cell's
 *     name and own settings, other technologies by id, source, origins, the board STEP, warnings, and the cell's layout
 *     settings and placement proposals from the schematic: was `views/schematic/layout.json`); then **one object per
 *     line, the cell's own objects only**: shapes (`kind` = the geometry: path, arc, circle, polygon, text; on a
 *     technology layer id, with net and purpose), instances (`cell`, `at`, `rotation`, `mirror`, `mag`, `array`,
 *     `join`, and the `pcb` record of a placed footprint on the same line), pins, pads, vias, zones (outline and
 *     settings, never the fill). The model as it is: no PCB-only kinds ("track", "footprint", "side" stay UI words and
 *     `pcb` fields).
 *   - `technology.json`: the board's own copy of its technology (D0449), and `technologies` for a chiplet's others.
 *   - **Sub-cells by name / id**: footprints, transistors, blocks are other cells; one a library gives back unchanged is
 *     resolved by the host and kept in `derived/` as a load cache. One nothing can rebuild (a footprint changed on this
 *     board, a block of an IC layout, its own sub-cells) is a `cell` line in the file (the whole cell on one line), so a
 *     clone has it: the host decides (`keepInFile`), never silently in a git-ignored folder (review of F2).
 *   - **Fills are derived** (`derived/fills.json`, keyed by zone id): the filler rebuilds them (pour.ts, deterministic).
 *
 * Every object has an `id` (`ensureLayoutIds`; one without gets its kind's letter and a number) and an **`ord`**: a
 * fractional key (`orderKeyBetween`) giving its place in its list. The file is sorted by id (Q0011), and the reader
 * puts each list back in `ord` order, so the order the layout had (draw order, KiCad export order, proposals that name
 * a via or zone by index) survives a save and a reload. An insert gets a key between its neighbours: only its own line
 * changes; keys only lengthen where many inserts pile up in one gap.
 *
 * Portable (D0019).
 */
import { type Cell, type CellPad, type CellPin, type Instance, LAYOUT_SCHEMA_VERSION, Layout, layoutFileVersion, type LayoutShape, type LayoutVia, type LayoutZone, type Technology } from "./model.ts";

/** The file's name in a cell's layout view. */
export const LAYOUT_JSONL = "layout.jsonl";
/** The board's own copy of its technology (D0449). */
export const LAYOUT_TECHNOLOGY_JSON = "technology.json";
/** The only unit this reader knows (the header's `unit`); a file in another is refused, not misread. */
export const LAYOUT_UNITS = ["nm"] as const;

export type LayoutLine = { id: string; kind: string } & Record<string, unknown>;
export interface LayoutHeader {
  kind: "layout";
  schemaVersion: number;
  unit: string;
  /** The technology used: id and name (the whole of it is in `technology.json`). */
  technology?: { id: string; name?: string; version?: string };
  /** Other technologies, by id (chiplets, D0274): in `technology.json`'s `technologies`. */
  technologies?: string[];
  /** The cell this file is (the top of the board or chip). */
  top?: string;
  /** The cell's own settings when it's a footprint or a cell in another technology. */
  cell?: { technology?: string; libId?: string; fp?: unknown };
  source?: unknown;
  origins?: unknown;
  step?: string;
  warnings?: string[];
  /** The cell's layout rule settings and placement proposals from the schematic (core `Project.layout`). */
  settings?: unknown;
  placements?: unknown;
  [k: string]: unknown;
}

/** What `layoutToLines` gives: the file's lines and what goes beside it. */
export interface LayoutParts {
  header: LayoutHeader;
  objects: LayoutLine[];
  technology: Technology;
  technologies?: Technology[];
  /** The sub-cells not written in the file (`keepInFile` said no: a library gives them back): the host's load cache. */
  subcells: Cell[];
  /** Each zone's fill as last computed, by `zoneFillKey` (the zone's id and a hash of its definition). */
  fills: Record<string, LayoutZone["fills"]>;
}

const GEOM_KINDS = new Set(["path", "arc", "circle", "polygon", "text"]);
const OBJECT_KINDS = new Set([...GEOM_KINDS, "instance", "via", "zone", "pin", "pad", "cell"]);
/** Lines the merge driver adds (Q0011): not layout objects; left for the conflict card. */
const SKIPPED_KINDS = new Set(["conflict"]);

/** The key order and defaults of `layout.jsonl` (registered in `@zhinu/kb`'s `JSONL_FORMATS`, the copy there must match). */
export const LAYOUT_JSONL_SPEC = {
  headerOrder: ["unit", "technology", "top", "cell", "technologies"],
  order: {
    path: ["ord", "layer", "net", "purpose", "points", "width", "ends"],
    arc: ["ord", "layer", "net", "purpose", "start", "mid", "end", "width"],
    circle: ["ord", "layer", "net", "purpose", "center", "radius", "width", "filled"],
    polygon: ["ord", "layer", "net", "purpose", "points", "holes", "width", "filled"],
    text: ["ord", "layer", "net", "purpose", "text", "at", "size", "rotation", "mirrored"],
    instance: ["ord", "name", "cell", "at", "rotation", "mirror", "mag", "array", "join", "sourceId", "locked", "pcb"],
    pin: ["ord", "name", "at", "layer", "net", "geom"],
    pad: ["ord", "number", "padKind", "shape", "at", "rotation", "size", "drill", "layers"],
    via: ["ord", "at", "net", "diameter", "drill", "from", "to"],
    zone: ["ord", "name", "net", "layers", "plane", "outline", "holes", "priority"],
    cell: ["name", "libId", "technology"],
  },
  defaults: {
    path: { purpose: "drawing", ends: "round" },
    arc: { purpose: "drawing" },
    circle: { purpose: "drawing" },
    polygon: { purpose: "drawing", width: 0, filled: true },
    text: { purpose: "drawing", rotation: 0, mirrored: false },
    instance: { rotation: 0, mirror: false, mag: 1 },
    pad: { rotation: 0 },
    via: { tented: [] },
  },
  nested: { at: ["x", "y"], size: ["w", "h"], drill: ["w", "h"], technology: ["id", "name", "version"] },
} as const;

const PCB_DEFAULTS: Record<string, unknown> = { value: "", labels: [], models: [], dnp: false, testPoint: false };
const sameJson = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
/** Drop `undefined` fields (the writer would too; keeps equality checks honest). */
const clean = <T extends Record<string, unknown>>(o: T): T => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

// ---------------------------------------------------------------------------------------------------------------------
// Ids.

/**
 * A fresh id base for objects made now: the time in milliseconds as nine letters (a–z, fixed length until 2141), so ids
 * made later sort later both by code unit (the file) and in natural order (memory), and after the digit-only ids a read
 * of the old file gives.
 */
export function timeIdBase(now = Date.now()): string {
  let r = "";
  let x = Math.max(0, Math.floor(now));
  for (let i = 0; i < 9; i++) {
    r = String.fromCharCode(97 + (x % 26)) + r;
    x = Math.floor(x / 26);
  }
  return r;
}

// ---------------------------------------------------------------------------------------------------------------------
// Order keys (fractional indexing): an object's place in its list, kept across sorting the file by id.

const DIGITS = "0123456789abcdefghijklmnopqrstuvwxyz";
/**
 * A key strictly between `a` and `b` (code-unit order; `a` "" = before everything, `b` undefined = after everything).
 * Keys never end in "0", so there is always room below one.
 */
export function orderKeyBetween(a: string, b: string | undefined): string {
  if (b !== undefined && !(a < b)) throw new Error(`no order key between "${a}" and "${b}"`);
  let out = "";
  let hi = b;
  for (let i = 0; ; i++) {
    const ca = i < a.length ? DIGITS.indexOf(a[i]!) : 0;
    const cb = hi !== undefined && i < hi.length ? DIGITS.indexOf(hi[i]!) : 36;
    if (ca === cb) {
      out += DIGITS[ca];
      continue;
    }
    const m = Math.floor((ca + cb) / 2);
    if (m > ca) return out + DIGITS[m];
    out += DIGITS[ca];
    hi = undefined; // past this digit anything above a's rest fits under b
  }
}

/** `n` keys in order strictly between `a` and `b`, as short as possible (halving: their length grows with log n). */
export function orderKeysBetween(a: string, b: string | undefined, n: number): string[] {
  if (n <= 0) return [];
  if (n === 1) return [orderKeyBetween(a, b)];
  const half = Math.floor(n / 2);
  const m = orderKeyBetween(a, b);
  return [...orderKeysBetween(a, m, half), m, ...orderKeysBetween(m, b, n - half - 1)];
}

/**
 * Keys for a list as it stands: each object keeps its `ord` when it is still above the previous one and below the
 * next kept one; the others (new, moved, copied) get keys between their neighbours. Returns the list unchanged when
 * every key was kept.
 */
function ordered<T extends { ord?: string | undefined }>(l: T[] | undefined): T[] | undefined {
  if (!l?.length) return l;
  // Which keys to keep: greedy from the left, each above the last kept one.
  const keep: boolean[] = [];
  let prev = "";
  for (const o of l) {
    const k = o.ord;
    const ok = !!k && k > prev && !k.endsWith("0");
    keep.push(ok);
    if (ok) prev = k!;
  }
  if (keep.every(Boolean)) return l;
  const out = [...l];
  let lo = "";
  for (let i = 0; i < l.length; ) {
    if (keep[i]) {
      lo = l[i]!.ord!;
      i++;
      continue;
    }
    let j = i;
    while (j < l.length && !keep[j]) j++;
    const keys = orderKeysBetween(lo, j < l.length ? l[j]!.ord : undefined, j - i);
    for (let t = i; t < j; t++) out[t] = { ...l[t]!, ord: keys[t - i]! };
    i = j;
  }
  return out;
}

/**
 * Give every object of the top cell an id (shapes `s…`, instances `i…`, vias `v…`, zones `z…`, pins `p…`, pads `d…`)
 * and an order key (`ord`). Without a base (a read of the old file, the migration) a missing id is the letter and the
 * object's place in its list, six digits (`v000003`), the same every time; a host saving new objects passes
 * `timeIdBase()`. Ids already there are kept; an id seen twice (an edit that copied an object with it) is replaced on
 * the later copy. Returns the same object when nothing was missing.
 */
export function ensureLayoutIds(db: Layout, base = ""): Layout {
  const top = db.cells.find((c) => c.name === db.top);
  if (!top) return db;
  const taken = new Set<string>();
  const lists: [string, { id?: string | undefined }[] | undefined][] = [["s", top.shapes], ["i", top.instances], ["v", top.vias], ["z", top.zones], ["p", top.pins], ["d", top.pads]];
  const dup = new Set<object>();
  let missing = false;
  for (const [, l] of lists) for (const o of l ?? []) {
    if (o.id && !taken.has(o.id)) taken.add(o.id);
    else {
      missing = true;
      if (o.id) dup.add(o);
    }
  }
  const give = <T extends { id?: string | undefined }>(letter: string, l: T[] | undefined): T[] | undefined => {
    if (!l || !missing) return l;
    let n = 0;
    return l.map((o) => {
      if (o.id && !dup.has(o)) return o;
      let id: string;
      do id = `${letter}${base}${String(n++).padStart(base ? 5 : 6, "0")}`;
      while (taken.has(id));
      taken.add(id);
      return { ...o, id };
    });
  };
  const next = {
    shapes: ordered(give("s", top.shapes))!,
    instances: ordered(give("i", top.instances))!,
    vias: ordered(give("v", top.vias)),
    zones: ordered(give("z", top.zones)),
    pins: ordered(give("p", top.pins)),
    pads: ordered(give("d", top.pads)),
  };
  if ((Object.keys(next) as (keyof typeof next)[]).every((k) => next[k] === top[k])) return db;
  const cell: Cell = clean({ ...top, ...next });
  return { ...db, cells: db.cells.map((c) => (c === top ? cell : c)) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Layout → lines.

function shapeLine(s: LayoutShape): LayoutLine {
  const { id, ord, layer, net, purpose, geom } = s;
  const { type, ...g } = geom as { type: string } & Record<string, unknown>;
  return clean({ id: id!, kind: type, ord, layer, ...(net !== undefined ? { net } : {}), purpose, ...g }) as LayoutLine;
}

function instanceLine(i: Instance): LayoutLine {
  const { id, pcb, ...rest } = i;
  let p: Record<string, unknown> | undefined;
  if (pcb) {
    p = {};
    for (const [k, v] of Object.entries(pcb)) if (v !== undefined && !(k in PCB_DEFAULTS && sameJson(v, PCB_DEFAULTS[k]))) p[k] = v;
  }
  return clean({ id: id!, kind: "instance", ...rest, ...(p ? { pcb: p } : {}) }) as LayoutLine;
}

function zoneLine(z: LayoutZone): LayoutLine {
  const { id, fills: _fills, ...rest } = z;
  return clean({ id: id!, kind: "zone", ...rest }) as LayoutLine;
}

/** A sub-cell kept in the file: the whole cell on one line (`id` "cell:<name>"). */
function cellLine(c: Cell): LayoutLine {
  return clean({ id: `cell:${c.name}`, kind: "cell", ...c }) as unknown as LayoutLine;
}

function padLine(p: CellPad): LayoutLine {
  const { id, kind, ...rest } = p;
  return clean({ id: id!, kind: "pad", padKind: kind, ...rest }) as LayoutLine;
}

/**
 * Split a layout into the file's lines and what goes beside it (see the top of this file). Objects without an id get
 * one first (`ensureLayoutIds` with `base`). `extra` goes into the header (settings, placements). `keepInFile` says which
 * sub-cells are written as `cell` lines (default: all); the others are returned in `subcells` for the cache.
 */
export function layoutToLines(dbIn: Layout, opts: { base?: string; extra?: Partial<LayoutHeader>; keepInFile?: (cell: Cell) => boolean } = {}): LayoutParts {
  const db = ensureLayoutIds(dbIn, opts.base);
  const top = db.cells.find((c) => c.name === db.top);
  if (!top) throw new Error(`Layout has no top cell "${db.top}"`);
  const objects: LayoutLine[] = [];
  const fills: Record<string, LayoutZone["fills"]> = {};
  for (const s of top.shapes) objects.push(shapeLine(s));
  for (const i of top.instances) objects.push(instanceLine(i));
  for (const v of top.vias ?? []) objects.push(clean({ ...(v as LayoutVia & Record<string, unknown>), kind: "via" }) as LayoutLine);
  for (const z of top.zones ?? []) {
    objects.push(zoneLine(z));
    fills[zoneFillKey(z)] = z.fills;
  }
  for (const p of top.pins ?? []) objects.push(clean({ ...(p as CellPin & Record<string, unknown>), kind: "pin" }) as LayoutLine);
  for (const p of top.pads ?? []) objects.push(padLine(p));
  // Sub-cells nothing can rebuild: whole, on a line each (tracked); the rest go beside (a cache).
  const inFile = db.cells.filter((c) => c !== top && (opts.keepInFile?.(c) ?? true));
  for (const c of inFile) objects.push(cellLine(c));
  // Only the sets that still have vias (single ones can be taken off by hand, down to none).
  const sets = new Set((top.vias ?? []).map((v) => v.stitch)), stitching = top.stitching?.filter((s) => sets.has(s.set));
  const cell = clean({ technology: top.technology, libId: top.libId, fp: top.fp, ...(stitching?.length ? { stitching } : {}) });
  const header: LayoutHeader = clean({
    kind: "layout",
    schemaVersion: layoutFileVersion([{ ...top, stitching }, ...inFile]),
    unit: "nm",
    technology: clean({ id: db.technology.id, name: db.technology.name, version: (db.technology as { version?: string }).version }),
    ...(db.technologies?.length ? { technologies: db.technologies.map((t) => t.id) } : {}),
    top: db.top,
    ...(Object.keys(cell).length ? { cell } : {}),
    // Which lists the cell has even when empty (a board has vias and zones; a footprint pads), so a read gives them back.
    lists: (["vias", "zones", "pins", "pads"] as const).filter((k) => top[k] !== undefined),
    source: db.source,
    origins: db.origins,
    step: db.step,
    ...(db.warnings.length ? { warnings: db.warnings } : {}),
    ...(opts.extra ?? {}),
  }) as LayoutHeader;
  return { header, objects, technology: db.technology, ...(db.technologies?.length ? { technologies: db.technologies } : {}), subcells: db.cells.filter((c) => c !== top && !inFile.includes(c)), fills };
}

// ---------------------------------------------------------------------------------------------------------------------
// Lines → layout.

/** Refuse a header this reader can't read right: not a layout, a newer schema, a unit it doesn't know. */
export function checkLayoutHeader(h: Record<string, unknown> | undefined): asserts h is LayoutHeader {
  if (!h) throw new Error("layout.jsonl has no header line");
  if (h.kind !== "layout") throw new Error(`layout.jsonl's header says kind "${String(h.kind)}", not "layout"`);
  const v = Number(h.schemaVersion);
  if (!Number.isInteger(v) || v < 8 || v > LAYOUT_SCHEMA_VERSION) throw new Error(`Layout schema version ${String(h.schemaVersion)} is not one this Zhinü reads in layout.jsonl (it reads 8 to ${LAYOUT_SCHEMA_VERSION})`);
  if (!(LAYOUT_UNITS as readonly string[]).includes(String(h.unit))) throw new Error(`layout.jsonl is in unit "${String(h.unit)}", which this Zhinü doesn't read (it reads ${LAYOUT_UNITS.join(", ")}); refused rather than misread`);
}

/** Whether a header holds a layout (a technology and a top cell), or only the schematic's settings and placements. */
export const headerHasLayout = (h: LayoutHeader | undefined) => !!h?.technology && !!h.top;

/** The sub-cells the file's instances name (and those of its `cell` lines) that the file doesn't hold: the host resolves them. */
export function namedCells(objects: readonly Record<string, unknown>[]): string[] {
  const inFile = new Set(objects.filter((o) => o.kind === "cell").map((o) => String(o.name)));
  const named = objects.flatMap((o) =>
    o.kind === "instance" && typeof o.cell === "string" ? [o.cell] : o.kind === "cell" && Array.isArray(o.instances) ? (o.instances as { cell?: unknown }[]).map((i) => String(i.cell)) : [],
  );
  return [...new Set(named)].filter((n) => !inFile.has(n));
}

/**
 * Put a layout back together from the file's lines (defaults may be missing: Layout.parse fills them), its technology
 * file, the resolved sub-cells and the fills. Conflict lines are skipped; an object kind this reader doesn't know is
 * refused (writing the file back would lose it).
 */
export function layoutFromLines(header: Record<string, unknown> | undefined, objects: readonly Record<string, unknown>[], beside: { technology: Technology; technologies?: Technology[]; cells: Cell[]; fills?: Record<string, LayoutZone["fills"]> }): Layout {
  checkLayoutHeader(header);
  if (!headerHasLayout(header)) throw new Error("layout.jsonl holds no layout yet (only its settings)");
  const top: Record<string, unknown> & { shapes: unknown[]; instances: unknown[] } = { name: header.top, shapes: [], instances: [], ...(isObj(header.cell) ? header.cell : {}) };
  const lists = Array.isArray(header.lists) ? (header.lists as string[]) : [];
  for (const k of lists) top[k] = [];
  const push = (k: string, v: unknown) => ((top[k] ??= []) as unknown[]).push(v);
  const fileCells: Record<string, unknown>[] = [];
  for (const o of objects) {
    const kind = String(o.kind);
    if (SKIPPED_KINDS.has(kind)) continue;
    if (!OBJECT_KINDS.has(kind)) throw new Error(`layout.jsonl has an object of kind "${kind}" (${String(o.id)}), which this Zhinü doesn't know; refused rather than dropped`);
    const { kind: _k, ...rest } = o;
    if (GEOM_KINDS.has(kind)) {
      const { id, ord, layer, net, purpose, ...g } = rest;
      top.shapes.push(clean({ id, ord, layer, net, purpose, geom: { type: kind, ...g } }));
    } else if (kind === "instance") top.instances.push(rest);
    else if (kind === "via") push("vias", rest);
    else if (kind === "zone") push("zones", { ...rest, fills: beside.fills?.[zoneFillKey(rest as { id: string })] ?? [] });
    else if (kind === "pin") push("pins", rest);
    else if (kind === "pad") {
      const { padKind, ...p } = rest;
      push("pads", { ...p, kind: padKind });
    } else if (kind === "cell") {
      const { id: _id, ...c } = rest;
      fileCells.push(c);
    }
  }
  // In memory, each list in its `ord` order (the order the layout had); without a key, after those, by id.
  const byOrd = (a: unknown, b: unknown) => {
    const x = a as { ord?: string; id?: string }, y = b as { ord?: string; id?: string };
    if (x.ord !== y.ord) return x.ord === undefined ? 1 : y.ord === undefined ? -1 : x.ord < y.ord ? -1 : 1;
    return (x.id ?? "") < (y.id ?? "") ? -1 : (x.id ?? "") > (y.id ?? "") ? 1 : 0;
  };
  for (const k of ["shapes", "instances", "vias", "zones", "pins", "pads"]) {
    const l = top[k];
    if (Array.isArray(l)) l.sort(byOrd);
  }
  const h = header as LayoutHeader;
  return Layout.parse({
    layoutSchemaVersion: LAYOUT_SCHEMA_VERSION,
    technology: beside.technology,
    ...(beside.technologies?.length ? { technologies: beside.technologies } : {}),
    top: h.top,
    cells: [top, ...fileCells, ...beside.cells.filter((c) => c.name !== h.top && !fileCells.some((f) => f.name === c.name))],
    source: h.source ?? { format: "zhinu", files: [] },
    ...(h.origins ? { origins: h.origins } : {}),
    ...(h.step ? { step: h.step } : {}),
    warnings: h.warnings ?? [],
  });
}

/** The zones of the file's lines with no fill in `fills` (new, changed, or the cache gone): the host refills them. */
export function zonesWithoutFill(objects: readonly Record<string, unknown>[], fills: Record<string, unknown> | undefined): string[] {
  return objects.filter((o) => o.kind === "zone").filter((o) => {
    const { kind: _k, ...rest } = o;
    return !fills || !(zoneFillKey(rest as { id: string }) in fills);
  }).map((o) => String(o.id));
}

/** A zone's fill key in `derived/fills.json` carries the zone's own definition, so a stale fill isn't used. */
export function zoneFillKey(z: Pick<LayoutZone, "id"> & Record<string, unknown>): string {
  const { fills: _f, ord: _o, ...rest } = z;
  return `${z.id}:${layoutHash(JSON.stringify(sortDeep(rest)))}`;
}
const sortDeep = (v: unknown): unknown => (Array.isArray(v) ? v.map(sortDeep) : isObj(v) ? Object.fromEntries(Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => [k, sortDeep(v[k])])) : v);
/** FNV-1a 32-bit, hex (portable; only to notice a change). */
export function layoutHash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

/** A cell as data with no name difference: whether two footprint copies are the same footprint. */
export function sameCell(a: Cell, b: Cell): boolean {
  const strip = (c: Cell) => sortDeep({ ...c, name: "" });
  return JSON.stringify(strip(a)) === JSON.stringify(strip(b));
}


/**
 * Whether a footprint copy is its library's: the same cell, except that a pad through every copper layer is written for
 * the board's layer count (a 2-layer board's F.Cu B.Cu, a 4-layer one's F.Cu In1.Cu In2.Cu B.Cu: KiCad's `*.Cu`, expanded
 * when the board changes technology, D0322), so those lists compare as "all copper".
 */
export function sameFootprint(a: Cell, b: Cell): boolean {
  const COPPER = /^(F|B|In\d+)\.Cu$/;
  const norm = (c: Cell): Cell => ({
    ...c,
    pads: c.pads?.map((p) => {
      const cu = p.layers.filter((l) => COPPER.test(l));
      if (!(cu.includes("F.Cu") && cu.includes("B.Cu"))) return p;
      return { ...p, layers: [...p.layers.filter((l) => !COPPER.test(l)), "*.Cu"] };
    }),
  });
  return sameCell(norm(a), norm(b));
}

/** A footprint's library id: its own, else its name when that is one ("Lib:Name", as the layout editor names them). */
export const footprintLibId = (c: Cell): string | undefined => c.libId ?? (/^[^:/]+:[^:/]+$/.test(c.name) ? c.name : undefined);
