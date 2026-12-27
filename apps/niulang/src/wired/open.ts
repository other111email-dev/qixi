/**
 * What the rest of Niulang needs of the breadboard (Niulang 0257), apart from the layer, whose code loads when a 3D
 * window first shows one: which session cell a Niulang cell is, and adding a breadboard to it.
 */
import { connectSession, type Actor, type Methods, type SessionClient } from "@zhinu/core";
import { zhinuIdOf } from "../other-app.ts";

export type Z = SessionClient<Methods>;
type Call = (method: string, params: unknown) => Promise<unknown>;

/** Zhinü's id of the cell in these folders: the breadboard is of its schematic. */
export async function schematicOf(call: Call, cell: { title: string; folders?: string[] }): Promise<string> {
  const id = zhinuIdOf(cell.folders ?? [], (await call("cells.list", {})) as { id: string; folders?: string[] }[]);
  if (!id) throw new Error(`${cell.title} has no schematic to build on a breadboard`);
  return id;
}

/** A connection of its own, joined to the schematic: Niulang's own is on none. */
export const joinCell = async (me: Actor, cell: string): Promise<Z> =>
  (await connectSession(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/rpc`, me, WebSocket, 30_000, { app: "niulang" }, { cell })) as Z;

/** Add a view… › Assembly, for a cell with a schematic: laid out from the schematic by rule, and kept. Says why when it can't be. */
export async function addBreadboard(call: Call, me: Actor, cell: { title: string; folders?: string[] }): Promise<void> {
  const z = await joinCell(me, await schematicOf(call, cell));
  try {
    const v = await z.call("wiring.get", { fresh: true });
    await z.call("wiring.write", { wiring: v.wiring, ...(v.hash ? { baseHash: v.hash } : {}), why: "Add a view… › Assembly" });
  } finally {
    z.close();
  }
}
