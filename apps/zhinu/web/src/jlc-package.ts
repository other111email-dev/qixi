/** JLC's files for the open cell, as drawn or as a config: when a block has another cell's layout on the board, the person is asked first. */
import { JLC_DRAWN_IN_PLACE, type Methods, type SessionClient } from "@zhinu/core";

/** Undefined: refused, and the person said not to go on. */
export async function jlcPackage(client: SessionClient, row?: string): Promise<Methods["fab.jlc"]["result"] | undefined> {
  const what = row ? { row } : {};
  try {
    return await client.call("fab.jlc", what);
  } catch (e) {
    const why = (e as Error).message;
    if (!why.startsWith(JLC_DRAWN_IN_PLACE)) throw e;
    return window.confirm(`JLC package${row ? ` for ${row}` : ""}. ${why}\n\nWrite it all the same?`) ? client.call("fab.jlc", { ...what, placeAsDrawn: true }) : undefined;
  }
}
