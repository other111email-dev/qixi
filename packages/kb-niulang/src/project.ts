/**
 * Where a new Niulang item goes (Niulang D0115, Zhinü D0364): into a project. The one asked for (`project`, a folder
 * under projects/), else the project its parts are in when they share one (a new assembly of the ECC83 board and
 * its enclosure joins the ECC83 project), else a new project of its own named after the item.
 */
import { projectOfPath } from "@zhinu/kb";
import { cellOfName, CellTaken, newItemPath } from "@zhinu/kb-host";
import { whose } from "@zhinu/server/turns";
import type { NiulangData } from "./kb.ts";

/** The project folder an item is in, from its folder (relative to the knowledge base); none before projects. */
export const projectOfItemDir = (dir: string): string | undefined => projectOfPath(dir)?.project;

/**
 * The folder for a new part or assembly, or a refusal that says which cell has the name already (Qixi Q0101): two people
 * who make "Bracket" don't get a `bracket-2`, nor does one's first pad land in the other's part. Nothing waits between the
 * look and the folder, so of two at the same moment one is refused. `named`: a part made for a library's cell or as another
 * part's opposite hand; its id was chosen free, and its title may be another's.
 */
export function newNamedDir(root: string, d: NiulangData, id: string, opts: Parameters<typeof newItemDir>[3] & { named?: boolean } = {}): string {
  const { named, ...rest } = opts, there = cellOfName(root, id) ?? (rest.title && !named ? cellOfName(root, rest.title) : undefined);
  if (there) throw new CellTaken(there);
  return newItemDir(root, d, id, rest);
}

/** The relative folder for a new item `id`: see the file comment. Makes the project (and its README, the project node) when it is new. */
export function newItemDir(root: string, d: NiulangData, id: string, opts: { project?: string; title?: string; parts?: string[]; by?: string } = {}): string {
  let project = opts.project?.trim() || undefined;
  if (!project && opts.parts?.length) {
    const of = new Set(opts.parts.map((p) => { const it = d.items.get(p); return it ? projectOfItemDir(it.dir) : undefined; }));
    if (of.size === 1) project = [...of][0];
  }
  const person = whose(); // an agent's call is its person's: the project is theirs (Q0074)
  return newItemPath(root, id, { ...(project ? { project } : {}), ...(opts.title ? { title: opts.title } : {}), ...(opts.by ? { by: opts.by } : {}), ...(person && person !== opts.by ? { onBehalfOf: person } : {}) });
}
