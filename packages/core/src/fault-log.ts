/**
 * The fault library's log (D0117): reasoned rows and people's checks of rows,
 * one JSON node per line in `knowledge/faults/reasoned.jsonl`, written
 * through the knowledge base engine (kind "fault"). Parsing and merging only;
 * hosts read and write the file. Portable (D0019).
 */
import { ambiguityGroupsOf } from "./fault-generate.ts";
import { type FaultLibrary, FaultRow, RowVerification } from "./faults.ts";
import { FAULT_NOTE_KIND } from "./knowledge.ts";
import { FMEA_KIND } from "./fmea.ts";

/** One line: a reasoned row, or a person's check of a row (made at the row's basis then). */
export interface FaultLogLine {
  id: string;
  kind: "fault";
  title: string;
  at: string;
  row?: FaultRow;
  verify?: { row: string; basis: string; verification: RowVerification };
}

export interface FaultLog {
  /** Latest reasoned row per id. */
  rows: Map<string, FaultRow>;
  /** Latest check per row id, with the basis it was made at. */
  checks: Map<string, { basis: string; verification: RowVerification }>;
  /** A person's severity for a row (a `fault-note`, e19): it survives regeneration. */
  severities?: Map<string, number>;
  lines: number;
}

export const emptyFaultLog = (): FaultLog => ({ rows: new Map(), checks: new Map(), lines: 0 });

/**
 * A `fault-note` (e19, Qixi Q0012): people's and agents' judgement on a generated FMEA row, a node of the schematic
 * view's knowledge.jsonl, one per row (id `fault-note:<row id>`): a reasoned row (`reasoned`), a check made at the row's
 * basis (`check`), a severity of their own, a note. The generated rows themselves are derived (`derived/faults/`).
 */

/** The log as the knowledge nodes hold it (and, before e19, `knowledge/faults/reasoned.jsonl`'s lines on top). */
export function faultLogFromNodes(nodes: readonly Record<string, unknown>[], old?: FaultLog): FaultLog {
  const out: FaultLog = old ? { rows: new Map(old.rows), checks: new Map(old.checks), severities: new Map(old.severities ?? []), lines: old.lines } : { ...emptyFaultLog(), severities: new Map() };
  for (const n of nodes) {
    // A fault-note (e19), or the FMEA row it became (batch 37 H3, Qixi Q0039: same fields).
    if ((n.kind !== FAULT_NOTE_KIND && n.kind !== FMEA_KIND) || typeof n.row !== "string" || n.status === "retired") continue;
    if (n.kind === FMEA_KIND && !n.reasoned && !n.check && typeof n.severity !== "number") continue;
    out.lines++;
    try {
      if (n.reasoned) out.rows.set(n.row, FaultRow.parse(n.reasoned));
      const c = n.check as { basis?: string; verification?: unknown } | undefined;
      if (c?.basis !== undefined && c.verification) out.checks.set(n.row, { basis: c.basis, verification: RowVerification.parse(c.verification) });
      if (typeof n.severity === "number") out.severities!.set(n.row, n.severity);
    } catch {
      // a note that doesn't parse: the knowledge base check reports it
    }
  }
  return out;
}

export function parseFaultLog(text: string): FaultLog {
  const out = emptyFaultLog();
  for (const t of text.split("\n")) {
    if (!t.trim()) continue;
    out.lines++;
    try {
      const l = JSON.parse(t) as FaultLogLine;
      if (l.row) out.rows.set(l.row.id, FaultRow.parse(l.row));
      if (l.verify) out.checks.set(l.verify.row, { basis: l.verify.basis, verification: RowVerification.parse(l.verify.verification) });
    } catch {
      // a line that isn't ours or doesn't parse: the knowledge base check reports it
    }
  }
  return out;
}

/** The library with the log merged in: reasoned rows win; a check holds while the row's basis is the one checked. */
export function mergeFaultLog(lib: FaultLibrary, log: FaultLog): FaultLibrary {
  if (!log.rows.size && !log.checks.size && !log.severities?.size) return lib;
  const byId = new Map(lib.rows.map((r) => [r.id, r]));
  for (const r of log.rows.values()) byId.set(r.id, r);
  const rows = [...byId.values()].map((r) => {
    const c = log.checks.get(r.id);
    const { verification: _old, ...rest0 } = r;
    const sev = log.severities?.get(r.id);
    const rest = sev !== undefined ? { ...rest0, severity: sev } : rest0;
    return c && c.basis === r.basis ? { ...rest, verification: c.verification } : rest;
  }).sort((a, b) => a.id.localeCompare(b.id, "en", { numeric: true }));
  return { ...lib, rows, ambiguityGroups: ambiguityGroupsOf(rows, lib.observables) };
}
