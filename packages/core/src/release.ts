/**
 * Release check (PLAN §5.13, D0087): like an ERC, but for knowledge and
 * review. Lists what should be settled before a design is released or
 * handed to layout. Plain code, no AI, works offline.
 *
 * Blockers:
 * - facts and groups that are out of date (their value, part or wiring changed);
 * - anything disputed (facts, groups, design objects);
 * - unverified AI facts on critical parts (the release rules: parts and groups
 *   a person marked critical), own and inherited;
 * - agents' open suggestions to re-confirm or retire facts;
 * - agents' pending proposals and open review comments;
 * - ERC errors.
 * - parts still generic, and n-port blocks with no real part (D0206 rule 8, release-library.ts).
 * Warnings: order numbers given for another value, unverified AI facts elsewhere, unverified AI design edits, ERC warnings,
 * parts from a library the stack marks fallback, unverified library parts.
 *
 * It warns; exports are only stopped when a person set `release.block` (PLAN §5.13).
 */
import { type CellRowsTable, checkCellTable, schematicRefs } from "./cell-table.ts";
import { configChecks, isSimulationOnly } from "./config-bom.ts";
import { computeNetlist, type NetlistResult } from "./connectivity.ts";
import { refOfSymbol } from "./enrich.ts";
import { runErc } from "./erc.ts";
import { partIds, resolveKnowledge, shortId, staleReason } from "./knowledge-resolve.ts";
import type { Project } from "./model.ts";
import type { SystemProblem } from "./system.ts";
import { reviewQueue } from "./review.ts";
import { numberDoubts } from "./order-doubt.ts";
import { settleVerification } from "./provenance.ts";
import { libraryReleaseItems, type ReleaseCells } from "./release-library.ts";
import type { MaskedPart } from "./masks-protocol.ts";

export type ReleaseItemKind =
  | "table-error"
  | "table-warning"
  | "stale-fact"
  | "stale-group"
  | "disputed"
  | "unverified-ai-critical"
  | "suggestion"
  | "proposal"
  | "comment"
  | "erc-error"
  | "unverified-ai"
  | "unverified-edit"
  | "erc-warning"
  /** The system netlist one layer up (D0114, D0125): a missing board, a stale block, ground joined to a supply… */
  | "system-error"
  | "system-warning"
  /** Part libraries (D0206 rule 8, D0215): generic, n-port without a real part, from a fallback library, unverified cell. */
  | "generic-part"
  | "nport-part"
  | "fallback-part"
  | "unverified-part" | "mistaken-part"
  /** Masks (D0389): a placed part on a point a mask that is on masks ("extended: setup fee"); a warning, never a blocker. */
  | "masked-part"
  /** An order number that was given for another value than the part has now (D0557). */
  | "order-number";

export interface ReleaseItem {
  kind: ReleaseItemKind;
  severity: "blocker" | "warning";
  /** What it is about (fact, group, proposal, comment or object uuid), when there is one. */
  id?: string;
  /** One line for people and agents. */
  text: string;
  /** Designators or nets it concerns, e.g. ["C1", "C2"]. */
  where: string[];
}

export interface ReleaseReport {
  ok: boolean;
  blockers: ReleaseItem[];
  warnings: ReleaseItem[];
  /** The critical parts the rules name (designators). */
  critical: string[];
  /** Whether blockers stop exports (release rules). */
  block: boolean;
}

const clip = (s: string, n = 90) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** Designators of the parts the release rules mark critical (directly, or as members of a critical group). */
export function criticalParts(project: Project): Map<string, string> {
  const ids = new Map<string, string>();
  const addPart = (id: string) => {
    for (const x of partIds(project, id)) ids.set(x, refOfSymbol(project, x));
  };
  for (const c of project.release?.critical ?? []) {
    if (c.type === "symbol") addPart(c.id);
    else for (const m of project.groups?.[c.id]?.members ?? []) if (m.type !== "net") addPart(m.id);
  }
  return ids;
}

/**
 * System problems as release items (D0125). The system netlist needs the
 * workspace's other designs, which this module doesn't see, so the caller
 * (the session, the page) computes it and passes the problems in. Errors
 * block; warnings and notes ("unconnected interface") warn.
 */
export function systemReleaseItems(problems: SystemProblem[]): ReleaseItem[] {
  return problems.map((p) => ({ kind: p.severity === "error" ? "system-error" : "system-warning", severity: p.severity === "error" ? "blocker" : "warning", text: `System ${p.severity === "info" ? "note" : p.severity === "warn" ? "warning" : "error"}: ${p.message}`, where: [p.path.split("/")[0] ?? p.path].filter(Boolean) }));
}

/** `cells`: looks up workspace library cells, for the unverified-part rule (hosts that can read libraries pass it). */
/**
 * `masked` (D0389): the open design's placed parts on masked points, from the host (`masks.check`: masks are
 * workspace files, not in the design); each becomes a warning with its reasons.
 */
/** The cell's table (Qixi Q0007): every row's parts exist, options offer real cells, part numbers and rows unique. */
export function tableReleaseItems(project: Project, table: CellRowsTable, cellIds?: ReadonlySet<string>): ReleaseItem[] {
  const found = checkCellTable(table, schematicRefs(project), cellIds).map((f) => ({ kind: f.level === "error" ? "table-error" : "table-warning", severity: f.level === "error" ? "blocker" : "warning", text: `Table${f.row ? ` row ${f.row}` : ""}: ${f.message}`, where: f.row ? [f.row] : [] }) satisfies ReleaseItem);
  // Part numbers a Build config keeps that may be another part's (batch 52): what is ordered by them is wrong or can't be told.
  // The same thing in several configs (one based on another) is one line.
  const said = new Map<string, string[]>();
  for (const r of table.rows) if (!isSimulationOnly(table, r.row)) for (const text of configChecks(project, table, r.row)) said.set(text, [...(said.get(text) ?? []), r.row]);
  return [...found, ...[...said].map(([text, rows]): ReleaseItem => ({ kind: "table-warning", severity: "warning", text: `Table row${rows.length > 1 ? "s" : ""} ${rows.join(", ")}: ${text}`, where: rows }))];
}

/** `table` (Q0007): the cell's table, when it has one, checked with the rest (and `cellIds`, the knowledge base's, when the host knows them). */
export function releaseCheck(project: Project, netlist?: NetlistResult, system: SystemProblem[] = [], cells?: ReleaseCells, masked: readonly MaskedPart[] = [], table?: { table?: CellRowsTable; /** The cell as drawn, when `project` is it as a config builds it. */ drawn?: Project; cellIds?: ReadonlySet<string>; /** The table didn't read (a broken `table.jsonl`): a blocker. */ error?: string }): ReleaseReport {
  const n = netlist ?? computeNetlist(project);
  const items: ReleaseItem[] = [];
  const facts = Object.values(project.knowledge ?? {}).filter((f) => !f.retired);
  const whereOf = (t: (typeof facts)[number]["target"]): string[] =>
    t.type === "net" ? [t.name] : t.type === "group" ? [`group ${project.groups?.[t.id]?.name ?? "?"}`] : [t.type === "pin" ? `${refOfSymbol(project, t.id)}.${t.pin}` : refOfSymbol(project, t.id)];

  for (const f of facts) {
    const why = staleReason(project, f.target, f.basis, n);
    if (why) items.push({ kind: "stale-fact", severity: "blocker", id: f.uuid, text: `Out of date ${shortId(f.uuid)} "${clip(f.text)}": ${why}`, where: whereOf(f.target) });
  }
  for (const g of Object.values(project.groups ?? {})) {
    const why = staleReason(project, { type: "group", id: g.uuid }, g.basis, n);
    if (why) items.push({ kind: "stale-group", severity: "blocker", id: g.uuid, text: `Group "${g.name}" is out of date: ${why}`, where: [`group ${g.name}`] });
  }
  for (const [id, p] of Object.entries(project.provenance)) {
    if (p.verification.level !== "disputed") continue;
    const f = project.knowledge?.[id];
    if (f?.retired) continue;
    const g = project.groups?.[id];
    const last = p.verification.history.at(-1);
    const what = f ? `fact ${shortId(id)} "${clip(f.text)}"` : g ? `group "${g.name}"` : `${refOfSymbol(project, id)}`;
    const model = last?.kind === "model" ? " (model)" : "";
    items.push({ kind: "disputed", severity: "blocker", id, text: `Disputed: ${what}${last ? ` (by ${last.by}${model}${last.said ? `, says ${last.said}'s file` : ""}${last.note ? `: ${last.note}` : last.quote ? `: "${last.quote}"` : ""})` : ""}`, where: f ? whereOf(f.target) : g ? [`group ${g.name}`] : [] });
  }

  // Unverified AI facts: on critical parts they block, elsewhere they warn.
  const critical = criticalParts(project);
  const onCritical = new Map<string, Set<string>>();
  const seen = new Set<string>();
  for (const id of critical.keys()) {
    if (seen.has(id)) continue;
    for (const x of partIds(project, id)) seen.add(x);
    const r = resolveKnowledge(project, { type: "symbol", id }, n);
    for (const x of r.facts) {
      // Q0040: on a critical part only a person's verdict lifts the blocker (models verifying isn't enough).
      if (x.retired || x.origin !== "ai" || (x.personLevel ?? x.level) !== "unverified") continue;
      onCritical.set(x.fact.uuid, (onCritical.get(x.fact.uuid) ?? new Set()).add(r.title));
    }
  }
  for (const f of facts) {
    const p = project.provenance[f.uuid];
    if (!p || p.origin !== "ai") continue;
    // Q0040: a person's verdict settles it; models agreeing still leaves it waiting for a person (said so).
    const settled = settleVerification(p.verification);
    if (settled.settledBy === "person" || settled.level === "disputed") continue;
    const models = settled.settledBy === "models" ? ` (${settled.label})` : "";
    const crit = onCritical.get(f.uuid);
    if (crit) items.push({ kind: "unverified-ai-critical", severity: "blocker", id: f.uuid, text: `Unverified AI fact on critical ${[...crit].sort().join(", ")}: ${shortId(f.uuid)} "${clip(f.text)}"${models}`, where: [...crit].sort() });
    else items.push({ kind: "unverified-ai", severity: "warning", id: f.uuid, text: `Unverified AI fact ${shortId(f.uuid)} "${clip(f.text)}"${models}`, where: whereOf(f.target) });
  }
  for (const f of facts) {
    if (f.suggestion) items.push({ kind: "suggestion", severity: "blocker", id: f.uuid, text: `AI suggests ${f.suggestion.action === "retire" ? "retiring" : "re-confirming"} ${shortId(f.uuid)} "${clip(f.text)}": ${f.suggestion.why}`, where: whereOf(f.target) });
  }
  for (const g of Object.values(project.groups ?? {})) {
    if (g.suggestion) items.push({ kind: "suggestion", severity: "blocker", id: g.uuid, text: `AI suggests re-confirming group "${g.name}": ${g.suggestion.why}`, where: [`group ${g.name}`] });
  }

  for (const r of reviewQueue(project)) {
    if (r.kind === "proposal") items.push({ kind: "proposal", severity: "blocker", id: r.id, text: `Pending proposal "${r.title}" by ${r.by} (${r.changes} change${r.changes > 1 ? "s" : ""} to keep or drop)`, where: [] });
    else if (r.kind === "comment") items.push({ kind: "comment", severity: "blocker", id: r.id, text: `Open comment by ${r.by}: "${clip(r.title)}"`, where: [] });
    else if (r.kind === "edit") items.push({ kind: "unverified-edit", severity: "warning", id: r.id, text: `Unverified AI edit: ${r.title} (${r.by})`, where: [] });
  }

  for (const v of runErc(project)) {
    const who = v.items.map((i) => i.text);
    items.push({ kind: v.severity === "error" ? "erc-error" : "erc-warning", severity: v.severity === "error" ? "blocker" : "warning", text: `ERC ${v.severity}: ${v.message} (${who.join(" ↔ ")})`, where: who });
  }

  items.push(...systemReleaseItems(system));
  items.push(...libraryReleaseItems(project, cells));
  if (table?.table) items.push(...tableReleaseItems(table.drawn ?? project, table.table, table.cellIds));
  if (table?.error) items.push({ kind: "table-error", severity: "blocker", text: `Table: ${table.error}`, where: [] });
  for (const m of masked) items.push({ kind: "masked-part", severity: "warning", id: m.uuid, where: [m.reference], text: m.text });

  for (const x of numberDoubts(project)) items.push({ kind: "order-number", severity: "warning", id: x.uuid, where: x.refs, text: x.text });

  const blockers = items.filter((i) => i.severity === "blocker");
  return {
    ok: blockers.length === 0,
    blockers,
    warnings: items.filter((i) => i.severity === "warning"),
    critical: [...new Set(critical.values())].sort((a, b) => a.localeCompare(b, "en", { numeric: true })),
    block: project.release?.block ?? false,
  };
}

/** The report as plain text (agents, CLI). */
export function releaseText(r: ReleaseReport, maxWarnings = 30): string {
  const lines = [
    r.ok ? "Release check: nothing blocks a release." : `Release check: ${r.blockers.length} blocker${r.blockers.length > 1 ? "s" : ""}${r.block ? " (exports are stopped until they're settled)" : " (warn only; a person can make them stop exports)"}.`,
    `Critical parts: ${r.critical.length ? r.critical.join(", ") : "none set (a person marks them; until then unverified AI facts only warn)"}.`,
  ];
  if (r.blockers.length) lines.push("Blockers:", ...r.blockers.map((b) => `- ${b.text}`));
  if (r.warnings.length) {
    lines.push(`Warnings (${r.warnings.length}):`, ...r.warnings.slice(0, maxWarnings).map((w) => `- ${w.text}`));
    if (r.warnings.length > maxWarnings) lines.push(`- … and ${r.warnings.length - maxWarnings} more`);
  }
  return lines.join("\n");
}

/** Start of the error the session gives when the release rules stop an export (the app offers "Export anyway"). */
export const RELEASE_BLOCKED = "Export stopped by the release rules";
