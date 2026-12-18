/**
 * Whiteboards in the workspace (batch 24 items 2 and 5, Niulang D0215; the shared tree since batch 25 L9, Niulang
 * 0218): the open cell's own boards (`chat/whiteboards/` with the cell named in each, Zhinü D0460; was `<cell folder>/whiteboards/`, Niulang D0080) under it, the knowledge base's own
 * (at its root) at the bottom. These read them and make new ones. Every change goes through `kb.whiteboard.*` (hard rule 3).
 */
import { useEffect, useMemo, useState } from "react";
import { freeName } from "@qixi/workbench";
import { useNiulang } from "./state.tsx";
import type { KbCall } from "./stores.ts";
import { openWhiteboard } from "./windows.ts";

export type Board = { id: string; name: string };

/** The session's `kb.whiteboard.*` (Zhinü D0226), as App.tsx's whiteboard store calls them. */
function useKbCall(): KbCall {
  const { client } = useNiulang();
  return useMemo<KbCall>(() => ((m, p) => client.call(m as never, p as never)) as KbCall, [client]);
}

const newId = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;

/** The whiteboards kept with `item` (none: the knowledge base's own), read again whenever any board changes (kbInk). */
export function useBoards(item: string | undefined): Board[] | undefined {
  const s = useNiulang();
  const call = useKbCall();
  const [boards, setBoards] = useState<Board[]>();
  const [rev, setRev] = useState(0);
  useEffect(() => s.client.on("kbInk", (e) => void (e.whiteboard && setRev((n) => n + 1))), [s.client]);
  useEffect(() => {
    let live = true;
    call("kb.whiteboard.list", item ? { item } : {}).then(
      (r) => live && setBoards(r.whiteboards.map(({ id, name }) => ({ id, name }))),
      () => live && setBoards([]),
    );
    return () => void (live = false);
  }, [call, item, rev]);
  return boards;
}

/** Make a whiteboard kept with `item` (none: at the knowledge base's root) with a free name among `boards`, and open it. */
export function useMakeBoard(): (item: string | undefined, boards: Board[] | undefined) => void {
  const s = useNiulang();
  const call = useKbCall();
  // A free name is picked against its boards (batch 24 review): read first when they aren't listed yet (a quick click).
  return (item, boards) =>
    void s.run("Making a whiteboard…", async () => {
      const known = boards ?? (await call("kb.whiteboard.list", item ? { item } : {})).whiteboards;
      const id = newId();
      await call("kb.whiteboard.put", { whiteboard: { id, name: freeName(known.map((b) => b.name)), strokes: [], shapes: [] }, ...(item ? { item } : {}) });
      openWhiteboard(id);
    });
}
