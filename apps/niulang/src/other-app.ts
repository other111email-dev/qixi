/**
 * Opening a cell's view in Zhinü (batch 34 w1, Qixi Q0029): Niulang's Workspace lists Zhinü's views of a cell
 * ("Symbol in Zhinü") and a click opens them there, on the same Qixi server (Zhinü at /). The ids differ (Niulang's is
 * the cell's README id, Zhinü's a design id), so a project cell is matched by its folder (`folders` in both apps'
 * lists); a library cell opens Zhinü's Library view on it (`?library=<name>&cell=<folder>`). Reads only.
 */
type Call = (method: string, params: unknown) => Promise<unknown>;

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const cellFolder = (p: string) => norm(p).replace(/\/views\/[^/]+$/, "");

/** Zhinü's design id for a cell living in `folders` (absolute), from Zhinü's cells.list. */
export function zhinuIdOf(folders: readonly string[], designs: readonly { id: string; folders?: string[] }[]): string | undefined {
  const mine = new Set(folders.map(cellFolder));
  return designs.find((d) => (d.folders ?? []).some((f) => mine.has(cellFolder(f))))?.id;
}

/** The other way: Niulang's id of the cell living in `folders`, from its items.list. */
export function niulangIdIn(items: readonly { id: string; folders?: string[] }[], folders: readonly string[]): string | undefined {
  return zhinuIdOf(folders, items);
}

/** The Zhinü address of a cell: a library cell's Library view, or a design. */
export function zhinuUrl(cell: { dir: string }, design: string | undefined): string | undefined {
  const lib = /^libraries\/([^/]+)\/([^/]+)/.exec(cell.dir);
  if (lib) return `${location.origin}/?library=${encodeURIComponent(lib[1]!)}&cell=${encodeURIComponent(lib[2]!)}`;
  return design ? `${location.origin}/?design=${encodeURIComponent(design)}` : undefined;
}

export async function openInZhinu(call: Call, cell: { dir: string; title: string; folders?: string[] }, say: (msg: string) => void): Promise<void> {
  let design: string | undefined;
  if (!cell.dir.startsWith("libraries/")) {
    try {
      design = zhinuIdOf(cell.folders ?? [], (await call("cells.list", {})) as { id: string; folders?: string[] }[]);
    } catch (e) {
      return say(`Couldn't ask Zhinü: ${(e as Error).message}`);
    }
  }
  const url = zhinuUrl(cell, design);
  if (!url) return say(`${cell.title} has nothing Zhinü opens yet.`);
  window.open(url, "qixi-zhinu");
}
