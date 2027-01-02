/**
 * The views a cell can have: one list, in the order they are shown (Qixi Q0598). Each is a folder under the cell's
 * `views/`; what a window calls it, its icon and the app that opens it are said here and nowhere else. Whoever lists a
 * cell's views starts from the folders the cell has and asks this list what they are called, never the other way round.
 *
 * With an `icon` it has a row in the Workspace's tree (Q0029); the others have windows elsewhere. `as`: a folder that is
 * part of another view (a breadboard is the cell's assembly, Q0072). `both`: opens in whichever app the person is in.
 */
export const VIEW_KINDS = [
  { folder: "schematic", word: "Schematic", icon: "📄", app: "zhinu" },
  { folder: "code", word: "Code", icon: "📜", app: "zhinu" },
  { folder: "symbol", word: "Symbol", icon: "🔣", app: "zhinu" },
  { folder: "layout", word: "Layout", icon: "🖼️", app: "zhinu" },
  { folder: "config", word: "BOM & configs", icon: "🧩", app: "zhinu" },
  { folder: "models", word: "Models", icon: "📈", app: "zhinu" },
  { folder: "datasheet", word: "Datasheet", icon: "📑", app: "zhinu" },
  { folder: "3d", word: "3D", icon: "🧊", app: "niulang" },
  { folder: "assembly", word: "Assembly", icon: "⚙️", app: "niulang" },
  { folder: "drawing", word: "Drawing", icon: "📐", app: "niulang" },
  { folder: "whiteboard", word: "Whiteboard", icon: "🖍", app: "both" },
  { folder: "breadboard", word: "Assembly", as: "assembly" },
  { folder: "simulation", word: "Simulation" },
  { folder: "firmware", word: "Firmware" },
  { folder: "software", word: "Software" },
] as const;

export type ViewKind = (typeof VIEW_KINDS)[number];
/** A view's folder name. Another name is allowed in a cell, shown as it is, and reported by `kb check`. */
export type ViewName = ViewKind["folder"];
/** The views with a row in the Workspace's tree. */
export type TreeViewKind = Extract<ViewKind, { icon: string }>;

/** The folder names, in order. */
export const VIEW_NAMES: readonly ViewName[] = VIEW_KINDS.map((k) => k.folder);
/** `views/spice/` was the simulation view before kbSchemaVersion 8: known, not unknown. */
const OLD_NAMES = ["spice"];
export const isViewName = (folder: string): boolean => (VIEW_NAMES as readonly string[]).includes(folder) || OLD_NAMES.includes(folder);

/** What a view is called; a folder that isn't in the list, by its own name. */
export const viewWord = (folder: string): string => VIEW_KINDS.find((k) => k.folder === folder)?.word ?? folder;

/** A cell's view folders as they are listed: in the list's order, each once, then those it doesn't know by name. */
export function listedViewFolders(folders: readonly string[]): string[] {
  const have = new Set(folders.map((f) => { const k = VIEW_KINDS.find((x) => x.folder === f); return k && "as" in k ? k.as : f; }));
  return [...VIEW_NAMES.filter((n) => have.has(n)), ...[...have].filter((f) => !(VIEW_NAMES as readonly string[]).includes(f)).sort()];
}
