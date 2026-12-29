/**
 * "Verify with another model" (Qixi Q0040): a model other than the author's reads an item of the open cell's
 * knowledge (a fact, a group, a knowledge node) with what it is about, and gives its own verdict, recorded as a
 * model's (`kind: "model"`, how "re-derived"). A power feature (hard rule 1, Q0018): without a model, people verify as
 * before. Portable: the host asks the model; this file picks the items, writes the question and reads the answer.
 */
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { memberText, refOfSymbol } from "./enrich.ts";
import type { Fact } from "./knowledge.ts";
import type { Project } from "./model.ts";
import { type Provenance, settleVerification, verdictsOf } from "./provenance.ts";

/** One item a model is asked about. */
export interface VerifyItem {
  id: string;
  /** "fact", "group" or the knowledge node's kind. */
  kind: string;
  /** What it says, in one line ("Grid leak for V1A"). */
  title: string;
}

/** The models that made or last changed it (an author never verifies its own work). */
function authorModels(p: Provenance): string[] {
  return [p.createdBy, p.modifiedBy].flatMap((a) => (a?.kind === "agent" ? [a.model] : []));
}

/**
 * The items `verifier` (a model id) may give a verdict on: the cell's facts, groups and knowledge nodes with
 * provenance, not retired, not settled by a person, not made or last changed by the verifier, and not already
 * verdicted by it since their last change. `targets` (ids or id prefixes) narrows to those; `kind` to one kind (a fact
 * kind, "group", or a node kind: a layer of the knowledge).
 */
export function verifyCandidates(project: Project, verifier: string, opts: { targets?: string[]; kind?: string } = {}): { items: VerifyItem[]; skipped: { id: string; why: string }[] } {
  const items: VerifyItem[] = [];
  const skipped: { id: string; why: string }[] = [];
  const all: VerifyItem[] = [
    ...Object.values(project.knowledge ?? {}).filter((f) => !f.retired).map((f) => ({ id: f.uuid, kind: f.kind, title: f.text })),
    ...Object.values(project.groups ?? {}).map((g) => ({ id: g.uuid, kind: "group", title: `${g.name} (${g.kind})` })),
    ...Object.values(project.knowledgeNodes ?? {}).filter((n) => (n as { status?: string }).status !== "retired" && (n as { status?: string }).status !== "superseded").map((n) => ({ id: String(n.id), kind: String(n.kind), title: String((n as { title?: unknown }).title ?? n.text ?? "") })),
  ];
  const wanted = opts.targets?.map((t) => t.replace(/^#/, "")).filter(Boolean);
  for (const it of all) {
    if (wanted?.length && !wanted.some((w) => it.id === w || it.id.startsWith(w))) continue;
    if (opts.kind && it.kind !== opts.kind) continue;
    const p = project.provenance[it.id];
    if (!p) {
      if (wanted?.length) skipped.push({ id: it.id, why: "no provenance recorded" });
      continue;
    }
    const settled = settleVerification(p.verification);
    if (settled.settledBy === "person") {
      if (wanted?.length) skipped.push({ id: it.id, why: `a person settled it (${settled.label})` });
      continue;
    }
    if (authorModels(p).includes(verifier)) {
      skipped.push({ id: it.id, why: `${verifier} made or last changed it; another model or a person checks it` });
      continue;
    }
    const mine = verdictsOf(p.verification).filter((v) => v.kind === "model" && v.by === verifier && !v.said);
    if (mine.length && !p.verification.stale) {
      if (wanted?.length) skipped.push({ id: it.id, why: `${verifier} already gave a verdict` });
      continue;
    }
    items.push(it);
  }
  if (wanted?.length) for (const w of wanted) if (!all.some((it) => it.id === w || it.id.startsWith(w))) skipped.push({ id: w, why: "no such fact, group or knowledge node in this cell" });
  return { items, skipped };
}

/** A part in words, with its fields and its pins' nets: "R1 (Value 10k) pins: 1 → /IN, 2 → GND". */
function partText(project: Project, uuid: string, n: NetlistResult): string {
  const ref = refOfSymbol(project, uuid);
  for (const doc of Object.values(project.sheets)) {
    const s = doc.symbols.find((x) => x.uuid === uuid);
    if (!s) continue;
    const fields = Object.entries(s.fields).filter(([k, v]) => k !== "Reference" && v && !/^(Datasheet|Footprint)$/.test(k)).map(([k, v]) => `${k} ${v}`);
    const pins = n.nets.flatMap((net) => net.nodes.filter((x) => x.ref === ref).map((x) => `${x.pin}${x.pinName && x.pinName !== x.pin ? ` (${x.pinName})` : ""} → ${net.name}`));
    return `${ref}${fields.length ? ` (${fields.join(", ")})` : ""}${pins.length ? ` pins: ${pins.join(", ")}` : ""}`;
  }
  return ref;
}

function factText(f: Fact): string {
  const e = f.expected;
  const eq = f.equation ? `\nEquation: ${f.equation.latex}${Object.keys(f.equation.where).length ? ` where ${Object.entries(f.equation.where).map(([k, v]) => `${k}: ${v}`).join(", ")}` : ""}${f.equation.assumptions.length ? `; assuming ${f.equation.assumptions.join("; ")}` : ""}` : "";
  const val = e ? `\nExpected: ${e.quantity} ${e.nominal ?? ""}${e.min !== undefined || e.max !== undefined ? ` (${e.min ?? "…"} to ${e.max ?? "…"})` : ""} ${e.unit}${e.condition ? `, ${e.condition}` : ""} (${e.method})` : "";
  return `${f.kind}: ${f.text}${eq}${val}${f.sources.length ? `\nSources: ${f.sources.join("; ")}` : ""}`;
}

/** The question for one item: what it says, what it is about, and how to answer. */
export function verifyPrompt(project: Project, id: string, netlist?: NetlistResult): string {
  const n = netlist ?? computeNetlist(project);
  const lines: string[] = [];
  const f = project.knowledge?.[id];
  const g = project.groups?.[id];
  const node = project.knowledgeNodes?.[id] as Record<string, unknown> | undefined;
  if (f) {
    lines.push(`The statement (a ${f.kind} fact):`, factText(f), "", "It is about:");
    const t = f.target;
    if (t.type === "net") lines.push(`net ${t.name}: ${(n.nets.find((x) => x.name === t.name)?.nodes ?? []).map((x) => `${x.ref}.${x.pin}`).join(", ") || "(no pins)"}`);
    else if (t.type === "group") {
      const gg = project.groups?.[t.id];
      lines.push(`group "${gg?.name ?? "?"}"${gg ? `: ${gg.members.map((m) => memberText(project, m)).join(", ")}` : ""}`);
      for (const m of gg?.members ?? []) if (m.type === "symbol" || m.type === "pin") lines.push(`  ${partText(project, m.id, n)}`);
    } else lines.push(`${t.type === "pin" ? `pin ${t.pin} of ` : ""}${partText(project, t.id, n)}`);
  } else if (g) {
    lines.push(`The statement: these parts form one function, "${g.name}" (${g.kind})${g.description ? `: ${g.description}` : ""}.`, "", "Members:");
    for (const m of g.members) lines.push(`  ${m.type === "symbol" || m.type === "pin" ? partText(project, m.id, n) : memberText(project, m)}`);
  } else if (node) {
    const { id: _id, kind, title, text, about, links: _l, ...rest } = node;
    lines.push(`The statement (a ${String(kind)} node):`, `${title ? `${String(title)}: ` : ""}${String(text ?? "")}`);
    const extra = Object.entries(rest).filter(([k]) => !["status", "statusHistory", "prov", "basis"].includes(k));
    if (extra.length) lines.push(`Details: ${JSON.stringify(Object.fromEntries(extra))}`);
    const subjects = Array.isArray(about) ? (about as { subject?: string; alias?: string }[]) : [];
    if (subjects.length) lines.push(`It is about: ${subjects.map((s) => s.alias ?? s.subject).join(", ")}`);
    for (const s of subjects) if (s.subject?.startsWith("part:")) lines.push(`  ${partText(project, s.subject.slice(5), n)}`);
  } else throw new Error(`No fact, group or knowledge node ${id}`);
  lines.push(
    "",
    "Check the statement against the circuit above and what you know of the parts. Re-derive any number yourself; don't take it on trust. If you can't tell from what is here, say so: that is a dispute with the reason \"can't tell: …\", never a guess.",
    'Answer with one line of JSON only: {"verdict": "verified" | "disputed", "note": "<one or two sentences: why>"}',
  );
  return lines.join("\n");
}

export const VERIFY_SYSTEM = "You check statements about an electronic circuit for Qixi, a design app for electronics, as a second pair of eyes. Another model or a person wrote them. Be strict: verify only what you can confirm; dispute anything wrong, unsupported or that you can't tell. Never invent values. Answer with JSON only.";

/** The model's answer → its verdict, or why it can't be read. */
export function parseVerdict(text: string): { verdict: "verified" | "disputed"; note: string } | { error: string } {
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  const json = from >= 0 && to > from ? text.slice(from, to + 1) : undefined;
  if (!json) return { error: `no JSON in the answer: ${text.slice(0, 200)}` };
  let o: unknown;
  try {
    o = JSON.parse(json);
  } catch {
    return { error: `the answer's JSON doesn't read: ${json.slice(0, 200)}` };
  }
  const v = (o as { verdict?: unknown }).verdict;
  const note = String((o as { note?: unknown }).note ?? "").trim();
  if (v !== "verified" && v !== "disputed") return { error: `verdict "${String(v)}" isn't verified or disputed` };
  if (!note) return { error: "the answer gives no reason (note)" };
  return { verdict: v, note: note.slice(0, 1000) };
}
