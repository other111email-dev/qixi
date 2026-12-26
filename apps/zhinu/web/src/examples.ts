/** The examples that come with Qixi (Q0062): what the cell search and Add a cell offer, and adding one. */
import { useEffect, useMemo, useState } from "react";
import type { SessionClient } from "@zhinu/core";
import { afterDrawing } from "./after-drawing.ts";
import { useZhinu } from "./context.tsx";
import type { ExampleRow } from "./example-rows.ts";
import { guideNext } from "./guide.tsx";
import { niulangUrl } from "./other-app.ts";

type Z = ReturnType<typeof useZhinu>;
/** Adds an example whole, or finds it there, and opens it in the window in front; what went wrong, if anything. `another`: today's, beside an older one. */
export async function addExample(z: Z, id: string, name: string, another = false): Promise<string | undefined> {
  const client = z.src.client;
  if (!client) return "Adding an example needs the Qixi server (it keeps the knowledge base)";
  try {
    const r = await client.call("examples.add", { id, ...(another ? { another } : {}) });
    if (r.item) {
      // No cell of Zhinü's: into Niulang's Workspace, as Niulang does itself, and shown there. Who has none there yet gets
      // their first list from Niulang when it opens the cell.
      const theirs = (await client.call("prefs.get", {})).workspace?.niulang;
      // Asked of the server, not setPrefs: that would show this window Niulang's list alone until the answer.
      if (theirs && !theirs.includes(r.item)) await client.call("prefs.set", { prefs: { workspace: { niulang: [...theirs, r.item] } } });
      if (!window.open(niulangUrl(r.item), "qixi-niulang")) toast(`${name} is in your knowledge base: open it in Niulang (the browser kept its window from opening)`);
      else if (r.made) toast(`Added ${name} to your knowledge base, open in Niulang`);
      return undefined;
    }
    // Its steps come up as it opens (D0540): picked from the list, also when it is there already.
    if (r.made || !another) guideNext(r.designId);
    const kept = await workspaceWith(client, r.designId);
    if (kept) z.setPrefs({ workspace: { zhinu: kept } });
    await z.src.refreshDesigns();
    window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: r.designId } }));
    toast(r.made ? `Added ${name} to your knowledge base: change it as you like` : `${name} was already in your knowledge base`);
    return undefined;
  } catch (e) {
    toast(`Couldn't add the example: ${(e as Error).message}`);
    return (e as Error).message;
  }
}

/** The person's Workspace list with a cell added; undefined: it is there. Read afresh, so what was kept meanwhile (here or in another window) isn't written over. */
export async function workspaceWith(client: Pick<SessionClient, "call">, cell: string): Promise<string[] | undefined> {
  const mine = (await client.call("prefs.get", {})).workspace?.zhinu ?? [];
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
