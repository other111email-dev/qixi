/**
 * What the Item dropdown lists (batch 16 item 12, Niulang D0106): pure, so it is unit-tested without a browser.
 * `thisProject` is the one place that says what "This project" is (the open item's project, Niulang D0116).
 */
import { groupRows, pickerSections, type PickerItem, recentRows } from "@qixi/workbench/picker";
import type { Methods } from "@niulang/core";

type ItemRow = Methods["items.list"]["result"][number];

/**
 * The items related to `id` through assembly `children` (Niulang D0077): an assembly and its parts are joined, both
 * ways, and so on through shared parts; `id` is in it. In the knowledge base's order. No `id`, or one that isn't
 * there: every item.
 */
export function relatedItems(items: ItemRow[], id: string | undefined): ItemRow[] {
  if (!id || !items.some((i) => i.id === id)) return items;
  const next = new Map<string, Set<string>>();
  const join = (a: string, b: string) => { (next.get(a) ?? next.set(a, new Set()).get(a)!).add(b); };
  for (const i of items) for (const c of i.children ?? []) { join(i.id, c); join(c, i.id); }
  const seen = new Set([id]);
  const todo = [id];
  while (todo.length) for (const n of next.get(todo.pop()!) ?? []) if (!seen.has(n)) { seen.add(n); todo.push(n); }
  return items.filter((i) => seen.has(i.id));
}

/** Kinds, in the order All lists them. */
export const PICK_GROUPS: [string, string][] = [["assembly", "Assemblies"], ["mechanical", "Parts and enclosures"], ["board", "Boards (Zhinü)"], ["system", "Systems"], ["cable", "Cables"], ["software", "Software"]];

const KIND_WORD: Record<string, string> = { assembly: "assembly", mechanical: "part", board: "board", system: "system", cable: "cable", software: "software" };

/**
 * The open item's project: the one place that says what "This project" is. Since projects (Zhinü D0364, Niulang
 * D0116): the items in the open item's project folder. An item with no project (a knowledge base not migrated yet)
 * falls back to the stand-in of Niulang D0077: the items joined to it through assembly `children`, both ways.
 * Nothing open: no project.
 */
export function thisProject(items: ItemRow[], open: string | undefined): ItemRow[] {
  const it = open ? items.find((i) => i.id === open) : undefined;
  if (!it) return [];
  return it.project ? items.filter((i) => i.project?.folder === it.project!.folder) : relatedItems(items, open);
}

/** The open item's project's title, for This project's note. */
export const projectTitle = (items: ItemRow[], open: string | undefined) => items.find((i) => i.id === open)?.project?.title;

/** Kinds in a project's rows: its board first (what the project is about), then assemblies, then parts and the rest. */
const KIND_RANK: Record<string, number> = { board: 0, assembly: 1, mechanical: 2 };

/** All grouped by project (Niulang D0116): projects in `projects` order, items with none last; in a project by kind, then title. */
function byProjectRows(items: ItemRow[], projects: (readonly [string, string])[], row: (i: ItemRow) => PickerItem): PickerItem[] {
  const order = (a: ItemRow, b: ItemRow) => (KIND_RANK[a.cellKind] ?? 3) - (KIND_RANK[b.cellKind] ?? 3) || a.title.localeCompare(b.title);
  return [
    ...projects.flatMap(([folder, title]) => items.filter((i) => i.project?.folder === folder).sort(order).map((i) => ({ ...row(i), group: title }))),
    ...items.filter((i) => !i.project).sort(order).map((i) => ({ ...row(i), group: "No project" })),
  ];
}

/** Events the dropdown's actions send to the forms that do the work (Items panel). */
export const NEW_PART_EVENT = "niulang-new-part";
/** For "New assembly…": scissors-drive's AssemblyForm (batch 16 item 1) opens its form on this. */
export const NEW_ASSEMBLY_EVENT = "niulang-new-assembly";

/** The dropdown's sections for `items` with `open` open (pure, for the unit tests). */
export function itemSections(items: ItemRow[], open: string | undefined, recent: { id: string; at: string }[], now = Date.now()) {
  const row = (i: ItemRow): PickerItem => ({ id: i.id, label: i.title, hint: KIND_WORD[i.cellKind] ?? i.cellKind });
  // All: by project (Niulang D0116), projects by title, items without one last; by kind before projects.
  const byProject = items.some((i) => i.project);
  const projects = [...new Map(items.flatMap((i) => (i.project ? [[i.project.folder, i.project.title] as const] : []))).entries()].sort((a, b) => a[1].localeCompare(b[1]));
  const all = byProject ? byProjectRows(items, projects, row) : groupRows(items, (i) => i.cellKind, row, PICK_GROUPS);
  const project = thisProject(items, open);
  const title = projectTitle(items, open);
  return pickerSections({
    project: project.length > 1 ? groupRows(project, (i) => i.cellKind, row, PICK_GROUPS).map(({ group: _g, ...r }) => r) : project.map(row),
    ...(title ? { projectNote: title } : project.length > 1 ? { projectNote: "linked by assemblies" } : {}),
    recent: recentRows(recent, all, now, open),
    all,
    allNote: `${items.length} cell${items.length === 1 ? "" : "s"}${byProject ? ` in ${projects.length} project${projects.length === 1 ? "" : "s"}` : ""}`,
  });
}

