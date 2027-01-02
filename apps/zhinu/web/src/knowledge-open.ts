/** How other windows open the Knowledge window (apart from its code, which loads when it opens: batch 41 p2). */
import type { KnowledgeTarget } from "@qixi/workbench";

/**
 * Ask App.tsx for the Knowledge window on a cell (and page), or for its Datasheet window when the page is there (Qixi
 * Q0597): `openKnowledge({ cell: "lib:shared/TL072CDR", page: "datasheet" })`, or a place on one, "datasheet#pins".
 */
export const KNOWLEDGE_EVENT = "zhinu-knowledge";
export function openKnowledge(req: KnowledgeTarget) {
  window.dispatchEvent(new CustomEvent<KnowledgeTarget>(KNOWLEDGE_EVENT, { detail: { ...req, v: Date.now() } }));
}
