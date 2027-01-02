/**
 * A knowledge base as Niulang sees it (Niulang D0002, D0008, D0011): the
 * engine with Zhinü's plugin and Niulang's, plus the mechanical files read
 * into their formats.
 *
 * Everything is found by content, never by path (Zhinü D0108): a cell is a
 * `README.md` whose front matter has `kind: cell` (Qixi Q0008, kbSchemaVersion 6; a `cell.json` from before, or an
 * `item.json` with `kind: "item"`, still reads for one version; a folder with a README cell uses the README); a body
 * is a `*.step.json` sidecar (or `*.stl.json`, `*.obj.json`, `*.3mf.json`: a mesh, Niulang 0242) with `kind: "mechanical-body"`; refs, assemblies and interfaces are `refs.json`,
 * `assembly.json` and `interfaces.json` (since kbSchemaVersion 7: a level's `knowledge.jsonl`, Qixi Q0012) whose entries have those kinds. A file belongs to the cell whose folder is
 * its nearest ancestor with a cell README (or an old cell file). A cell's kind comes from its views (Q0006: the
 * folders under `views/`, or what its old `hardware/` and `mechanical/` files map to), its parts list from its
 * assembly view (e11). A board's machine path (KiCad's demo read in place) is in `_kb/local/cells.json` (e8).
 *
 * Subjects (what knowledge can be `about`), each with readable aliases:
 *   cell:<id>                 the cell's title and part number (`item:<id>` reads as this, D0467)
 *   body:<id>                 the body's title
 *   ref:<id>                  the ref's name ("Standoff 2") and aliases
 *   interface:<id>            the interface's title
 *   sketch:<id>, feature:<id> a sketch or feature's title (Niulang D0028, D0029)
 *   footprint:<item>/<ref>    a board item's footprint by designator ("P5"),
 *                             until the board is a Zhinü design with `part:` subjects
 */
import { existsSync, readFileSync } from "node:fs";
import { basename, isAbsolute, join } from "node:path";
import { configurationsOf } from "./configs.ts";
import { Assembly, Body, type BodyTree, type Feature, fillTypeNames, Interface, IntentFact, type Cell, CELL_FILE, CELL_README_FILE, CellFile, cellOf, LEGACY_CELL_FILE, Mate, NamedRef, type ParamTable, parseParamTable, type RefUser, parseBodyTree, parseFeature, Sketch, treeFromV1 } from "@niulang/core";
import type { Board } from "@zhinu/board";
import { incoming, KB_LOCAL_CELLS, view3dFileFor, type KbIndex, type KbNode, type KbPlugin, legacyViews, type PluginContribution, readCellReadme, VIEWS_DIR } from "@zhinu/kb";
import { kicadStub, listFiles, type OpenedKb, openKb, readConfig } from "@zhinu/kb-host";
import { zhinuPlugins } from "@zhinu/kb-zhinu";
// Only the board reader: the package's index brings the Altium, OrCAD and PADS readers into the read worker too.
import { importKicadPcb } from "@zhinu/kicad-io/pcb";

import { isView3dFile, readNodeMap } from "./view-store.ts";
import { isKnowledgeFile, KNOWLEDGE_MAP_FILES, readKnowledgeMap } from "./knowledge-file.ts";

export { cellFileAt } from "./cell-files.ts";

export interface Located<T> {
  value: T;
  /** File it came from, relative to the root. */
  file: string;
  /** The item it belongs to (nearest item folder), if any. */
  item?: string;
}

export interface NiulangData {
  root: string;
  /** `library` (Niulang 0229): the cell is a library cell (`libraries/<library>/<cell>/`), the library's folder name. */
  items: Map<string, Located<Cell> & { dir: string; library?: string }>;
  bodies: Map<string, Located<Body> & { step: string }>;
  refs: Map<string, Located<NamedRef>>;
  /** By the assembly item's id. */
  assemblies: Map<string, Located<Assembly>>;
  interfaces: Map<string, Located<Interface>>;
  /** Sketches and features (`sketches.json`, `features.json`, Niulang D0028, D0029). */
  sketches: Map<string, Located<Sketch>>;
  features: Map<string, Located<Feature>>;
  /** Body trees by body id (`kind: "body-tree"` in features.json, Niulang D0031); a v1 body's is made in memory (`stored: false`). */
  trees: Map<string, Located<BodyTree> & { stored: boolean }>;
  /** Mates (`views/assembly/mates.json` of an assembly cell, Niulang D0039), by id; `item` is the assembly item. */
  mates: Map<string, Located<Mate>>;
  /** Intent and decision facts (`knowledge/intent.json`, Niulang D0099), by id. */
  facts: Map<string, Located<IntentFact>>;
  /** Each item's parameters, configurations and material (`views/3d/parameters.json`, Niulang D0164), by item id. */
  params: Map<string, Located<ParamTable>>;
  /** Board items' boards, read from their KiCad files (missing file: a problem, not fatal). */
  boards: Map<string, Board>;
  problems: string[];
}

/**
 * A library cell's README (Zhinü's library format v5+, Qixi Q0009) as a Niulang cell (Niulang 0229): it is a cell like
 * any other, so its 3D and assembly views live in its own folder. Its identity says things Niulang's cell reads in
 * other shapes (`revision` a number, `board: "off"` for an off-board part, Q0023): those are read as Niulang reads them.
 * Undefined for any other README.
 */
export function libraryCellMeta(meta: Record<string, unknown>): { meta: Record<string, unknown>; library: string } | undefined {
  if (meta.kind !== "cell" || typeof meta.library !== "string" || !meta.library || typeof meta.name !== "string") return undefined;
  const { revision, board, title, name, ...rest } = meta;
  return {
    library: meta.library,
    meta: {
      ...rest,
      name,
      title: typeof title === "string" && title ? title : name,
      ...(typeof revision === "number" || typeof revision === "string" ? { revision: `r${String(revision).replace(/^r/, "")}` } : {}),
      ...(board && typeof board === "object" ? { board } : {}),
    },
  };
}

const parseJsonUncached = (root: string, path: string): unknown => JSON.parse(readFileSync(join(root, path), "utf8"));

/**
 * What each Niulang file parsed to, by its stamp (batch 37 s1, batch 36 f4 "Left"): `loadNiulang` runs at every open
 * with Niulang's plugin (a build opens three times) and parsed every Niulang file each time. A file's parse is reused
 * only while kb-host's `listFiles` gives it the same stamp (size, mtime, ctime, inode); a file in the racy window (changed
 * in the last 2 s) never matches, so it is parsed again. A failed parse isn't kept (its error is reported each time).
 * What is kept is deep-frozen: callers share it, so a change to it throws instead of leaking into the next open.
 * The last few roots are kept; a root's files that are gone are dropped at each load.
 */
const parseCache = new Map<string, Map<string, { stamp: string; value: unknown }>>();
const PARSE_ROOTS = 4;
/** For tests: how many parses the cache saved and made since the last call. */
export const parseCacheStats = { hits: 0, misses: 0 };
export function forgetParseCache(): void {
  parseCache.clear();
}

function deepFreeze<T>(v: T): T {
  if (v && typeof v === "object" && !Object.isFrozen(v)) {
    Object.freeze(v);
    for (const x of Object.values(v as Record<string, unknown>)) deepFreeze(x);
  }
  return v;
}

/** One load's view of the cache: parse a file once per stamp. */
function parserFor(root: string, entries: readonly { path: string; stamp: string }[]) {
  const stamps = new Map(entries.map((e) => [e.path, e.stamp] as const));
  let files = parseCache.get(root);
  if (files) parseCache.delete(root);
  files ??= new Map();
  parseCache.set(root, files);
  while (parseCache.size > PARSE_ROOTS) parseCache.delete(parseCache.keys().next().value!);
  for (const k of [...files.keys()]) if (!stamps.has(k.slice(k.indexOf("\0") + 1))) files.delete(k);
  return <T>(how: string, path: string, parse: () => T): T => {
    const stamp = stamps.get(path);
    const key = `${how}\0${path}`;
    const hit = files.get(key);
    if (stamp !== undefined && hit && hit.stamp === stamp && !stamp.includes("~racy")) {
      parseCacheStats.hits++;
      return hit.value as T;
    }
    parseCacheStats.misses++;
    const value = parse();
    if (stamp !== undefined && !stamp.includes("~racy")) files.set(key, { stamp, value: deepFreeze(value) });
    else files.delete(key);
    return value;
  };
}
const dirOf = (p: string) => (p.includes("/") ? p.slice(0, p.lastIndexOf("/")) : "");

/** Read every Niulang file in the knowledge base. Cheap enough to do per call (small JSON files; boards cached by stamp). */
export function loadNiulang(root: string): NiulangData {
  const kb = readConfig(root);
  const entries = listFiles(root, kb);
  const files = entries.map((e) => e.path);
  const parsed = parserFor(root, entries);
  const parseJson = (r: string, path: string): unknown => parsed("json", path, () => parseJsonUncached(r, path));
  const d: NiulangData = { root, items: new Map(), bodies: new Map(), refs: new Map(), assemblies: new Map(), interfaces: new Map(), sketches: new Map(), features: new Map(), trees: new Map(), mates: new Map(), facts: new Map(), params: new Map(), boards: new LazyBoards(), problems: [] };
  const note = (path: string, e: unknown) => d.problems.push(`${path}: ${e instanceof Error ? e.message.split("\n")[0] : String(e)}`);
  const pick = (name: string) => files.filter((p) => p === name || p.endsWith(`/${name}`));

  // Cells: a README with cell front matter (kbSchemaVersion 6); else, for one version, `cell.json` (D0467) or
  // `item.json` (read through `upgradeCell`). A folder uses the first it has of those three.
  const cellFiles: { file: string; dir: string; value: CellFile; legacy: boolean; library?: string; kicad?: boolean }[] = [];
  const seenDir = new Set<string>();
  for (const p of pick(CELL_README_FILE)) {
    let r: ReturnType<typeof readCellReadme> | null;
    try {
      r = parsed("readme", p, () => {
        let text: string;
        try {
          text = readFileSync(join(root, p), "utf8");
        } catch {
          return null; // gone meanwhile: skipped, as before
        }
        return text.startsWith("---") ? readCellReadme(text) : undefined;
      });
    } catch (e) {
      note(p, e);
      continue;
    }
    if (r === null) continue;
    try {
      if (!r) continue;
      const lib = libraryCellMeta(r.meta);
      cellFiles.push({ file: p, dir: dirOf(p), value: CellFile.parse(lib?.meta ?? r.meta), legacy: false, ...(lib ? { library: lib.library } : {}), ...(r.meta.importedFrom ? { kicad: true } : {}) });
      seenDir.add(dirOf(p));
    } catch (e) {
      note(p, e);
    }
  }
  for (const name of [CELL_FILE, LEGACY_CELL_FILE]) {
    for (const p of pick(name)) {
      if (seenDir.has(dirOf(p))) continue;
      try {
        const raw = parseJson(root, p) as { kind?: unknown };
        if (raw?.kind !== "cell" && raw?.kind !== "item") continue;
        cellFiles.push({ file: p, dir: dirOf(p), value: CellFile.parse(raw), legacy: true });
        seenDir.add(dirOf(p));
      } catch (e) {
        note(p, e);
      }
    }
  }
  const cellIds = new Map<string, string>();
  const itemDirs: (readonly [string, string])[] = [];
  for (const c of cellFiles) {
    if (cellIds.has(c.value.id)) d.problems.push(`${c.file}: cell id "${c.value.id}" is also used in ${cellIds.get(c.value.id)}`);
    else {
      cellIds.set(c.value.id, c.file);
      itemDirs.push([c.dir, c.value.id] as const);
    }
  }
  itemDirs.sort((a, b) => b[0].length - a[0].length);
  const owner = (p: string) => itemDirs.find(([dir]) => dir === "" || p.startsWith(`${dir}/`))?.[1];

  for (const p of files.filter((f) => /\.(step|stp|stl|obj|3mf)\.json$/i.test(f))) {
    try {
      const raw = parseJson(root, p) as { kind?: unknown };
      if (raw?.kind !== "mechanical-body") continue;
      const body = Body.parse(raw);
      const it = owner(p);
      d.bodies.set(body.id, { value: body, file: p, step: p.slice(0, -5), ...(it ? { item: it } : {}) });
    } catch (e) {
      note(p, e);
    }
  }
  // A file's nodes by id, read once: a view file (`3d.jsonl`, `assembly.jsonl`, e18) or an old map file (view-store.ts).
  const maps = new Map<string, Record<string, unknown> | undefined>();
  const mapOf = (p: string) => {
    if (!maps.has(p)) {
      try {
        maps.set(p, parsed("node-map", p, () => readNodeMap(root, p)));
      } catch (e) {
        note(p, e);
        maps.set(p, undefined);
      }
    }
    return maps.get(p);
  };
  // The files a kind of node is in: its old map file's name (kbSchemaVersion 6 and before) and its view file (7).
  const hosts = (name: string) => [...pick(name), ...(view3dFileFor(name) ? pick(view3dFileFor(name)!) : []), ...(KNOWLEDGE_MAP_FILES.has(name) ? knowledgeFiles() : [])];
  // Knowledge (Qixi Q0012, e19): interfaces, intent and decisions are lines of a level's knowledge.jsonl (not the
  // schematic view's: Zhinü's facts, whose `decision` is another shape); `prov` read as D0016's `provenance`.
  // Since kbSchemaVersion 20 (Qixi Q0042) a knowledge folder's files by kind: each read on its own (an id is in one).
  const knowledgeFiles = () => files.filter((p) => isKnowledgeFile(p) && /(^|\/)knowledge\/[^/]+$/.test(p)).filter((p) => !/(^|\/)views\/schematic\/knowledge\//.test(p));
  const knowledgeMapOf = (p: string) => {
    if (!maps.has(p)) {
      try {
        maps.set(p, parsed("knowledge-map", p, () => readKnowledgeMap(root, p)));
      } catch (e) {
        note(p, e);
        maps.set(p, undefined);
      }
    }
    return maps.get(p);
  };
  const collect = <T>(name: string, kind: string, schema: { parse(v: unknown): T }, into: Map<string, Located<T>>) => {
    for (const p of hosts(name)) {
      const raw = isView3dFile(p) ? mapOf(p) : isKnowledgeFile(p) ? knowledgeMapOf(p) : (() => {
        try {
          return parseJson(root, p);
        } catch (e) {
          note(p, e);
          return undefined;
        }
      })();
      if (!raw || typeof raw !== "object" || Array.isArray(raw)) continue;
      const it = owner(p);
      for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
        if (!v || typeof v !== "object" || (v as { kind?: unknown }).kind !== kind) continue;
        try {
          const val = schema.parse(v);
          into.set((val as { id: string }).id ?? k, { value: val, file: p, ...(it ? { item: it } : {}) });
        } catch (e) {
          note(`${p} (${k})`, e);
        }
      }
    }
  };
  collect("refs.json", "named-ref", NamedRef, d.refs);
  collect("interfaces.json", "interface", Interface, d.interfaces);
  collect("sketches.json", "sketch", Sketch, d.sketches);
  collect("features.json", "feature", { parse: parseFeature }, d.features);
  const trees = new Map<string, Located<BodyTree>>();
  collect("features.json", "body-tree", { parse: parseBodyTree }, trees);
  for (const t of trees.values()) d.trees.set(t.value.body, { ...t, stored: true });
  // v1 (batch 11): one pad per body and no tree; the tree is made here and stored with the body's next build.
  const v1 = new Map<string, Located<Feature>[]>();
  for (const f of d.features.values()) if (!d.trees.has(f.value.body)) v1.set(f.value.body, [...(v1.get(f.value.body) ?? []), f]);
  for (const [body, fs] of v1) {
    const raw = readV1Result(root, fs[0]!.file, fs[0]!.value.id);
    d.trees.set(body, { value: treeFromV1(body, fs.map((f) => f.value.id), raw), file: fs[0]!.file, ...(fs[0]!.item ? { item: fs[0]!.item } : {}), stored: false });
  }
  // Format v3 type names (Niulang D0098): a v2 feature gets its own here, per body in build order; stored on its next write.
  const byBody = new Map<string, Located<Feature>[]>();
  for (const f of d.features.values()) byBody.set(f.value.body, [...(byBody.get(f.value.body) ?? []), f]);
  for (const [body, fs] of byBody) {
    const named = fillTypeNames(d.trees.get(body)?.value.features ?? [], fs.map((f) => f.value));
    fs.forEach((f, i) => { f.value = named[i]!; });
  }
  collect("mates.json", "mate", Mate, d.mates);
  collect("intent.json", "intent", IntentFact, d.facts);
  collect("intent.json", "decision", IntentFact, d.facts);
  {
    const byId = new Map<string, Located<ParamTable>>();
    collect("parameters.json", "parameters", { parse: parseParamTable }, byId);
    for (const x of byId.values()) d.params.set(x.value.item, x);
  }
  for (const p of hosts("assembly.json")) {
    try {
      const raw = (isView3dFile(p) ? Object.values(mapOf(p) ?? {}).find((n) => (n as { kind?: unknown })?.kind === "assembly") : parseJson(root, p)) as { kind?: unknown } | undefined;
      if (raw?.kind !== "assembly") continue;
      const a = Assembly.parse(raw);
      const it = owner(p);
      if (!it) d.problems.push(`${p}: an assembly outside any cell folder (no cell README above it)`);
      else d.assemblies.set(it, { value: a, file: p, item: it });
    } catch (e) {
      note(p, e);
    }
  }
  // The cells, with what their views say (Q0006): the kind from the views, the parts list from the assembly view.
  const views = new Map<string, Set<string>>();
  const dirOfCell = new Map(itemDirs.map(([dir, id]) => [id, dir] as const));
  const legacyMech = new Map<string, string[]>();
  for (const f of files) {
    const id = owner(f);
    if (!id) continue;
    const dir = dirOfCell.get(id)!;
    const rel = dir ? f.slice(dir.length + 1) : f;
    const m = new RegExp(`^${VIEWS_DIR}/([^/]+)/`).exec(rel);
    const add = (v: string) => views.set(id, (views.get(id) ?? new Set()).add(v));
    if (m) add(m[1]!);
    else if (rel.startsWith("hardware/")) add("schematic");
    else if (rel.startsWith("mechanical/")) legacyMech.set(id, [...(legacyMech.get(id) ?? []), rel.slice("mechanical/".length)]);
  }
  const local = readLocalCells(root);
  for (const c of cellFiles) {
    if (cellIds.get(c.value.id) !== c.file) continue;
    const pcb = local[c.value.id]?.board?.kicadPcb;
    // A board read in place (its KiCad board or Zhinü design named in the README or `_kb/local/cells.json`) has a
    // layout view even when nothing of it is in the folder (the STEP made from it is derived, not committed).
    const outside = c.value.board?.kicadPcb || c.value.board?.design || typeof pcb === "string" ? ["layout"] : [];
    const vs = [...(views.get(c.value.id) ?? []), ...legacyViews(false, legacyMech.get(c.value.id) ?? []), ...outside];
    // A KiCad copy whose schematic is still drawn from the KiCad file: it has no file of its own to find it by.
    if (c.kicad && !vs.includes("schematic") && kicadStub(join(root, c.dir))) vs.push("schematic");
    const asm = d.assemblies.get(c.value.id)?.value;
    // An old cell.json listed its children beside its assembly.json: the assembly is the structure.
    const file0 = c.legacy && asm ? { ...c.value, children: undefined } : c.value;
    // A library cell is a bought (or made) part to Niulang, whatever its electrical views (Niulang 0229): an assembly
    // when it has an assembly view, else a part, never a board (its footprint is a layout view).
    const file = c.library && !file0.cellKind ? { ...file0, cellKind: vs.includes("assembly") ? ("assembly" as const) : ("mechanical" as const) } : file0;
    let value = cellOf(file, vs, (asm?.instances ?? []).map((i) => ({ cell: i.item, supplied: i.supplied, body: i.body })));
    if (!value.board?.kicadPcb && typeof pcb === "string") value = { ...value, board: { ...value.board, kicadPcb: pcb } };
    d.items.set(c.value.id, { value, file: c.file, dir: c.dir, ...(c.library ? { library: c.library } : {}) });
  }
  // Configurations are configs of the cell's config view since kbSchemaVersion 10 (Qixi Q0021): those win.
  for (const [item, x] of d.params) {
    const it = d.items.get(item);
    const configs = it ? configurationsOf(root, it.dir) : undefined;
    if (configs) x.value = { ...x.value, configurations: configs };
  }
  for (const it of d.items.values()) {
    const pcb = it.value.board?.kicadPcb;
    if (!pcb) continue;
    const abs = isAbsolute(pcb) ? pcb : join(root, it.dir, pcb);
    if (!existsSync(abs)) {
      d.problems.push(`${it.file}: board file ${pcb} isn't there`);
      continue;
    }
    // Read when first asked for (batch 41 n2): listing items needs none of them; opening a board item, an assembly
    // with one, fit.check and the knowledge base's footprint subjects read theirs then. A board that fails to read is
    // a problem from then on, as before (openNiulangKb reads them all before it collects the problems).
    (d.boards as LazyBoards).later(it.value.id, () => {
      try {
        return cachedBoard(abs);
      } catch (e) {
        note(it.file, e);
        return undefined;
      }
    });
  }
  return d;
}

/**
 * Boards by item id, each read from its KiCad file on first use (batch 41 n2). Reading every board on every load made
 * `items.list` parse them all; now `get` / `has` read only the one asked for, and iterating reads the rest. A board
 * that doesn't read is left out (`has` false), as when they were read eagerly. No cache of its own beyond the
 * NiulangData it belongs to: dropped with it (the kept knowledge base, n1); the parsed boards are `cachedBoard`'s.
 */
export class LazyBoards extends Map<string, Board> {
  #later = new Map<string, () => Board | undefined>();
  later(id: string, read: () => Board | undefined): void {
    this.#later.set(id, read);
  }
  #load(id: string): void {
    const read = this.#later.get(id);
    if (!read) return;
    this.#later.delete(id);
    const b = read();
    if (b) super.set(id, b);
  }
  /** Read every board not read yet. */
  loadAll(): this {
    for (const id of [...this.#later.keys()]) this.#load(id);
    return this;
  }
  /** Boards still to read (for the tests). */
  get pending(): number {
    return this.#later.size;
  }
  override get(id: string): Board | undefined {
    this.#load(id);
    return super.get(id);
  }
  override has(id: string): boolean {
    this.#load(id);
    return super.has(id);
  }
  override set(id: string, b: Board): this {
    this.#later?.delete(id);
    return super.set(id, b);
  }
  override delete(id: string): boolean {
    const had = this.#later.delete(id);
    return super.delete(id) || had;
  }
  override get size(): number {
    this.loadAll();
    return super.size;
  }
  override keys(): MapIterator<string> {
    this.loadAll();
    return super.keys();
  }
  override values(): MapIterator<Board> {
    this.loadAll();
    return super.values();
  }
  override entries(): MapIterator<[string, Board]> {
    this.loadAll();
    return super.entries();
  }
  override [Symbol.iterator](): MapIterator<[string, Board]> {
    return this.entries();
  }
  override forEach(f: (v: Board, k: string, m: Map<string, Board>) => void, self?: unknown): void {
    this.loadAll();
    super.forEach(f, self);
  }
}

/** `_kb/local/cells.json` (Qixi Q0005, e8): machine paths by cell id, never in a shared file. */
export function readLocalCells(root: string): Record<string, { board?: { kicadPcb?: unknown } } & Record<string, unknown>> {
  try {
    const v = JSON.parse(readFileSync(join(root, KB_LOCAL_CELLS), "utf8")) as unknown;
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, { board?: { kicadPcb?: unknown } }>) : {};
  } catch {
    return {};
  }
}

/** A v1 feature's `result` (the migration moves it to the body tree). */
function readV1Result(root: string, file: string, id: string) {
  try {
    const raw = (readNodeMap(root, file) as Record<string, { result?: unknown; schemaVersion?: unknown }>)[id];
    return raw?.schemaVersion === 1 ? (raw.result as Parameters<typeof treeFromV1>[2]) : undefined;
  } catch {
    return undefined;
  }
}

const boardCache = new Map<string, { stamp: string; board: Board }>();
function cachedBoard(abs: string): Board {
  const text = readFileSync(abs, "utf8");
  const stamp = `${text.length}:${text.slice(0, 64)}:${text.slice(-64)}`;
  const hit = boardCache.get(abs);
  if (hit && hit.stamp === stamp) return hit.board;
  const board = importKicadPcb(text, basename(abs));
  boardCache.set(abs, { stamp, board });
  return board;
}

export const footprintSubject = (item: string, ref: string) => `footprint:${item}/${ref}`;

/** The subjects an interface side stands for, as `about` entries. */
export function sideAbout(d: NiulangData, s: Interface["sides"][number]): Record<string, string>[] {
  const item = { item: s.item, alias: d.items.get(s.item)?.value.title ?? s.item };
  if (s.side === "board") return [{ footprint: `${s.item}/${s.ref}`, alias: s.ref }, ...(s.part ? [{ part: s.part, alias: s.ref }] : []), item];
  const ref = d.refs.get(s.namedRef)?.value;
  return [{ ref: s.namedRef, alias: ref?.name ?? s.namedRef }, item];
}

/**
 * The Niulang plugin (Zhinü D0109 §2): subjects with their names, homes, and
 * interfaces about both sides even when their `about` wasn't written.
 */
export function niulangPlugin(d: NiulangData): KbPlugin {
  return {
    name: "niulang",
    contribute({ nodes }): PluginContribution {
      const patches: NonNullable<PluginContribution["patches"]> = {};
      const subjects: NonNullable<PluginContribution["subjects"]> = [];
      const homeOf = (file: string, id: string) => (nodes[id] && (nodes[id] as KbNode).path === file ? [id] : (nodes[id] as KbNode | undefined)?.sidecar === file ? [id] : []);
      for (const it of d.items.values()) {
        const i = it.value;
        subjects.push({ key: `cell:${i.id}`, aliases: [i.title, ...(i.partNumber ? [i.partNumber] : [])], homes: homeOf(it.file, i.id) });
        const board = d.boards.get(i.id);
        if (board) for (const f of board.footprints) subjects.push({ key: footprintSubject(i.id, f.refdes), aliases: [f.refdes], homes: homeOf(it.file, i.id) });
      }
      for (const b of d.bodies.values()) subjects.push({ key: `body:${b.value.id}`, aliases: [b.value.title], homes: homeOf(b.file, b.value.id) });
      for (const r of d.refs.values()) {
        const ref = r.value;
        const n = nodes[ref.id] as KbNode | undefined;
        subjects.push({ key: `ref:${ref.id}`, aliases: [ref.name, ...ref.aliases], ...(n ? { homes: [ref.id] } : {}) });
        if (n) patches[ref.id] = { title: ref.name, aliases: [...new Set([ref.name, ...ref.aliases])], about: n.about.length ? n.about : [{ subject: `body:${ref.body}` }] };
      }
      for (const x of [...d.sketches.values(), ...d.features.values(), ...d.mates.values()]) {
        const v = x.value;
        subjects.push({ key: `${v.kind}:${v.id}`, aliases: [v.title], ...(nodes[v.id] ? { homes: [v.id] } : {}) });
      }
      for (const f of d.interfaces.values()) {
        const x = f.value;
        const n = nodes[x.id] as KbNode | undefined;
        subjects.push({ key: `interface:${x.id}`, aliases: [x.title], ...(n ? { homes: [x.id] } : {}) });
        if (n && !n.about.length) {
          patches[x.id] = { about: x.sides.flatMap((s) => sideAbout(d, s)).flatMap((a) => Object.entries(a).filter(([k]) => k !== "alias").map(([k, v]) => ({ subject: `${k}:${v}`, ...(a.alias ? { alias: a.alias } : {}) }))) };
        }
        if (n) patches[x.id] = { ...(patches[x.id] ?? {}), is: [...new Set([...n.is, `interface:${x.id}`])] };
      }
      return { patches, subjects };
    },
  };
}

/** Open the knowledge base with Zhinü's plugin and Niulang's. */
export async function openNiulangKb(root: string, opts: { save?: boolean; data?: NiulangData } = {}): Promise<{ kb: OpenedKb; data: NiulangData }> {
  // `data`: what loadNiulang just read for this same tree (batch 41 n2: items.list reads only that), not read again.
  const { data: given, ...open } = opts;
  const data = given ?? loadNiulang(root);
  (data.boards as LazyBoards).loadAll?.(); // the footprint subjects need every board, and their problems are collected here
  const z = zhinuPlugins(root);
  const opened = await openKb(root, { ...open, plugins: [...z.plugins, niulangPlugin(data)] });
  const problems = [...z.problems, ...data.problems];
  // A new findings list, never a push into what openKb returned (it may hand the same index back later: batch 37 fixBCD).
  const kb = problems.length ? { ...opened, index: { ...opened.index, findings: [...opened.index.findings, ...problems.map((p) => ({ severity: "warn" as const, code: "invalid-json" as const, path: p.split(":")[0]!, message: p }))] } } : opened;
  return { kb, data };
}

/** `height-mm` claims about a board item's footprints, by designator (the first source of heights, Niulang D0012). */
export function heightClaims(index: KbIndex, item: string): Map<string, number> {
  const out = new Map<string, number>();
  const prefix = `footprint:${item}/`;
  for (const n of Object.values(index.nodes)) {
    const h = n.claims?.["height-mm"];
    const v = typeof h === "number" ? h : typeof h === "string" ? Number.parseFloat(h) : NaN;
    if (!Number.isFinite(v)) continue;
    for (const a of n.about) if (a.subject?.startsWith(prefix)) out.set(a.subject.slice(prefix.length), v);
  }
  return out;
}


/**
 * What uses each ref (Niulang D0079): nodes elsewhere in the knowledge base whose links, `about` or mentions arrive
 * at it (an interface's side, a mate, a feature, a knowledge fact). The ref's own node isn't a user; neither is the
 * body it is on (every ref is about its body, not the other way round).
 */
export function refUsers(index: KbIndex, refs: string[]): Record<string, RefUser[]> {
  // One pass over the edges for all refs (batch 41 n2): `incoming` per ref scanned every edge once per ref, which for
  // TPS-24-360W's 1,362 refs was most of item.get's time. Same keys as `incoming` (the ref, its subject's homes, its
  // node's `is`), same edge order per ref, so the answer is the same (refUsersOneByOne in the tests).
  const has = <T,>(o: Record<string, T>, k: string): T | undefined => (Object.hasOwn(o, k) ? o[k] : undefined);
  const byKey = new Map<string, string[]>();
  const lists = new Map<string, { seen: Set<string>; list: RefUser[] }>();
  for (const id of refs) {
    if (lists.has(id)) continue;
    lists.set(id, { seen: new Set(), list: [] });
    const keys = new Set([id]);
    for (const h of has(index.subjects, id)?.homes ?? []) keys.add(h);
    for (const s of has(index.nodes, id)?.is ?? []) keys.add(s);
    for (const k of keys) byKey.get(k)?.push(id) ?? byKey.set(k, [id]);
  }
  for (const e of index.edges) {
    const hit = new Set<string>();
    const add = (k: string | undefined) => {
      if (k !== undefined) for (const id of byKey.get(k) ?? []) hit.add(id);
    };
    add(e.to);
    add(e.subject);
    if (e.status === "ambiguous") for (const c of e.candidates ?? []) add(c);
    for (const id of hit) {
      const x = lists.get(id)!;
      if (e.from === id || x.seen.has(e.from)) continue;
      x.seen.add(e.from);
      const n = index.nodes[e.from];
      if (!n || n.kind === "named-ref" || n.kind === "mechanical-body") continue;
      x.list.push({ id: n.id, kind: n.kind, ...(n.title ? { title: n.title } : {}) });
    }
  }
  const out: Record<string, RefUser[]> = {};
  for (const id of refs) {
    const list = lists.get(id)!.list;
    if (list.length && !out[id]) out[id] = list;
  }
  return out;
}

/** The old one-ref-at-a-time `refUsers` (before batch 41 n2): kept for the test that the new one answers the same. */
export function refUsersOneByOne(index: KbIndex, refs: string[]): Record<string, RefUser[]> {
  const out: Record<string, RefUser[]> = {};
  for (const id of refs) {
    const seen = new Set<string>();
    const list: RefUser[] = [];
    for (const e of incoming(index, id)) {
      if (e.from === id || seen.has(e.from)) continue;
      seen.add(e.from);
      const n = index.nodes[e.from];
      if (!n || n.kind === "named-ref" || n.kind === "mechanical-body") continue;
      list.push({ id: n.id, kind: n.kind, ...(n.title ? { title: n.title } : {}) });
    }
    if (list.length) out[id] = list;
  }
  return out;
}
