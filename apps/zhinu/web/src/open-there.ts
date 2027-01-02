/** The cell that was there already (Qixi Q0101): opened as a click in the Workspace does, and in the person's list. */
import type { CellThere } from "@zhinu/core";
import type { useZhinu } from "./context.tsx";
import { workspaceWith } from "./examples.ts";
import { openLibrary } from "./library-open.ts";
import { openThreeD } from "./three-d-open.ts";

/** Which cell an error says is there; undefined: it is about something else. */
export const thereIn = (e: unknown): CellThere | undefined => (e as { there?: CellThere } | undefined)?.there;
/** A library's part without a schematic has no window of its own to open. */
export const canOpen = (t: CellThere | undefined): t is CellThere => !!t && (t.schematic || !t.library);

export async function openThere(z: ReturnType<typeof useZhinu>, t: CellThere): Promise<void> {
  const kept = z.src.client && (await workspaceWith(z.src.client, t.cell).catch(() => undefined));
  if (kept) z.setPrefs({ workspace: { cells: kept } });
  await z.src.refreshDesigns();
  if (t.schematic) window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: t.cell } }));
  else openThreeD({ cell: t.cell });
}

/** A cell by its folder (a click on its name in Files): its schematic, a library's part in the Library view, else its 3D. */
export async function openCellAt(z: ReturnType<typeof useZhinu>, dir: string): Promise<void> {
  const say = (text: string) => void window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));
  const c = (await z.src.client?.call("kb.cells", {}).catch(() => undefined))?.cells.find((x) => x.dir === dir);
  if (!c) return say(`${dir} has no README.md that says it is a cell, so it can't be opened. Its arrow shows its files.`);
  if (z.src.designs.some((d) => d.id === c.id)) return void window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: c.id } }));
  const library = /^libraries\/([^/]+)\//.exec(c.dir)?.[1];
  if (library) return openLibrary({ library, cell: c.name ?? c.title });
  openThreeD({ cell: c.id });
}
