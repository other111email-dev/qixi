/**
 * Pages of cells this page doesn't have loaded, read from the session (`cell.pages`, D0456) for the cell search (D0469).
 * Read again each time a search opens (a cell may have gained pages since; batch 26 review 11), shown from the cache
 * meanwhile; a read that fails leaves the cache as it was and is simply asked again next time.
 */
import type { PageEntry } from "@zhinu/core";

export const pagesCache = new Map<string, PageEntry[]>();
const asking = new Set<string>();

/** Read the pages of `ids` again, one read per cell at a time. */
export async function refreshPages(ids: string[], read: (id: string) => Promise<PageEntry[]>, cache = pagesCache, inFlight = asking): Promise<void> {
  await Promise.all(ids.filter((id) => !inFlight.has(id)).map(async (id) => {
    inFlight.add(id);
    try {
      cache.set(id, await read(id));
    } catch {
      // asked again when a search next opens
    } finally {
      inFlight.delete(id);
    }
  }));
}
