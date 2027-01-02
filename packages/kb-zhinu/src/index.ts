/**
 * A knowledge base as Zhinü sees it (D0108, D0109): the engine plus Zhinü's
 * plugin, so facts, groups, simulation runs and debug trees are about parts,
 * pins and nets, called by their designators and net names.
 *
 * Designs are found by content (a folder with a Zhinü project.json), never by
 * path, and loaded with their knowledge from wherever it lives: inside the
 * design folder (before D0108's migration) or beside it (`knowledge/` next to
 * `hardware/`).
 */
import { existsSync, readdirSync, readFileSync, type Stats, statSync } from "node:fs";
import { join } from "node:path";
import { designKey, type DesignInKb, type FileMap, knowledgeDirFor, loadProject, type Project, zhinuKbPlugin } from "@zhinu/core";
import { bareCellPath, cellFolderOf, cellNameOf, cellOfDesignDir, designKeyOfCellPath, folderSlug, isIgnored, type KbPlugin } from "@zhinu/kb";
import { cellAtPath, cellIndexOnce, findCellByRef, hasDesignFile, isZhinuDesignDir, listFiles, openKb, projectCellDirs, readConfig, type OpenedKb } from "@zhinu/kb-host";

/** Folders under `root` that hold a Zhinü design (schematic.jsonl since v25, D0482; project.json with format "zhinu" before), relative to root. */
export function findDesigns(root: string): string[] {
  const kb = readConfig(root);
  const out = new Set<string>();
  for (const e of listFiles(root, kb)) {
    const m = /(^|\/)(schematic\.jsonl|project\.json)$/.exec(e.path);
    if (!m) continue;
    const dir = e.path.slice(0, -(m[2]!.length + (m[1] ? 1 : 0)));
    if (!out.has(dir) && isZhinuDesignDir(join(root, dir))) out.add(dir);
  }
  return [...out].sort();
}

/** Visit the files of one design that loadProject reads (json and jsonl, not `kicad/` or dot folders), keyed as it expects them. */
function walkDesign(root: string, designDir: string, knowledgeDir: string, visit: (key: string, abs: string, st: Stats) => void): void {
  // Qixi Q0008 (kbSchemaVersion 6): the design is the cell's schematic view; its sim decks are the spice view.
  const cell = designDir.endsWith("/views/schematic") || designDir === "views/schematic" ? cellOfDesignDir(designDir) : undefined;
  if (cell !== undefined) {
    const base = cell ? join(root, cell) : root;
    const walkCell = (rel: string) => {
      let names: string[];
      try {
        names = readdirSync(join(base, rel));
      } catch {
        return;
      }
      for (const name of names) {
        if (name.startsWith(".")) continue;
        const r = `${rel}/${name}`;
        const abs = join(base, r);
        const st = statSync(abs);
        if (st.isDirectory()) {
          if (designKeyOfCellPath(`${r}/x.json`) !== undefined || designKeyOfCellPath(`${r}/x.kicad`) !== undefined) walkCell(r);
        } else if (/\.(json|jsonl|kicad)$/.test(name)) {
          const key = designKeyOfCellPath(r);
          if (key !== undefined) visit(key, abs, st);
        }
      }
    };
    walkCell("views/schematic"); // its knowledge/ too, before kbSchemaVersion 19
    walkCell("views/spice"); // before kbSchemaVersion 8 (Q0016)
    walkCell("views/simulation");
    walkCell("knowledge"); // the cell's knowledge, the design's since kbSchemaVersion 19 (Qixi Q0037); last, so it wins
    return;
  }
  const walk = (absBase: string, rel: string, into: (r: string) => string) => {
    let names: string[];
    try {
      names = readdirSync(join(absBase, rel));
    } catch {
      return;
    }
    for (const name of names) {
      const r = rel ? `${rel}/${name}` : name;
      const abs = join(absBase, r);
      const st = statSync(abs);
      if (st.isDirectory()) {
        if (!name.startsWith(".")) walk(absBase, r, into);
      } else if (/\.(json|jsonl)$/.test(name) || /^kicad\/[^/]+\.kicad$/.test(r)) visit(into(r), abs, st);
    }
  };
  walk(join(root, designDir), "", (r) => r);
  const inside = designDir ? `${designDir}/knowledge` : "knowledge";
  if (knowledgeDir !== inside && existsSync(join(root, knowledgeDir))) {
    walk(join(root, knowledgeDir), "", (r) => (r.startsWith("sim/") ? r : `knowledge/${r}`));
  }
}

/**
 * The files of one design, keyed as loadProject expects them: the design
 * folder's own files, plus its knowledge (`knowledge/…`) and simulation
 * (`sim/…`) from the knowledge folder when that is outside the design folder.
 */
export function readDesignFiles(root: string, designDir: string, knowledgeDir: string): FileMap {
  const files: FileMap = {};
  walkDesign(root, designDir, knowledgeDir, (key, abs) => {
    files[key] = readFileSync(abs, "utf8");
  });
  return files;
}

/**
 * Designs already loaded (D0120): loading is the expensive part of every system
 * call, the explorer and the knowledge scan, and the same folders are read again
 * and again. An entry is valid while the stat signature of its files (path,
 * mtime, ctime, inode, size) is unchanged, so no file watcher is needed: a stat
 * per file instead of a read and parse. Files touched in the last two seconds
 * are not cached (an edit of the same size within one timestamp tick would look
 * unchanged). The projects handed out
 * are shared: callers must not change them.
 */
interface CacheEntry {
  sig: string;
  knowledgeDir: string;
  project?: Project;
  error?: string;
}
const designCache = new Map<string, CacheEntry>();
const stats = { hits: 0, misses: 0 };
const MAX_CACHED = 256;
const RACY_MS = 2000;

/** How the cache has done (for tests and the measurement in D0120). */
export const designCacheStats = () => ({ ...stats, size: designCache.size });
export function clearDesignCache(): void {
  designCache.clear();
  stats.hits = stats.misses = 0;
}

function cachedDesign(root: string, designDir: string): CacheEntry {
  const knowledgeDir = knowledgeDirFor(designDir, (p) => existsSync(join(root, p)));
  const parts: string[] = [];
  let newest = 0;
  walkDesign(root, designDir, knowledgeDir, (key, _abs, st) => {
    parts.push(`${key}:${st.mtimeMs}:${st.ctimeMs}:${st.ino}:${st.size}`);
    newest = Math.max(newest, st.mtimeMs, st.ctimeMs);
  });
  const sig = parts.sort().join("|");
  const key = `${root}\0${designDir}`;
  const hit = designCache.get(key);
  if (hit && hit.sig === sig && hit.knowledgeDir === knowledgeDir) {
    stats.hits++;
    designCache.delete(key); // least recently used goes first when full
    designCache.set(key, hit);
    return hit;
  }
  stats.misses++;
  const entry: CacheEntry = { sig, knowledgeDir };
  try {
    entry.project = loadProject(readDesignFiles(root, designDir, knowledgeDir)).project;
  } catch (e) {
    entry.error = (e as Error).message;
  }
  if (designCache.size >= MAX_CACHED) designCache.delete(designCache.keys().next().value!);
  // Files changed in the last moments aren't trusted yet: a same-size edit within one mtime tick would look unchanged (git's racy-clean rule).
  if (Date.now() - newest > RACY_MS) designCache.set(key, entry);
  else designCache.delete(key);
  return entry;
}

/**
 * A design folder named before kbSchemaVersion 6 (`projects/<p>/<cell>/hardware`, the project folder maybe not a slug
 * yet) → where it is now (`projects/<slug>/<cell>/views/schematic`; Qixi Q0005, Q0008). Saved designs keep naming
 * blocks by the old path (a system's `Zhinu_Item`), so lookups go through this. Unchanged when it exists as given or
 * nothing matches. `index`: the cells for one call (`cellIndexOnce`), for a caller that asks about several.
 */
export function resolveDesignDir(root: string, designDir: string, index = cellIndexOnce(root)): string {
  const d = designDir.replace(/\\/g, "/").replace(/\/+$/, "");
  if (hasDesignFile(join(root, d))) return d;
  // A link by cell id (Qixi Q0007): the cell wherever it lives now.
  if (d && !d.includes("/")) {
    const c = findCellByRef(root, d, index());
    if (c) for (const t of [`${c.dir}/views/schematic`, `${c.dir}/hardware`]) if (hasDesignFile(join(root, t))) return t;
  }
  const cell = cellOfDesignDir(d) ?? d;
  const m = /^projects\/([^/]+)\/([^/]+)$/.exec(bareCellPath(cell));
  const now = cellAtPath(cell, index())?.dir;
  const tries = [...(now ? [`${now}/views/schematic`, `${now}/hardware`] : []), `${cell}/views/schematic`, `${cell}/hardware`];
  if (m) for (const c of [cellFolderOf(m[2]!), m[2]!]) tries.push(`projects/${folderSlug(m[1]!)}/${c}/views/schematic`);
  for (const t of tries) if (hasDesignFile(join(root, t))) return t;
  if (m) {
    // The cell by its folder name, in whichever project holds it now.
    for (const c of projectCellDirs(root, { links: true })) if (cellNameOf(c) === m[2] && hasDesignFile(join(root, c, "views/schematic"))) return `${c}/views/schematic`;
  }
  return d;
}

/** One design of the knowledge base by its folder (relative; an old path is followed, see resolveDesignDir), or undefined when there is none or it doesn't load. Cached by file stamps (D0120); don't change what it returns. */
export function loadDesignAt(root: string, designDirIn: string): Project | undefined {
  if (designDirIn.split("/").includes("..") || designDirIn.startsWith("/")) return undefined;
  const designDir = resolveDesignDir(root, designDirIn);
  if (!hasDesignFile(join(root, designDir))) return undefined;
  return cachedDesign(root, designDir).project;
}

/** Every design in the knowledge base, loaded; designs that fail to load are reported, not fatal. */
export function loadDesigns(root: string): { designs: DesignInKb[]; problems: string[] } {
  const designs: DesignInKb[] = [];
  const problems: string[] = [];
  for (const designDir of findDesigns(root)) {
    const e = cachedDesign(root, designDir);
    if (e.project) designs.push({ designDir, knowledgeDir: e.knowledgeDir, key: designKey(designDir) || e.project.name, project: e.project });
    else problems.push(`${designDir || "."}: ${e.error}`);
  }
  return { designs, problems };
}

export function zhinuPlugins(root: string): { plugins: KbPlugin[]; problems: string[] } {
  const { designs, problems } = loadDesigns(root);
  return { plugins: designs.length ? [zhinuKbPlugin(designs)] : [], problems };
}

/** openKb with Zhinü's plugin. */
export async function openZhinuKb(root: string, opts: Parameters<typeof openKb>[1] = {}): Promise<OpenedKb> {
  const { plugins, problems } = zhinuPlugins(root);
  const kb = await openKb(root, { ...opts, plugins: [...plugins, ...(opts?.plugins ?? [])] });
  if (!problems.length) return kb;
  // A new findings list, never a push: with no loadable design this is a plain open, which openKb keeps and hands back
  // to the next open (batch 37 s1), so a push would add the same problems again at every open (batch 37 fixBCD).
  const findings = [...kb.index.findings, ...problems.map((p) => ({ severity: "warn" as const, code: "invalid-json" as const, path: p.split(":")[0]!, message: `design doesn't load: ${p}` }))];
  return { ...kb, index: { ...kb.index, findings } };
}

export { isIgnored };
export * from "./units.ts";
