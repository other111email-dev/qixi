/**
 * The Knowledge link on a card (Qixi Q0047, batch 38 b9): the page in the cell's Knowledge wiki (Q0043) that says what's
 * known about a part, pin or net. Ben, 2026-12-15: "we have wiki for knowledge, so doesn't need be shown in those cards".
 * Which page: knowledge-page.ts.
 */
import { openKnowledge } from "./KnowledgePanel.tsx";
export { wikiPageOf, wikiPageOfInfo } from "./knowledge-page.ts";

/** Open the wiki on that page of the cell (`cell`: its id; none: the open cell). */
export function openKnowledgePage(cell: string | undefined, page: string | undefined) {
  openKnowledge({ ...(cell ? { cell } : {}), ...(page ? { page } : {}) });
}
