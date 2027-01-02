/**
 * Library cells in Zhinü's Workspace (batch 34 w1, Qixi Q0029). Ben, 2026-12-12: "can library cells even be open in
 * workspace side tab right now? should they be able to?" Agreed: a part being modelled or fixed is worked on like any
 * cell. Find a cell… lists the knowledge base's own libraries' cells (not the built-in or KiCad's installed ones), and a
 * pick keeps the cell's id in the person's Workspace (prefs, in the config folder): nothing is written in the
 * library. Its rows are its views (`cell.views`, names only); Zhinü's open the Library view on it, Niulang's open there.
 */
import { bareCellPath, cellFolder, cellFolderOf, type KbCellInfo, type SessionClient } from "@zhinu/core";
import { useEffect, useState } from "react";
import { openLibrary } from "./library-open.ts";

/** `lib:<library>/<name>`: how a library cell is asked for before its id is known; the session answers with the id (Qixi Q0084). */
export const LIB_PREFIX = "lib:";
export interface LibCellRef { library: string; name: string }
export const libCellId = (c: LibCellRef) => `${LIB_PREFIX}${c.library}/${c.name}`;
export function parseLibCellId(id: string): LibCellRef | undefined {
  if (!id.startsWith(LIB_PREFIX)) return undefined;
  const rest = id.slice(LIB_PREFIX.length);
  const at = rest.indexOf("/");
  return at > 0 && at < rest.length - 1 ? { library: rest.slice(0, at), name: rest.slice(at + 1) } : undefined;
}
/** Its folder in the knowledge base (`libraries/<library>/<folder>.cell`; in a library not renamed yet, without the ending). */
export const libCellDir = (c: LibCellRef) => `libraries/${c.library}/${cellFolderOf(cellFolder(c.name))}`;

export interface LibCellEntry extends LibCellRef { id: string; description: string }

const readKbCells = (client: SessionClient): Promise<KbCellInfo[]> => client.call("kb.cells", {}).then((r) => r.cells);
const kbCells = (client: SessionClient): Promise<KbCellInfo[]> => readKbCells(client).catch(() => []);
/** Every cell of the knowledge base (`kb.cells`), read again when one is made, moved or removed (`rev`): the Workspace lists cells Zhinü has no schematic of too (Qixi Q0084). Undefined until it was read: an empty knowledge base is something else. */
export function useKbCells(client: SessionClient | undefined, rev: number): KbCellInfo[] | undefined {
  const [cells, setCells] = useState<KbCellInfo[]>();
  useEffect(() => {
    if (!client) return setCells(undefined);
    let live = true;
    void readKbCells(client).then((l) => live && setCells(l), () => undefined);
    return () => void (live = false);
  }, [client, rev]);
  return cells;
}

/** The knowledge base's own libraries' cells (read once per session client; a library that won't read is skipped). */
export function useLibraryCells(client: SessionClient | undefined, active = true): LibCellEntry[] {
  const [cells, setCells] = useState<LibCellEntry[]>([]);
  useEffect(() => {
    if (!client || !active) return;
    let live = true;
    void (async () => {
      try {
        const { libraries } = await client.call("libraries.list", {});
        const own = libraries.filter((l) => !l.builtin && !l.error && l.location.startsWith("libraries/"));
        const all: LibCellEntry[] = [];
        const ids = new Map((await kbCells(client)).map((c) => [bareCellPath(c.dir), c.id]));
        for (const l of own) {
          try {
            const r = await client.call("libraries.cells", { library: l.name });
            for (const c of r.cells) {
              const ref = { library: l.name, name: c.name };
              all.push({ ...ref, id: ids.get(bareCellPath(libCellDir(ref))) ?? libCellId(ref), description: c.description });
            }
          } catch {
            // a library that won't read: Library view says why
          }
        }
        if (live) setCells(all);
      } catch {
        // no libraries method (offline): none
      }
    })();
    return () => void (live = false);
  }, [client, active]);
  return cells;
}

/**
 * The page was opened as `/?library=<name>&cell=<folder>` (Niulang's "Symbol in Zhinü" on a library cell, Q0029): once
 * the session answers, the Library view opens on that cell (its name found from its folder). Once per page load.
 */
let urlDone = false;
export function useLibraryFromUrl(client: SessionClient | undefined) {
  useEffect(() => {
    if (urlDone || !client) return;
    const q = new URLSearchParams(location.search);
    const library = q.get("library"), folder = q.get("cell");
    if (!library || !folder) return;
    urlDone = true;
    void client.call("libraries.cells", { library }).then(
      (r) => openLibrary({ library, cell: r.cells.find((c) => cellFolder(c.name) === folder || c.name === folder)?.name ?? folder }),
      () => openLibrary({ library }),
    );
  }, [client]);
}
