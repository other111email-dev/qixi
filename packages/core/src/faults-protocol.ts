/**
 * Session methods for the fault library (D0117, PLAN §5.19), merged into
 * protocol.ts `Methods`. The server generates the library from the open
 * design and keeps it next to it, generated (`derived/faults/library.json`, e19 / Qixi Q0012; people's judgement on its
 * rows is `fault-note` nodes in the view's knowledge.jsonl).
 */
import type { DeckCheck } from "./fault-circuits.ts";
import type { FaultReport, TableQuery } from "./fault-report.ts";
import type { FaultStaleness, GenerateStats } from "./fault-generate.ts";
import type { DiagnosisContext, FaultLibrary, FaultRow } from "./faults.ts";
import type { VerificationLevel } from "./provenance.ts";
import type { FmeaKnowledgeLine, FmeaStage } from "./fmea.ts";

/** Where the library lives in a design's files (as keyed by saveProject; the view's derived/ on disk, Qixi Q0012). */
export const FAULT_LIBRARY_FILE = "derived/faults/library.json";
/** Where it was before e19 (generated, so it moved to derived/; still read once, then moved). */
export const OLD_FAULT_LIBRARY_FILE = "knowledge/faults/library.json";
/**
 * Before e19: reasoned rows and verifications, append-only (kind "fault", D0111). Still read; new ones are
 * `fault-note` nodes in the schematic view's knowledge.jsonl (one per row, Qixi Q0012).
 */
export const FAULT_LOG_FILE = "knowledge/faults/reasoned.jsonl";

/** What an agent or a person gives for a reasoned row; the server stamps method, basis and author. */
export type ReasonedRowInput = Omit<FaultRow, "method" | "basis" | "by" | "detection" | "occurrence" | "severity" | "verification" | "level"> & Partial<Pick<FaultRow, "detection" | "occurrence" | "severity" | "level">>;

export interface FaultsMethods {
  /** (Re)generate the library: only changed neighbourhoods unless `full`; ngspice when installed (unless `ngspice: false`). */
  /**
   * Then (batch 37 H3, Qixi Q0039) syncs the FMEA rows in the cell's knowledge: rows of parts on a chain, every row with
   * `all` (none of them when `fmea: false`); `fmea` in the result counts rows written and rows now out of date.
   */
  "faults.generate": { params: { full?: boolean; ngspice?: boolean; all?: boolean; fmea?: boolean }; result: { stats: GenerateStats; warnings: string[]; saved?: string; rows: number; gaps: number; groups: number; fmea?: { rows: number; created: number; outOfDate: number } } };
  /**
   * The FMEA rows in the cell's knowledge (Qixi Q0039), joined with the library now (effects, severity, detection read
   * from it, never copied): all, or those of a part (designator), a chain, or a chain's stage (id or name).
   */
  "faults.fmea": { params: { ref?: string; chain?: string; stage?: string; context?: DiagnosisContext }; result: { lines: FmeaKnowledgeLine[]; total: number; generated: boolean } };
  /** Write an FMEA row by hand, or judge one (severity, effect words, how to detect it, a note, stages): `fmea.write`. */
  "faults.fmeaWrite": { params: { row: string; title?: string; text?: string; about?: { subject: string; alias?: string }[]; ref?: string; mode?: string; cause?: string; stages?: FmeaStage[]; severity?: number | null; effectText?: string; detect?: string; note?: string }; result: { id: string; created: boolean } };
  /**
   * The FMEA report on request (Ben: "have option to derive a pdf or csv report, put in knowledge/derived"): written to
   * the cell's `knowledge/derived/fmea/` (a cache: rebuilt from the knowledge and the library, safe to delete).
   */
  "faults.fmeaReport": { params: { format?: "csv" | "pdf" | "both"; context?: DiagnosisContext }; result: { files: string[]; rows: number; csv: string } };
  /** The stored library (undefined: never generated), with what changed since. */
  "faults.library": { params: Record<string, never>; result: { library?: FaultLibrary; stale?: FaultStaleness } };
  /** Design-time reports (FMEA table, gaps, single points, ambiguity, secondary damage); `csv` adds the FMEA CSV. */
  /**
   * Design-time reports (FMEA table, gaps, single points, ambiguity, secondary damage); `csv` adds the FMEA CSV.
   * With `table`, the report's table is one sorted, filtered page of it (`tableTotal` lines in all), for the panel.
   */
  "faults.report": { params: { context?: DiagnosisContext; csv?: boolean; table?: TableQuery; stale?: boolean }; result: { report?: FaultReport; text: string; csv?: string; stale?: FaultStaleness; tableTotal?: number } };
  /**
   * A simulated row's circuit (D0182): the neighbourhood's deck under `sims/faults/`, where the row's
   * block starts, and with `check` every section of it (the row's, when `row` is given) solved again
   * (built-in solver, ngspice for diodes when installed) against the values written in it.
   */
  "faults.circuit": {
    params: { row?: string; file?: string; check?: boolean };
    /** `saved`: the file is on disk in the design's folder (false: the design has no folder yet, the text is kept for the session). */
    result: { file: string; saved: boolean; text: string; section?: string; line?: number; checks?: (Omit<DeckCheck, "worst"> & { worst: number | null })[] };
  };
  /** Which neighbourhoods and rows are stale since generation. */
  "faults.stale": { params: Record<string, never>; result: { generated: boolean; stale?: FaultStaleness } };
  /** Add (or replace) a reasoned row, e.g. from an agent's analysis; stamped with its author, unverified (D0016). */
  "faults.addRow": { params: { row: ReasonedRowInput }; result: { id: string; replaced: boolean; message: string } };
  /** A person checks a row (D0016): only a human may set acknowledged or verified; disputed needs a note. */
  "faults.verify": { params: { row: string; level: VerificationLevel; note?: string }; result: { row: string; level: VerificationLevel } };
  /**
   * A severity of one's own for a row, or a note on it (e19, Qixi Q0012): a `fault-note` in the schematic view's
   * knowledge, merged over the generated row and kept through every regeneration.
   */
  "faults.note": { params: { row: string; severity?: number; note?: string }; result: { row: string; severity?: number } };
}
