/**
 * Projects (Zhinü D0364, Niulang D0115): the level that groups what someone works on at a time, like a project
 * PCB in Altium. A knowledge base keeps each item (a Zhinü design, a board, a part, an enclosure, an assembly) as a
 * folder directly under its project:
 *
 *   projects/<project>/_project.json     the project node (kind "project"): its title and main item
 *   projects/<project>/<item>/           one item: hardware/ (a Zhinü design), cell.json (a Niulang cell; item.json before D0467),
 *                                        knowledge/, mechanical/, released/, … as before (D0108)
 *
 * Until kbSchemaVersion 2 the items sat in `products/<item>/` with no level above them. This file is the portable
 * half (D0019): the names, how items are grouped into projects when a knowledge base is migrated, and the
 * path rewrite for files that name an item's old folder. The host moves the files (packages/server/src/projects.ts).
 */

/** The folder that holds the projects. */
export const PROJECTS_DIR = "projects";
/** Where items were before projects (kbSchemaVersion 1). */
export const LEGACY_ITEMS_DIR = "products";
/** The project node's file, in the project folder ("project.json" is a Zhinü design's file, so not that). */
export const PROJECT_FILE = "_project.json";

export interface ProjectNode {
  /** `project-<folder>`: never the same as an item's id (an item and its project often share a name). */
  id: string;
  kind: "project";
  schemaVersion: 1;
  title: string;
  /** The item the project is about, by folder name: its board, or its top assembly. */
  main?: string;
  provenance?: { by: string; /** The person an agent made it for. */ onBehalfOf?: string; date: string; origin: string; verification: string; note?: string };
}

/** The project node's id for a project folder. */
export const projectId = (folder: string) => `project-${folder}`;

/** A file- and id-safe name: "ECC83 preamp" → "ecc83-preamp". */
export const projectSlug = (name: string) =>
  name.normalize("NFKD").replace(/[^\w\s-]/g, "").trim().toLowerCase().replace(/[\s_]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 60) || "project";

/** `projects/<p>/<item>/…` → its project and item folder; anything else: undefined. */
export function projectOfPath(rel: string): { project: string; item?: string } | undefined {
  const parts = rel.replace(/\\/g, "/").split("/");
  if (parts[0] !== PROJECTS_DIR || !parts[1]) return undefined;
  const item = parts[2] && parts[2] !== PROJECT_FILE && !parts[2].startsWith(".") ? parts[2] : undefined;
  return { project: parts[1], ...(item ? { item } : {}) };
}

/** An item folder found in `products/` when migrating: its folder name, and what its item.json says (if it has one). */
export interface LegacyItem {
  folder: string;
  id?: string;
  title?: string;
  cellKind?: string;
  /** Item ids (item.json `children`). */
  children?: string[];
  /** Has `hardware/` (a Zhinü design). */
  design?: boolean;
}

export interface PlannedProject {
  folder: string;
  title: string;
  main: string;
  /** Item folders, sorted. */
  items: string[];
}

/**
 * How `products/` becomes projects (D0364): an assembly and everything in its `children`, transitively and through
 * shared parts, become one project; every other item is a project of its own. The project is named after its main
 * item: the group's one board if it has exactly one (its title without a trailing " board", its folder name for
 * the folder), else its top assembly (one that is nobody's child), else the first item. Folder names never repeat.
 * Deterministic: the same items always give the same plan.
 */
export function planProjects(items: readonly LegacyItem[], taken: Iterable<string> = []): PlannedProject[] {
  const byFolder = new Map(items.map((i) => [i.folder, i]));
  const folderOfId = new Map<string, string>();
  for (const i of items) folderOfId.set(i.id ?? i.folder, i.folder);
  const parent = new Map(items.map((i) => [i.folder, i.folder]));
  const find = (f: string): string => {
    let r = f;
    while (parent.get(r) !== r) r = parent.get(r)!;
    parent.set(f, r);
    return r;
  };
  const union = (a: string, b: string) => {
    const [x, y] = [find(a), find(b)].sort();
    if (x !== y) parent.set(y!, x!);
  };
  const isChild = new Set<string>();
  for (const i of items)
    for (const c of i.children ?? []) {
      const f = folderOfId.get(c);
      if (!f) continue;
      isChild.add(f);
      union(i.folder, f);
    }
  const groups = new Map<string, string[]>();
  for (const i of items) (groups.get(find(i.folder)) ?? groups.set(find(i.folder), []).get(find(i.folder))!).push(i.folder);
  const used = new Set(taken);
  const out: PlannedProject[] = [];
  const ordered = [...groups.values()].map((g) => g.sort()).sort((a, b) => a[0]!.localeCompare(b[0]!));
  for (const members of ordered) {
    const its = members.map((f) => byFolder.get(f)!);
    const boards = its.filter((i) => i.cellKind === "board");
    const tops = its.filter((i) => i.cellKind === "assembly" && !isChild.has(i.folder));
    const main = boards.length === 1 ? boards[0]! : tops[0] ?? its[0]!;
    const title = members.length > 1 && main.cellKind === "board" ? (main.title ?? main.folder).replace(/\s+board$/i, "") : main.title ?? main.folder;
    let folder = main.folder;
    for (let n = 2; used.has(folder); n++) folder = `${main.folder} (${n})`;
    used.add(folder);
    out.push({ folder, title, main: main.folder, items: members });
  }
  return out;
}

/** The project node for a planned (or new) project. */
export function projectNode(folder: string, title: string, main: string | undefined, by: string, date: string, note: string, onBehalfOf?: string): ProjectNode {
  return { id: projectId(folder), kind: "project", schemaVersion: 1, title, ...(main ? { main } : {}), provenance: { by, ...(onBehalfOf ? { onBehalfOf } : {}), date, origin: "tool", verification: "unverified", note } };
}

const NAME_CHAR = /[\w.\-]/;

/**
 * Rewrite every mention of an item's old folder (`products/<item>`, as a whole path segment) to its new one
 * (`projects/<project>/<item>`). Longest names first, so "products/test LED" isn't taken for "products/test".
 * Returns the same string when nothing matched.
 */
export function rewriteItemPaths(text: string, moves: ReadonlyMap<string, string>): string {
  if (!text.includes(`${LEGACY_ITEMS_DIR}/`)) return text;
  const names = [...moves.keys()].sort((a, b) => b.length - a.length || a.localeCompare(b));
  let out = text;
  for (const name of names) {
    const from = `${LEGACY_ITEMS_DIR}/${name}`;
    const to = `${PROJECTS_DIR}/${moves.get(name)}/${name}`;
    let i = out.indexOf(from);
    if (i < 0) continue;
    let res = "";
    let last = 0;
    while (i >= 0) {
      const before = i > 0 ? out[i - 1]! : "";
      const after = out[i + from.length] ?? "";
      // A whole segment: not "byproducts/x", not "products/xy".
      if ((!before || !NAME_CHAR.test(before)) && (!after || !NAME_CHAR.test(after))) {
        res += out.slice(last, i) + to;
        last = i + from.length;
      }
      i = out.indexOf(from, i + from.length);
    }
    out = res + out.slice(last);
  }
  return out;
}

/** The ownership rules' homes, from `products/…` globs to `projects/…` (an item folder is one level deeper). */
export function rewriteOwnershipHomes(text: string): string {
  return text
    .replace(/(["'\s[,])products\/\*\*\//g, "$1projects/**/")
    .replace(/(["'\s[,])products\/\*\//g, "$1projects/*/*/")
    .replace(/(["'\s[,])products\/\*\*(["'\s\],])/g, "$1projects/**$2");
}

/** The ownership rule for project nodes, added to a knowledge base's rules when it is migrated. */
export const PROJECT_OWNERSHIP_RULE = `  - kinds: [project]
    home: ["projects/*/_project.json"]
    owner: whoever owns the project
`;

/** The projects folder's README (new knowledge bases and migrated ones). */
export const PROJECTS_README = `# Projects

One folder per project: what you work on together, like a project PCB in Altium (D0364). Each project folder has
\`_project.json\` (its title and main item) and one folder per item in it: a Zhinü design (\`hardware/\` and
\`knowledge/\`), a board, a part, an enclosure or an assembly (\`cell.json\`, \`mechanical/\`), and may have
\`firmware/\`, \`software/\` and \`released/\` (D0108).
`;
