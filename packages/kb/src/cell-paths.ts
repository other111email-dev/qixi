/**
 * The cell's folder layout (Qixi Q0008, batch 27 e11; kbSchemaVersion 6) and the knowledge base's machine-only half
 * (Q0005, e8). Every reader and writer names a cell's files through `cellPaths`, so no code spells out a folder:
 *
 *   <cell>/
 *     README.md          identity in the front matter (id, title, part number, revision, imported from) + description
 *     table.jsonl        GONE for project cells since kbSchemaVersion 10: their options, SKUs and variants (Q0007, e10)
 *                        are the config view, views/config/config.jsonl (Q0021); still read as a fallback for one
 *                        version. A library cell's table.jsonl is its ordering codes (M5), see library-layout.ts
 *     knowledge/  history/  releases/                  what spans views; each made only when needed. knowledge/ holds
 *                        ALL the cell's knowledge (kbSchemaVersion 19, Qixi Q0037), its cache in knowledge/derived/;
 *                        no derived/ directly under the cell
 *     production/tests/  production/units/<serial>/  (e8, e10)
 *     views/<view>/      schematic, layout, 3d, assembly, symbol, simulation (spice before v8), firmware, software; each with its own
 *                        history/ releases/ derived/ (made only when needed); no knowledge/ since kbSchemaVersion 19
 *
 * Before kbSchemaVersion 6 a cell was `cell.json` (or `item.json`) + `hardware/` (a Zhinü design) + `mechanical/`
 * (Niulang's files) + `knowledge/`; `legacyCellTarget` says where each of those files goes (the migration's table,
 * also the old-path fallback for readers, for one version).
 *
 * Portable (D0019): names and paths only; the host reads and moves the files (packages/kb-host/src/cell-layout.ts).
 */
import { stringify as stringifyYaml } from "yaml";
import { parseFrontMatter } from "./write.ts";
import { isAbsolutePath } from "./util.ts";

/** The kbSchemaVersion that brought the cell layout, `_kb/local/`, units with their cells and project READMEs. */
export const CELL_LAYOUT_KB_VERSION = 6;
/** Batch 27 night B (Qixi Q0011): the view and knowledge files as `.jsonl`, `.gitattributes`. */
export const JSONL_KB_VERSION = 7;

/** A cell's identity and description (front matter + body): was `cell.json` + `README.md` (+ `hardware/source.json`). */
export const CELL_README = "README.md";
/** A cell's options, SKUs and variants (e10), one row per line; before kbSchemaVersion 10 (read as a fallback for one version). */
export const CELL_TABLE = "table.jsonl";
/**
 * The config view (Qixi Q0021, batch 32 g9; kbSchemaVersion 10): the cell's configs (was `table.jsonl`) in
 * `views/config/config.jsonl`, with the view's own knowledge (`views/config/knowledge/`), and Niulang's
 * configurations (named parameter sets) as configs of the same view. Format: packages/core/src/cell-table.ts.
 */
export const CONFIG_VIEW = "config";
export const CONFIG_VIEW_FILE = "config.jsonl";
export const CONFIG_VIEW_KB_VERSION = 10;
/**
 * The datasheet view (Qixi Q0023, batch 33 m1; kbSchemaVersion 11): a part's datasheet beside its other views,
 * `views/datasheet/`: the maker's PDF (kept in git, Ben: "why gitignor the pdf, why don't just include it"), the reading
 * `datasheet.json` (sha256 and the maker's URL in its `source`), the view's `knowledge/` and `derived/` (page text and
 * images, git-ignored like every `derived/`). Was `common/datasheets/<slug>/` (D0387) and the g13 pilot's hand-made
 * `<cell>/datasheet/`; a reading of a part number no cell has yet stays in `common/datasheets/` until one does.
 */
export const DATASHEET_VIEW = "datasheet";
export const DATASHEET_VIEW_FILE = "datasheet.json";
export const DATASHEET_VIEW_KB_VERSION = 11;
/**
 * kbSchemaVersion 18 (Qixi Q0036, batch 37 X1): the datasheet as records, `views/datasheet/datasheet.jsonl` + `data/*.csv`
 * + `source/*.pdf` (packages/kb/src/datasheet-records.ts); `datasheet.json` above is the reading before 18 (still read,
 * migrated as read). A library cell's `knowledge/family.json` and `table.jsonl` are dissolved into the same records.
 */
export const DATASHEET_RECORDS_KB_VERSION = 18;
/** kbSchemaVersion 12 (batch 33 m2, Qixi Q0024): a cell's ink in chat/ink/ (out of overlays.json), review comments as
 * knowledge nodes (out of comments.json). */
export const INK_COMMENTS_KB_VERSION = 12;
/** kbSchemaVersion 13 (Qixi Q0026, batch 33 m3): sheet text → `note` knowledge nodes shown on their page. */
export const SHEET_NOTES_KB_VERSION = 13;
/** kbSchemaVersion 14 (Qixi Q0027, batch 34 k2): `_kb/ownership.md`'s homes follow the cell layout, library cells too. */
export const LIBRARY_HOMES_KB_VERSION = 14;
/** kbSchemaVersion 15 (Niulang 0231, batch 34 d2): a cell's drawings in its own Drawing view, `views/drawing/`. */
export const DRAWING_VIEW_KB_VERSION = 15;
/**
 * kbSchemaVersion 16 (Niulang 0234, batch 35 v1): a library cell's stored STEP (one brought in, `add_model_file` with a
 * cell) lives in the cell, `<cell>/views/3d/imported/<cell>.step`, not in the library's shared `models/`.
 */
export const LIBRARY_STEP_KB_VERSION = 16;
/** Where a library cell's stored STEP lives, relative to its library folder (Niulang 0234): `<cell>/views/3d/imported/<cell>.step`. */
export const libraryCellStepFile = (cellFolder: string) => `${cellFolder}/views/3d/imported/${cellFolder}.step`;
/**
 * Where a library cell's 3D saved from Niulang lives (`niulang_library_add` on the cell itself; batch 36 f1, Niulang
 * 0234's rule): in the cell too, `<cell>/views/3d/imported/<cell>-3d.step`, a name of its own so it never replaces a
 * STEP brought in (`libraryCellStepFile`), which the cell's Niulang bodies may be built from.
 */
export const libraryCellNiulangStepFile = (cellFolder: string) => `${cellFolder}/views/3d/imported/${cellFolder}-3d.step`;
/**
 * kbSchemaVersion 17 (Qixi Q0031, batch 35 t8): a whiteboard is a view of a cell, `<cell>/views/whiteboard/<name>.json`
 * (each board a page), made only on purpose; nothing at the knowledge base's top. Boards with content moved there from
 * `chat/whiteboards/`, empty ones to the Qixi trash, ones whose cell isn't found stay (listed by the migration and `kb check`).
 */
export const WHITEBOARD_VIEW_KB_VERSION = 17;
/**
 * kbSchemaVersion 19 (Qixi Q0037, batch 37 H1): one knowledge home per cell. `<cell>/knowledge/knowledge.jsonl` holds
 * all of a cell's knowledge, whatever view it touches (subjects by id say what it is about); no `knowledge/` under a
 * view (`views/<view>/knowledge/` merged into the cell's) and no `derived/` directly under a cell (it lives inside a
 * view or inside `knowledge/`: `knowledge/derived/`). Migration: packages/kb-host/src/kb-v19.ts.
 */
export const ONE_KNOWLEDGE_HOME_KB_VERSION = 19;
/** The whiteboard view's folder name (`views/whiteboard/`). */
export const WHITEBOARD_VIEW = "whiteboard";
/** A cell's whiteboard folder, relative to the cell (Q0031). */
export const WHITEBOARD_VIEW_DIR = `views/${WHITEBOARD_VIEW}`;
/** The library's shared STEP folder before kbSchemaVersion 16 (Niulang 0229); Niulang's feature-tree previews still use it. */
export const OLD_LIBRARY_MODELS_DIR = "models";
/** The datasheet copies before kbSchemaVersion 11 (D0387); still where a reading with no cell lives. */
export const OLD_DATASHEETS_DIR = "common/datasheets";
/** The g13 pilot's hand-copied folder (`<cell>/datasheet/`), moved into the view by the v11 migration. */
export const PILOT_DATASHEET_DIR = "datasheet";
/**
 * kbSchemaVersion 22 (Qixi Q0578): a cell's folder name ends in `.cell` (`AO3400A.cell/`), so a person or a program outside
 * Qixi sees what it is. The ending is for the eye: the README's `kind: cell` says what a cell is, ids and links never
 * have it, and a folder without it is still read as a cell. A cell's *name* is its folder's without the ending
 * (`CellEntry.folder`); build a folder from a name only with `cellFolderOf`.
 */
export const CELL_EXT = ".cell";
export const CELL_EXT_KB_VERSION = 22;
/** A cell's folder, from its name: `AO3400A` → `AO3400A.cell`. */
export const cellFolderOf = (name: string): string => `${name}${CELL_EXT}`;
/** A cell's name, from its folder (or a path that ends in it): `projects/p/AO3400A.cell` → `AO3400A`. */
export const cellNameOf = (folder: string): string => bareCellPath(folder.replace(/\\/g, "/").replace(/\/+$/, "").split("/").pop() ?? "");
/** Whether a folder's name says it is a cell. */
export const hasCellExt = (folder: string): boolean => folder.length > CELL_EXT.length && folder.endsWith(CELL_EXT);
/** A path without the ending on any of its folders: how a path was written before kbSchemaVersion 22, and what two are compared by. */
export const bareCellPath = (path: string): string => path.replace(/(?<=[^/])\.cell(?=\/|$)/g, "");
/**
 * What a cell is called under `projects/` or its library, in what is kept about it elsewhere (a chat's cell, the ink on it):
 * `projects/robot/arm.cell` → `robot/arm`. Without the ending, so what was kept before kbSchemaVersion 22 still fits.
 */
export const cellKeyOf = (dir: string): string => bareCellPath(dir.replace(/\\/g, "/")).split("/").slice(1).join("/");
/**
 * The cell a path of the knowledge base is in, by its words alone: up to the folder that ends in `.cell`; in an older layout
 * the third part (`projects/<p>/<cell>/…`, `libraries/<l>/<cell>/…`). Undefined: in none. Where the disk is at hand,
 * kb-host's `cellAtPath` also knows a folder without the ending deeper down.
 */
export function cellDirOfPath(path: string): string | undefined {
  const at = path.replace(/\\/g, "/").replace(/\/+$/, "").split("/");
  if (at[0] !== "projects" && at[0] !== "libraries") return undefined;
  const end = at.findIndex((x, i) => i > 0 && hasCellExt(x));
  return end > 0 ? at.slice(0, end + 1).join("/") : at.length > 2 ? at.slice(0, 3).join("/") : undefined;
}
/** Whether a path is a cell's own folder, by its words. */
export const isCellDir = (path: string): boolean => cellDirOfPath(path) === path && !path.split("/").some((x) => x.startsWith("."));
export const VIEWS_DIR = "views";
export const KNOWLEDGE_DIR = "knowledge";
export const HISTORY_DIR = "history";
export const RELEASES_DIR = "releases";
/** Rebuildable by a tool (git-ignored, `**\/derived/`). */
export const DERIVED_DIR = "derived";
/** Source brought in from outside and kept read-only (GDS, STEP; e17, e18). */
export const IMPORTED_DIR = "imported";
export const CELL_PRODUCTION_DIR = "production";

/** The views a cell may have (D0452: named by view, not by electrical / mechanical). Open: another name is allowed. */
export const VIEW_NAMES = ["schematic", "layout", "breadboard", "3d", "assembly", "drawing", "symbol", "simulation", "models", "config", "datasheet", "whiteboard", "code", "firmware", "software"] as const;
/** The schematic on a breadboard (Niulang 0257), a sibling of its layout. */
export const BREADBOARD_VIEW = "breadboard";
/** The simulation view's folder (Qixi Q0016, kbSchemaVersion 8); `spice` before (OLD_SIMULATION_VIEW), read as a fallback. */
export const SIMULATION_VIEW = "simulation";
export const OLD_SIMULATION_VIEW = "spice";
/** kbSchemaVersion 8 (Qixi Q0016, batch 31 f7): `views/spice/` → `views/simulation/`, one run shape. */
export const SIM_VIEW_KB_VERSION = 8;
/**
 * The model view (Qixi Q0020, batch 32 g8; kbSchemaVersion 9): `views/models/<entry>/` in every cell, library or
 * project, several entries each: `entry.json` (the metadata, pin map, checks) and the model file beside it. Library
 * cells' `views/spice/model.json` and the knowledge base's `common/sim-models/<slug>/` (D0122) moved there; both are
 * still read for one version.
 */
export const MODELS_VIEW = "models";
export const MODEL_ENTRY_FILE = "entry.json";
export const MODELS_VIEW_KB_VERSION = 9;
/** D0122's model library before kbSchemaVersion 9 (read as a fallback for one version). */
export const OLD_SIM_MODELS_DIR = "common/sim-models";
/** A library cell's model view before library format v7 (read as a fallback for one version). */
export const OLD_LIBRARY_MODEL_FILE = "views/spice/model.json";
export type ViewName = (typeof VIEW_NAMES)[number];

/** Old cell files (before kbSchemaVersion 6). */
export const LEGACY_CELL_JSON = "cell.json";
export const LEGACY_ITEM_JSON = "item.json";
export const LEGACY_HARDWARE_DIR = "hardware";
export const LEGACY_MECHANICAL_DIR = "mechanical";

/** The machine-only half of `_kb/` (Q0005): git-ignored. */
export const KB_LOCAL_DIR = "_kb/local";
export const KB_INDEX_DIR = `${KB_LOCAL_DIR}/index`;
export const KB_METRICS_DIR = `${KB_LOCAL_DIR}/metrics`;
export const KB_BACKUPS_DIR = `${KB_LOCAL_DIR}/backups`;
export const KB_TRASH_DIR = `${KB_LOCAL_DIR}/trash`;
export const KB_MIGRATIONS_DIR = `${KB_LOCAL_DIR}/migrations`;
/** Machine paths keyed by cell id (a KiCad demo read in place, an outside folder): never in a shared file. */
export const KB_LOCAL_CELLS = `${KB_LOCAL_DIR}/cells.json`;
/** Where each machine-only folder was before kbSchemaVersion 6 (read as a fallback). */
export const LEGACY_KB_LOCAL: Record<string, string> = {
  "_kb/index": KB_INDEX_DIR,
  "_kb/metrics": KB_METRICS_DIR,
  "_kb/backups": KB_BACKUPS_DIR,
  "_kb/trash": KB_TRASH_DIR,
  "_kb/migrations": KB_MIGRATIONS_DIR,
};

const join = (...parts: (string | undefined)[]) => parts.filter((p) => p !== undefined && p !== "").join("/").replace(/\/+/g, "/");

export interface ViewPaths {
  view: string;
  /** `<cell>/views/<view>` */
  dir: string;
  /** No `knowledge` here (Qixi Q0037): a view's knowledge is the cell's `knowledge/knowledge.jsonl`. */
  history: string;
  releases: string;
  derived: string;
  imported: string;
  /** A file of the view: `<cell>/views/<view>/<rel>`. */
  file(rel: string): string;
}

export interface CellPaths {
  /** The cell's folder (relative to the knowledge base, or absolute: whatever was given). */
  dir: string;
  readme: string;
  /** `table.jsonl`, the configs before kbSchemaVersion 10 (read as a fallback). */
  table: string;
  /** `views/config/config.jsonl` (Q0021). */
  config: string;
  /** `<cell>/knowledge`: all of the cell's knowledge, whatever view it touches (Qixi Q0037). */
  knowledge: string;
  /** `<cell>/knowledge/derived`: what code renders from the knowledge (reports, rendered answers); a cache (Q0037). */
  knowledgeDerived: string;
  history: string;
  releases: string;
  production: string;
  tests: string;
  units: string;
  unit(serial: string): string;
  views: string;
  view(view: string): ViewPaths;
  /** Files from before kbSchemaVersion 6, for readers' one-version fallback. */
  legacy: { cellJson: string; itemJson: string; hardware: string; mechanical: string; knowledge: string };
}

/**
 * Every path of one cell, from its folder (`projects/…/<cell>.cell`, `libraries/<lib>/<cell>.cell`, or an absolute folder:
 * the paths are joined with `/` onto whatever is given).
 */
export function cellPaths(dir: string): CellPaths {
  const d = dir.replace(/\/+$/, "");
  const view = (v: string): ViewPaths => {
    const vd = join(d, VIEWS_DIR, v);
    return { view: v, dir: vd, history: join(vd, HISTORY_DIR), releases: join(vd, RELEASES_DIR), derived: join(vd, DERIVED_DIR), imported: join(vd, IMPORTED_DIR), file: (rel) => join(vd, rel) };
  };
  return {
    dir: d,
    readme: join(d, CELL_README),
    table: join(d, CELL_TABLE),
    config: join(d, VIEWS_DIR, CONFIG_VIEW, CONFIG_VIEW_FILE),
    knowledge: join(d, KNOWLEDGE_DIR),
    knowledgeDerived: join(d, KNOWLEDGE_DIR, DERIVED_DIR),
    history: join(d, HISTORY_DIR),
    releases: join(d, RELEASES_DIR),
    production: join(d, CELL_PRODUCTION_DIR),
    tests: join(d, CELL_PRODUCTION_DIR, "tests"),
    units: join(d, CELL_PRODUCTION_DIR, "units"),
    unit: (serial) => join(d, CELL_PRODUCTION_DIR, "units", serial),
    views: join(d, VIEWS_DIR),
    view,
    legacy: { cellJson: join(d, LEGACY_CELL_JSON), itemJson: join(d, LEGACY_ITEM_JSON), hardware: join(d, LEGACY_HARDWARE_DIR), mechanical: join(d, LEGACY_MECHANICAL_DIR), knowledge: join(d, KNOWLEDGE_DIR) },
  };
}

/** `projects/p/c/views/schematic/x` → `{ cell: "projects/p/c", view: "schematic", rest: "x" }`; not in a view: undefined. */
export function viewOfPath(rel: string): { cell: string; view: string; rest: string } | undefined {
  const m = /^(.*?)\/?views\/([^/]+)(?:\/(.*))?$/.exec(rel.replace(/\\/g, "/"));
  return m ? { cell: m[1]!, view: m[2]!, rest: m[3] ?? "" } : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// The migration table (e11): an old file's place in the new layout.

/**
 * Zhinü design knowledge files: about the schematic's parts and nets (the lowest-level rule puts them in its view).
 * Not `heights.json` (Niulang's: about a footprint and the cell, so the cell's; e19 moves those night A put here).
 */
const SCHEMATIC_KNOWLEDGE = /^(facts|groups|release)\.json$|^(faults|debug|sim)\//;
/** Niulang's part files (a 3D view) and assembly files. */
const THREE_D_FILES = new Set(["features.json", "sketches.json", "refs.json", "parameters.json", "drawings.json", "measurements.json", "library.json"]);
const ASSEMBLY_FILES = new Set(["assembly.json", "mates.json", "drives.json", "clash.json", "explode.json", "motion.json"]);

export interface LegacyCellFacts {
  /** The cell has a Zhinü design (`hardware/project.json`). */
  design?: boolean;
  /** The cell has a feature tree (`mechanical/features.json`): its STEP bodies are built from it. */
  features?: boolean;
}

/**
 * Where a file of a cell from before kbSchemaVersion 6 goes (both relative to the cell folder), or `undefined` when
 * it doesn't move by this table (`cell.json`, `item.json` and `hardware/source.json` fold into the README; the
 * caller handles them). Files move as they are: their contents change in night B (e16–e19).
 */
export function legacyCellTarget(rel: string, facts: LegacyCellFacts = {}): string | undefined {
  const r = rel.replace(/\\/g, "/");
  if (r.split("/").includes("..")) return undefined; // never out of the cell
  if (r === LEGACY_CELL_JSON || r === LEGACY_ITEM_JSON || r === `${LEGACY_HARDWARE_DIR}/source.json`) return undefined;
  if (r.startsWith(`${VIEWS_DIR}/`) || r.startsWith(`${CELL_PRODUCTION_DIR}/`) || r === CELL_README || r === CELL_TABLE) return undefined;
  const sch = (x: string) => join(VIEWS_DIR, "schematic", x);
  if (r.startsWith(`${LEGACY_HARDWARE_DIR}/`)) {
    const x = r.slice(LEGACY_HARDWARE_DIR.length + 1);
    // Whole folders (a host naming a folder of the old design: `sims`, `exports`, `layout`, `board`).
    if (x === "sims") return join(VIEWS_DIR, "spice");
    if (x === "sims/faults") return sch(join(DERIVED_DIR, "faults"));
    if (x === "exports") return sch(join(DERIVED_DIR, "exports"));
    if (x === "exports/layout") return join(VIEWS_DIR, "layout", DERIVED_DIR, x);
    if (x === "layout") return join(VIEWS_DIR, "layout");
    if (x === "board") return join(VIEWS_DIR, "layout", "board");
    if (x === "knowledge") return sch(KNOWLEDGE_DIR);
    if (x === "walkthroughs.json") return sch(join(KNOWLEDGE_DIR, x));
    // circuit.cir and the plain netlist (D0506) are derived.
    if (x === "circuit.cir" || x === "netlist.json") return sch(join(DERIVED_DIR, x));
    if (x.startsWith("exports/layout/")) return join(VIEWS_DIR, "layout", DERIVED_DIR, x);
    if (x.startsWith("exports/")) return sch(join(DERIVED_DIR, x));
    if (x.startsWith("sims/faults/")) return sch(join(DERIVED_DIR, x.slice("sims/".length)));
    if (x.startsWith("sims/")) return join(VIEWS_DIR, "spice", x.slice("sims/".length));
    if (x.startsWith("layout/") || x.startsWith("board/")) return join(VIEWS_DIR, "layout", x.startsWith("layout/") ? x.slice("layout/".length) : x);
    return sch(x);
  }
  if (r.startsWith(`${LEGACY_MECHANICAL_DIR}/`)) {
    const x = r.slice(LEGACY_MECHANICAL_DIR.length + 1);
    const name = x.split("/").pop()!;
    if (ASSEMBLY_FILES.has(x)) return join(VIEWS_DIR, "assembly", x);
    if (THREE_D_FILES.has(x)) return join(VIEWS_DIR, "3d", x);
    // The original of a body brought in as a STEP and then given a feature tree (Niulang D0049, `importBody`): the only
    // source of its first feature, read-only → the 3D view's imported/ (M5, Q0008), never derived/.
    if (/\.imported\.(step|stp)$/i.test(name)) return join(VIEWS_DIR, "3d", IMPORTED_DIR, x);
    if (/\.(step|stp)(\.json|\.mesh)?$/i.test(name)) {
      // Built from a feature tree → the 3D view's derived/; made from a board's layout → the layout's derived/;
      // brought in from outside → the 3D view itself (source).
      if (facts.features) return join(VIEWS_DIR, "3d", DERIVED_DIR, x);
      if (facts.design) return join(VIEWS_DIR, "layout", DERIVED_DIR, x);
      return join(VIEWS_DIR, "3d", x);
    }
    // The folder's README describes its STEP files: it goes where they go (a board's: the layout view).
    if (x === "README.md" && facts.design && !facts.features) return join(VIEWS_DIR, "layout", x);
    return join(VIEWS_DIR, "3d", x);
  }
  if (r.startsWith("drawings/")) return join(VIEWS_DIR, "3d", DERIVED_DIR, r);
  if (r.startsWith(`${KNOWLEDGE_DIR}/`)) {
    const x = r.slice(KNOWLEDGE_DIR.length + 1);
    if (facts.design && SCHEMATIC_KNOWLEDGE.test(x)) return sch(join(KNOWLEDGE_DIR, x));
    return undefined; // the cell's own knowledge (interfaces, intent, notes): stays
  }
  return undefined;
}

/**
 * The view a design file of a Zhinü design lives in, by its key in the design's file map (`saveProject`'s names,
 * relative to the old `hardware/`): returns the path relative to the cell folder. The inverse of what the migration
 * did for `hardware/`, used by the host's `placeOf`. `knowledge/…` and `sim/…` are the design's knowledge (D0108).
 */
export function designFilePlace(key: string): string {
  // Outside the design folder (`../x`, from a sim deck's include): the old design folder's parent was the cell.
  if (key.startsWith("../")) return key.slice(3);
  // The design's knowledge is the cell's (kbSchemaVersion 19, Qixi Q0037): `<cell>/knowledge/` (was views/schematic/knowledge/).
  if (key === KNOWLEDGE_DIR) return KNOWLEDGE_DIR;
  if (key === "walkthroughs.json") return join(KNOWLEDGE_DIR, key); // read only (replaced by knowledge.jsonl, D0482)
  if (key === "sim") return join(KNOWLEDGE_DIR, "sim");
  if (key.startsWith(`${KNOWLEDGE_DIR}/`)) return key;
  if (key.startsWith("sim/")) return join(KNOWLEDGE_DIR, key);
  // Sim files and runs: the simulation view (Q0016; legacyCellTarget keeps night A's `spice`, the v8 migration renames it).
  if (key === "sims") return join(VIEWS_DIR, SIMULATION_VIEW);
  if (key.startsWith("sims/") && !key.startsWith("sims/faults")) return join(VIEWS_DIR, SIMULATION_VIEW, key.slice("sims/".length));
  return legacyCellTarget(`${LEGACY_HARDWARE_DIR}/${key}`, { design: true }) ?? join(VIEWS_DIR, "schematic", key);
}

/**
 * `designFilePlace` as it was before kbSchemaVersion 19 (Qixi Q0037): the design's `knowledge/…`, `sim/…` and
 * `walkthroughs.json` in the schematic view's own `knowledge/`. Frozen for the migration steps of earlier versions
 * (v7's schematic and knowledge steps), which must write where a knowledge base of their version kept those files;
 * v19 then moves them to the cell's `knowledge/`. Never for a live writer.
 */
export function designFilePlaceBeforeV19(key: string): string {
  if (key === KNOWLEDGE_DIR) return join(VIEWS_DIR, "schematic", KNOWLEDGE_DIR);
  if (key === "sim") return join(VIEWS_DIR, "schematic", KNOWLEDGE_DIR, "sim");
  if (key === "walkthroughs.json") return join(VIEWS_DIR, "schematic", KNOWLEDGE_DIR, key);
  if (key.startsWith(`${KNOWLEDGE_DIR}/`)) return join(VIEWS_DIR, "schematic", key);
  if (key.startsWith("sim/")) return join(VIEWS_DIR, "schematic", KNOWLEDGE_DIR, key);
  return designFilePlace(key);
}

/**
 * The inverse of `designFilePlace`: a file of a cell (relative to the cell folder) → its key in the Zhinü design's
 * file map, or undefined when it isn't one (derived files, sim run folders, other views).
 */
export function designKeyOfCellPath(rel: string): string | undefined {
  const r = rel.replace(/\\/g, "/");
  // The cell's knowledge (Qixi Q0037): the design's `knowledge/…` and `sim/…` keys; not its cache (knowledge/derived/).
  if (r.startsWith(`${KNOWLEDGE_DIR}/`)) {
    const x = r.slice(KNOWLEDGE_DIR.length + 1);
    if (x.startsWith(`${DERIVED_DIR}/`) || x === DERIVED_DIR) return undefined;
    if (x === "walkthroughs.json") return x;
    if (x.startsWith("sim/")) return x;
    return r;
  }
  const sch = `${VIEWS_DIR}/schematic/`;
  if (r.startsWith(sch)) {
    const x = r.slice(sch.length);
    if (x.startsWith(`${DERIVED_DIR}/`)) return undefined;
    // `kicad/<page>.kicad`: the KiCad copies of design format v25 (D0482); anything else there isn't the design's.
    if (x.startsWith("kicad/")) return /^kicad\/[^/]+\.kicad$/.test(x) ? x : undefined;
    if (x === `${KNOWLEDGE_DIR}/walkthroughs.json`) return "walkthroughs.json";
    if (x.startsWith(`${KNOWLEDGE_DIR}/sim/`)) return x.slice(KNOWLEDGE_DIR.length + 1);
    return x;
  }
  // The simulation view's top files (test files, sims.json, setup.json); the old `spice` name read too (before v8).
  for (const v of [SIMULATION_VIEW, OLD_SIMULATION_VIEW]) {
    const sim = `${VIEWS_DIR}/${v}/`;
    if (r.startsWith(sim) && !r.slice(sim.length).includes("/")) return `sims/${r.slice(sim.length)}`;
  }
  return undefined;
}

/**
 * Like `designKeyOfCellPath`, but also the design's derived files and sim run folders, by the names the design's own
 * tools give them (`circuit.cir`, `exports/…`, `sims/faults/…`, `sims/<sim>/runs/…`): the full inverse of
 * `designFilePlace`, for a host showing a cell's files (the explorer's sim decorations, Simulate's Show in explorer).
 * Not for reading the design: these aren't keys of its file map.
 */
export function designPathOfCellPath(rel: string): string | undefined {
  const key = designKeyOfCellPath(rel);
  if (key !== undefined) return key;
  const r = rel.replace(/\\/g, "/");
  const derived = `${VIEWS_DIR}/schematic/${DERIVED_DIR}/`;
  if (r.startsWith(derived)) {
    const x = r.slice(derived.length);
    return x.startsWith("faults/") ? `sims/${x}` : x;
  }
  for (const v of [SIMULATION_VIEW, OLD_SIMULATION_VIEW]) {
    const sim = `${VIEWS_DIR}/${v}/`;
    if (r.startsWith(sim)) return `sims/${r.slice(sim.length)}`;
  }
  const layoutExports = `${VIEWS_DIR}/layout/${DERIVED_DIR}/exports/layout/`;
  if (r.startsWith(layoutExports)) return r.slice(`${VIEWS_DIR}/layout/${DERIVED_DIR}/`.length);
  return undefined;
}

/** A Zhinü design's folder (`<cell>/views/schematic`, or `<cell>/hardware` before v6) → the cell's folder; else undefined. */
export function cellOfDesignDir(dir: string): string | undefined {
  const d = dir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (d.endsWith(`/${VIEWS_DIR}/schematic`)) return d.slice(0, -`/${VIEWS_DIR}/schematic`.length);
  if (d === `${VIEWS_DIR}/schematic`) return "";
  if (d.endsWith(`/${LEGACY_HARDWARE_DIR}`)) return d.slice(0, -`/${LEGACY_HARDWARE_DIR}`.length);
  if (d === LEGACY_HARDWARE_DIR) return "";
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// The cell's README (front matter): was cell.json.

/** What a cell says about itself (the README's front matter). Fields it doesn't know are kept. */
export interface CellMeta {
  id: string;
  kind: "cell";
  schemaVersion: number;
  title?: string;
  partNumber?: string;
  revision?: string;
  /** Imported from (a KiCad design, …): an id, never a machine path (that's in `_kb/local/cells.json`). */
  importedFrom?: { id: string; linked?: boolean; file?: string };
  /** One name for the bytes of the files it was imported from (Qixi Q0101): the same files again open this cell. */
  importedHash?: string;
  /** The layout view's technology (D0452: was Zhinü's CellKind "pcb" | "ic" | "package"). */
  layoutTechnology?: string;
  /** Only when the views disagreed with it at the migration (logged): read by `cellFacts` as a hint. */
  cellKind?: string;
  [k: string]: unknown;
}

/** The README front matter's schemaVersion for a cell (cell.json was 2). */
export const CELL_README_SCHEMA_VERSION = 3;

/** A Markdown file's text: YAML front matter, then the body (a heading from the title when there is none). */
export function frontMatterText(meta: Record<string, unknown>, body: string): string {
  const fm = stringifyYaml(meta, { lineWidth: 0 }).trimEnd();
  const b = body.replace(/^\s*\n/, "");
  return `---\n${fm}\n---\n\n${b.length ? b : `# ${String(meta.title ?? meta.id)}\n`}`;
}

/** The README's text for a cell: front matter, then the body (the description). */
export function cellReadmeText(meta: Record<string, unknown>, body: string): string {
  return frontMatterText(meta, body);
}

/** A cell README's identity, or undefined when it has no cell front matter. */
export function readCellReadme(text: string): { meta: CellMeta; body: string } | undefined {
  const { fm, body } = parseFrontMatter(text);
  if (fm.kind !== "cell" && fm.kind !== "item") return undefined;
  if (typeof fm.id !== "string") return undefined;
  return { meta: { ...fm, kind: "cell", schemaVersion: Number(fm.schemaVersion ?? CELL_README_SCHEMA_VERSION) } as CellMeta, body };
}

/**
 * A project's README (e8, layer 3): was `_project.json`. Front matter id, kind: project, schemaVersion, title,
 * main, provenance; the body is for people.
 */
export const PROJECT_README = "README.md";
export function readProjectReadme(text: string): { meta: Record<string, unknown>; body: string } | undefined {
  const { fm, body } = parseFrontMatter(text);
  return fm.kind === "project" && typeof fm.id === "string" ? { meta: fm, body } : undefined;
}

// ---------------------------------------------------------------------------------------------------------------------
// One generalised cell (Q0006, e9): the kind comes from its views.

export interface CellFacts {
  views: string[];
  /** Has an inside (schematic, layout or assembly): can be opened, a BOM can explode it. */
  hasInside: boolean;
  /** Has an electrical view (schematic, layout, symbol, spice). */
  electrical: boolean;
  /** Has a physical view (3d, assembly, layout). */
  physical: boolean;
  /** Bought (a part number from a supplier, a library cell). */
  bought: boolean;
  /** Made (has an inside or a 3D feature tree). */
  made: boolean;
  /**
   * The word tools and icons used before (D0364's `cellKind`), derived: "assembly" (an assembly view), "board" (a
   * schematic or layout), "mechanical" (a 3D view), else "cell". Only for display and old answers.
   */
  kind: "assembly" | "board" | "mechanical" | "system" | "cable" | "software" | "cell";
}

const INSIDE = new Set(["schematic", "layout", "assembly"]);
const ELECTRICAL = new Set(["schematic", "layout", "symbol", "simulation", "spice"]);
const PHYSICAL = new Set(["3d", "assembly", "layout"]);

/**
 * What a cell is, from its views (Q0006). `views`: the folders under `views/` (or, for an old cell, the views its old
 * folders map to: `hardware/` → schematic, `mechanical/assembly.json` → assembly, `mechanical/` → 3d). `meta` may
 * carry an old `cellKind` the migration kept because the views disagreed: it wins for `kind` (logged there).
 */
export function cellFacts(views: Iterable<string>, meta: { cellKind?: unknown; library?: boolean; partNumber?: unknown; features?: boolean } = {}): CellFacts {
  const vs = [...new Set(views)].sort();
  const has = (s: Set<string>) => vs.some((v) => s.has(v));
  const hint = typeof meta.cellKind === "string" ? meta.cellKind : undefined;
  const kind: CellFacts["kind"] =
    hint && ["assembly", "board", "mechanical", "system", "cable", "software"].includes(hint)
      ? (hint as CellFacts["kind"])
      : vs.includes("assembly")
        ? "assembly"
        : vs.includes("schematic") || vs.includes("layout")
          ? "board"
          : vs.includes("3d")
            ? "mechanical"
            : vs.includes("software") || vs.includes("firmware")
              ? "software"
              : "cell";
  const hasInside = has(INSIDE);
  return { views: vs, hasInside, electrical: has(ELECTRICAL), physical: has(PHYSICAL), bought: !!meta.library || (!hasInside && !meta.features && typeof meta.partNumber === "string" && vs.length > 0 && !vs.includes("3d")), made: hasInside || !!meta.features, kind };
}

/** The views an old (pre-v6) cell's folders map to, for `cellFacts` before the migration ran. */
export function legacyViews(hasHardware: boolean, mechanicalFiles: Iterable<string>): string[] {
  const out = new Set<string>();
  if (hasHardware) out.add("schematic");
  for (const f of mechanicalFiles) {
    if (ASSEMBLY_FILES.has(f)) out.add("assembly");
    else out.add("3d");
  }
  return [...out];
}

/** The views a migrated cell's `cellKind` must agree with (Q0006): a disagreement is logged and the word kept. */
export function viewsAgreeWithKind(cellKind: string | undefined, views: readonly string[]): boolean {
  if (!cellKind) return true;
  return cellFacts(views).kind === cellKind || (cellKind === "board" && views.includes("schematic"));
}

// ---------------------------------------------------------------------------------------------------------------------
// Slugs, absolute paths, the knowledge base's own files.

/**
 * A project folder's slug (e8), the same rule as a new cell's folder (Zhinü D0471, core's `cellFolderName`): lower
 * case, words joined by "-", accents dropped, letters of any script, digits, `.` and `_` kept. `test LED` → `test-led`.
 */
export function folderSlug(name: string): string {
  const slug = name.trim().normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}._]+/gu, "-").replace(/-+/g, "-").replace(/^[-.]+|[-.]+$/g, "");
  return slug || "project";
}

export { isAbsolutePath, absolutePathsIn } from "./util.ts";

/**
 * The explorer's shared roots (`_kb/explorer.json`, Zhinü D0139) hold no machine paths (Q0005): a `folder` root whose
 * `dir` is absolute is this machine's, kept in `_kb/local/explorer.json` (same format) and shown after the shared ones.
 */
export const LOCAL_EXPLORER_ROOTS_FILE = `${KB_LOCAL_DIR}/explorer.json`;
export function splitMachineRoots<T extends { roots: { kind: string; dir?: string }[] }>(list: T): { shared: T; local?: T } {
  const machine = (r: { kind: string; dir?: string }) => r.kind === "folder" && typeof r.dir === "string" && isAbsolutePath(r.dir);
  const local = list.roots.filter(machine);
  return { shared: { ...list, roots: list.roots.filter((r) => !machine(r)) }, ...(local.length ? { local: { ...list, roots: local } } : {}) };
}

/** The knowledge base's `.gitignore` (Q0005): what is per person or per machine, and what a tool rebuilds. */
export const KB_GITIGNORE_LINES = ["chat/", "_kb/local/", "AGENTS.local.md", "**/derived/"];
export const KB_GITIGNORE = `# Written by Zhinü (Qixi Q0005): per person, per machine, or rebuilt by a tool.\n${KB_GITIGNORE_LINES.join("\n")}\n`;
/** Add the lines a `.gitignore` is missing (never removes the person's). */
export function mergeGitignore(text: string | undefined): string {
  if (text === undefined) return KB_GITIGNORE;
  const have = new Set(text.split(/\r?\n/).map((l) => l.trim()));
  const missing = KB_GITIGNORE_LINES.filter((l) => !have.has(l));
  if (!missing.length) return text;
  return `${text}${text.endsWith("\n") || !text ? "" : "\n"}# Added by Zhinü (Qixi Q0005)\n${missing.join("\n")}\n`;
}

/**
 * Old copies our own code left beside a live file: the projects migration's `README.md.before-projects`, the Niulang
 * merge's `ownership.md.before-niulang` / `<name>.from-niulang` (`-2`, `-3` when taken), `zhinu chat untangle`'s
 * `<file>.before-untangle-<time>`. Only those suffixes: a person's `amp.before-fix.cir` is theirs.
 */
export const isLeftoverCopy = (name: string) => /\.(before-projects|before-niulang|from-niulang)(-\d+)?$|\.before-untangle-[\w.:-]+$/.test(name);
