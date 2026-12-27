/** The cell that was there already (Qixi Q0101): opened as a click in the Workspace does, and in the person's list. */
import type { CellThere } from "@zhinu/core";
import type { useZhinu } from "./context.tsx";
import { workspaceWith } from "./examples.ts";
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
