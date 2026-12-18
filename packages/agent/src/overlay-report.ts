/**
 * Truthful clear answers (D0491, e10): what a clear or remove tool removed, and what of that kind is still showing and
 * why. Ben, 2026-12-07: "i asked agent to clear the probes and it said it did but i still see it": `clear_probes` said
 * "Cleared your probes." even when it removed none.
 */
import type { Overlay, OverlayKind, Project } from "@zhinu/core";

const noun = (kind: string, n: number) => (kind === "ink" ? (n === 1 ? "drawing" : "drawings") : kind === "region" ? (n === 1 ? "circle" : "circles") : n === 1 ? kind : `${kind}s`);

/** "4 probes, 1 arrow". */
export function countWords(list: Overlay[]): string {
  const counts = new Map<string, number>();
  for (const o of list) counts.set(o.kind, (counts.get(o.kind) ?? 0) + 1);
  return [...counts].map(([k, n]) => `${n} ${noun(k, n)}`).join(", ");
}

/** Where an overlay points, short: "R1.1", "net GND", "R1". */
export function overlayWhere(p: Project, o: Overlay): string {
  const a = o.anchor;
  const ref = (id: string) => Object.values(p.sheets).flatMap((s) => s.symbols).find((x) => x.uuid === id)?.annotations[0]?.reference ?? id.slice(0, 8);
  if (a.type === "pin") return `${ref(a.id)}.${a.pin}`;
  if (a.type === "symbol") return ref(a.id);
  if (a.type === "net") return `net ${a.name}`;
  return a.type;
}

/**
 * What was removed between `before` and `after` among `kinds`, and what of those kinds is still up, named by whose it
 * is, read off each overlay (the tool doesn't know its own person): what a person put up ("Ben put up": theirs), and
 * what an agent for someone showed in another chat ("another chat's agent for Ada": not this chat's to clear).
 */
export function clearReport(before: Project, after: Project, kinds: readonly OverlayKind[]): { removed: Overlay[]; text: string } {
  const of = (p: Project) => Object.values(p.overlays).filter((o) => kinds.includes(o.kind));
  const removed = of(before).filter((o) => !after.overlays[o.uuid]);
  const where = (list: Overlay[]) => [...new Set(list.map((o) => overlayWhere(after, o)))].slice(0, 6).join(", ");
  const people = new Map<string, Overlay[]>(), agents = new Map<string, Overlay[]>();
  for (const o of of(after)) {
    const by = after.provenance[o.uuid]?.createdBy;
    const [m, k] = by?.kind === "human" ? [people, by.id] : [agents, by?.kind === "agent" ? (by.onBehalfOf ?? "nobody named") : "someone unknown"];
    m.set(k, [...(m.get(k) ?? []), o]);
  }
  const lines: string[] = [removed.length ? `Removed ${countWords(removed)}.` : "Removed nothing: none of those were up from this chat."];
  for (const [who, list] of people) lines.push(`Still showing: ${countWords(list)} ${who} put up (${where(list)}): theirs, so they stay (the × on it closes one).`);
  for (const [who, list] of agents) lines.push(`Still showing: ${countWords(list)} from another chat's agent for ${who} (${where(list)}): not this chat's to clear; the × on its pill or card closes it.`);
  if (!people.size && !agents.size) lines.push("Nothing of that kind is showing now.");
  return { removed, text: lines.join(" ") };
}
