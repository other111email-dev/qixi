/**
 * The examples that come with Qixi (Q0062), offered in Niulang as in Zhinü: under Find a cell… and in Add a cell. An
 * example is a schematic with a program, so Niulang opens its breadboard (Niulang 0257). It stays offered once added: a
 * pick then opens the one that is there. An assembly that moves (Niulang 0258) opens in 3D.
 */
import { useCallback, useContext, useEffect, useRef, useState } from "react";
import { type FinderAction, LOADING_EXAMPLES } from "@qixi/workbench";
import type { NiulangClient } from "./session.ts";
import { NiulangSettingsCtx } from "./settings.tsx";
import { useNiulang } from "./state.tsx";
import { niulangIdIn } from "./other-app.ts";
import { showPanel } from "./panels.tsx";
import { VIEW_IDS } from "./windows.ts";

export interface ExampleRow { id: string; title: string; text: string; cell?: string; cells?: string[]; kind?: "assembly" }

/** Copies an example into the knowledge base (or finds it there), puts it in the person's Workspace in Zhinü. `cell`: Zhinü's id, `item`: Niulang's. */
export async function addExample(client: Pick<NiulangClient, "call">, id: string, another = false): Promise<{ cell: string; item?: string; made: boolean }> {
  const r = await client.call("examples.add", { id, ...(another ? { another } : {}) });
  if (r.item) return { cell: "", item: r.item, made: r.made };
  // Read afresh: a list kept in Zhinü meanwhile isn't written over.
  const kept = (await client.call("prefs.get", {})).workspace, mine = kept?.zhinu ?? [];
  if (!mine.includes(r.designId)) await client.call("prefs.set", { prefs: { workspace: { zhinu: [...mine, r.designId] } } });
  const item = niulangIdIn(await client.call("niulang.items.list", {}), (await client.call("cells.list", {})).find((d) => d.id === r.designId)?.folders ?? []);
  return { cell: r.designId, ...(item ? { item } : {}), made: r.made };
}

/** The examples as rows under Find a cell's actions: all with nothing typed, else those with every typed word. `undefined`: not read yet, and it says so. */
export function exampleActions(list: readonly ExampleRow[] | undefined, typed: string, add: (id: string) => void): FinderAction[] {
  if (!list) return [LOADING_EXAMPLES];
  const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
  return list
    .filter((x) => words.every((w) => `${x.title} ${x.text}`.toLowerCase().includes(w)))
    .map((x) => ({ id: `__example__${x.id}`, label: x.title, title: `${x.text} ${x.cell ? "Opens it" : "Adds it to your knowledge base and opens it"} ${x.kind === "assembly" ? "in 3D" : "on a breadboard"}`, example: true, run: () => add(x.id) }));
}

export function useExamples(): { /** undefined: not read yet. */ list: ExampleRow[] | undefined; /** What went wrong, if anything. `another`: today's, beside an older one. */ add(id: string, another?: boolean): Promise<string | undefined> } {
  const { client, items, fail, loadItems, open, slot } = useNiulang();
  const [list, setList] = useState<ExampleRow[]>();
  const now = useContext(NiulangSettingsCtx), settings = useRef(now);
  settings.current = now;
  const read = useCallback(() => client.call("examples.list", { app: "niulang" }).then((r) => setList(r.examples), () => setList([])), [client]);
  // Read again with the list of cells: one may have been added or deleted.
  useEffect(() => { void read(); }, [read, items]);
  const add = useCallback(async (id: string, another = false) => {
    try {
      const { item } = await addExample(client, id, another);
      void read();
      await loadItems();
      if (!item) throw new Error("it was added, but isn't in the list of cells yet");
      // Niulang's Workspace keeps it too, as a cell picked in the list.
      const mine = settings.current?.prefs.workspace?.niulang ?? [];
      if (!mine.includes(item)) settings.current?.setPrefs({ workspace: { niulang: [...mine, item] } });
      if (list?.find((x) => x.id === id)?.kind === "assembly") open(item); else open(item, "breadboard");
      showPanel(VIEW_IDS[slot.index] ?? "view");
      return undefined;
    } catch (e) {
      fail(new Error(`Couldn't add the example: ${(e as Error).message}`));
      return (e as Error).message;
    }
  }, [client, fail, read, loadItems, open, slot.index, list]);
  return { list, add };
}
