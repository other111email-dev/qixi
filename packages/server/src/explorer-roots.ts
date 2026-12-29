/**
 * The explorer's root folders (D0139): the workspace's shared list in
 * `<workspace>/_kb/explorer.json` (a team shares it), and each person's own
 * override in `<config>/explorer.json`, keyed by workspace and person.
 * A shared root that is a folder on this machine (an absolute path) is kept in
 * `_kb/local/explorer.json` instead (Qixi Q0005: no machine paths in shared files),
 * and shown after the shared ones.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, relative, sep } from "node:path";
import { EXPLORER_ROOTS_FILE, type ExplorerRoots, type ExplorerRootsState, type FolderListing, readExplorerRoots, SERIAL } from "@zhinu/core";
import { LOCAL_EXPLORER_ROOTS_FILE, parseFrontMatter, splitMachineRoots, UNITS_DIR } from "@zhinu/kb";
import { itemDir } from "./workspace.ts";
import { listProjects, projectOfDir } from "@zhinu/kb-host";
import { unitHomes } from "@zhinu/kb-host";

/**
 * The open design's project (D0156, D0366), for the explorer's project root (kind "product" in explorer.json, the
 * name it had before D0364): its folder relative to the workspace (`projects/<project>`, holding the design's item
 * folder and the project's other items; before projects, `products/<name>`, the item folder) and the units whose
 * record is about one of its items (front matter `about: [{design: <item folder>}]`, the about-edge the index builds
 * on, or `item` inside it). Undefined when the design isn't inside the workspace's tree.
 */
export function productOf(workspace: string, designFolder: string): FolderListing["product"] {
  const item = itemDir(designFolder);
  const itemRel = relative(workspace, item).split(sep).join("/");
  if (!itemRel || itemRel.startsWith("..")) return undefined;
  const project = projectOfDir(workspace, item);
  const rel = project ? `projects/${project}` : itemRel;
  const items = project ? subfolders(join(workspace, rel)).map((i) => `${rel}/${i}`) : [itemRel];
  const units: NonNullable<FolderListing["product"]>["units"] = [];
  // Every unit, wherever its folder is (with its cell, Qixi Q0008; the old shared place before).
  for (const [serial, home] of [...unitHomes(workspace)].sort((a, b) => a[0].localeCompare(b[0]))) {
    if (!SERIAL.test(serial)) continue;
    const rec = join(workspace, home, "record.md");
    if (!existsSync(rec)) continue;
    let fm: Record<string, unknown>;
    try {
      fm = parseFrontMatter(readFileSync(rec, "utf8")).fm;
    } catch {
      continue; // a broken record is reported by `zhinu kb check`
    }
    const about = (Array.isArray(fm.about) ? fm.about : fm.about ? [fm.about] : []) as { design?: unknown }[];
    const it = typeof fm.item === "string" ? fm.item.replace(/\/$/, "") : "";
    const ofItem = (r: string) => about.some((a) => a && a.design === r) || it === r || it.startsWith(`${r}/`);
    if (!items.some(ofItem)) continue;
    units.push({ serial, ...(typeof fm.title === "string" ? { title: fm.title } : {}) });
  }
  const title = project ? listProjects(workspace).find((p) => p.folder === project)?.title ?? project : basename(item);
  return { dir: rel, name: title, units };
}

const subfolders = (d: string) => {
  try {
    return readdirSync(d, { withFileTypes: true }).filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_")).map((e) => e.name).sort();
  } catch {
    return [];
  }
};

export class ExplorerRootsStore {
  private file: string;

  constructor(configDir = process.env.ZHINU_CONFIG_DIR ?? join(homedir(), ".config", "zhinu")) {
    this.file = join(configDir, "explorer.json");
  }

  /** Somebody was removed: the folders they chose for Files go, in every knowledge base. */
  forget(who: (person: string) => boolean): void {
    const all = this.all();
    let changed = false;
    for (const ws of Object.values(all)) for (const person of Object.keys(ws)) if (who(person)) delete ws[person], (changed = true);
    if (changed) writeFileSync(this.file, `${JSON.stringify(all, null, 2)}\n`);
  }

  private all(): Record<string, Record<string, unknown>> {
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, Record<string, unknown>>;
    } catch {
      return {};
    }
  }

  /** `kb`: the workspace is a knowledge base (only then is there a shared list). */
  get(workspace: string | undefined, kb: boolean, person: string): ExplorerRootsState {
    let shared: ExplorerRoots | null = null;
    const f = workspace && kb ? join(workspace, EXPLORER_ROOTS_FILE) : undefined;
    if (f && existsSync(f)) {
      try {
        shared = readExplorerRoots(JSON.parse(readFileSync(f, "utf8")));
      } catch {
        shared = null; // a broken shared file doesn't break the explorer: the default shows
      }
    }
    // This machine's folders of the shared list (Qixi Q0005), after the shared roots.
    const lf = workspace && kb ? join(workspace, LOCAL_EXPLORER_ROOTS_FILE) : undefined;
    if (lf && existsSync(lf)) {
      try {
        const local = readExplorerRoots(JSON.parse(readFileSync(lf, "utf8")));
        const base = shared ?? { schemaVersion: local.schemaVersion, roots: [] };
        const have = new Set(base.roots.map((r) => JSON.stringify(r)));
        shared = { ...base, roots: [...base.roots, ...local.roots.filter((r) => !have.has(JSON.stringify(r)))].slice(0, 40) };
      } catch {
        /* a broken local file: the shared list as it is */
      }
    }
    let own: ExplorerRoots | null = null;
    const mine = this.all()[workspace ?? ""]?.[person];
    if (mine) {
      try {
        own = readExplorerRoots(mine);
      } catch {
        own = null;
      }
    }
    return { shared, person: own, canShare: !!f };
  }

  setPerson(workspace: string | undefined, kb: boolean, person: string, roots: ExplorerRoots | null): ExplorerRootsState {
    const all = this.all();
    const key = workspace ?? "";
    const forWs = { ...(all[key] ?? {}) };
    if (roots) forWs[person] = readExplorerRoots(roots);
    else delete forWs[person];
    all[key] = forWs;
    mkdirSync(dirname(this.file), { recursive: true });
    writeFileSync(this.file, `${JSON.stringify(all, null, 2)}\n`);
    return this.get(workspace, kb, person);
  }

  setShared(workspace: string | undefined, kb: boolean, person: string, roots: ExplorerRoots | null): ExplorerRootsState {
    if (!workspace || !kb) throw new Error("Shared explorer roots need a knowledge base");
    const f = join(workspace, EXPLORER_ROOTS_FILE), lf = join(workspace, LOCAL_EXPLORER_ROOTS_FILE);
    if (roots) {
      const { shared, local } = splitMachineRoots(readExplorerRoots(roots));
      writeFileSync(f, `${JSON.stringify(shared, null, 2)}\n`);
      if (local) {
        mkdirSync(dirname(lf), { recursive: true });
        writeFileSync(lf, `${JSON.stringify(local, null, 2)}\n`);
      } else rmSync(lf, { force: true });
    } else {
      rmSync(f, { force: true });
      rmSync(lf, { force: true });
    }
    return this.get(workspace, kb, person);
  }
}
