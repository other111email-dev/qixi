/**
 * What the Library's Place (or a datasheet's kept symbol) puts on a schematic, on a phone (Qixi Q0280): for the one window on the page's
 * cell, which may have to be opened first. The other schematics are kept alive behind it; were they to take it too, a part would land in
 * a cell nobody looks at. On a computer every schematic in sight takes it, and the click decides.
 */
import type { LibSymbol } from "@zhinu/core";
import type { PlaceCell } from "./Editor.ts";

export interface PlacePick { symbol: LibSymbol; kicad?: string; cell?: PlaceCell }
let waiting: { panel: string; pick: PlacePick; at: number } | undefined;
const fns = new Set<() => void>();
export const placePick = {
  give(panel: string, pick: PlacePick, now = Date.now()): void {
    waiting = { panel, pick, at: now };
    for (const f of [...fns]) f();
  },
  /** Once, for that window alone; not after half a minute, when nobody expects it any more. */
  take(panel: string, now = Date.now()): PlacePick | undefined {
    if (waiting?.panel !== panel) return undefined;
    const { pick, at } = waiting;
    waiting = undefined;
    return now - at < 30_000 ? pick : undefined;
  },
  subscribe(f: () => void): () => void {
    fns.add(f);
    return () => void fns.delete(f);
  },
};
