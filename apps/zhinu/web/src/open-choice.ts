/**
 * A choice from the shared Open… dialog (@qixi/workbench OpenDialog, batch 31 f4, Q0017) as Zhinü's file id and
 * explorer entry: a knowledge base file is "disk:workspace:<path>" (as Files lists it), a file on This computer is
 * an opened folder's file, "folder:<dir, encoded>:<name>" (read through folder.read / folder.readBytes).
 */
import type { FileEntry, OpenChoice } from "@qixi/workbench";

export const fileIdOfChoice = (c: OpenChoice): string => (c.place === "kb" ? `disk:workspace:${c.path}` : `folder:${encodeURIComponent(c.dir)}:${c.name}`);

const langOf = (p: string): FileEntry["lang"] => (/\.json$/i.test(p) ? "json" : /\.(kicad_\w+|sexpr)$/i.test(p) ? "sexpr" : "text");

/** The chosen file as the explorer would list it, to open it the way a click in Files does. */
export function fileEntryOfChoice(c: OpenChoice): FileEntry {
  return c.place === "kb"
    ? { id: fileIdOfChoice(c), group: "kb", path: c.path, lang: langOf(c.path) }
    : { id: fileIdOfChoice(c), group: `folder:${c.dir}`, path: c.name, lang: langOf(c.name), folder: c.dir };
}
