/** The examples that come with Qixi (Q0062): what the cell search and Add a cell offer, and adding one. */
import { useEffect, useMemo, useState } from "react";
import type { SessionClient } from "@zhinu/core";
import { LOADING_EXAMPLES } from "@qixi/workbench";
import { useZhinu } from "./context.tsx";
import { niulangUrl } from "./other-app.ts";
import type { WindowBarProps } from "./WindowBar.tsx";

export interface ExampleRow { id: string; title: string; text: string; /** The test design it is made from. */ from: string; /** Already in the knowledge base, as this cell. */ cell?: string; /** Only Niulang opens it: it has no schematic. */ kind?: "assembly" }

/** The person's Workspace list with a cell added; undefined: it is there. Read afresh, so what was kept meanwhile (here or in another window) isn't written over. */
export async function workspaceWith(client: Pick<SessionClient, "call">, cell: string): Promise<string[] | undefined> {
  const mine = (await client.call("prefs.get", {})).workspace?.zhinu ?? [];
  return mine.includes(cell) ? undefined : [...mine, cell];
}

const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

/** The examples as rows under the cell search: one that is a cell here already is listed as a cell; one only Niulang opens stays, marked. `undefined`: not read yet, and it says so. */
export function exampleRows(list: readonly ExampleRow[] | undefined, add: (id: string) => void): NonNullable<WindowBarProps["actions"]> {
  if (!list) return [LOADING_EXAMPLES];
  return list.filter((x) => x.kind === "assembly" || !x.cell).map((x) => ({ id: `__example__${x.id}`, label: x.title, title: `${x.text} ${x.cell ? "Opens it" : "Adds it to your knowledge base and opens it"}${x.kind === "assembly" ? " in Niulang" : ""}`, ...(x.kind === "assembly" ? { note: "opens in Niulang" } : {}), example: true, hides: x.from, run: () => add(x.id) }));
}

export function useExamples(): { /** undefined: not read yet. */ list: ExampleRow[] | undefined; /** Adds it whole and opens it in the window in front; what went wrong, if anything. */ add(id: string): Promise<string | undefined> } {
  const z = useZhinu();
  const client = z.src.client, offline = z.src.mode === "offline";
  const [list, setList] = useState<ExampleRow[]>();
  // Read again when the list of cells changes: an example may have been added or deleted.
  useEffect(() => {
    if (!client) return setList(offline ? [] : undefined);
    let on = true;
    void client.call("examples.list", { app: "zhinu" }).then((r) => on && setList(r.examples), () => on && setList([]));
    return () => void (on = false);
  }, [client, offline, z.src.designs.length]);
  return useMemo(() => ({
    list,
    add: async (id: string) => {
      if (!client) return "Adding an example needs the Qixi server (it keeps the knowledge base)";
      try {
        const r = await client.call("examples.add", { id });
        const name = list?.find((x) => x.id === id)?.title ?? id;
        if (r.item) {
          // No cell of Zhinü's: into Niulang's Workspace, as Niulang does itself, and shown there.
          const theirs = (await client.call("prefs.get", {})).workspace?.niulang ?? [];
          // Asked of the server, not setPrefs: that would show this window Niulang's list alone until the answer.
          if (!theirs.includes(r.item)) await client.call("prefs.set", { prefs: { workspace: { niulang: [...theirs, r.item] } } });
          if (!window.open(niulangUrl(r.item), "qixi-niulang")) toast(`${name} is in your knowledge base: open it in Niulang (the browser kept its window from opening)`);
          else if (r.made) toast(`Added ${name} to your knowledge base, open in Niulang`);
          return undefined;
        }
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
    },
  }), [client, list]);
}
