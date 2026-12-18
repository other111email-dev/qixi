/**
 * Review (D0056): comment threads on parts, pins, nets or places, by people
 * and agents; and the review queue, everything an agent did that no person
 * has checked yet (PLAN §5.7, §5.13).
 */
import { z } from "zod";
import { Anchor } from "./overlays.ts";
import type { Project } from "./model.ts";
import { settleVerification } from "./provenance.ts";

export const Comment = z.object({
  uuid: z.string(),
  /** What it's about. Replies have none (their thread's root has it). */
  anchor: Anchor.optional(),
  text: z.string(),
  /** The thread's first comment, for replies. */
  replyTo: z.string().optional(),
  /** A thread is resolved when its root is. */
  resolved: z.object({ by: z.string(), at: z.string() }).optional(),
});
export type Comment = z.infer<typeof Comment>;

export type ReviewItem =
  | { kind: "proposal"; id: string; title: string; by: string; changes: number }
  | { kind: "edit"; id: string; title: string; by: string }
  | { kind: "fact"; id: string; title: string; by: string; stale: boolean; /** What models said, when only models verified (Q0040): "2 models agree, no person yet". */ models?: string }
  | { kind: "disputed"; id: string; title: string; by: string }
  | { kind: "comment"; id: string; title: string; by: string; replies: number };

/** Designator, label text or a short description of a design object, by uuid. */
function describeObject(project: Project, uuid: string): string | undefined {
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === uuid);
    if (s) return `${s.annotations[0]?.reference ?? s.fields["Reference"] ?? "part"} ${s.fields["Value"] ?? ""}`.trim();
    const l = doc.labels.find((x) => x.uuid === uuid);
    if (l) return `label ${l.text}`;
    if (doc.wires.some((w) => w.uuid === uuid)) return "a wire";
  }
  return undefined;
}

/**
 * What waits for a person: agents' pending proposals, design objects and
 * facts agents made that nobody verified (or that went out of date),
 * anything disputed, and open comment threads. Newest kinds of work first.
 */
export function reviewQueue(project: Project): ReviewItem[] {
  const out: ReviewItem[] = [];
  const pendingIds = new Set<string>();
  for (const p of Object.values(project.proposals)) {
    const open = p.changes.filter((c) => c.decision.status === "pending");
    for (const c of open) for (const o of c.objects) pendingIds.add(o.uuid);
    if (open.length) out.push({ kind: "proposal", id: p.uuid, title: p.title, by: p.agent, changes: open.length });
  }
  for (const [id, prov] of Object.entries(project.provenance)) {
    const by = prov.createdBy.kind === "agent" ? `AI ${prov.createdBy.model}` : prov.createdBy.id;
    const fact = project.knowledge[id];
    if (prov.verification.level === "disputed") {
      out.push({ kind: "disputed", id, title: fact ? fact.text : (describeObject(project, id) ?? id), by });
      continue;
    }
    // Q0040: an agent's work waits for a person until a person's verdict settles it; what models said goes with it.
    const settled = settleVerification(prov.verification);
    if (prov.createdBy.kind !== "agent" || settled.settledBy === "person") continue;
    if (fact) out.push({ kind: "fact", id, title: fact.text, by, stale: prov.verification.stale, ...(settled.settledBy === "models" ? { models: settled.label } : {}) });
    else if (!pendingIds.has(id)) {
      const what = describeObject(project, id);
      if (what) out.push({ kind: "edit", id, title: what, by });
    }
  }
  const comments = Object.values(project.comments ?? {});
  for (const c of comments) {
    if (c.replyTo || c.resolved) continue;
    const prov = project.provenance[c.uuid];
    const by = prov ? (prov.createdBy.kind === "agent" ? `AI ${prov.createdBy.model}` : prov.createdBy.id) : "?";
    out.push({ kind: "comment", id: c.uuid, title: c.text, by, replies: comments.filter((r) => r.replyTo === c.uuid).length });
  }
  const order = { proposal: 0, comment: 1, disputed: 2, edit: 3, fact: 4 };
  return out.sort((a, b) => order[a.kind] - order[b.kind]);
}
