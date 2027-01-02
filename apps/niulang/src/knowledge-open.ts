/** How other windows open the Knowledge window (apart from its code, which loads when it opens: batch 41 p2). */
import type { KnowledgeTarget } from "@qixi/workbench";
import { inDatasheet } from "@zhinu/core";
import { showPanel } from "./panels.tsx";

export function openKnowledge(req: KnowledgeTarget) {
  showPanel(inDatasheet(req.page) ? "datasheet" : "knowledge", { ...req, v: Date.now() });
}
