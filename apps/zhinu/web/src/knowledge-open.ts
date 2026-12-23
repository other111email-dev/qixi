/** How other windows open the Knowledge window (apart from its code, which loads when it opens: batch 41 p2). */
import type { KnowledgeTarget } from "@qixi/workbench";

/** Ask App.tsx for the Knowledge window on a cell (and page). */
export const KNOWLEDGE_EVENT = "zhinu-knowledge";
export function openKnowledge(req: KnowledgeTarget) {
  window.dispatchEvent(new CustomEvent<KnowledgeTarget>(KNOWLEDGE_EVENT, { detail: { ...req, v: Date.now() } }));
}
