/**
 * A Zhinü design folder's sibling views (Qixi Q0008, kbSchemaVersion 6). The design folder is the cell's schematic
 * view (`<cell>/views/schematic`); its layout database, attached board files and exports live in other views or in
 * `derived/`, by the migration's table (`legacyCellTarget` in @zhinu/kb). Before v6 (a design folder `hardware/`, or
 * a plain folder outside a knowledge base) everything stays inside the design folder, as it was.
 */
import { readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** Whether a design folder is a cell's schematic view (v6). */
export const isSchematicView = (dir: string) => basename(dir) === "schematic" && basename(dirname(dir)) === "views";

/** The symbol view's file (D0507): `<cell>/views/symbol/symbol.json`, as a library cell keeps it; before v6 `<design>/symbol/symbol.json`. */
export const symbolFileOf = (designDir: string) => (isSchematicView(designDir) ? join(dirname(designDir), "symbol", "symbol.json") : join(designDir, "symbol", "symbol.json"));

/** The layout view (the layout editor's `layout.json`, waivers, proposals): `<cell>/views/layout`; before v6 `<design>/layout`. */
export const layoutDirOf = (designDir: string) => (isSchematicView(designDir) ? join(dirname(designDir), "layout") : join(designDir, "layout"));

/** Board files attached to the cell (a .kicad_pcb, a GDS; D0071): `<cell>/views/layout/board`; before v6 `<design>/board`. */
export const boardDirOf = (designDir: string) => (isSchematicView(designDir) ? join(dirname(designDir), "layout", "board") : join(designDir, "board"));

/**
 * Where exports go (rebuildable, so `derived/`): `<cell>/views/schematic/derived/exports/<sub>`, and the layout's own
 * (`layout`, fab outputs) under the layout view's `derived/exports/`; before v6 `<design>/exports/<sub>`.
 */
export function exportsDirOf(designDir: string, sub?: string): string {
  if (!isSchematicView(designDir)) return sub ? join(designDir, "exports", sub) : join(designDir, "exports");
  if (sub === "layout") return join(dirname(designDir), "layout", "derived", "exports", "layout");
  return sub ? join(designDir, "derived", "exports", sub) : join(designDir, "derived", "exports");
}

/** The design's derived folder (the circuit netlist, fault decks): `views/schematic/derived`; before v6 the design folder. */
export const derivedDirOf = (designDir: string) => (isSchematicView(designDir) ? join(designDir, "derived") : designDir);

/**
 * What a whole-board step puts in the trash (D0327): with `board` the layout and the attached board files, else only
 * the layout's own files. Before v6 the two folders. In v6 the board sits inside the layout view, so with `board` the
 * view folder once (trashing the view and then its board/ would move the board twice); without, the view's files but
 * `board/`, `derived/` (rebuilt), `imported/` and its README.
 */
export function boardTrashPaths(designDir: string, board: boolean): string[] {
  if (!isSchematicView(designDir)) return board ? [layoutDirOf(designDir), boardDirOf(designDir)] : [layoutDirOf(designDir)];
  const lay = layoutDirOf(designDir);
  if (board) return [lay];
  let names: string[] = [];
  try {
    names = readdirSync(lay);
  } catch {
    /* no layout view */
  }
  const keep = new Set(["board", "derived", "imported", "README.md"]);
  return names.filter((n) => !keep.has(n)).map((n) => join(lay, n));
}
