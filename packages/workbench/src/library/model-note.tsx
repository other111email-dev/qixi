/**
 * "model not reported" next to a library entry's provenance (batch 37 s2; batch 36 p1's revisions read "claude-code
 * 2.1.325, model not reported" with nothing in the Library view saying so). Encouraged, never refused (Ben, batch 37
 * X1 answer): the entry reads and places as always; the tag only says which agent's model is missing, so a person who
 * knows it may fill it in. Shared by Zhinü's Library view and the workbench's LibraryBrowser (Niulang).
 */
import { type Actor, modelReported } from "@zhinu/core";

/** The agents in an entry's provenance (who made it, who last changed it) whose model isn't recorded. */
export function agentsWithoutModel(p: { createdBy?: Actor; modifiedBy?: Actor } | undefined): Actor[] {
  if (!p) return [];
  const out: Actor[] = [];
  for (const a of [p.createdBy, p.modifiedBy]) if (a?.kind === "agent" && !modelReported(a.model) && !out.some((o) => o.id === a.id)) out.push(a);
  return out;
}

/** The tag beside the verification badge, or nothing when every agent's model is recorded. */
export function ModelNotReported({ provenance }: { provenance: { createdBy?: Actor; modifiedBy?: Actor } | undefined }) {
  const agents = agentsWithoutModel(provenance);
  if (!agents.length) return null;
  const who = agents.map((a) => (a.kind === "agent" ? a.provider : a.id)).join("; ");
  return (
    <span className="badge badge-warn" aria-label="Model not reported" title={`Changed by an agent that didn't report its model (${who}). Start the MCP bridge with ZHINU_AGENT_MODEL set; a person who knows the model may fill it in.`}>
      model not reported
    </span>
  );
}
