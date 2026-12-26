/** The examples that come with Qixi (Q0062): what the cell search and Add a cell offer, and adding one. */
import { useEffect, useMemo, useState } from "react";
import type { SessionClient } from "@zhinu/core";
import { afterDrawing } from "./after-drawing.ts";
import { useZhinu } from "./context.tsx";
import type { ExampleRow } from "./example-rows.ts";
import { guideNext } from "./guide.tsx";
import { openThreeD } from "./three-d-open.ts";

type Z = ReturnType<typeof useZhinu>;
/** Adds an example whole, or finds it there, and opens it in the window in front; what went wrong, if anything. `another`: today's, beside an older one. */
export async function addExample(z: Z, id: string, name: string, another = false): Promise<string | undefined> {
  const client = z.src.client;
  if (!client) return "Adding an example needs the Qixi server (it keeps the knowledge base)";
  try {
    const r = await client.call("examples.add", { id, ...(another ? { another } : {}) });
    if (r.item) {
      // Mechanical parts only: into the Workspace, and shown in 3D, as any other example; a person's first starts their list.
      const kept = await workspaceWith(client, r.item);
      if (kept) await client.call("prefs.set", { prefs: { workspace: { cells: kept } } });
      openThreeD({ cell: r.item });
      if (r.made) toast(`Added ${name} to your knowledge base`);
      return undefined;
    }
    // Its steps come up as it opens (D0540): picked from the list, also when it is there already.
    if (r.made || !another) guideNext(r.designId);
    const kept = await workspaceWith(client, r.designId);
    if (kept) z.setPrefs({ workspace: { cells: kept } });
    await z.src.refreshDesigns();
    window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: r.designId } }));
    // Where people sign in, the one that is there is everybody's (Q0092): whose it is, and that a change is for all.
    const by = r.made ? undefined : (await client.call("cells.list", {}).catch(() => [])).find((c) => c.id === r.designId)?.by;
    toast(r.made ? `Added ${name} to your knowledge base: change it as you like` : by ? `${name} was already here (${by} added it). Everybody works on this one` : `${name} was already in your knowledge base`);
    return undefined;
  } catch (e) {
    toast(`Couldn't add the example: ${(e as Error).message}`);
    return (e as Error).message;
  }
}

/** The person's Workspace list with a cell added; undefined: it is there. Read afresh, so what was kept meanwhile (here or in another window) isn't written over. */
export async function workspaceWith(client: Pick<SessionClient, "call">, cell: string): Promise<string[] | undefined> {
  const mine = (await client.call("prefs.get", {})).workspace?.cells ?? [];
  return mine.includes(cell) ? undefined : [...mine, cell];
}

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** `later`: the page opens with this, so the list waits for the open cell's drawing. */
export function useExamples(later = false): { /** undefined: not read yet. */ list: ExampleRow[] | undefined; /** Adds it whole and opens it in the window in front; what went wrong, if anything. */ add(id: string): Promise<string | undefined> } {
  const z = useZhinu();
  const client = z.src.client, offline = z.src.mode === "offline";
  const [list, setList] = useState<ExampleRow[]>();
  // Read again when the list of cells changes: an example may have been added or deleted.
  useEffect(() => {
    if (!client) return setList(offline ? [] : undefined);
    let on = true;
    const read = () => void client.call("examples.list", { app: "zhinu" }).then((r) => on && setList(r.examples), () => on && setList([]));
    const off = later && z.src.designId ? afterDrawing(read) : read();
    return () => (off?.(), void (on = false));
  }, [client, offline, z.src.designs.length]);
  return useMemo(() => ({
    list,
    add: (id: string) => addExample(z, id, list?.find((x) => x.id === id)?.title ?? id),
  }), [client, list]);
}
