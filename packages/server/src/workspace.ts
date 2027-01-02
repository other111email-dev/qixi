/**
 * The workspace (D0029, D0040, D0459, Q0004): a normal, visible folder on disk, like a
 * VS Code workspace: the knowledge base. A new one is "~/Documents/Qixi" (D0459, asked at first run by the
 * desktop app); "~/Desktop/Qixi" (Q0004) or one from before
 * ("~/Desktop/Zhinu Designs", D0040) is used where it is, never moved by the server; $ZHINU_KB
 * ($ZHINU_WORKSPACE, its name before D0467, still read) or ~/.config/zhinu/kb.json (workspace.json before)
 * {"path": "..."} to change it.
 *
 * The workspace is a knowledge base (D0108, PLAN Phase 8 step 3b): `_kb/` at
 * the top, and each design an item in a project (D0364; `products/<name>/` before kbSchemaVersion 2):
 *   projects/<project>/<name>/views/schematic/   the design (id: its README's, Qixi Q0084; Q0008, kbSchemaVersion 6; `hardware/`
 *                                                before), its knowledge in `views/schematic/knowledge/`, sim decks in
 *                                                `views/simulation/` (`views/spice/` before Q0016); a KiCad copy names its source in the cell's README
 *                                                (`importedFrom`), the machine path in `_kb/local/cells.json`
 * A new design is a project of its own unless it is made in one.
 * Workspaces from before keep their layout (one folder per design, knowledge
 * inside) until migrateToKb moves them, once, keeping the originals in
 * `.zhinu-before-kb/`.
 * Zhinü only ever writes or deletes its own files; anything else is the person's.
 */
import { type Dirent, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { type FileMap, isV24SchematicFile } from "@zhinu/core";
import { bareCellPath, cellOfDesignDir, cellPaths, combinedKnowledgeText, designFilePlace, designKeyOfCellPath, jsonlSpecFor, readKnowledgeFile, mergeJsonl, readJsonl, writeJsonl, cellFolderOf, cellNameOf, hasCellExt, DEFAULT_KB_NAME, KB_CONFIG_PATH, KB_LOCAL_CELLS, newKbFiles, readCellReadme, cellReadmeText, CELL_README_SCHEMA_VERSION } from "@zhinu/kb";
import { type CellEntry, cellIdAt, cellIndex, invalidateCellIndex, resolveCell, expandHome, isInside, relKey, designMeta, fileStamp, findItemDir, hasDesignFile, isZhinuDesignDir, itemDirMap, itemNames, knowledgeDirTexts, libraryFolderTaken, newItemPath, projectCellDirs, writeKnowledgeDir } from "@zhinu/kb-host";
import { boardsHome, dropTrashedBoardProv, readBoards, splitBoards, writeBoards } from "./cell-whiteboards.ts";
import { readCellInkFiles, splitInk, writeCellInkFiles } from "./cell-ink-files.ts";
import { holdCameIn, keepYeses } from "./came-in.ts";
import { projectLayoutFromHeader, projectLayoutToHeader } from "./layout-store.ts";

/** Where the workspace was before D0040 (hidden). */
const LEGACY = join(homedir(), ".local", "share", "zhinu", "designs");

export function defaultKb(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")): string {
  return kbChoice(configDir).suggested;
}

/**
 * The first-run choice of the knowledge base folder (D0459 amends D0040; Q0004 amends both): in order,
 * $ZHINU_KB ($ZHINU_WORKSPACE before), the person's setting (kb.json, workspace.json before), then
 * `~/Desktop/Qixi` if it is there, then the old `~/Desktop/Zhinu Designs` if it is there (still found, never moved
 * by the server), then `~/Documents/Qixi` for new people. A saved setting naming the old folder that is gone while
 * `~/Desktop/Qixi` is there (the Desktop was tidied, Q0004) is followed to the new one and kb.json rewritten.
 * `chosen`: the folder set by $ZHINU_KB or the setting, if any (then nothing is asked). `existing`: folders found on
 * the Desktop, offered as "use this one". `suggested`: what is used when nobody answers.
 */
export function kbChoice(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu"), home = homedir()): { chosen?: string; existing: string[]; fresh: string; suggested: string } {
  const env = (process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE);
  const desktop = join(home, "Desktop");
  const base = existsSync(desktop) ? desktop : home;
  // Desktop/Qixi counts only as a knowledge base (its `_kb/` folder): on a case-insensitive disk (macOS, Windows)
  // "Qixi" would otherwise also find the source folder "qixi".
  const qixi = join(base, DEFAULT_KB_NAME), old = join(base, OLD_KB_NAME);
  const qixiThere = existsSync(join(qixi, "_kb"));
  let chosen: string | undefined = env || undefined;
  if (!chosen) {
    try {
      // kb.json (D0467), or workspace.json from before.
      const file = existsSync(join(configDir, KB_CHOICE_FILE)) ? KB_CHOICE_FILE : LEGACY_KB_CHOICE_FILE;
      const p = (JSON.parse(readFileSync(join(configDir, file), "utf8")) as { path?: string }).path;
      if (p) chosen = expandHome(p, home);
      if (chosen && chosen.replace(/[\\/]+$/, "") === old && !existsSync(old) && qixiThere) {
        chosen = qixi;
        rememberKb(qixi, configDir);
      }
    } catch {
      /* not chosen yet */
    }
  }
  const existing = [...(qixiThere ? [qixi] : []), old].filter((p) => existsSync(p));
  // Both folders on the Desktop (the tidy, Q0004, not run or half run): say which one is used, once per start.
  if (qixiThere && existsSync(old)) {
    const used = chosen ?? qixi;
    warnOnce(chosen && chosen.replace(/\/+$/, "") === old
      ? `Qixi: the setting (${join(configDir, KB_CHOICE_FILE)}) names the old ${old} while ${qixi} is there too; using the old one. Move or rename the one you don't use.`
      : `Qixi: both ${qixi} and the old ${old} are on the Desktop; using ${used}. Move or rename the one you don't use.`);
  }
  const docs = join(home, "Documents");
  const fresh = join(existsSync(docs) ? docs : home, DEFAULT_KB_NAME);
  return { ...(chosen ? { chosen } : {}), existing, fresh, suggested: chosen ?? existing[0] ?? fresh };
}

const warned = new Set<string>();
const warnOnce = (msg: string) => {
  if (warned.has(msg)) return;
  warned.add(msg);
  console.warn(msg);
};

/** The knowledge base's Desktop name before Q0004 (D0040): still found where it is. */
export const OLD_KB_NAME = "Zhinu Designs";

/** The person's choice of knowledge base folder, in their config folder (D0467; `workspace.json` before, still read). */
export const KB_CHOICE_FILE = "kb.json";
export const LEGACY_KB_CHOICE_FILE = "workspace.json";

/** Keep the person's choice of folder (kb.json in the config folder), so it's asked once. */
export function rememberKb(path: string, configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")): void {
  mkdirSync(configDir, { recursive: true });
  writeFileSync(join(configDir, KB_CHOICE_FILE), `${JSON.stringify({ path, chosen: new Date().toISOString(), note: "The knowledge base folder (Zhinü D0459). Change it here; Zhinü never moves the folder." }, null, 2)}\n`);
}

/**
 * Files Zhinü manages in a design folder (written by saveProject); everything else is left alone.
 * `knowledge/faults/` is written by the fault library's handlers, not by saveProject (D0117), so a save keeps it.
 */
export const isManaged = (rel: string) =>
  // libraries.json (v20), nets.json (v21) and interconnect.json (v13) too: saveProject writes them, and without them here a
  // design reopened from disk lost its part bindings, net properties and interconnect (found in batch 16, library-v2).
  ["project.json", "provenance.json", "overlays.json", "walkthroughs.json", "proposals.json", "comments.json", "layout.json", "libraries.json", "nets.json", "interconnect.json"].includes(rel) || /^(sheets|history|sketches|whiteboards|sim)\//.test(rel) ||
  // Design format v25 (D0482): schematic.jsonl and its KiCad copies (history/ is above). The v24 files stay managed, so
  // the first v25 save removes them, after writing the new ones (schematic.jsonl last).
  rel === "schematic.jsonl" || /^kicad\/[^/]+\.kicad$/.test(rel) ||
  // In knowledge/ only the files a design save writes (storage.ts saveProject): facts, groups, release, debug trees.
  // Anything else there (notes, pictures, the fault library) is people's or another tool's, never removed by a save.
  // knowledge.jsonl (e19, Qixi Q0012) replaces facts / groups / release / walkthroughs.json: a save removes those then.
  /^knowledge\/(facts|groups|release)\.json$/.test(rel) || rel === "knowledge/knowledge.jsonl" || /^knowledge\/debug\/[^/]+\.json$/.test(rel) ||
  // Sim files (D0124); their run folders (sims/<sim>/runs/…) are the host's, not part of the saved design.
  /^sims\/[^/]+\.cir$/.test(rel) || rel === "sims/sims.json" ||
  // Ink by place (design format v29, Qixi Q0024): in a knowledge base's project cell these are in chat/ink/ instead.
  /^ink\/[^/]+\.json$/.test(rel);

/**
 * The cell's knowledge file has other writers beside the open cell's session (Qixi Q0037, kbSchemaVersion 19: Niulang's
 * interfaces, intent and measurements, the config view's notes, `knowledge.record` at the cell's level through the
 * engine): a save must never drop a node someone else wrote since the session read the file. So the session's text is
 * merged three ways (Q0011's `mergeJsonl`) with what is on disk, the base being what this session last read or wrote.
 * Keyed by the file's absolute path; the base is the session's own text, never the merged one, so the next save sees
 * the other writer's nodes as theirs again (kept) and the session's changes as ours.
 */
const knowledgeBase = new Map<string, string>();
/** The base of a knowledge file that wasn't there when the session read the cell. */
const NO_KNOWLEDGE = "";
const KNOWLEDGE_KEY = "knowledge/knowledge.jsonl";

/** What to write for the cell's knowledge file: ours, or ours merged with another writer's changes on disk. */
export function knowledgeToWrite(path: string, ours: string, disk: string | undefined): string {
  const remembered = knowledgeBase.get(path);
  const base = remembered === NO_KNOWLEDGE ? undefined : remembered;
  knowledgeBase.set(path, ours);
  if (disk === undefined || disk === base || disk === ours) return ours;
  const spec = jsonlSpecFor(path);
  if (base !== undefined) {
    const m = mergeJsonl(base, ours, disk, spec, { file: KNOWLEDGE_KEY });
    if (m) return m.text;
  }
  // Not mergeable field by field (a header at another format version), or no base (the file wasn't there when this
  // session read the cell, so every node on disk is another writer's, e.g. a config note written while the cell is
  // open: fixE, batch 37): keep ours, plus the nodes only the disk has that weren't in the base, so nothing added is lost.
  try {
    const B = base === undefined ? [] : readJsonl(base, spec).objects, O = readJsonl(ours, spec), D = readJsonl(disk, spec);
    const idOf = (o: unknown) => (o as { id?: unknown }).id;
    const known = new Set([...B, ...O.objects].map(idOf));
    const added = D.objects.filter((o) => !known.has(idOf(o)));
    return added.length ? writeJsonl({ ...O, objects: [...O.objects, ...added] }, spec) : ours;
  } catch {
    return ours;
  }
}

/**
 * The cell's knowledge file when the session's save no longer has one (its last node deleted, or it never had any):
 * the file is shared (Q0037), so only the session's own nodes go; the nodes another writer added since the session
 * read it stay. Undefined: nothing left, remove the file. (fixE, batch 37: a save of a cell with no knowledge of its
 * own deleted the config view's notes and Niulang's interfaces.)
 */
export function knowledgeAfterRemove(path: string, disk: string): string | undefined {
  const remembered = knowledgeBase.get(path);
  const base = remembered === NO_KNOWLEDGE ? undefined : remembered;
  knowledgeBase.set(path, NO_KNOWLEDGE);
  if (base === undefined) return disk; // every node on disk is another writer's
  try {
    const spec = jsonlSpecFor(path);
    const B = readJsonl(base, spec), D = readJsonl(disk, spec);
    const idOf = (o: unknown) => (o as { id?: unknown }).id;
    const ours = new Set(B.objects.map(idOf));
    const kept = D.objects.filter((o) => !ours.has(idOf(o)));
    return kept.length ? writeJsonl({ ...D, objects: kept }, spec) : undefined;
  } catch {
    return disk; // not readable: never delete what can't be checked
  }
}

/** Cells whose knowledge folder the last read couldn't read whole (why), so a save leaves it alone (fixK7). */
const unreadableKnowledge = new Map<string, string>();

/** A cell's knowledge folder (every file by kind, or the old knowledge.jsonl) as one text, or undefined when it has none. */
function cellKnowledgeText(cell: string): string | undefined {
  const texts = knowledgeDirTexts(join(cell, "knowledge"));
  unreadableKnowledge.delete(cell);
  if (!Object.keys(texts).length) return undefined;
  try {
    return combinedKnowledgeText(texts);
  } catch (e) {
    unreadableKnowledge.set(cell, (e as Error).message);
    // A file this version can't read (a newer format): leave the knowledge alone, as with one file before.
    return texts["knowledge.jsonl"] ?? undefined;
  }
}

/**
 * Write the cell's knowledge (one text, the design's key) into its folder by kind (Qixi Q0042), logging each changed
 * record in `knowledge/history/`; undefined: no records left.
 */
function writeCellKnowledge(cell: string, text: string | undefined, disk: string | undefined, by?: string): void {
  const dir = join(cell, "knowledge");
  // A folder this version can't read whole (a newer format's file, one a merge or hand edit broke): `disk` then isn't
  // all of it, and writing would overwrite or remove what the reader couldn't see (fixK7). Left as it is, said.
  const bad = unreadableKnowledge.get(cell);
  if (bad !== undefined) {
    console.error(`Zhinü: ${dir} can't be read (${bad}); the cell's knowledge wasn't saved over it. Fix the file (zhinu kb check) and save again.`);
    return;
  }
  const before = disk !== undefined ? readKnowledgeFile(disk, { fill: false, conflicts: true }).nodes : [];
  if (text === undefined) {
    writeKnowledgeDir(dir, [], {}, { before, ...(by ? { by } : {}) });
    return;
  }
  const f = readKnowledgeFile(text, { fill: false, conflicts: true });
  const { kind: _k, schemaVersion: _v, ...header } = f.header;
  writeKnowledgeDir(dir, f.nodes, header, { before, ...(by ? { by } : {}) });
}

/** Remember the knowledge file as this session read it (the merge's base), once per file. */
function rememberKnowledge(path: string, text: string): void {
  if (!knowledgeBase.has(path)) knowledgeBase.set(path, text);
}

/** Whether the workspace is a knowledge base (D0108). */
export const isKb = (workspace: string) => existsSync(join(workspace, KB_CONFIG_PATH));

/** The design folder's name inside a cell (Qixi Q0008): the schematic view. */
export const DESIGN_VIEW_DIR = join("views", "schematic");
/** Whether a design folder is a cell's schematic view (kbSchemaVersion 6). */
const isViewDir = (dir: string) => basename(dir) === "schematic" && basename(dirname(dir)) === "views";

/** The cell folder a design belongs to: `projects/p/x/views/schematic` (or `projects/p/x/hardware` before v6) → `projects/p/x`. */
export const itemDir = (dir: string) => (isViewDir(dir) ? dirname(dirname(dir)) : basename(dir) === "hardware" ? dirname(dir) : dir);

/** A view's folder of the cell a design belongs to (Qixi Q0008): `layout` → `<cell>/views/layout`; before v6, `<hardware>/<view>`. */
export function viewDirOf(dir: string, view: string): string {
  return isViewDir(dir) ? join(dirname(dir), view) : join(dir, view);
}
/** A design's derived folder (rebuildable: exports, the circuit, fault decks): `views/schematic/derived/`; before v6 the design folder. */
export function derivedDirOf(dir: string): string {
  return isViewDir(dir) ? join(dir, "derived") : dir;
}

/**
 * Where a design's knowledge files live (D0108): `knowledge/` beside
 * `hardware/` in the new layout, inside the design folder otherwise.
 */
export function knowledgeDir(dir: string): string | undefined {
  if (isViewDir(dir)) return join(itemDir(dir), "knowledge"); // the cell's (kbSchemaVersion 19, Qixi Q0037)
  return basename(dir) === "hardware" ? join(dirname(dir), "knowledge") : undefined;
}

/** A design file's place on disk: `knowledge/x` and `sim/x` go to the item's knowledge folder in the new layout. */
export function placeOf(dir: string, rel: string): string {
  // Qixi Q0008: each key's view (schematic, its knowledge, spice) by the e11 table.
  const k = isViewDir(dir) ? undefined : knowledgeDir(dir);
  const [top, place] = isViewDir(dir) ? [itemDir(dir), designFilePlace(rel)] : k && rel.startsWith("knowledge/") ? [k, rel.slice("knowledge/".length)] : k && rel.startsWith("sim/") ? [k, rel] : [dir, rel];
  // Some keys are made from what a cell's files say (a debug tree's id): whatever they say, a cell writes in its own folder.
  if (!isInside(join(top, place), top, { orSame: true })) throw new Error(`Not allowed: ${rel.slice(0, 200)} is outside the cell's folder`);
  return join(top, place);
}

/** The folder of one of the person's own designs ("my/<name>"). */
export function ownDesignDir(workspace: string, rel: string): string {
  // A design name is one or more plain folder names (batch 32 review fix 1): "..", ".", an absolute path or a
  // backslash would put the folder outside the knowledge base (`my/../../../x`), so they are refused here for every caller.
  if (!ownDesignNameOk(rel)) throw new Error(`"${rel}" isn't a cell name`);
  const legacy = join(workspace, rel);
  if (!isKb(workspace) && hasDesignFile(legacy)) return legacy;
  const item = findItemDir(workspace, rel);
  if (hasDesignFile(legacy) && !(item && (hasDesignFile(join(item, DESIGN_VIEW_DIR)) || hasDesignFile(join(item, "hardware"))))) return legacy;
  // A cell not migrated yet (an older Zhinü wrote it since) keeps its hardware/ until the next start migrates it.
  if (item && !hasDesignFile(join(item, DESIGN_VIEW_DIR)) && hasDesignFile(join(item, "hardware"))) return join(item, "hardware");
  // Not made yet: where a new cell of no folder would go (Qixi Q0577).
  return join(item ?? join(workspace, "projects", cellFolderOf(rel)), DESIGN_VIEW_DIR);
}

/**
 * Whether a design name is taken (either layout). In a knowledge base a folder
 * at the top only takes the name if it is a design (old layout, project.json);
 * anything else there (a leftover source.json, the person's own folder) doesn't.
 */
export const nameTaken = (workspace: string, folder: string) =>
  itemNames(workspace).has(folder) || (isKb(workspace) && cellIndex(workspace).some((c) => c.id === folder)) || existsSync(join(workspace, "projects", folder)) || existsSync(join(workspace, "projects", cellFolderOf(folder))) || libraryFolderTaken(workspace, folder) || (isKb(workspace) ? hasDesignFile(join(workspace, folder)) : existsSync(join(workspace, folder)));

/** Folders under the workspace with a Zhinü project.json (found by content, D0108 §4), skipping Zhinü's own subfolders. */
function designFolders(workspace: string): string[] {
  const out: string[] = [];
  const skip = new Set(["sheets", "history", "sketches", "whiteboards", "knowledge", "exports", "kicad", "board", "chat", "sim", "datasheets", "node_modules", "_kb", "derived", "imported", "production"]);
  // Folders under projects/ go to any depth (Qixi Q0577); a cell's own drawing is in one of two places.
  const inCell = (cell: string) => { const d = [DESIGN_VIEW_DIR, "hardware"].map((v) => join(cell, v)).find(isZhinuDesignDir); if (d) out.push(d); };
  // The cells under projects/ as every other reader finds them; the walk below also finds a drawing in no cell's folder.
  const cells = new Set(projectCellDirs(workspace, { links: true, hidden: true }).map((d) => join(workspace, d)));
  const above = new Set<string>();
  for (const c of cells) for (let d = dirname(c); d !== workspace && dirname(d) !== d && !above.has(d); d = dirname(d)) above.add(d);
  const walk = (dir: string, depth: number) => {
    let entries: Dirent[];
    try {
      // With their types (batch 41 z1): a stat per entry only for links, not for every file and folder.
      entries = readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
    } catch {
      return;
    }
    if (entries.some((e) => e.name === "schematic.jsonl" || e.name === "project.json") && isZhinuDesignDir(dir)) {
      out.push(dir);
      return;
    }
    if (depth >= (dir.startsWith(join(workspace, "projects")) ? 40 : 6)) return;
    for (const e of entries) {
      const n = e.name;
      const sub = join(dir, n);
      if (n.startsWith(".") || (skip.has(n) && !cells.has(sub) && !above.has(sub))) continue;
      try {
        if (e.isDirectory() || (e.isSymbolicLink() && statSync(sub).isDirectory())) hasCellExt(n) ? inCell(sub) : walk(sub, depth + 1);
      } catch {
        /* gone */
      }
    }
  };
  walk(workspace, 0);
  return out;
}

export interface WorkspaceDesign {
  folder: string;
  dir: string;
  /** The cell's id (Qixi Q0084: its README's). In a folder that isn't a knowledge base, as before: "my/<folder>", or the KiCad file's address. */
  id: string;
  /** What it was called before Q0084: "my/<folder>", or the KiCad file's address for a copy. */
  oldId: string;
  /** The KiCad file it is a copy of, by its address ("demo/ecc83"). */
  source?: string;
  own: boolean;
  name: string;
  rootFile: string;
  /** Copies of KiCad designs: whether Zhinü may read the original again (re-import, D0058). */
  linked: boolean;
}

/**
 * What scanWorkspace read for one design folder, kept while the files it was read from are unchanged (batch 41 z1).
 * Listing the cells read every design's top file and README (YAML) again on each call, and one open made a dozen
 * such calls (cells.list, designDir, linked, cell.items, …): 7.4 of 11.8 server CPU-s when Zhinü switched demo/ecc83
 * → demo/video. The walk still runs on every call (a cell made, moved or removed by anyone is seen at once); only
 * the reading of unchanged files is saved.
 * - Bound: one entry per design folder the last scan of that knowledge base found (27 in Ben's, 2026-12-20), plus at
 *   most the knowledge bases a server scans (one, its own; tests make more, each dropped with `forgetScan`).
 * - Cleanup: every scan replaces its knowledge base's entries with the folders it found, so a removed design's entry
 *   goes with the next scan.
 * - Safe to delete: memory only; an entry is checked against its files' stats (size, change time, inode) before use,
 *   and a file changed in the last 2 s is always read again (`fileSig`).
 */
const scanCache = new Map<string, Map<string, { sig: string; design: WorkspaceDesign | undefined }>>();
/** The design entries kept for a knowledge base (tests; bound check). */
export const scanCacheSize = (workspace: string) => scanCache.get(resolve(workspace))?.size ?? 0;
/** Drop what is kept for a knowledge base (tests, or a server closing). */
export const forgetScan = (workspace: string) => {
  scanCache.delete(resolve(workspace));
  sourceCache.delete(resolve(workspace));
};
/**
 * A file's stamp for the kept reads, with git's racy rule (batch 41 fx4, kb-host's `fileStamp`): a file changed in the
 * last 2 s never matches, so it is read again. File times here move in clock ticks (4 ms on the development laptop, HZ=250, on
 * ext4 and eCryptfs alike, measured 2026-12-21): 97% of fast same-size rewrites kept size, both times and inode, and
 * the scan served the old name.
 */
const fileSig = (f: string) => {
  const st = statSync(f, { throwIfNoEntry: false });
  return st ? fileStamp(st, Date.now()) : "-";
};

/** How often the workspace was walked: tests hold calls to one walk, not one per cell or example. */
export const workspaceScans = { count: 0 };

/** Designs in the workspace (folders with a project.json). `index`: the cells, when the caller has just read them. */
export function scanWorkspace(workspace: string | undefined, index?: CellEntry[]): WorkspaceDesign[] {
  if (!workspace || !existsSync(workspace)) return [];
  workspaceScans.count++;
  const out: WorkspaceDesign[] = [];
  const key = resolve(workspace);
  // A cell's id depends on the others (two may carry the same), so it is put on after the kept read.
  const cells = isKb(workspace) ? (index ?? cellIndex(workspace)) : undefined;
  const named = (d: WorkspaceDesign): WorkspaceDesign => {
    const id = cells && cellIdAt(workspace, relative(workspace, itemDir(d.dir)).replace(/\\/g, "/"), cells);
    return { ...d, ...(id ? { id } : {}) };
  };
  const was = scanCache.get(key);
  const now = new Map<string, { sig: string; design: WorkspaceDesign | undefined }>();
  // This machine's paths of KiCad copies (readSourceInfo), the same file for every design of this knowledge base.
  const local = fileSig(join(workspace, KB_LOCAL_CELLS));
  for (const dir of designFolders(workspace)) {
    // "my/<name>": the item's folder name in its project (D0364) or under products/ (before), or the folder itself (old layout).
    const item = itemDir(dir);
    // Everything designMeta and readSourceInfo read for this folder.
    const sig = [local, fileSig(join(dir, "schematic.jsonl")), fileSig(join(dir, "project.json")), fileSig(join(dir, "source.json")), fileSig(join(item, "README.md"))].join("|");
    const kept = was?.get(dir);
    if (kept && kept.sig === sig) {
      now.set(dir, kept);
      if (kept.design) out.push(named(kept.design));
      continue;
    }
    const rel = relative(workspace, item).replace(/\\/g, "/");
    const folder = rel.startsWith("products/") ? rel.slice("products/".length) : /^(projects|libraries)\//.test(rel) ? cellNameOf(rel) : rel;
    let design: WorkspaceDesign | undefined;
    try {
      const meta = designMeta(dir);
      if (!meta) throw new Error("no design");
      const info = readSourceInfo(dir, workspace);
      const source = info?.id;
      design = { folder, dir, id: source ?? `my/${folder}`, oldId: source ?? `my/${folder}`, ...(source ? { source } : {}), own: !source, name: meta.name, rootFile: meta.rootFile, linked: !!source && info?.linked !== false };
      out.push(named(design));
    } catch {
      /* not a design folder */
    }
    now.set(dir, { sig, design });
  }
  scanCache.set(key, now);
  return out;
}

/** The person's own designs (made in Zhinü), from a scan already made. */
export const ownDesignsOf = (ws: WorkspaceDesign[]) => ws.filter((d) => d.own).map((d) => ({ id: d.id, label: d.name, dir: d.dir, root: d.rootFile, own: true as const }));
/** The person's own designs (made in Zhinü). */
export const listOwnDesigns = (workspace: string | undefined) => ownDesignsOf(scanWorkspace(workspace));

/** The knowledge base folder above a design folder (`<kb>/projects/<p>/<cell>/views/schematic`), if it is in one. */
function kbOfDesign(dir: string): string | undefined {
  let d = dir;
  for (let i = 0; i < 8; i++) {
    if (existsSync(join(d, KB_CONFIG_PATH))) return d;
    const up = dirname(d);
    if (up === d) return undefined;
    d = up;
  }
  return undefined;
}

/** `_kb/local/cells.json`: this machine's paths, keyed by cell id (Qixi Q0005: never in a shared file). */
function readLocalCells(kb: string | undefined): Record<string, Record<string, unknown>> {
  if (!kb) return {};
  try {
    return JSON.parse(readFileSync(join(kb, KB_LOCAL_CELLS), "utf8")) as Record<string, Record<string, unknown>>;
  } catch {
    return {};
  }
}
function writeLocalCells(kb: string, cells: Record<string, Record<string, unknown>>) {
  const p = join(kb, KB_LOCAL_CELLS);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(`${p}.tmp`, `${JSON.stringify(cells, null, 2)}\n`);
  renameSync(`${p}.tmp`, p);
}

/** A cell's README identity (front matter), if it has one. */
export function readCellMeta(cellDir: string): { meta: Record<string, unknown>; body: string } | undefined {
  try {
    return readCellReadme(readFileSync(join(cellDir, "README.md"), "utf8"));
  } catch {
    return undefined;
  }
}
/** Change a cell's README identity (front matter), the description kept; a cell without one gets one. */
export function writeCellMeta(cellDir: string, change: Record<string, unknown>): void {
  let text = "";
  try {
    text = readFileSync(join(cellDir, "README.md"), "utf8");
  } catch {
    /* new */
  }
  const r = readCellReadme(text);
  const meta: Record<string, unknown> = { id: cellNameOf(cellDir), kind: "cell", schemaVersion: CELL_README_SCHEMA_VERSION, title: cellNameOf(cellDir), ...(r?.meta ?? {}), ...change };
  for (const [k, v] of Object.entries(meta)) if (v === undefined) delete meta[k];
  mkdirSync(cellDir, { recursive: true });
  writeFileSync(join(cellDir, "README.md"), cellReadmeText(meta, r ? r.body : text));
  invalidateCellIndex();
}

/**
 * Where a KiCad copy came from (D0058): the cell README's `importedFrom` (id, linked) with this machine's path from
 * `_kb/local/cells.json` (Qixi Q0005, Q0008); before v6, the design folder's `source.json`.
 */
export function readSourceInfo(dir: string, workspace?: string): { id?: string; from?: string; linked?: boolean } | undefined {
  if (existsSync(join(dir, "source.json"))) {
    try {
      return JSON.parse(readFileSync(join(dir, "source.json"), "utf8")) as { id?: string; from?: string; linked?: boolean };
    } catch {
      return undefined;
    }
  }
  if (!isViewDir(dir)) return undefined;
  const cell = itemDir(dir);
  const r = readCellMeta(cell);
  const f = r?.meta.importedFrom as { id?: string; linked?: boolean } | undefined;
  if (!f || typeof f.id !== "string") return undefined;
  const id = typeof r!.meta.id === "string" ? r!.meta.id : cellNameOf(cell);
  const from = readLocalCells(workspace ?? kbOfDesign(dir))[id]?.importedFrom;
  return { id: f.id, ...(typeof from === "string" ? { from } : {}), ...(f.linked === false ? { linked: false } : {}) };
}

/** Link a KiCad copy to its original or cut it loose ("linked", D0058). */
export function setLinked(dir: string, linked: boolean): void {
  if (existsSync(join(dir, "source.json")) || !isViewDir(dir)) {
    const file = join(dir, "source.json");
    const info = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
    writeFileSync(file, `${JSON.stringify({ ...info, linked }, null, 2)}\n`);
    return;
  }
  const cell = itemDir(dir);
  const f = (readCellMeta(cell)?.meta.importedFrom ?? {}) as Record<string, unknown>;
  const { linked: _l, ...rest } = f;
  writeCellMeta(cell, { importedFrom: { ...rest, ...(linked ? {} : { linked: false }) } });
}

/** Whether `rel` (the part of a "my/<name>" id after "my/") names folders inside the knowledge base: no "..", ".", empty, absolute or backslash parts. */
export function ownDesignNameOk(rel: string): boolean {
  if (!rel || rel.includes("\\") || rel.includes("\0") || rel.startsWith("/") || /^[A-Za-z]:/.test(rel)) return false;
  return rel.split("/").every((part) => part !== "" && part !== "." && part !== "..");
}

/** Whether `p` is `root` or inside it (after resolving "..", not following links). */
export function insideDir(root: string, p: string): boolean {
  const r = relKey(resolve(root), resolve(p));
  return r === "" || (!r.startsWith("..") && !isAbsolute(r));
}

/** Where a cell's schematic is (or goes): its schematic view, or `hardware/` in one not migrated yet. */
export const cellViewDir = (dir: string): string => (!hasDesignFile(join(dir, DESIGN_VIEW_DIR)) && hasDesignFile(join(dir, "hardware")) ? join(dir, "hardware") : join(dir, DESIGN_VIEW_DIR));

/** The folder a design lives in, if it has one yet. An id that would lead outside the knowledge base has none (review fix 1). */
export function designDir(workspace: string, id: string, ws?: WorkspaceDesign[], index?: CellEntry[]): string | undefined {
  // Any name of a cell, today's or an older one (Qixi Q0084). `index`: the cells, when the caller has just read them.
  const kb = isKb(workspace), cells = kb ? (index ?? cellIndex(workspace)) : [], cell = kb ? resolveCell(workspace, id, cells) : undefined;
  if (cell) return cellViewDir(join(workspace, cell.dir));
  // No cell by what is written down: a new one's place, never the cell whose folder has the name.
  if (kb && id.startsWith("my/") && cells.some((c) => c.folder === id.slice(3))) return undefined;
  if (id.startsWith("my/")) return ownDesignNameOk(id.slice(3)) ? ownDesignDir(workspace, id.slice(3)) : undefined;
  // `ws`: a scan of this workspace the caller just made (batch 41 z1).
  return (ws ?? scanWorkspace(workspace, cells)).find((d) => d.id === id)?.dir ?? findSourceFolder(workspace, id);
}

/**
 * A copy that was exported but not saved yet still has its source.json.
 * In a knowledge base only an item's `hardware/` counts (in a project, D0364, or products/ before): a folder at the
 * top with just a source.json is a leftover from before D0108 (the migration
 * moved only folders with a project.json), and reusing it saved the copy at
 * the workspace's top level (D0167).
 */
const findSourceFolder = (workspace: string, id: string): string | undefined => sourceFolders(workspace, id).get(id);

/** Every such copy's folder by its cell's id, in one look (`until`: stop at this one; `cells`: only these cells' folders, from a caller that has just listed them). */
export function sourceFolders(workspace: string, until?: string, cells?: readonly string[]): Map<string, string> {
  const out = new Map<string, string>();
  if (!existsSync(workspace)) return out;
  const candidates = cells ? cells.flatMap((d) => [join(d, DESIGN_VIEW_DIR), join(d, "hardware")]) : [
    ...(isKb(workspace) ? [] : readdirSync(workspace).map((f) => join(workspace, f))),
    ...(existsSync(join(workspace, "products")) ? readdirSync(join(workspace, "products")).map((f) => join(workspace, "products", f, "hardware")) : []),
    // Each item's folder from one pass (itemDirMap), in itemNames' order as before: findItemDir per name scanned every
    // project twice per item, seconds per call in a knowledge base of a few hundred cells (batch 32 e2e fixes 2).
    ...(() => {
      const dirs = itemDirMap(workspace);
      return [...itemNames(workspace)].flatMap((f) => {
        const d = dirs.get(f);
        return d ? [join(d, DESIGN_VIEW_DIR), join(d, "hardware")] : [];
      });
    })(),
  ];
  // What each candidate's files say, kept while they are unchanged (batch 41 z1): a KiCad file not saved yet looked
  // here on every designDir call, reading every cell's README again (0.73 server CPU-s of one switch to demo/video).
  // Bound, cleanup, safe to drop: as scanCache's (one entry per candidate folder of the last look, replaced each look).
  const key = resolve(workspace);
  const was = sourceCache.get(key);
  const now = new Map<string, { sig: string; id: string | undefined }>();
  const local = fileSig(join(workspace, KB_LOCAL_CELLS));
  for (const dir of candidates) {
    const sig = [local, fileSig(join(dir, "source.json")), fileSig(join(itemDir(dir), "README.md"))].join("|");
    const kept = was?.get(dir);
    const e = kept && kept.sig === sig ? kept : { sig, id: readSourceInfo(dir, workspace)?.id };
    now.set(dir, e);
    if (e.id !== undefined && !out.has(e.id)) out.set(e.id, dir);
    if (until !== undefined && e.id === until) break;
  }
  // Entries past the one found are kept as they were (not looked at this time).
  if (until !== undefined && out.has(until) && was) for (const [d, e] of was) if (!now.has(d) && candidates.includes(d)) now.set(d, e);
  // Not looked at: kept as they were, until the next look at all of them.
  if (cells && was) for (const [d, e] of was) if (!now.has(d)) now.set(d, e);
  sourceCache.set(key, now);
  return out;
}
const sourceCache = new Map<string, Map<string, { sig: string; id: string | undefined }>>();
/** The candidate folders kept for a knowledge base (tests; bound check). */
export const sourceCacheSize = (workspace: string) => sourceCache.get(resolve(workspace))?.size ?? 0;

/** A new folder for a design copied from KiCad, named after it (unique), with source.json. */
export function makeSourceFolder(workspace: string, id: string, name: string, from: string, made: { by?: string; onBehalfOf?: string } = {}): string {
  const base = name.replace(/[/\\:*?"<>|]+/g, "_").trim() || "design";
  let folder = base;
  for (let i = 2; nameTaken(workspace, folder); i++) folder = `${base} (${i})`;
  if (!isKb(workspace)) {
    const dir = join(workspace, folder);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "source.json"), `${JSON.stringify({ id, from, note: "Zhinü's copy of this KiCad design. The original is not changed." }, null, 2)}\n`);
    return dir;
  }
  // Qixi Q0005, Q0008: the cell's README says what it was imported from (an id); this machine's path is local.
  const cell = join(workspace, newItemPath(workspace, folder, { title: name, ...made }));
  const dir = join(cell, DESIGN_VIEW_DIR);
  mkdirSync(dir, { recursive: true });
  writeCellMeta(cell, { id: folder, title: name, importedFrom: { id }, ...(made.by ? { provenance: { by: made.by, ...(made.onBehalfOf ? { on_behalf_of: made.onBehalfOf } : {}), date: new Date().toISOString() } } : {}) });
  if (from) {
    const local = readLocalCells(workspace);
    local[folder] = { ...(local[folder] ?? {}), importedFrom: from };
    writeLocalCells(workspace, local);
  }
  return dir;
}

/**
 * One-time move from the old hidden location (D0029) into the visible
 * workspace. Only for the default setup (not when $ZHINU_KB is set).
 */
export function migrateLegacy(workspace: string, sourceInfo: (id: string) => { name: string; from: string } | undefined): string[] {
  if ((process.env.ZHINU_KB || process.env.ZHINU_WORKSPACE) || !existsSync(LEGACY)) return [];
  const moved: string[] = [];
  for (const old of readdirSync(LEGACY)) {
    const from = join(LEGACY, old);
    if (!hasDesignFile(from)) continue;
    const id = old.startsWith("my__") ? `my/${old.slice(4)}` : old.replace("__", "/");
    const info = id.startsWith("my/") ? undefined : sourceInfo(id);
    let to: string;
    if (id.startsWith("my/")) {
      to = join(workspace, id.slice(3));
      if (existsSync(to)) continue;
      mkdirSync(workspace, { recursive: true });
    } else to = makeSourceFolder(workspace, id, info?.name ?? old, info?.from ?? "");
    // Move the files in (rename when on the same disk, else copy).
    for (const name of readdirSync(from)) {
      try {
        renameSync(join(from, name), join(to, name));
      } catch {
        cpSync(join(from, name), join(to, name), { recursive: true });
        rmSync(join(from, name), { recursive: true, force: true });
      }
    }
    rmSync(from, { recursive: true, force: true });
    moved.push(`${old} → ${to}`);
  }
  if (!readdirSync(LEGACY).length) rmSync(LEGACY, { recursive: true, force: true });
  return moved;
}

/**
 * Zhinü's own files of a design (others are ignored), keyed as saveProject
 * writes them: in the new layout, `knowledge/…` and `sim/…` come from the
 * item's knowledge folder.
 */
export function readProjectDir(dir: string | undefined, opts: { remember?: boolean } = {}): FileMap | undefined {
  if (!dir || !hasDesignFile(dir)) return undefined;
  // The merge base of the cell's knowledge.jsonl (Q0037) is what a session read, never what a save reads just before
  // writing (that would be the other writer's file, and its nodes would look like ours to drop: fixE, batch 37).
  const remember = opts.remember !== false;
  const files: FileMap = {};
  if (isViewDir(dir)) {
    // Qixi Q0008: the cell's schematic view (its knowledge inside) and spice view, keyed back as saveProject names them.
    const cell = itemDir(dir);
    const walkCell = (rel: string) => {
      let names: string[];
      try {
        names = readdirSync(join(cell, rel));
      } catch {
        return;
      }
      for (const name of names) {
        if (name.startsWith(".") || name.endsWith(".tmp")) continue;
        const r = `${rel}/${name}`;
        if (statSync(join(cell, r)).isDirectory()) {
          if (designKeyOfCellPath(`${r}/x.json`) !== undefined || designKeyOfCellPath(`${r}/x.kicad`) !== undefined) walkCell(r);
          continue;
        }
        const key = designKeyOfCellPath(r);
        if (key !== undefined && isManaged(key)) files[key] = readFileSync(join(cell, r), "utf8");
      }
    };
    walkCell("views/schematic"); // its knowledge/ too, before kbSchemaVersion 19
    walkCell("knowledge"); // the cell's knowledge, the design's since kbSchemaVersion 19 (Qixi Q0037): read last, so it wins
    walkCell("views/spice"); // before kbSchemaVersion 8 (Q0016)
    walkCell("views/simulation");
    // The cell's knowledge folder by kind (kbSchemaVersion 20, Qixi Q0042): its files as one text under the design's
    // one key (storage.ts reads and writes that), split again by kind on writing (writeProjectDir).
    const combined = cellKnowledgeText(cell);
    if (combined !== undefined) files[KNOWLEDGE_KEY] = combined;
    // No knowledge file when the session read the cell: its base is "none" (every node a later save finds on disk is
    // another writer's), not whatever a later read finds.
    if (remember) rememberKnowledge(join(cell, KNOWLEDGE_KEY), combined ?? NO_KNOWLEDGE);
    // F2 (e17, D0483): the cell's layout settings and placement proposals are in layout.jsonl's header.
    const lay = projectLayoutFromHeader(viewDirOf(dir, "layout"));
    if (lay !== undefined) files["layout.json"] = lay;
    const boards = boardsHome(dir);
    if (boards) {
      Object.assign(files, readBoards(dir, boards), readCellInkFiles(boards));
      // A trashed board's `prov` line goes (batch 36 f2; idempotent: written only when a line goes).
      dropTrashedBoardProv(dir, boards, files);
    }
    holdCameIn(cell, files);
    return files;
  }
  const walk = (base: string, rel: string, key: (r: string) => string, top: RegExp) => {
    let names: string[];
    try {
      names = readdirSync(join(base, rel));
    } catch {
      return;
    }
    for (const name of names) {
      const r = rel ? `${rel}/${name}` : name;
      if (statSync(join(base, r)).isDirectory()) {
        if (r.startsWith("sims/")) continue; // run folders (D0124)
        if (top.test(r) || rel) walk(base, r, key, top);
      } else if (!name.endsWith(".tmp") && isManaged(key(r))) files[key(r)] = readFileSync(join(base, r), "utf8");
    }
  };
  const k = knowledgeDir(dir);
  // A cell's whiteboards are in the knowledge base's chat/whiteboards/ from kbSchemaVersion 4 (D0468).
  const boards = boardsHome(dir);
  walk(dir, "", (r) => r, k ? (boards ? /^(sheets|history|sketches|sims|kicad|ink)$/ : /^(sheets|history|sketches|whiteboards|sims|kicad|ink)$/) : /^(sheets|knowledge|history|sketches|whiteboards|sim|sims|kicad|ink)$/);
  if (k && existsSync(k)) walk(k, "", (r) => (r.startsWith("sim/") ? r : `knowledge/${r}`), /^.*$/);
  if (boards) Object.assign(files, readBoards(dir, boards), readCellInkFiles(boards));
  holdCameIn(itemDir(dir), files);
  return files;
}

/** Write Zhinü's files; remove Zhinü files from an earlier save that are no longer produced. Never touches other files. */
/** The design format a `schematic.jsonl` says it is (its header line), or undefined. */
const jsonlVersion = (text: string | undefined): number | undefined => {
  if (!text) return undefined;
  try {
    const v = (JSON.parse(text.slice(0, text.indexOf("\n") >>> 0)) as { schemaVersion?: unknown }).schemaVersion;
    return typeof v === "number" ? v : undefined;
  } catch {
    return undefined;
  }
};

/**
 * The first save of a cell read at design format v26 or older as v27 (batch 32 g6, D0508: system blocks collapsed to
 * connector pins on reading): its old `schematic.jsonl` and KiCad copies are copied first to the knowledge base's
 * `_kb/local/backups/design-v26/<cell path>/`, with a log line. Once: the next save finds a v27 file. A copy, so a
 * crash between it and the write leaves the old file in place and the backup beside it.
 */
function backupBeforeV27(dir: string, before: FileMap, files: FileMap): void {
  const was = jsonlVersion(before["schematic.jsonl"]), now = jsonlVersion(files["schematic.jsonl"]);
  if (was === undefined || now === undefined || was >= 27 || now < 27) return;
  // A cell folder outside a knowledge base (batch 32 review fix 6): the backup and its log go beside the files, in
  // `.backup/design-v26/`, rather than nowhere.
  const kb = kbOfDesign(dir);
  const root = kb ?? dir;
  const into = kb ? join(kb, "_kb/local/backups/design-v26") : join(dir, ".backup/design-v26");
  const at = new Date().toISOString();
  const rels = Object.keys(before).filter((r) => r === "schematic.jsonl" || /^kicad\/[^/]+\.kicad$/.test(r));
  const copied: string[] = [];
  for (const rel of rels) {
    const from = placeOf(dir, rel);
    if (!existsSync(from)) continue;
    const to = join(into, relKey(root, from));
    mkdirSync(dirname(to), { recursive: true });
    if (!existsSync(to)) cpSync(from, to);
    copied.push(relative(root, from).split(sep).join("/"));
  }
  const log = kb ? join(kb, "_kb/local/migrations", `v27-on-save-${at.replace(/[:.]/g, "-")}.json`) : join(into, `v27-on-save-${at.replace(/[:.]/g, "-")}.json`);
  mkdirSync(dirname(log), { recursive: true });
  writeFileSync(log, `${JSON.stringify({ kind: "migration", migration: "design v26 → v27 on save (connector pins)", decisions: ["D0508"], at, cell: kb ? relative(kb, itemDir(dir)).split(sep).join("/") : dir, backedUp: copied, to: kb ? "_kb/local/backups/design-v26" : ".backup/design-v26" }, null, 2)}\n`);
}

/** `still`: asked once what is there has been read, before anything is written; says it no, nothing is written and the answer is false. */
export function writeProjectDir(dir: string, all: FileMap, opts: { by?: string; still?: () => boolean } = {}): boolean {
  const boards = boardsHome(dir);
  // A cell's whiteboards go to the knowledge base's chat/whiteboards/ (D0468); everything else into the folder.
  let [boardFiles, files] = boards ? splitBoards(all) : [{}, all];
  let before = boards ? splitBoards(readProjectDir(dir, { remember: false }) ?? {})[1] : readProjectDir(dir, { remember: false }) ?? {};
  if (opts.still && !opts.still()) return false;
  // A cell's ink goes to the knowledge base's chat/ink/ (Qixi Q0024), as its whiteboards; ink files the folder still
  // has (written before it was in a knowledge base project) stay in `before`, so the save removes them below.
  let inkFiles: FileMap = {};
  if (boards) {
    [inkFiles, files] = splitInk(files);
    const chatKeys = new Set(Object.keys(readCellInkFiles(boards)));
    before = Object.fromEntries(Object.entries(before).filter(([k]) => !chatKeys.has(k) || existsSync(placeOf(dir, k))));
    // First, so a crash before the folder's old ink files are removed never loses ink.
    writeCellInkFiles(boards, inkFiles);
  }
  // F2 (e17, D0483): in a cell's schematic view, `layout.json` (settings, placements) goes into layout.jsonl's header.
  // An old views/schematic/layout.json still there (a knowledge base not yet at v7) keeps being written as it was.
  if (isViewDir(dir) && !existsSync(join(dir, "layout.json"))) {
    const { ["layout.json"]: lay, ...rest } = files;
    const { ["layout.json"]: was, ...beforeRest } = before;
    if (lay !== was) projectLayoutToHeader(viewDirOf(dir, "layout"), lay);
    files = rest;
    before = beforeRest;
  }
  backupBeforeV27(dir, before, files);
  // First: stopped after it, a text a person here just approved is asked about at worst once more, never run unasked.
  keepYeses(itemDir(dir), files);
  for (const [rel, given] of Object.entries(files)) {
    const path = placeOf(dir, rel);
    // The cell's knowledge: merged with another writer's nodes (Q0037); read fresh, `before` may be the old place. On
    // disk it is a folder of files by kind (Q0042): written through the engine, each changed record in its history.
    if (rel === KNOWLEDGE_KEY && isViewDir(dir)) {
      const cell = itemDir(dir);
      const disk = cellKnowledgeText(cell);
      const text = knowledgeToWrite(path, given, disk);
      if (text !== disk || existsSync(path)) writeCellKnowledge(cell, text, disk, opts.by);
      continue;
    }
    const text = given;
    if (before[rel] === text && (rel !== KNOWLEDGE_KEY || existsSync(path))) continue;
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(`${path}.tmp`, text);
    renameSync(`${path}.tmp`, path);
  }
  const gone = Object.keys(before).filter((rel) => !(rel in files) && isManaged(rel));
  // The first v25 save of a cell still in v24 (D0482): its old schematic files go to the knowledge base's
  // `_kb/local/backups/kb-v7/` (as the migration does), with a log line, never deleted outright.
  const old = gone.filter((rel) => isV24SchematicFile(rel) && files["schematic.jsonl"] !== undefined);
  const kb = old.length ? kbOfDesign(dir) : undefined;
  if (kb && old.length) {
    const moved: string[] = [];
    for (const rel of old) {
      const from = placeOf(dir, rel);
      const to = join(kb, "_kb/local/backups/kb-v7", relKey(kb, from));
      mkdirSync(dirname(to), { recursive: true });
      try {
        renameSync(from, to);
      } catch {
        cpSync(from, to);
        rmSync(from);
      }
      moved.push(relative(kb, from).split(sep).join("/"));
    }
    const at = new Date().toISOString();
    const log = join(kb, "_kb/local/migrations", `v25-on-save-${at.replace(/[:.]/g, "-")}.json`);
    mkdirSync(dirname(log), { recursive: true });
    writeFileSync(log, `${JSON.stringify({ kind: "migration", migration: "design v24 → v25 on save", decisions: ["D0482"], at, cell: relative(kb, itemDir(dir)).split(sep).join("/"), backedUp: moved, to: "_kb/local/backups/kb-v7" }, null, 2)}\n`);
    try {
      rmdirSync(join(dir, "sheets")); // only when empty
    } catch {
      /* not empty or gone */
    }
  }
  // `force`: a key read from its place before kbSchemaVersion 19 (views/schematic/knowledge/) isn't at placeOf's (Q0037).
  for (const rel of gone) {
    if (kb && old.includes(rel)) continue;
    const path = placeOf(dir, rel);
    // The cell's knowledge is shared with other writers (Q0037): only this session's nodes go.
    if (rel === KNOWLEDGE_KEY && isViewDir(dir)) {
      const cell = itemDir(dir);
      const disk = cellKnowledgeText(cell);
      if (disk !== undefined) writeCellKnowledge(cell, knowledgeAfterRemove(path, disk), disk, opts.by);
      continue;
    }
    rmSync(path, { force: true });
  }
  if (boards) {
    writeBoards(dir, boards, boardFiles);
    try {
      if (!readdirSync(placeOf(dir, "ink")).length) rmdirSync(placeOf(dir, "ink"));
    } catch {
      /* none */
    }
  }
  return true;
}

/**
 * Every file under a folder, for the explorer (dot-files and huge trees left out; only regular files, so a FIFO
 * or a socket is never listed or opened). `times`: a `.csv` / `.raw` also has its modified time (ms), for the
 * Plot window's list (D0497); the session keeps it only on files that can be plotted.
 */
export function listFiles(dir: string, limit = 3000, times = false): { path: string; size: number; mtime?: number }[] {
  const out: { path: string; size: number; mtime?: number }[] = [];
  const walk = (rel: string) => {
    for (const name of readdirSync(join(dir, rel)).sort()) {
      if (name.startsWith(".") || name.endsWith(".tmp") || out.length >= limit) continue;
      const r = rel ? `${rel}/${name}` : name;
      // Migration backups (D0459: `_kb/backups/`, hundreds of untouched old files) aren't the person's files: not listed.
      if ((name === "backups" && basename(join(dir, rel)) === "_kb") || (name === "local" && basename(join(dir, rel)) === "_kb")) continue;
      const st = statSync(join(dir, r));
      if (st.isDirectory()) walk(r);
      else if (st.isFile()) out.push(times && /\.(csv|raw)$/i.test(name) ? { path: r, size: st.size, mtime: Math.round(st.mtimeMs) } : { path: r, size: st.size });
    }
  };
  if (existsSync(dir)) walk("");
  return out;
}

/** A file-name-safe slug for a design name: "My Preamp v2" → "my-preamp-v2". */
export const slugify = (name: string) =>
  name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-").slice(0, 60) || "design";

/** A folder holding only Zhinü's source.json for a KiCad copy (made, never saved). */
function isSourceStub(dir: string): boolean {
  try {
    if (readdirSync(dir).join() !== "source.json") return false;
    return typeof (JSON.parse(readFileSync(join(dir, "source.json"), "utf8")) as { id?: unknown }).id === "string";
  } catch {
    return false;
  }
}

/**
 * Make the workspace a knowledge base (D0108), once: `_kb/` and the starter
 * files, and every design folder at the top moved to a project of its own,
 * `projects/<name>/<name>/hardware/` (D0364), with its knowledge (`knowledge/`, `sim/`) to
 * `projects/<name>/<name>/knowledge/`. The originals are copied first to
 * `.zhinu-before-kb/` (hidden, never indexed), so nothing is lost if
 * anything goes wrong; the person deletes that folder when happy.
 */
export function migrateToKb(workspace: string): string[] {
  if (isKb(workspace)) return [];
  mkdirSync(workspace, { recursive: true });
  const moved: string[] = [];
  const designs = readdirSync(workspace).filter((f) => {
    if (f.startsWith(".") || f === "products" || f === "projects" || f === "_kb") return false;
    try {
      // A design folder, or a KiCad copy that was made but never saved (only its source.json, D0167).
      return statSync(join(workspace, f)).isDirectory() && (hasDesignFile(join(workspace, f)) || isSourceStub(join(workspace, f)));
    } catch {
      return false;
    }
  });
  const backup = join(workspace, ".zhinu-before-kb");
  for (const f of designs) {
    const from = join(workspace, f);
    if (existsSync(join(workspace, "projects", f))) continue;
    cpSync(from, join(backup, f), { recursive: true });
    // Without the ending: these go in as they were before kbSchemaVersion 6, and the later migrations bring them up to date.
    const made = newItemPath(workspace, f, { by: "zhinu", group: true }), rel = bareCellPath(made);
    const item = join(workspace, rel);
    renameSync(join(workspace, made), item);
    for (const sub of ["knowledge", "sim"]) {
      if (!existsSync(join(from, sub))) continue;
      const to = sub === "knowledge" ? join(item, "knowledge") : join(item, "knowledge", "sim");
      mkdirSync(dirname(to), { recursive: true });
      renameSync(join(from, sub), to);
    }
    renameSync(from, join(item, "hardware"));
    moved.push(`${f} → ${rel}/hardware`);
  }
  for (const [rel, text0] of Object.entries(newKbFiles(basename(workspace)))) {
    // Designs moved in the layout before v6 (hardware/): the knowledge base starts at 5, so the v6 migration moves them.
    const text = rel === KB_CONFIG_PATH && moved.length ? text0.replace(/"kbSchemaVersion": \d+/, '"kbSchemaVersion": 5') : text0;
    const p = join(workspace, rel);
    if (existsSync(p)) continue;
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text);
  }
  return moved;
}
