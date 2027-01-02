import type { DesignSource } from "./live.ts";

/** The status while a cell is on its way. One constant, since it is compared with: on a page in Chinese the word is another. */
export const OPENING = "Opening…";

/**
 * The page has the state of the cell it asks for (batch 41 z1). Side panels wait for it before their first call on
 * an open or a switch. Kept apart from live.ts so it can be tested without a page.
 */
export const cellLoaded = (s: Pick<DesignSource, "project" | "projectId" | "designId">): boolean => !!s.project && (!s.projectId || s.projectId === s.designId);

/** Connected with no cell open, and none on its way (an empty knowledge base, somebody's first visit): `status` is empty once that is settled. */
export const noCellOpen = (s: Pick<DesignSource, "client" | "designId" | "status">): boolean => !!s.client && !s.designId && !s.status;

/** Nothing here keeps ink with the cell (Qixi Q0575): none is open, or it has no schematic (a mechanical part), isn't there or didn't open. Not while one is on its way. */
export const noCellInk = (s: Pick<DesignSource, "client" | "project" | "projectId" | "designId" | "status">): boolean => noCellOpen(s) || (!!s.client && !!s.designId && !cellLoaded(s) && !!s.status && s.status !== OPENING);

/**
 * What a window says while the page moves to its cell (review rb of batch 41 z1): "Opening…", or the page's error when
 * the open failed (a cell removed meanwhile), which would otherwise stay hidden behind "Opening…" for good.
 */
export const openingStatus = (pageStatus: string): string => (pageStatus.startsWith("Error") || pageStatus === CELL_GONE || pageStatus === NO_SCHEMATIC ? pageStatus : OPENING);

/**
 * Counts what the page made by itself in place of the session's answer (batch 41 fx7): "items" (the Workspace's rows,
 * designItems) and "files" (the Files list's Zhinü project and plain netlist). A live page waits for the session's
 * rows and listing instead, so on a cold open both stay 0; offline they count up with each change. Kept as one
 * performance mark per name holding the count in `detail` (the previous mark is cleared, so at most two entries
 * ever), read by the e2e spec b41-fx7-open-work.spec.ts.
 */
export function countPageMade(what: "items" | "files"): void {
  const name = `zhinu:page-made-${what}`;
  if (typeof performance === "undefined" || !performance.mark) return;
  const last = performance.getEntriesByName(name, "mark")[0] as PerformanceMark | undefined;
  const n = ((last?.detail as number | undefined) ?? 0) + 1;
  performance.clearMarks(name);
  performance.mark(name, { detail: n });
}

/** What a window says when its cell's folder isn't there. */
export const CELL_GONE = "This cell isn't in the knowledge base any more. Pick another from the list above.";
/** The same for a cell that is there and has none, such as a mechanical part (batch 51 item 3). */
export const NO_SCHEMATIC = "This cell has no schematic.";
