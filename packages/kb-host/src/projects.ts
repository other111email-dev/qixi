/**
 * Projects on disk (Zhinü D0364, Niulang D0115): finding a project's items, making a new item in a project, and
 * the one-time migration of a knowledge base from `products/<item>/` (kbSchemaVersion 1) to
 * `projects/<project>/<item>/` (kbSchemaVersion 2). Since kbSchemaVersion 22 folders are free (Qixi Q0577) and a cell's
 * ends in `.cell` (Q0578); where the cells are: cell-walk.ts. The names and the grouping rule are portable, in @zhinu/kb.
 */
import { cpSync, existsSync, inFolder, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, writeFileSync } from "./confined-fs.ts";
import { basename, dirname, isAbsolute, join, relative, resolve } from "node:path";
import {
  BACKUPS_DIR,
  KB_BACKUPS_DIR,
  LIBRARIES_DIR,
  CELL_PRODUCTION_DIR,
  bareCellPath,
  CELL_EXT,
  cellFolderOf,
  cellNameOf,
  hasCellExt,
  readCellReadme,
  frontMatterText,
  readProjectReadme,
  KB_CONFIG_PATH,
  LEGACY_ITEMS_DIR,
  type LegacyItem,
  planProjects,
  PROJECT_FILE,
  PROJECT_OWNERSHIP_RULE,
  projectNode,
  type ProjectNode,
  PROJECTS_DIR,
  PROJECTS_README,
  folderSlug,
  rewriteItemPaths,
  rewriteOwnershipHomes,
} from "@zhinu/kb";
import { isCellInside, notLookedIn, projectCellDirs, saysItIsCell } from "./cell-walk.ts";
import { libraryCellDir } from "./library-folder.ts";
import { relKey } from "./os-path.ts";

/** The kbSchemaVersion that brought projects (D0364). */
export const PROJECTS_KB_VERSION = 2;

const json = (v: unknown) => `${JSON.stringify(v, null, 2)}\n`;
const readJson = <T>(p: string): T | undefined => {
  try {
    return JSON.parse(readFileSync(p, "utf8")) as T;
  } catch {
    return undefined;
  }
};
const isDir = (p: string) => {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
};
const subdirs = (p: string) => {
  try {
    return readdirSync(p).filter((n) => !n.startsWith(".") && !n.startsWith("_") && isDir(join(p, n))).sort();
  } catch {
    return [];
  }
};
/**
 * A project's node (Qixi Q0005): its README's front matter (kbSchemaVersion 6), else `_project.json` (before; read
 * for one version).
 */
export function readProjectMeta(dir: string): ProjectNode | undefined {
  try {
    const r = readProjectReadme(readFileSync(join(dir, "README.md"), "utf8"));
    if (r) return r.meta as unknown as ProjectNode;
  } catch {
    /* no README */
  }
  return readJson<ProjectNode>(join(dir, PROJECT_FILE));
}

/** Change a project's node (README front matter; the body and other fields kept). An old `_project.json` is updated in place. */
export function writeProjectMeta(dir: string, change: Partial<ProjectNode> & Record<string, unknown>): void {
  if (!existsSync(join(dir, "README.md")) && existsSync(join(dir, PROJECT_FILE))) {
    writeFileSync(join(dir, PROJECT_FILE), json({ ...readJson<Record<string, unknown>>(join(dir, PROJECT_FILE)), ...change }));
    return;
  }
  let text = "";
  try {
    text = readFileSync(join(dir, "README.md"), "utf8");
  } catch {
    /* new */
  }
  const r = readProjectReadme(text);
  const meta = { ...(r?.meta ?? {}), ...change };
  for (const [k, v] of Object.entries(meta)) if (v === undefined) delete meta[k];
  writeFileSync(join(dir, "README.md"), frontMatterText(meta, r ? r.body : text));
}

export interface ProjectOnDisk {
  /** Its folder's name under projects/: a folder with cells in it, at any depth, or one cell that stands there by itself (`blink.cell`, `lone`). */
  folder: string;
  id: string;
  title: string;
  main?: string;
  /** Absolute. */
  dir: string;
  /** Its cells' names (their folders' without `.cell`), sorted. */
  items: string[];
  /** The same cells' folders, relative to the knowledge base, in the same order. */
  dirs: string[];
  /** A cell straight under projects/, in no folder (Qixi Q0577): its own entry wherever projects are listed, and nothing can be put in it. */
  lone?: true;
}

const readCellTitle = (dir: string): string | undefined => {
  try {
    const t = readCellReadme(readFileSync(join(dir, "README.md"), "utf8"))?.meta.title;
    return typeof t === "string" ? t : undefined;
  } catch {
    return undefined;
  }
};

/**
 * What is straight under projects/, by title (Qixi Q0577): each folder with the cells in it, at any depth, and each cell that
 * stands there by itself. A folder needs no README (its title is then its name), and one with no cell in it counts too.
 */
export function listProjects(kb: string): ProjectOnDisk[] {
  const root = join(kb, PROJECTS_DIR), cells = new Map<string, string[]>();
  for (const d of projectCellDirs(kb, { links: true })) {
    const top = d.split("/")[1]!;
    (cells.get(top) ?? cells.set(top, []).get(top)!).push(d);
  }
  return subdirs(root)
    .map((folder): ProjectOnDisk => {
      const dir = join(root, folder), mine = cells.get(folder) ?? [];
      if (mine[0] === `${PROJECTS_DIR}/${folder}`) {
        const name = cellNameOf(folder);
        return { folder, id: `project-${name}`, title: readCellTitle(dir) ?? name, main: name, dir, items: [name], dirs: mine, lone: true };
      }
      const node = readProjectMeta(dir), sorted = mine.map((d) => [cellNameOf(d), d] as const).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] < b[1] ? -1 : 1));
      return { folder, id: node?.id ?? `project-${folder}`, title: node?.title ?? folder, ...(node?.main ? { main: cellNameOf(node.main) } : {}), dir, items: sorted.map((x) => x[0]), dirs: sorted.map((x) => x[1]) };
    })
    .sort((a, b) => a.title.localeCompare(b.title) || a.folder.localeCompare(b.folder));
}

/** An item's folder (absolute) by its name (its folder's, without `.cell`): in a project, or (not migrated yet) in products/. */
export function findItemDir(kb: string, name: string): string | undefined {
  if (name === CELL_PRODUCTION_DIR) return undefined;
  const all = projectCellDirs(kb, { links: true, named: name }), first = all.find((x) => cellNameOf(x) === name);
  // `X.cell` before a plain `X` beside it (Qixi Q0585), as in a library.
  const d = first && all.find((x) => x === `${first}${CELL_EXT}`) || first;
  if (d) return join(kb, d);
  const legacy = join(kb, LEGACY_ITEMS_DIR, name);
  if (isDir(legacy)) return legacy;
  // A designed cell kept in a library (a part's bench beside it, Qixi Q0023, Zhinü D0514): one with a schematic view.
  return libraryDesignDir(kb, name);
}

/**
 * A designed cell (one with a schematic view) in a library, by its folder name (Zhinü D0514: a library part's benches,
 * `libraries/<lib>/<part>-tb-<test>`, Qixi Q0023). A library part's own folder (symbol, footprint …) isn't one.
 */
export function libraryDesignDir(kb: string, name: string): string | undefined {
  if (!isSafeFolderName(name)) return undefined;
  for (const l of subdirs(join(kb, LIBRARIES_DIR))) {
    const d = libraryCellDir(join(kb, LIBRARIES_DIR, l), name);
    if (isDir(join(d, "views", "schematic"))) return d;
  }
  return undefined;
}

/** Whether any library has a folder of this name (a part or a designed cell): a new cell's folder must not take it. */
export function libraryFolderTaken(kb: string, name: string): boolean {
  return subdirs(join(kb, LIBRARIES_DIR)).some((l) => existsSync(libraryCellDir(join(kb, LIBRARIES_DIR, l), name)));
}

/**
 * Where a new designed cell goes in a library (Zhinü D0514; batch 33 m1 For Ben 2: "cell.create in a library"):
 * `libraries/<library>/<folder>.cell`, its schematic view's folder made so findItemDir finds it. The library must exist
 * (its README); the folder must be free in every library and project (folder names were a cell's `my/<folder>` id before Qixi Q0084, and old links still use it).
 */
export function newLibraryItemPath(kb: string, library: string, folder: string): string {
  if (!isSafeFolderName(library)) throw new Error(`"${library}" can't be a library folder name`);
  if (!isSafeFolderName(folder)) throw new Error(`"${folder}" can't be a cell folder name (no slashes, and not starting with . or _)`);
  const libs = resolve(kb, LIBRARIES_DIR);
  const lib = join(libs, library);
  if (!isUnder(libs, lib) || !existsSync(join(lib, "README.md"))) throw new Error(`No library ${library} in this knowledge base (create_library makes one)`);
  const dir = libraryCellDir(lib, folder), rel = `${LIBRARIES_DIR}/${library}/${basename(dir)}`;
  if (!isUnder(lib, dir)) throw new Error(`"${folder}" can't be a cell folder name`);
  if (existsSync(dir)) throw new Error(`${rel} is taken`);
  mkdirSync(join(dir, "views", "schematic"), { recursive: true });
  return rel;
}

/**
 * Every item's folder (absolute) by its folder name, as findItemDir finds it: the first project that has it (projects
 * sorted), else products/ (not migrated). One pass over the projects, for callers that look at every item: calling
 * findItemDir per name scans every project each time, which made each lookup of an unsaved KiCad design's folder
 * (designDir) cost seconds in a knowledge base with a few hundred cells (batch 32 e2e fixes 2).
 */
export function itemDirMap(kb: string): Map<string, string> {
  const out = new Map<string, string>();
  for (const d of projectCellDirs(kb, { links: true })) {
    const n = cellNameOf(d), had = out.get(n);
    if (!had || join(kb, d) === `${had}${CELL_EXT}`) out.set(n, join(kb, d));
  }
  for (const i of subdirs(join(kb, LEGACY_ITEMS_DIR))) if (!out.has(i) && i !== CELL_PRODUCTION_DIR) out.set(i, join(kb, LEGACY_ITEMS_DIR, i));
  return out;
}

/** Every item's name in the knowledge base (projects, and products/ if not migrated). */
export function itemNames(kb: string): Set<string> {
  const out = new Set(subdirs(join(kb, LEGACY_ITEMS_DIR)));
  for (const d of projectCellDirs(kb, { links: true })) out.add(cellNameOf(d));
  return out;
}

/** The project an absolute path is in (its folder name), if any. */
export function projectOfDir(kb: string, dir: string): string | undefined {
  const rel = relative(join(kb, PROJECTS_DIR), dir).replace(/\\/g, "/");
  if (!rel || rel.startsWith("..") || rel.startsWith("/")) return undefined;
  return rel.split("/")[0];
}

/**
 * The folder a cell is in, relative to projects/ (`robot`, `robot/boards`; "" for one straight under it), from its folder or
 * anything in it (absolute); undefined for one that isn't under projects/.
 */
export function cellHomeOf(kb: string, dir: string): string | undefined {
  const rel = relKey(kb, dir);
  if (!rel.startsWith(`${PROJECTS_DIR}/`)) return undefined;
  const parts = rel.split("/"), ext = parts.findIndex(hasCellExt);
  let at = ext > 0 ? ext : undefined;
  for (let i = 2; at === undefined && i <= parts.length; i++) if ((i === 3 ? isCellInside : saysItIsCell)(join(kb, ...parts.slice(0, i)))) at = i - 1;
  return parts.slice(1, at ?? 2).join("/");
}

/** A folder under projects/ that a cell can go in, from what was asked: `robot`, `robot/boards`, or `.` for straight under projects/. Undefined: it can't be one. */
export function projectFolderParts(asked: string, kb?: string): string[] | undefined {
  const t = asked.trim();
  if (t === ".") return [];
  const parts = t.split("/");
  // Nor one whose slug would end as a cell's does ("Solar.Cell"), or that cells aren't looked for in ("robot/history").
  // Asked of the folder's own name where it is there already (`kb`).
  return parts.every((p, i) => {
    const at = kb === undefined ? undefined : join(kb, PROJECTS_DIR, ...parts.slice(0, i));
    // As it is written on the disk: some find `history` for "History".
    const as = at !== undefined && isDir(join(at, p)) ? ((all) => (all.includes(p) ? p : all.find((n) => n.toLowerCase() === p.toLowerCase()) ?? p))(readdirSync(at)) : folderSlug(p);
    return isSafeFolderName(p) && !hasCellExt(p) && !hasCellExt(as) && !notLookedIn(as, i);
  }) ? parts : undefined;
}

/**
 * The folder under projects/ a name asked for means (Qixi Q0577), relative to projects/ ("" for straight under it): the one
 * that is there, else a new one, each of its new parts a slug (D0471's rule, e8). Refuses a cell: a cell never holds a cell.
 */
export function projectFolderFor(kb: string, asked: string): { folder: string; there: boolean } {
  const parts = projectFolderParts(asked, kb);
  if (!parts) throw new Error(`"${asked}" can't be a project folder name (${hasCellExt(asked.trim()) ? "it is a cell, and a cell can't hold another" : "no folder of it empty, hidden, starting with _, ending in .cell, or called what Qixi keeps its own files in, as history or views"})`);
  let at = "", there = true;
  for (const p of parts) {
    const as: string = there && isDir(join(kb, PROJECTS_DIR, at, p)) ? p : folderSlug(p);
    there = there && isDir(join(kb, PROJECTS_DIR, at, as));
    at = at ? `${at}/${as}` : as;
    if (there && projectCellDirs(kb, { links: true }).includes(`${PROJECTS_DIR}/${at}`)) throw new Error(`${PROJECTS_DIR}/${at} is a cell, and a cell can't hold another`);
  }
  return { folder: at, there };
}

/**
 * Where a new item goes, relative to the knowledge base (Qixi Q0577): in the folder given (`project`: `robot`, or
 * `robot/boards`), made when it isn't there yet; straight under projects/ when none is given (`projects/<name>.cell`), or,
 * with `group`, in a new folder of its own name, for a cell made of others that will stand beside it. The README a new
 * folder gets (front matter, Qixi Q0005) keeps the words of its title and who made it. Makes the (empty) item folder, so
 * findItemDir finds it.
 */
export function newItemPath(kb: string, name: string, opts: { project?: string; group?: boolean; title?: string; by?: string; onBehalfOf?: string; now?: string } = {}): string {
  // Names checked before anything is made (batch 32 review, Y finding 1: `project: "../../outside"` made folders
  // outside the knowledge base, because the existing-project branch ran before the check).
  if (!isSafeFolderName(name, true)) throw new Error(`"${name}" can't be a cell folder name (no slashes, and not starting with .)`);
  const asked = opts.project?.trim();
  if (opts.project !== undefined && !projectFolderParts(opts.project, kb)) throw new Error(`"${opts.project}" can't be a project folder name (no folder of it empty, hidden, a cell's, starting with _, or called what Qixi keeps its own files in)`);
  const projects = resolve(kb, PROJECTS_DIR);
  const made = (folder: string): string => {
    const dir = join(projects, folder, cellFolderOf(name));
    if (!isUnder(projects, dir)) throw new Error(`"${folder}" is not a project folder in this knowledge base`);
    mkdirSync(dir, { recursive: true });
    return relKey(kb, dir);
  };
  if (!asked && !opts.group) return made("");
  let folder: string, there = false;
  if (asked) ({ folder, there } = projectFolderFor(kb, asked));
  else {
    const base = bareCellPath(folderSlug(name));
    folder = base;
    for (let n = 2; existsSync(join(projects, folder)); n++) folder = `${base}-${n}`;
  }
  if (!there && folder) {
    const dir = join(projects, folder);
    if (!isUnder(projects, dir)) throw new Error(`"${folder}" is not a project folder in this knowledge base`);
    mkdirSync(dir, { recursive: true });
    // Only the folder straight under projects/ is a project, with a README; those in it are plain folders.
    if (!folder.includes("/") && !readProjectMeta(dir)) {
      const node = projectNode(folder, asked ?? (opts.title?.trim() || name), name, opts.by ?? "zhinu", opts.now ?? new Date().toISOString(), asked ? "made for its first item, by the name asked for" : "made with its first item", opts.onBehalfOf);
      writeFileSync(join(dir, "README.md"), frontMatterText({ ...node, schemaVersion: 2 }, `# ${node.title}\n`));
    }
  }
  return made(folder);
}

/** A single folder name: no slashes, not `.`/`..`, not hidden, and (unless `underscore`) not `_`-led (`_kb` is the knowledge base's own). */
export function isSafeFolderName(n: string, underscore = false): boolean {
  return !!n && !/[\\/\0]/.test(n) && n !== "." && n !== ".." && !n.startsWith(".") && (underscore || !n.startsWith("_"));
}

/** `child` resolves inside `parent` (not equal to it, not via `..`). */
function isUnder(parent: string, child: string): boolean {
  const rel = relKey(resolve(parent), resolve(child));
  return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
}

/** Files whose text may name an item's folder, and that the migration rewrites. Logs and chats are history: kept as written. */
const REWRITE_EXT = /\.(json|jsonl|md|ya?ml|txt)$/i;
const SKIP_DIRS = new Set(["node_modules", "chat", "chats", "history"]);
const SKIP_KB = new Set(["_kb/index", "_kb/migrations", "_kb/metrics"]);
const MAX_REWRITE = 32 * 1024 * 1024;

function textFiles(kb: string): string[] {
  const out: string[] = [];
  const walk = (rel: string) => {
    let names: string[];
    try {
      names = readdirSync(join(kb, rel)).sort();
    } catch {
      return;
    }
    for (const n of names) {
      if (n.startsWith(".")) continue;
      const r = rel ? `${rel}/${n}` : n;
      if (SKIP_KB.has(r)) continue;
      let st;
      try {
        st = lstatSync(join(kb, r)); // a linked folder isn't followed
      } catch {
        continue;
      }
      if (st.isDirectory()) {
        if (!SKIP_DIRS.has(n)) walk(r);
      } else if (REWRITE_EXT.test(n) && st.size <= MAX_REWRITE) out.push(r);
    }
  };
  walk("");
  return out;
}

export interface ProjectsMigration {
  /** Nothing to do: already kbSchemaVersion 2 with no products/ left. */
  already: boolean;
  from: number;
  to: number;
  projects: { folder: string; title: string; main: string; items: string[] }[];
  /** "products/x → projects/p/x". */
  moved: string[];
  /** Files whose text named an old folder (relative). */
  rewritten: string[];
  /** Where the untouched copy of products/ is (relative), when files were moved. */
  backup?: string;
  /** The migration's record under _kb/migrations/ (relative). */
  record?: string;
}

/**
 * Migrate a knowledge base to projects (D0364), once: group `products/`'s items into projects (planProjects), move
 * each item folder to `projects/<project>/<item>/`, write each project's `_project.json`, rewrite the files that name
 * an old folder (`products/<item>` → `projects/<project>/<item>`; logs, chats and the derived index are left), move
 * the ownership rules' homes to `projects/`, and set kbSchemaVersion 2. The untouched products/ is copied first to
 * `_kb/backups/qixi-before-projects/` (never indexed, D0459), and a record of every move goes to `_kb/migrations/`.
 * Idempotent: a migrated knowledge base is left alone; items that appear in products/ later (written by older code)
 * are moved in the same way. With `dryRun`, nothing is written and the plan is returned.
 */
function migrateToProjectsIn(kb: string, opts: { dryRun?: boolean; now?: string; by?: string } = {}): ProjectsMigration {
  const cfgPath = join(kb, KB_CONFIG_PATH);
  const cfg = readJson<{ kbSchemaVersion?: number } & Record<string, unknown>>(cfgPath);
  const from = Number(cfg?.kbSchemaVersion ?? 1);
  const legacyRoot = join(kb, LEGACY_ITEMS_DIR);
  const legacy = subdirs(legacyRoot);
  // Projects came with kbSchemaVersion 2; a later version (another migration's) is kept, never lowered.
  const to = Math.max(from, PROJECTS_KB_VERSION);
  const base: ProjectsMigration = { already: false, from, to, projects: [], moved: [], rewritten: [] };
  if (!cfg) return { ...base, already: true, to: from };
  if (from >= PROJECTS_KB_VERSION && !legacy.length) return { ...base, already: true, to: from };
  const now = opts.now ?? new Date().toISOString();
  const by = opts.by ?? "zhinu kb migrate";

  // 1. The plan.
  const items: LegacyItem[] = legacy.map((folder) => {
    // A cell file: cell.json (D0467) or item.json from before, read through upgradeCell's renames (itemKind, children[].item).
    const raw = readJson<{ id?: string; title?: string; cellKind?: string; itemKind?: string; children?: { cell?: string; item?: string }[] }>(join(legacyRoot, folder, "cell.json")) ?? readJson<{ id?: string; title?: string; cellKind?: string; itemKind?: string; children?: { cell?: string; item?: string }[] }>(join(legacyRoot, folder, "item.json"));
    const it = raw && { ...raw, cellKind: raw.cellKind ?? raw.itemKind, children: raw.children?.flatMap((c) => (c.cell ?? c.item ? [{ item: (c.cell ?? c.item)! }] : [])) };
    return {
      folder,
      ...(it?.id ? { id: it.id } : {}),
      ...(it?.title ? { title: it.title } : {}),
      cellKind: it?.cellKind ?? (isDir(join(legacyRoot, folder, "hardware")) ? "design" : "other"),
      ...(it?.children?.length ? { children: it.children.map((c) => c.item) } : {}),
      design: isDir(join(legacyRoot, folder, "hardware")),
    };
  });
  // Items already in a project keep their place; a new one with the same name as an existing project folder gets "(2)".
  const plan = planProjects(items, subdirs(join(kb, PROJECTS_DIR)));
  const moves = new Map<string, string>();
  for (const p of plan) for (const i of p.items) moves.set(i, p.folder);
  const report: ProjectsMigration = { ...base, projects: plan.map((p) => ({ folder: p.folder, title: p.title, main: p.main, items: p.items })), moved: [...moves].map(([i, p]) => `${LEGACY_ITEMS_DIR}/${i} → ${PROJECTS_DIR}/${p}/${i}`) };

  // 2. Which files name an old folder (read before anything moves; paths are given as they will be after the move).
  const after = (rel: string) => {
    const m = /^products\/([^/]+)(\/.*)?$/.exec(rel);
    return m && moves.has(m[1]!) ? `${PROJECTS_DIR}/${moves.get(m[1]!)}/${m[1]}${m[2] ?? ""}` : rel;
  };
  const edits: { rel: string; text: string }[] = [];
  for (const rel of textFiles(kb)) {
    let text: string;
    try {
      text = readFileSync(join(kb, rel), "utf8");
    } catch {
      continue;
    }
    let next = rewriteItemPaths(text, moves);
    if (rel === "_kb/ownership.md") {
      next = rewriteOwnershipHomes(next);
      if (!/kinds:\s*\[project\]/.test(next)) next = next.replace(/^rules:\s*\n/m, (m) => `${m}${PROJECT_OWNERSHIP_RULE}`);
    }
    if (next !== text) edits.push({ rel: after(rel), text: next });
  }
  report.rewritten = edits.map((e) => e.rel).sort();
  if (opts.dryRun) return report;

  // 3. Keep the untouched products/, then move.
  if (legacy.length) {
    // Under _kb/backups/, never at the top (D0459); the root layout migration moves older ones there too.
    let backup = `${BACKUPS_DIR}/qixi-before-projects`;
    for (let n = 2; existsSync(join(kb, backup)); n++) backup = `${BACKUPS_DIR}/qixi-before-projects-${n}`;
    cpSync(legacyRoot, join(kb, backup, LEGACY_ITEMS_DIR), { recursive: true });
    report.backup = backup;
  }
  for (const p of plan) {
    const dir = join(kb, PROJECTS_DIR, p.folder);
    mkdirSync(dir, { recursive: true });
    if (!existsSync(join(dir, PROJECT_FILE))) writeFileSync(join(dir, PROJECT_FILE), json(projectNode(p.folder, p.title, p.main, by, now, `grouped by the projects migration (D0364): ${p.items.length > 1 ? "an assembly and its parts" : "one item"}`)));
    for (const i of p.items) renameSync(join(legacyRoot, i), join(dir, i));
  }
  for (const e of edits) writeFileSync(join(kb, e.rel), e.text);
  // What's left in products/ (its README, notes): its README with the migration's backups (Qixi Q0005: never a copy
  // beside a live file), anything else beside the projects.
  if (existsSync(legacyRoot)) {
    for (const n of readdirSync(legacyRoot)) {
      const to = n === "README.md" ? join(kb, KB_BACKUPS_DIR, "projects", LEGACY_ITEMS_DIR, "README.md") : join(kb, PROJECTS_DIR, n);
      if (!existsSync(to)) {
        mkdirSync(dirname(to), { recursive: true });
        renameSync(join(legacyRoot, n), to);
      }
    }
    try {
      rmdirSync(legacyRoot);
    } catch {
      /* something we didn't move stays where it was */
    }
  }
  const readme = join(kb, PROJECTS_DIR, "README.md");
  if (!existsSync(readme)) {
    mkdirSync(join(kb, PROJECTS_DIR), { recursive: true });
    writeFileSync(readme, PROJECTS_README);
  }
  writeFileSync(cfgPath, json({ ...cfg, kbSchemaVersion: to }));
  const record = `_kb/migrations/projects-${now.replace(/[:.]/g, "-")}.json`;
  mkdirSync(join(kb, "_kb", "migrations"), { recursive: true });
  writeFileSync(join(kb, record), json({ kind: "migration", migration: "projects", decision: "D0364", from, to, at: now, by, projects: report.projects, moved: report.moved, rewritten: report.rewritten, backup: report.backup }));
  report.record = record;
  return report;
}

/** Held to its folder: a path a file made up can't lead out of it (confined-fs.ts). */
export function migrateToProjects(...a: Parameters<typeof migrateToProjectsIn>): ReturnType<typeof migrateToProjectsIn> {
  return inFolder(a[0], () => migrateToProjectsIn(...a));
}
