/**
 * Opening a cell's mechanical views (batch 34 w1, Qixi Q0029). Its 3D and Assembly open in the 3D window of this page
 * (batch 50, Q0090; three-d-open.ts); what only Niulang's page has, a drawing, opens there, on the same Qixi server
 * (/niulang/, ?item=<its cell id>). The cell has one id in both apps (Qixi Q0084); whether Niulang has it is read from its
 * folder: Zhinü's cells.list and Niulang's items.list both say where each cell lives (`folders`, absolute).
 * Reads only; nothing is written.
 */
import type { SessionClient } from "@zhinu/core";
import { openThreeD } from "./three-d-open.ts";

export const niulangUrl = (id: string) => `${location.origin}/niulang/?item=${encodeURIComponent(id)}`;

type NlItem = { id: string; folders?: string[]; dir?: string; views?: string[] };

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
/** A design's folder is often its schematic view (`<cell>/views/schematic`): the cell is two up. */
const cellFolder = (p: string) => norm(p).replace(/\/views\/[^/]+$/, "");

/**
 * The Niulang cell id of a Zhinü cell, from the folders it lives in (absolute) or its folder in the knowledge base
 * (`dir`, a library cell's); undefined when Niulang has no such cell.
 */
export function niulangIdOf(where: { folders?: readonly string[]; dir?: string }, items: readonly NlItem[]): string | undefined {
  return itemIn(where, items)?.id;
}
function itemIn(where: { folders?: readonly string[]; dir?: string }, items: readonly NlItem[]): NlItem | undefined {
  const mine = new Set((where.folders ?? []).map(cellFolder));
  const dir = where.dir ? norm(where.dir) : undefined;
  return items.find((i) => (dir && i.dir && norm(i.dir) === dir) || (i.folders ?? []).some((f) => mine.has(cellFolder(f))));
}

/** The same, asked of the session; throws where Niulang's add-on is off. */
export async function niulangCell(client: Pick<SessionClient, "call">, where: { folders?: readonly string[]; dir?: string }): Promise<string | undefined> {
  return niulangIdOf(where, (await client.call("niulang.items.list" as never, {} as never)) as unknown as NlItem[]);
}

type Where = { folders?: readonly string[]; dir?: string };

/** The cell's id for Niulang's windows: `folders` are where it lives (a design's `folders`), `dir` a library cell's folder. Says why in `say` when there is none (no server, Niulang's add-on off, nothing of it in 3D). */
async function mechanical(client: SessionClient | undefined, where: Where, label: string, say: (msg: string) => void): Promise<string | undefined> {
  if (!client) return void say("Opening it in 3D needs the Qixi server.");
  try {
    const id = await niulangCell(client, where);
    if (!id) say(`${label} has nothing in 3D yet.`);
    return id;
  } catch (e) {
    return void say(`Niulang isn't on here: ${(e as Error).message}`);
  }
}

/** Open a cell in the 3D window, on its breadboard when asked (Niulang 0257). */
export async function openIn3D(client: SessionClient | undefined, where: Where, label: string, say: (msg: string) => void, view?: "breadboard"): Promise<void> {
  const item = await mechanical(client, where, label, say);
  if (item) openThreeD({ cell: item, ...(view ? { view } : {}) });
}

/** Which view of the 3D window shows a cell's assembly: the breadboard alone where nothing was put together by hand (it is all there is, also right after it was made, before the list of cells has it). */
export const assemblyView = (views: readonly string[] | undefined): "breadboard" | "assembly" => (views?.includes("assembly") ? "assembly" : "breadboard");

/**
 * A cell's assembly, whatever is in it, from wherever it is asked for (Qixi Q0099): in the 3D window. With Niulang's
 * add-on off there is no such window: says so, and opens Settings where it is turned on. `where.cell`: the cell's id here,
 * for one that got its first folder just now (its assembly kept on a cell opened from a KiCad file): the page's list
 * doesn't have that yet, the server does.
 */
export async function openAssembly(client: SessionClient | undefined, where: Where & { cell?: string | undefined }, label: string, say: (msg: string) => void): Promise<void> {
  if (!client) return say("The assembly needs the Qixi server.");
  let items: NlItem[];
  try {
    items = (await client.call("niulang.items.list" as never, {} as never)) as unknown as NlItem[];
  } catch (e) {
    const why = (e as Error).message;
    if (/^Unknown method/.test(why)) return say("The assembly is shown in the 3D window, which this server doesn't have.");
    if (!/\badd-on\b/.test(why)) return say(`The assembly couldn't be opened: ${why}`);
    say(`${label}'s assembly is shown in the 3D window, which comes with the Niulang add-on. It is off: turn it on here, then open the assembly again.`);
    return void window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "features" }));
  }
  let it = itemIn(where, items);
  if (!it && where.cell) {
    const folders = (await client.call("cells.list", {}).catch(() => [])).find((d) => d.id === where.cell)?.folders;
    it = folders && itemIn({ folders }, items);
  }
  if (!it) return say(`${label} has nothing in 3D yet.`);
  openThreeD({ cell: it.id, view: assemblyView(it.views) });
}

/** Open a cell in Niulang's own page (a named window, so a second click reuses it): what has no window here, a drawing or a sketch. */
export async function openInNiulang(client: SessionClient | undefined, where: Where, label: string, say: (msg: string) => void): Promise<void> {
  const item = await mechanical(client, where, label, say);
  if (item) window.open(niulangUrl(item), "qixi-niulang");
}
