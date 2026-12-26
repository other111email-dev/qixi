/**
 * A sketch window works on the sketch's own part (the review of batch 50's item 3, finding 2): the state of a 3D window
 * that shows it, else one it reads itself. Never the cell of whatever 3D window is in front: its features, faces and
 * view are another part's, and a pad, a cut or an outside edge would be made from those.
 */
import { type ReactNode, useContext } from "react";
import { type CellSlot, NiulangCtx, SlotsCtx, useCellState, useNiulang } from "./state.tsx";

/** The window that shows the part, if one does. An assembly with the part in it is not it. */
export const showing = <T extends { selected?: string | undefined }>(slots: readonly T[], item: string): T | undefined => slots.find((x) => x.selected === item);

/** The sketch's window stays the same one when a 3D window comes to its part or leaves it: what is half drawn is kept. */
export function OnItsPart({ item, children }: { item: string; children: ReactNode }) {
  const page = useNiulang();
  const there = showing(useContext(SlotsCtx), item);
  // Not one of the 3D windows (-1): no view of its own, never in front, and it says nothing to the chat.
  // Asked to open its part (after a pad), Niulang's own page shows it in the 3D window; Zhinü's stays on its cell.
  const open = page.slot.given ? () => undefined : page.open;
  const slot: CellSlot = { index: -1, front: false, url: false, keys: false, given: { cell: there ? undefined : item, open } };
  const own = useCellState(page.app, slot);
  return <NiulangCtx.Provider value={there ?? own}>{children}</NiulangCtx.Provider>;
}

/** Why the part can't be worked on from its sketch now, or false. */
export function partBlocked(s: { model?: { id: string } | undefined; opening?: { id: string; state: string; text?: string } | undefined }, item: string): string | false {
  if (s.model?.id === item) return false;
  const o = s.opening?.id === item ? s.opening : undefined;
  return o?.state === "failed" ? `The sketch's part can't be read${o.text ? `: ${o.text}` : ""}. It can't be padded or cut until it can.`
    : o?.state === "missing" ? "The sketch's part isn't in the knowledge base any more, so there is nothing to pad or cut."
    : "Reading the sketch's part…";
}
