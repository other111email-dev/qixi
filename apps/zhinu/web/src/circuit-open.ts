/**
 * A part's example circuit or block diagram (Qixi Q0596): opened in an ordinary schematic window, view only, and copied
 * into the project the person is in. Apart from the windows that use it, so that neither is on the first screen for it.
 */
import type { DesignInfo, Prefs, SessionClient } from "@zhinu/core";
import { t } from "@zhinu/core/words";

/** What the schematic window of a circuit that belongs to a part is opened with. */
export const openCircuit = (cell: string, copy: boolean) => window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail: { cell, viewOnly: true, ...(copy ? { example: cell } : {}) } }));

const say = (text: string): void => void window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** The project the person works in: that of the page's cell, else of the cell they opened last that is in one (a part's circuit isn't). */
export function projectOf(designs: readonly Pick<DesignInfo, "id" | "project">[], now: string | undefined, recent: readonly { id: string }[] = []): { folder: string; title: string } | undefined {
  for (const id of [now, ...recent.map((r) => r.id)]) {
    const p = designs.find((d) => d.id === id)?.project;
    if (p) return p;
  }
  return undefined;
}

export async function copyCircuit(z: { src: { client?: SessionClient | undefined; designId?: string | undefined; designs: readonly DesignInfo[] }; prefs: Pick<Prefs, "recent"> }, cell: string): Promise<void> {
  const { src } = z;
  if (!src.client) return say(t("Not connected"));
  const project = projectOf(src.designs, src.designId, z.prefs.recent?.zhinu);
  try {
    const { designId } = await src.client.call("cell.copy", { cell, ...(project ? { project: project.folder } : {}) });
    window.dispatchEvent(new CustomEvent("zhinu-open-cell", { detail: designId })); // as openCellWindow, whose module needs a page to load
    say(project ? t("Copied into the project {0}", project.title) : t("Copied into a new project"));
  } catch (e) {
    say((e as Error).message);
  }
}
