/**
 * Opening a cell's view in Niulang (batch 34 w1, Qixi Q0029): the Workspace tree lists the other app's views ("3D in
 * Niulang") and a click opens them there, on the same Qixi server (Niulang at /niulang/, ?item=<its cell id>). Zhinü's
 * cell ids and Niulang's differ (a design id, `my/<folder>`, against the cell's README id), so the cell is matched by its
 * folder: Zhinü's cells.list and Niulang's items.list both say where each cell lives (`folders`, absolute).
 * Reads only; nothing is written.
 */
import type { SessionClient } from "@zhinu/core";

type NlItem = { id: string; folders?: string[]; dir?: string };

const norm = (p: string) => p.replace(/\\/g, "/").replace(/\/+$/, "");
/** A design's folder is often its schematic view (`<cell>/views/schematic`): the cell is two up. */
const cellFolder = (p: string) => norm(p).replace(/\/views\/[^/]+$/, "");

/**
 * The Niulang cell id of a Zhinü cell, from the folders it lives in (absolute) or its folder in the knowledge base
 * (`dir`, a library cell's); undefined when Niulang has no such cell.
 */
export function niulangIdOf(where: { folders?: readonly string[]; dir?: string }, items: readonly NlItem[]): string | undefined {
  const mine = new Set((where.folders ?? []).map(cellFolder));
  const dir = where.dir ? norm(where.dir) : undefined;
  return items.find((i) => (dir && i.dir && norm(i.dir) === dir) || (i.folders ?? []).some((f) => mine.has(cellFolder(f))))?.id;
}

/** The same, asked of the session; throws where Niulang's add-on is off. */
export async function niulangCell(client: Pick<SessionClient, "call">, where: { folders?: readonly string[]; dir?: string }): Promise<string | undefined> {
  return niulangIdOf(where, (await client.call("niulang.items.list" as never, {} as never)) as unknown as NlItem[]);
}

/** Where a Niulang cell opens, on its breadboard when asked (Niulang 0257) (the same server; a named window so a second click reuses it). */
export const niulangUrl = (id: string, view?: "breadboard") => `${location.origin}/niulang/?item=${encodeURIComponent(id)}${view ? `&view=${view}` : ""}`;

/**
 * Open a cell in Niulang: `folders` are where it lives (a design's `folders`, or a library cell's folder). Says why in
 * `say` when it can't (no server, Niulang's add-on off, no such cell in Niulang).
 */
export async function openInNiulang(client: SessionClient | undefined, where: { folders?: readonly string[]; dir?: string }, label: string, say: (msg: string) => void, view?: "breadboard"): Promise<void> {
  if (!client) return say("Opening in Niulang needs the Qixi server.");
  let id: string | undefined;
  try {
    id = await niulangCell(client, where);
  } catch (e) {
    return say(`Niulang isn't on here: ${(e as Error).message}`);
  }
  if (!id) return say(`${label} has nothing Niulang opens yet.`);
  window.open(niulangUrl(id, view), "qixi-niulang");
}
