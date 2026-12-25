/** The examples that come with Qixi (Q0062): what the cell search and Add a cell offer, and adding one. */
import { useEffect, useMemo, useState } from "react";
import { useZhinu } from "./context.tsx";

export interface ExampleRow { id: string; title: string; text: string; /** The test design it is made from. */ from: string; /** Already in the knowledge base, as this cell. */ cell?: string }

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export function useExamples(): { list: ExampleRow[]; /** Adds it whole and opens it in the window in front; what went wrong, if anything. */ add(id: string): Promise<string | undefined> } {
  const z = useZhinu();
  const client = z.src.client;
  const [list, setList] = useState<ExampleRow[]>([]);
  // Read again when the list of cells changes: an example may have been added or deleted.
  useEffect(() => {
    if (!client) return setList([]);
    let on = true;
    void client.call("examples.list", {}).then((r) => on && setList(r.examples), () => on && setList([]));
    return () => void (on = false);
  }, [client, z.src.designs.length]);
  const mine = z.prefs.workspace?.zhinu;
  return useMemo(() => ({
    list,
    add: async (id: string) => {
      if (!client) return "Adding an example needs the Qixi server (it keeps the knowledge base)";
      try {
        const r = await client.call("examples.add", { id });
        if (!(mine ?? []).includes(r.designId)) z.setPrefs({ workspace: { zhinu: [...(mine ?? []), r.designId] } });
        await z.src.refreshDesigns();
        window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: r.designId } }));
        const title = list.find((x) => x.id === id)?.title ?? id;
        toast(r.made ? `Added ${title} to your knowledge base: change it as you like` : `${title} was already in your knowledge base`);
        return undefined;
      } catch (e) {
        toast(`Couldn't add the example: ${(e as Error).message}`);
        return (e as Error).message;
      }
    },
  }), [client, list, mine]);
}
