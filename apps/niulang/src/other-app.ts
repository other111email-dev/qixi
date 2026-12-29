/**
 * Opening a cell's view in Zhinü (batch 34 w1, Qixi Q0029): Niulang's Workspace lists Zhinü's views of a cell
 * ("Symbol in Zhinü") and a click opens them there, on the same Qixi server (Zhinü at /). The cell has one
 * id in both apps (Qixi Q0084); its folder says whether the other app has it in its list (`folders`); a library cell opens Zhinü's Library view on it (`?library=<name>&cell=<folder>`). Reads only.
 */
import { kbAddress, kbOfPath, kbWindow } from "@zhinu/core";
type Call = (method: string, params: unknown) => Promise<unknown>;

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
const cellFolder = (p: string) => norm(p).replace(/\/views\/[^/]+$/, "");

/** The id of the cell with a schematic living in `folders` (absolute), from Zhinü's cells.list. */
export function zhinuIdOf(folders: readonly string[], designs: readonly { id: string; folders?: string[] }[]): string | undefined {
  const mine = new Set(folders.map(cellFolder));
  return designs.find((d) => (d.folders ?? []).some((f) => mine.has(cellFolder(f))))?.id;
}

/** The Zhinü address of a cell: a library cell's Library view, or a design. */
export function zhinuUrl(cell: { dir: string }, design: string | undefined): string | undefined {
  const lib = /^libraries\/([^/]+)\/([^/]+)/.exec(cell.dir);
  if (lib) return `${location.origin}${kbAddress("/")}?library=${encodeURIComponent(lib[1]!)}&cell=${encodeURIComponent(lib[2]!)}`;
  return design ? `${location.origin}${kbAddress("/")}?design=${encodeURIComponent(design)}` : undefined;
}

/** A cell's BOM & configs (Qixi Q0115): a window of Zhinü's page, so here when Niulang's window is on that page, else there. */
export function openBom(cell: string): void {
  if (/^\/niulang\b/.test(kbOfPath(location.pathname)?.rest ?? location.pathname)) window.open(`${location.origin}${kbAddress("/")}?bom=${encodeURIComponent(cell)}`, kbWindow("qixi-zhinu"));
  else window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "table", table: "bom", cell } }));
}

export async function openInZhinu(call: Call, cell: { dir: string; title: string; folders?: string[] }, say: (msg: string) => void): Promise<void> {
  let design: string | undefined;
  if (!cell.dir.startsWith("libraries/")) {
    try {
      design = zhinuIdOf(cell.folders ?? [], (await call("cells.list", {})) as { id: string; folders?: string[] }[]);
    } catch (e) {
      return say(`Couldn't ask Qixi for its schematic: ${(e as Error).message}`);
    }
  }
  const url = zhinuUrl(cell, design);
  if (!url) return say(`${cell.title} has no schematic, layout or symbol to open yet.`);
  window.open(url, kbWindow("qixi-zhinu"));
}
