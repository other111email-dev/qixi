/**
 * Where a new Niulang item goes (Niulang D0115, Zhinü D0364): into a project. The one asked for (`project`, a folder
 * under projects/), else the project its parts are in when they share one (a new assembly of the ECC83 board and
 * its enclosure joins the ECC83 project), else a new project of its own named after the item.
 */
import { projectOfPath } from "@zhinu/kb";
import { cellOfId, cellsOfName, CellTaken, newItemPath } from "@zhinu/kb-host";
import { whose } from "@zhinu/server/turns";
import type { NiulangData } from "./kb.ts";

/** The project folder an item is in, from its folder (relative to the knowledge base); none before projects. */
export const projectOfItemDir = (dir: string): string | undefined => projectOfPath(dir)?.project;

/**
 * The id for a new part or assembly of this name, or a refusal when a cell of its project has the name (Qixi Q0101).
 * An id is one cell's in the whole knowledge base: the same name in another project, or another name that gives the same id
 * ("电机 V2" and "音箱 V2": v2), gets a number.
 */
export function idForName(root: string, d: NiulangData, name: string, base: string, project?: string): string {
  const { there } = cellsOfName(root, name, { project });
  if (there) throw new CellTaken(there);
  let id = base;
  for (let n = 2; d.items.has(id) || cellOfId(root, id); n++) id = `${base}-${n}`;
  return id;
}

/**
 * The folder for a new part or assembly, or a refusal that says which cell has the id, or in its project the name, already
 * (Qixi Q0101): two people who make "Bracket" in one project don't get a `bracket-2`, nor does one's first pad land in the other's part. Nothing waits between the
 * look and the folder, so of two at the same moment one is refused. `named`: a part made for a library's cell or as another
 * part's opposite hand; its id was chosen free, and its title may be another's.
 */
export function newNamedDir(root: string, d: NiulangData, id: string, opts: Parameters<typeof newItemDir>[3] & { named?: boolean } = {}): string {
  const { named, ...rest } = opts, project = projectFor(d, rest);
  // An id that was given with no project is a choice: another project of its own may have a cell of that title.
  const there = cellOfId(root, id) ?? (rest.title && !named && project ? cellsOfName(root, rest.title, { project }).there : undefined);
  if (there) throw new CellTaken(there);
  return newItemDir(root, d, id, rest);
}

/** The project a new item goes in: the one asked for, else the one its parts share. */
export function projectFor(d: NiulangData, opts: { project?: string; parts?: string[] }): string | undefined {
  if (opts.project?.trim()) return opts.project.trim();
  const of = new Set((opts.parts ?? []).map((p) => { const it = d.items.get(p); return it ? projectOfItemDir(it.dir) : undefined; }));
  return of.size === 1 ? [...of][0] : undefined;
}

/** The relative folder for a new item `id`: see the file comment. Makes the project (and its README, the project node) when it is new. */
export function newItemDir(root: string, d: NiulangData, id: string, opts: { project?: string; title?: string; parts?: string[]; by?: string } = {}): string {
  const project = projectFor(d, opts);
  const person = whose(); // an agent's call is its person's: the project is theirs (Q0074)
  return newItemPath(root, id, { ...(project ? { project } : {}), ...(opts.title ? { title: opts.title } : {}), ...(opts.by ? { by: opts.by } : {}), ...(person && person !== opts.by ? { onBehalfOf: person } : {}) });
}
