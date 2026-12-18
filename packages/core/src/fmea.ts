/**
 * FMEA rows as knowledge, layer 5 of the knowledge ladder (Qixi Q0039, batch 37 H3).
 *
 * Ben, 2026-12-14: "let's just have it be one layer up on knowledge stack. have option to derive a pdf or csv report,
 * put in knowledge/derived (not in cell/released). right now fmea probably mostly feeds technician answers, moreso
 * than for critical industry audit. leave as possible feature for later." And: "dont want get too bogged down with
 * fmea stuff".
 *
 * An FMEA row is a knowledge node of kind `failure-mode` in the cell's knowledge.jsonl (Q0037), id `fmea:<row id>`
 * (fixed per cell, like the fault-notes it replaces). Why a new kind and not the existing `failure`: a `failure` is a
 * fact (knowledge.add) on one target with free text, layer 1's "what goes wrong if it fails"; an FMEA row has a row id
 * the fault library and diagnosis key on, a chain stage, a pointer to the simulation that shows its effect, and people's
 * judgement kept apart from what the generator says. Mixing them would make every `failure` fact look like a stale row.
 *
 * What the node holds, and what it doesn't:
 *  - what it is about: the part (`part:<uuid>`), or a Niulang feature or any subject for a row written by hand, and the
 *    chain stages the part is on (`stages`, `chain:<id>` subjects), so "what fails in the phase splitter" is a lookup;
 *  - mode and cause: the catalogue's mode id and its words (no numbers);
 *  - effect: a POINTER to what shows it, the generated row in the fault library and the circuit it was solved in
 *    (`views/simulation/…/sims/faults/<n>.cir#section`), with the basis (neighbourhood hash) it was generated at. Never
 *    a copied number: the effect text, severity and detection the generator computed are read from the library when
 *    shown (the report, the Faults window), so they can't go stale in the knowledge;
 *  - judgement, when a person or agent gives it: `severity` (1–10), `effect` words of their own (`effectText`), how to
 *    detect it (`detect`), a `note`, a reasoned row (`reasoned`, an agent's analysis), a check at a basis (`check`).
 *
 * Regenerating (faults.generate) re-runs the simulations and syncs the nodes (`fmea.sync`): the pointer follows the new
 * run; a row whose basis changed and that carries judgement is marked out of date (`outOfDate`, with the reason) and its
 * judgement is never rewritten; a row no longer generated (the part was removed) is marked out of date, not deleted.
 * New judgement on a row clears its out-of-date mark.
 *
 * Plain code, portable (D0019).
 */
import { partOfRow } from "./fault-generate.ts";
import { catalogueMode } from "./fault-catalogue.ts";
import { fmeaTable, type FmeaLine } from "./fault-report.ts";
import { resolveChains, type ResolvedChain } from "./chains.ts";
import type { DiagnosisContext, FaultLibrary, FaultRow } from "./faults.ts";
import type { NetlistResult } from "./connectivity.ts";
import type { Project } from "./model.ts";
import { settleVerification } from "./provenance.ts";

export const FMEA_KIND = "failure-mode";
/** The node of a row (fixed per cell, Q0012's file-scoped ids). */
export const fmeaId = (row: string) => `fmea:${row}`;
/** The fault-note id it replaces (e19, Qixi Q0012), read and folded in. */
export const legacyFaultNoteId = (row: string) => `fault-note:${row}`;

/** A chain stage a row is on (the part is on the stage's span, a side member or on a branch of it). */
export interface FmeaStage { chain: string; stage: string; name: string }

/** Where the effect is shown: the generated row and its run. Pointers only, no numbers. */
export interface FmeaEffectRef {
  /** The fault library row (same id as the node's `row`). */
  row: string;
  /** How the library obtained it: simulated, rules, reasoned, measured. */
  method: string;
  /** The neighbourhood hash it was generated at: differs after a regeneration → the effect changed. */
  basis: string;
  /** Simulated rows: the circuit it was solved in, `<file>#<section>` (D0182). */
  circuit?: string;
  /** Simulated rows: the solver. */
  solver?: string;
}

export interface FmeaNode {
  id: string;
  kind: typeof FMEA_KIND;
  row: string;
  title: string;
  text: string;
  about?: { subject: string; alias?: string }[];
  /** Catalogue id of the mode (`FailureMode.id`), or a word for a row written by hand. */
  mode: string;
  /** Where it comes from (part, assembly, design, overstress, wear) and the catalogue's words for it. */
  cause?: string;
  stages?: FmeaStage[];
  effect?: FmeaEffectRef;
  // Judgement (people and agents; never rewritten by a regeneration):
  severity?: number;
  effectText?: string;
  detect?: string;
  note?: string;
  reasoned?: Record<string, unknown>;
  check?: { basis: string; verification: Record<string, unknown> };
  /** The person who judged it last (fixE, batch 37): an agent may not change a person's judgement. */
  judgedBy?: string;
  /** Why the judgement may no longer hold (the run changed, the row is gone); cleared by new judgement. */
  outOfDate?: string[];
  status?: string;
  [k: string]: unknown;
}

export function isFmeaNode(n: unknown): n is FmeaNode {
  return !!n && typeof n === "object" && (n as { kind?: unknown }).kind === FMEA_KIND && typeof (n as { row?: unknown }).row === "string";
}

/** Whether a node carries judgement a regeneration must not silently move away from. */
export const hasJudgement = (n: Partial<FmeaNode>): boolean =>
  n.severity !== undefined || !!n.effectText || !!n.detect || !!n.note || !!n.reasoned || !!n.check;

/** The judgement fields, as one place lists them (the sync keeps exactly these). */
export const JUDGEMENT_FIELDS = ["severity", "effectText", "detect", "note", "reasoned", "check"] as const;

// ---------------------------------------------------------------------------------------------------------------------
// From the library to rows

/** Designator → symbol uuid (first instance), for `part:` subjects. */
function symbolIds(project: Project): Map<string, string> {
  const out = new Map<string, string>();
  for (const doc of Object.values(project.sheets)) for (const s of doc.symbols) {
    const ref = s.annotations[0]?.reference;
    if (ref && !out.has(ref)) out.set(ref, s.uuid);
  }
  return out;
}

/** What `fmea.sync` writes for one generated row: the generated fields only (no judgement). */
export interface FmeaRowInput {
  row: string;
  title: string;
  text: string;
  about: { subject: string; alias?: string }[];
  mode: string;
  cause?: string;
  stages: FmeaStage[];
  effect: FmeaEffectRef;
}

/** Each designator on a chain (path, side or branch) → the stages whose span holds it (empty: on a chain, no stage). */
export function chainIndex(project: Project, netlist?: NetlistResult): Map<string, FmeaStage[]> {
  const out = new Map<string, FmeaStage[]>();
  for (const c of resolveChains(project, netlist)) {
    const on = new Set<string>();
    for (const s of c.steps) if (s.ref) on.add(s.ref);
    for (const s of c.side) if (s.ref) on.add(s.ref);
    for (const b of c.branches) for (const s of b.steps) if (s.ref) on.add(s.ref);
    for (const ref of on) if (!out.has(ref)) out.set(ref, []);
    // ResolvedStage.parts lists the span's path parts, then its side members and branch parts.
    for (const st of c.stages) for (const ref of st.parts) {
      const l = out.get(ref) ?? [];
      if (!l.some((x) => x.chain === c.id && x.stage === st.id)) l.push({ chain: c.id, stage: st.id, name: `${c.title}: ${st.name}` });
      out.set(ref, l);
    }
  }
  return out;
}

/** The generated fields of a library row, as a node would hold them. */
export function fmeaRowInput(project: Project, r: FaultRow, ids = symbolIds(project), chains = chainIndex(project)): FmeaRowInput {
  const ref = partOfRow(r);
  const m = catalogueMode(r.mode);
  const uuid = ids.get(ref);
  const stages = uuid ? (chains.get(ref) ?? []) : [];
  const about = [
    ...(uuid ? [{ subject: `part:${uuid}`, alias: ref }] : []),
    ...[...new Set(stages.map((s) => s.chain))].map((c) => ({ subject: `chain:${c}` })),
  ];
  const what = m ? m.mode.replace(/_/g, " ") : r.mode;
  return {
    row: r.id,
    title: `${ref} ${what}`,
    text: m ? `${ref}: ${m.description}` : `${ref}: ${r.mode}`,
    about,
    mode: r.mode,
    cause: m ? `${r.origin}: ${m.description}` : r.origin,
    stages,
    effect: {
      row: r.id,
      method: r.method,
      basis: r.basis,
      ...(r.circuit ? { circuit: `${r.circuit.file}#${r.circuit.section}` } : {}),
      ...(r.solver ? { solver: r.solver } : {}),
    },
  };
}

/**
 * Which library rows get a node: rows of parts on a chain (path, side or branch) first (Ben: "prioritize analog, power
 * chains"), every row when `all` (a big part's pin-pair rows only where they matter), and always rows that have a node
 * already (so it follows the regeneration). Rows of a part with no symbol (a net short) count as off-chain.
 */
export function fmeaRowsToWrite(project: Project, lib: FaultLibrary, opts: { all?: boolean } = {}, netlist?: NetlistResult): FmeaRowInput[] {
  const ids = symbolIds(project);
  const chains = chainIndex(project, netlist);
  const have = new Set<string>();
  for (const n of Object.values(project.knowledgeNodes ?? {})) if (isFmeaNode(n)) have.add(n.row);
  const out: FmeaRowInput[] = [];
  for (const r of lib.rows) {
    if (!have.has(r.id)) {
      if (r.group && !r.matters) continue;
      if (!opts.all && !chains.has(partOfRow(r))) continue;
    }
    out.push(fmeaRowInput(project, r, ids, chains));
  }
  return out;
}

/** The FMEA nodes of a cell (retired ones only when asked). */
export function fmeaNodes(project: Project, opts: { retired?: boolean } = {}): FmeaNode[] {
  return Object.values(project.knowledgeNodes ?? {}).filter((n): n is FmeaNode => isFmeaNode(n) && (opts.retired || n.status !== "retired"));
}

// ---------------------------------------------------------------------------------------------------------------------
// The table: knowledge joined with the library at render time

export interface FmeaKnowledgeLine {
  id: string;
  row: string;
  ref: string;
  stages: string[];
  mode: string;
  cause: string;
  /** The effect: a person's or agent's words when given, else the library's (computed from its run, read now). */
  effect: string;
  effectFrom: "judged" | "library" | "none";
  /** Where the effect is shown (the circuit, `<file>#<section>`, or the library row's method). */
  run: string;
  severity: number | undefined;
  severityFrom: "judged" | "library" | "none";
  detection: string;
  note: string;
  verification: string;
  outOfDate: string[];
  /** Diagnosis prior for the context (the library's), for "most likely first" (H4); 0 when not in the library. */
  occurrence: number;
}

/** One line per FMEA node, joined with the library's line of the same row (effects, severity, detection, read now). */
export function fmeaKnowledgeTable(project: Project, lib: FaultLibrary | undefined, context: DiagnosisContext = "bringup"): FmeaKnowledgeLine[] {
  const lines = new Map<string, FmeaLine>((lib ? fmeaTable(lib, context) : []).map((l) => [l.id, l]));
  const rows = new Map((lib?.rows ?? []).map((r) => [r.id, r]));
  return fmeaNodes(project).map((n): FmeaKnowledgeLine => {
    const l = lines.get(n.row);
    const r = rows.get(n.row);
    const libEffect = l ? [l.local, l.board].filter(Boolean).join("; ") : "";
    const settled = settleVerification(project.provenance[n.id]?.verification);
    return {
      id: n.id,
      row: n.row,
      ref: n.about?.find((a) => a.subject.startsWith("part:"))?.alias ?? l?.ref ?? n.row.split(".")[0] ?? "",
      stages: (n.stages ?? []).map((s) => s.name),
      mode: n.mode,
      cause: n.cause ?? "",
      effect: n.effectText ?? libEffect,
      effectFrom: n.effectText ? "judged" : libEffect ? "library" : "none",
      run: n.effect?.circuit ?? (n.effect ? n.effect.method : ""),
      severity: n.severity ?? l?.severity,
      severityFrom: n.severity !== undefined ? "judged" : l ? "library" : "none",
      detection: n.detect ?? (l?.detectedBy.length ? l.detectedBy.join(" ") : ""),
      note: n.note ?? "",
      verification: settled.label,
      outOfDate: n.outOfDate ?? [],
      occurrence: r?.occurrence[context] ?? 0,
    };
  }).sort((a, b) => (b.severity ?? 0) - (a.severity ?? 0) || a.row.localeCompare(b.row, "en", { numeric: true }));
}

/**
 * The FMEA rows at one chain stage (for technician answers walking a chain backward, H4): most likely first (the
 * library's prior for the context), then the most severe.
 */
export function fmeaAtStage(project: Project, chain: string | ResolvedChain, stage: string, lib?: FaultLibrary, context: DiagnosisContext = "bringup"): FmeaKnowledgeLine[] {
  const chainId = typeof chain === "string" ? chain : chain.id;
  const want = new Set(fmeaNodes(project).filter((n) => (n.stages ?? []).some((s) => s.chain === chainId && (s.stage === stage || s.name.toLowerCase().endsWith(`: ${stage.toLowerCase()}`)))).map((n) => n.id));
  return fmeaKnowledgeTable(project, lib, context).filter((l) => want.has(l.id)).sort((a, b) => b.occurrence - a.occurrence || (b.severity ?? 0) - (a.severity ?? 0));
}

const FMEA_CSV_COLUMNS = ["row", "part", "chain stage", "failure mode", "cause", "effect", "effect from", "shown by", "severity", "severity from", "detection", "note", "verification", "out of date"];

const csvCell = (v: string | number | undefined) => {
  // Text that a spreadsheet would run as a formula (=, +, -, @, tab, CR first) gets a leading ' (OWASP's CSV injection
  // advice; notes and effects are free text from people and agents: fixE, batch 37). Numbers stay numbers.
  const s = v === undefined ? "" : typeof v === "number" ? String(v) : /^[=+\-@\t\r]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The knowledge FMEA as CSV (one line per row; Excel and LibreOffice read it). */
export function fmeaKnowledgeCsv(lines: readonly FmeaKnowledgeLine[]): string {
  const out = [FMEA_CSV_COLUMNS.join(",")];
  for (const l of lines) out.push([l.row, l.ref, l.stages.join("; "), l.mode, l.cause, l.effect, l.effectFrom, l.run, l.severity, l.severityFrom, l.detection, l.note, l.verification, l.outOfDate.join("; ")].map(csvCell).join(","));
  return `${out.join("\r\n")}\r\n`;
}

/** Where reports go: the cell's knowledge cache (Q0037: `knowledge/derived/`, git-ignored, safe to delete). */
export const FMEA_REPORT_DIR = "knowledge/derived/fmea";
