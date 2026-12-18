/**
 * Design-time reports from a fault library (D0117, PLAN §5.19): the FMEA
 * table (and its CSV), single points of failure, coverage gaps,
 * diagnosability (ambiguity groups and the test points that would split
 * them) and predicted secondary damage. Plain code, no AI (D0009); portable
 * (D0019).
 */
import { expectationText } from "./debug.ts";
import { bucket, partOfRow, stripNet } from "./fault-generate.ts";
import { catalogueMode, faultRule } from "./fault-catalogue.ts";
import type { DiagnosisContext, FaultCircuitRef, FaultLibrary, FaultRow, PinPairGroup, Prediction } from "./faults.ts";

/**
 * FMEA occurrence 1–10 from a row's prior weight. FITTED: one step per
 * factor ~2.5 (a weight of 3 → 10, 0.3 → 8, 0.03 → 5, 0.003 → 3).
 */
export function occurrenceScore(weight: number): number {
  if (!(weight > 0)) return 1;
  return Math.max(1, Math.min(10, Math.ceil(10 + 2.5 * Math.log10(weight / 3))));
}

export interface FmeaLine {
  id: string;
  item: string;
  ref: string;
  partClass: string;
  mode: string;
  origin: string;
  local: string;
  board: string;
  system: string;
  severity: number;
  occurrence: number;
  detection: number;
  rpn: number;
  detectedBy: string[];
  method: string;
  source: string;
  /** D0016 level of the row (absent in the library = unverified). */
  verification: string;
  /** Parts and nets the row is about (for highlighting). */
  refs: string[];
  nets: string[];
  /** The rules it came from, main first (D0184), and the main one's short tag ("DC solve", "rule: rail short"). */
  rules: string[];
  tag: string;
  /** Simulated rows: the circuit file it was solved in (D0182). */
  circuit?: FaultCircuitRef;
  evidence: string;
  /** What a unit with this fault shows, short ("+3V3 = 0 V (power on)"), at most 8. */
  predicts: string[];
  /** The row's level (D0198): `board` for every generated row so far. */
  level: string;
  /** A big part's pin-pair row (D0198): its group, and whether it matters (stays visible when the group is folded). */
  group?: string;
  matters?: boolean;
  /**
   * A group line of the paged table (D0198), standing for a big part's pin-pair rows:
   * how many in all, how many matter, how many it folds away, and whether it is open.
   */
  pairs?: { group: string; total: number; matter: number; folded: number; open: boolean; neighbours: "pads" | "numbers" };
}

/**
 * How a row was predicted, for people (D0182): "simulated (DC, built-in
 * solver)" rather than a bare "simulated", which reads like a full Simulate run.
 */
export function methodLabel(r: Pick<FaultRow, "method" | "solver">): string {
  if (r.method !== "simulated") return r.method;
  return r.solver === "ngspice" ? "simulated (DC, ngspice)" : r.solver === "builtin" ? "simulated (DC, built-in solver)" : "simulated (DC)";
}

const STATE: Record<string, string> = { unpowered: "power off", powered_idle: "power on", running: "running" };

/** One prediction in a few words: "+3V3 = 0 V (power on)". */
export function predictionText(p: Prediction): string {
  const o = p.observable;
  const at = (r: { net: string } | { pin: string } | undefined) => (!r ? "GND" : "net" in r ? stripNet(r.net) : r.pin);
  const what =
    o.type === "dc_voltage" ? `${at(o.at)}${o.ref ? ` to ${at(o.ref)}` : ""} = ${expectationText(p.expect, "V")}`
    : o.type === "resistance" ? `${at(o.at)}${o.ref ? ` to ${at(o.ref)}` : " to GND"}: ${expectationText(p.expect, "Ω")}`
    : o.type === "supply_current" ? `current from ${stripNet(o.rail)}: ${expectationText(p.expect, "A")}`
    : o.type === "waveform" ? `${o.feature === "present" ? "signal" : o.feature} on ${at(o.at)}: ${expectationText(p.expect)}`
    : o.type === "test" ? `step ${o.id}: ${expectationText(p.expect)}`
    : `${o.at ? `${o.at} ` : ""}${o.kind}: ${expectationText(p.expect)}`;
  return `${what} (${STATE[p.state] ?? p.state})`;
}

/** The FMEA table, one line per row, for a context's priors. */
export function fmeaTable(lib: FaultLibrary, context: DiagnosisContext = "bringup"): FmeaLine[] {
  return lib.rows.map((r) => {
    const m = catalogueMode(r.mode);
    const occ = occurrenceScore(r.occurrence[context] ?? 0);
    const nets = [...new Set(r.predictions.flatMap((p) => {
      const o = p.observable;
      if (o.type === "supply_current") return [o.rail];
      if (o.type === "dc_voltage" || o.type === "resistance" || o.type === "waveform") return "net" in o.at ? [o.at.net] : [];
      return [];
    }))];
    return {
      id: r.id,
      item: lib.item ?? lib.design,
      ref: partOfRow(r),
      partClass: r.partClass ?? "",
      mode: m ? `${m.mode}: ${m.description}` : r.mode,
      origin: r.origin,
      local: r.effects.local ?? "",
      board: r.effects.board ?? "",
      system: r.effects.system ?? "",
      severity: r.severity,
      occurrence: occ,
      detection: r.detection.score,
      rpn: r.severity * occ * r.detection.score,
      detectedBy: r.detection.by,
      method: methodLabel(r),
      verification: r.verification?.level ?? "unverified",
      source: r.method === "reasoned" ? `${r.by} (reasoned, unverified)` : m ? `${m.source.name}${m.source.fitted ? " (FITTED)" : ""}` : "",
      refs: [...new Set([partOfRow(r), ...r.secondary.map((s) => s.ref)])],
      nets,
      rules: r.rules ?? [],
      tag: rowTag(r),
      ...(r.circuit ? { circuit: r.circuit } : {}),
      evidence: r.evidence ?? "",
      predicts: r.predictions.slice(0, 8).map(predictionText),
      level: r.level,
      ...(r.group ? { group: r.group, matters: !!r.matters } : {}),
    };
  });
}

/** A row's short tag (D0184): its main rule's, or what it is when it has none (a v1 row, a reasoned row). */
export function rowTag(r: Pick<FaultRow, "rules" | "method">): string {
  const main = r.rules?.[0];
  if (main) return faultRule(main)?.tag ?? main;
  return r.method === "reasoned" ? "reasoned" : r.method === "simulated" ? "DC solve" : r.method === "measured" ? "measured" : "rules";
}

/**
 * The plain FMEA words, one line each (batch 3 item 14, Ben 2026-11-22: "keep
 * the standard terms … it's just that initial hump to get past"): shown on
 * hover over the window's tabs and the table's columns, and quoted by the
 * no-model explanation.
 */
export const FMEA_TERMS: Record<string, string> = {
  FMEA: "Failure Mode and Effects Analysis: every part failing one way at a time, and what that does to the board.",
  "Coverage gaps": "Faults no bring-up step or test catches: a board could have them and still pass.",
  Ambiguity: "Ambiguity groups: faults that look the same on every test point you have; measuring one more net tells them apart.",
  Damage: "Secondary damage: faults that overheat or overstress another part, so fixing the first fault isn't enough.",
  Row: "The fault: which part (or pins), and how it fails.",
  S: "Severity, 1–10: how bad the effect is (10 = a hazard or destroys the board).",
  O: "Occurrence, 1–10: how likely this fault is, for the priors chosen (bring-up, production or field).",
  D: "Detection, 1–10: how likely it slips through your tests (1 = certainly caught, 10 = nothing catches it).",
  RPN: "Risk score = severity × occurrence × detection; higher means look at it first.",
  Effect: "What you'd see on the board with this fault (and no other).",
  "Caught by": "The bring-up steps and tests that would catch it; none = a coverage gap.",
  Method: "How Zhinü worked it out: simulated (a small DC circuit solved), rules (from the netlist), or reasoned (by a person or an agent).",
  From: "The rule or the solve behind the row, in a few words; Ask, or ▸, for the full explanation.",
  Verification: "Whether a person has checked the row (only people can verify).",
  Mode: "The failure mode, from the catalogue of how parts of this kind fail.",
  Origin: "Where the fault comes from: the part itself, assembly, the design, overstress or wear.",
  "System effect": "What other boards see through the connectors.",
};

/** The row in plain words, for the panel when no model is chosen (works without AI, D0009) and as the chat's material. */
export function explainFmeaLine(l: FmeaLine): string[] {
  const out: string[] = [];
  out.push(`What fails: ${l.ref}${l.partClass ? ` (${l.partClass.replace(/_/g, " ")})` : ""}, ${l.mode.replace(/^[a-z_]+: /, "").toLowerCase()} (${l.origin}).`);
  out.push(`What you'd see: ${l.board || l.local || "no electrical effect Zhinü can predict"}${l.predicts.length ? `. Measured: ${l.predicts.slice(0, 4).join("; ")}${l.predicts.length > 4 ? "; …" : ""}` : ""}.`);
  out.push(`Scores: severity ${l.severity}, occurrence ${l.occurrence}, detection ${l.detection}, so RPN ${l.severity} × ${l.occurrence} × ${l.detection} = ${l.rpn}. ${l.detectedBy.length ? `Caught by ${l.detectedBy.join(", ")}.` : "No test or bring-up step catches it: a coverage gap."}`);
  const rules = l.rules.map((id) => faultRule(id)).filter((r) => !!r);
  if (rules.length) out.push(`Where it comes from: ${rules.map((r) => r.text).join(" ")}`);
  if (l.circuit?.summary?.length) out.push(`What was solved: ${l.circuit.summary.join("; ")}.`);
  out.push(`How sure: ${l.method}${l.circuit ? `, circuit in ${l.circuit.file}` : ""}; ${l.verification === "unverified" ? "nobody has checked this row, and the scores are FITTED estimates" : `a person marked it ${l.verification}`}.${l.source ? ` Source of the failure mode: ${l.source}.` : ""}`);
  return out;
}

/** One part of a row's details: a short label and its text. */
export interface FmeaDetail {
  label: string;
  text: string;
}

/**
 * What a row's ▾ adds to the row (batch 5 item 1, Ben 2026-11-23: "this
 * dropdown is redundant, just saying stuff already in that row"): only what
 * the FMEA table's columns don't show: the measured predictions, effects the
 * Effect column leaves out, the rules' own words (the From column has only
 * their tag), the evidence, and where the failure mode and its scores come
 * from. The solve summary and Ask are drawn by the window itself. Empty: the
 * row has nothing more (no ▾). `explainFmeaLine` stays the full text, for
 * the narrow side panel where the columns are cut off and for no model.
 */
export function fmeaLineDetails(l: FmeaLine): FmeaDetail[] {
  const out: FmeaDetail[] = [];
  if (l.predicts.length) out.push({ label: "Measured", text: l.predicts.join("; ") });
  if (l.board && l.local && l.local !== l.board) out.push({ label: "At the part", text: l.local });
  if (l.system) out.push({ label: "Other boards", text: l.system });
  const rules = l.rules.map((id) => faultRule(id)).filter((r) => !!r);
  if (rules.length) out.push({ label: "Where it comes from", text: rules.map((r) => r.text).join(" ") });
  if (l.evidence) out.push({ label: "Evidence", text: l.evidence });
  const fitted = l.verification === "unverified" ? "The scores are FITTED estimates; nobody has checked this row." : "";
  if (l.source || fitted) out.push({ label: "Source", text: [l.source ? `Failure mode: ${l.source}.` : "", fitted].filter(Boolean).join(" ") });
  return out;
}

/** The question Ask sends to the chat for a row: everything the row says, and what to explain. */
export function askAboutFmeaLine(l: FmeaLine): string {
  const rules = l.rules.map((id) => faultRule(id)).filter((r) => !!r).map((r) => `${r.id} ("${r.text}")`);
  return [
    `Explain this row of the fault library (FMEA) of ${l.item}: what fails, what I'd see, why these scores, and how sure Zhinü is.`,
    `Row ${l.id}: part ${l.ref}${l.partClass ? ` (${l.partClass})` : ""}, failure mode "${l.mode}", origin ${l.origin}.`,
    `Effects: local "${l.local || "-"}"; board "${l.board || "-"}"${l.system ? `; system "${l.system}"` : ""}.`,
    `Predictions: ${l.predicts.join("; ") || "none"}.`,
    `Severity ${l.severity}, occurrence ${l.occurrence}, detection ${l.detection}, RPN ${l.rpn}; caught by ${l.detectedBy.join(", ") || "nothing (a coverage gap)"}.`,
    `Method: ${l.method}${l.evidence ? ` (${l.evidence})` : ""}${l.circuit ? `; the circuit is the ngspice deck ${l.circuit.file} (in the design's folder), section ${l.circuit.section} from line ${l.circuit.line} (faults_circuit reads it and solves it again to check it)` : ""}.`,
    ...(l.circuit?.summary?.length ? [`What was solved: ${l.circuit.summary.join("; ")}.`] : []),
    `Rules behind it: ${rules.join("; ") || "none recorded"}. Failure mode source: ${l.source || "-"}. Verification: ${l.verification}.`,
  ].join("\n");
}

const CSV_COLUMNS = ["item", "function/ref", "failure mode", "origin", "local effect", "board effect", "system effect", "severity", "occurrence", "detection", "RPN", "detected by", "method", "source/fitted", "verification"];

const csvCell = (v: string | number) => {
  // Spreadsheets run a cell starting with = + - @ (or tab/CR) as a formula ("+3V3 dead"): a leading ' keeps it text.
  const s = typeof v === "string" && /^[=+\-@\t\r]/.test(v) ? `'${v}` : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** The FMEA table as CSV (RFC 4180: quoted where needed, CRLF line ends). */
export function fmeaCsv(lib: FaultLibrary, context: DiagnosisContext = "bringup"): string {
  const lines = [CSV_COLUMNS.join(",")];
  for (const l of fmeaTable(lib, context)) {
    lines.push([l.item, `${l.ref}${l.partClass ? ` (${l.partClass})` : ""}`, l.mode, l.origin, l.local, l.board, l.system, l.severity, l.occurrence, l.detection, l.rpn, l.detectedBy.join(" "), l.method, l.source, l.verification].map(csvCell).join(","));
  }
  return `${lines.join("\r\n")}\r\n`;
}

export interface SinglePoint {
  ref: string;
  /** Rows of this part that alone take down a rail or damage something (severity ≥ 8). */
  rows: string[];
  worst: number;
  effect: string;
}

/** Parts one fault of which takes down a rail or damages the board. */
export function singlePointsOfFailure(lib: FaultLibrary): SinglePoint[] {
  const by = new Map<string, FaultRow[]>();
  for (const r of lib.rows) if (r.severity >= 8 && (r.origin === "part" || r.origin === "wear" || r.origin === "overstress")) by.set(partOfRow(r), [...(by.get(partOfRow(r)) ?? []), r]);
  return [...by].map(([ref, rows]) => {
    const worst = rows.reduce((a, b) => (b.severity > a.severity ? b : a));
    return { ref, rows: rows.map((r) => r.id), worst: worst.severity, effect: worst.effects.board ?? worst.effects.local ?? "" };
  }).sort((a, b) => b.worst - a.worst || b.rows.length - a.rows.length || a.ref.localeCompare(b.ref, "en", { numeric: true }));
}

/** Rows no bring-up step or test catches, worst first. */
export function coverageGaps(lib: FaultLibrary): FaultRow[] {
  return lib.rows.filter((r) => !r.detection.by.length).sort((a, b) => b.severity - a.severity || a.id.localeCompare(b.id, "en", { numeric: true }));
}

export interface AmbiguityReport {
  rows: string[];
  /** Nets where the rows' predictions differ: measuring one splits the group (most splits first). */
  testPoints: { net: string; measure: "dc_voltage" | "resistance"; splits: number }[];
}

/** Ambiguity groups and, for each, the nets that would tell its rows apart. */
export function diagnosability(lib: FaultLibrary): { groups: AmbiguityReport[]; observable: number; rows: number } {
  const byId = new Map(lib.rows.map((r) => [r.id, r]));
  const groups = lib.ambiguityGroups.map((ids) => {
    const nets = new Map<string, Map<string, number>>();
    const members = ids.map((id) => byId.get(id)).filter((r): r is FaultRow => !!r);
    for (const r of members) {
      for (const p of r.predictions) {
        if ((p.observable.type !== "dc_voltage" && p.observable.type !== "resistance") || !("net" in p.observable.at) || p.observable.ref) continue;
        const net = `${p.observable.type}|${p.observable.at.net}`;
        const m = nets.get(net) ?? new Map<string, number>();
        const b = bucket(p.expect);
        m.set(b, (m.get(b) ?? 0) + 1);
        nets.set(net, m);
      }
    }
    // Rows that don't predict a net read it as on a good board ("good").
    const testPoints = [...nets].map(([net, m]) => {
      const predicted = [...m.values()].reduce((a, b) => a + b, 0);
      const classes = m.size + (predicted < members.length ? 1 : 0);
      const [measure, name] = net.split(/\|(.*)/s) as ["dc_voltage" | "resistance", string];
      return { net: name, measure, splits: classes };
    }).filter((t) => t.splits > 1).sort((a, b) => b.splits - a.splits || (a.measure === "dc_voltage" ? -1 : 1) || a.net.localeCompare(b.net)).slice(0, 3);
    return { rows: ids, testPoints };
  });
  return { groups, observable: lib.rows.filter((r) => r.detection.by.length || r.predictions.length).length, rows: lib.rows.length };
}

/** Predicted secondary damage: which faults burn which parts. */
export function secondaryDamage(lib: FaultLibrary): { row: string; ref: string; reason: string; power?: number; rating?: number }[] {
  return lib.rows.flatMap((r) => r.secondary.map((s) => ({ row: r.id, ref: s.ref, reason: s.reason, ...(s.power !== undefined ? { power: s.power } : {}), ...(s.rating !== undefined ? { rating: s.rating } : {}) })));
}

export interface FaultReport {
  design: string;
  designHash: string;
  generatedAt: string;
  method: string;
  context: DiagnosisContext;
  summary: { rows: number; simulated: number; rules: number; reasoned: number; gaps: number; groups: number; singlePoints: number; secondary: number; boardModes: number; fitted: string };
  table: FmeaLine[];
  gaps: string[];
  singlePoints: SinglePoint[];
  ambiguity: AmbiguityReport[];
  secondary: ReturnType<typeof secondaryDamage>;
  /** Big parts' pin-pair groups (D0198), folded in the paged table. */
  pinPairGroups: PinPairGroup[];
}

export function faultReport(lib: FaultLibrary, context: DiagnosisContext = "bringup"): FaultReport {
  const gaps = coverageGaps(lib);
  const sp = singlePointsOfFailure(lib);
  const dia = diagnosability(lib);
  const sec = secondaryDamage(lib);
  const count = (m: string) => lib.rows.filter((r) => r.method === m).length;
  return {
    design: lib.design,
    designHash: lib.designHash,
    generatedAt: lib.generatedAt,
    method: lib.method,
    context,
    summary: {
      rows: lib.rows.length, simulated: count("simulated"), rules: count("rules"), reasoned: count("reasoned"), gaps: gaps.length, groups: lib.ambiguityGroups.length, singlePoints: sp.length, secondary: sec.length, boardModes: lib.boardModes.length,
      fitted: "Failure-mode shares, assembly/design rates, context weights, severity/detection scores and thresholds are FITTED (agent estimates or unchecked handbook figures); nobody has verified them.",
    },
    table: fmeaTable(lib, context),
    gaps: gaps.map((r) => r.id),
    singlePoints: sp,
    ambiguity: dia.groups,
    secondary: sec,
    pinPairGroups: lib.pinPairGroups,
  };
}

/** The report as text, for the CLI and agents. */
export function faultReportText(rep: FaultReport, limit = 15): string {
  const s = rep.summary;
  const L = [
    `Fault library of ${rep.design} (${rep.generatedAt}; ${rep.method})`,
    `${s.rows} rows: ${s.simulated} simulated, ${s.rules} by rules, ${s.reasoned} reasoned. ${s.gaps} coverage gaps, ${s.groups} ambiguity groups, ${s.singlePoints} single points of failure, ${s.secondary} predicted secondary damage, ${s.boardModes} board modes.`,
    s.fitted,
    "",
    `Highest RPN (${rep.context}):`,
    ...[...rep.table].sort((a, b) => b.rpn - a.rpn).slice(0, limit).map((l) => `  ${l.rpn.toString().padStart(4)}  ${l.id}: ${l.board || l.local}${l.detectedBy.length ? `  [${l.detectedBy.join(", ")}]` : "  [not detected]"}`),
  ];
  if (rep.singlePoints.length) L.push("", "Single points of failure:", ...rep.singlePoints.slice(0, limit).map((p) => `  ${p.ref} (severity ${p.worst}): ${p.effect}`));
  const worstGaps = rep.table.filter((l) => !l.detectedBy.length).sort((a, b) => b.severity - a.severity).slice(0, limit);
  if (worstGaps.length) L.push("", "Worst coverage gaps (no step or test catches them):", ...worstGaps.map((l) => `  ${l.id} (severity ${l.severity}): ${l.board || l.local}`));
  if (rep.ambiguity.length) L.push("", "Ambiguity groups (can't be told apart with the available observables):", ...rep.ambiguity.slice(0, limit).map((g) => `  ${g.rows.slice(0, 6).join(", ")}${g.rows.length > 6 ? ` and ${g.rows.length - 6} more` : ""}${g.testPoints.length ? ` → measure ${g.testPoints.map((t) => `${t.measure === "resistance" ? "ohms at " : ""}${t.net.replace(/^\//, "")}`).join(" or ")}` : ""}`));
  if (rep.secondary.length) L.push("", "Predicted secondary damage:", ...rep.secondary.slice(0, limit).map((d) => `  ${d.row} → ${d.ref}: ${d.reason}`));
  return L.join("\n");
}

export interface TableQuery {
  sort?: "rpn" | "severity" | "id";
  /** Direction (default: RPN and severity highest first, id A to Z); the table viewer's column sort (D0141). */
  dir?: "asc" | "desc";
  /** Words that must appear in the row id, mode or effects (case-insensitive). */
  filter?: string;
  /** Only coverage gaps (no step or test catches them). */
  gapsOnly?: boolean;
  /** Pin-pair groups to show every row of (D0198); the others show one group line and the pairs that matter. */
  open?: string[];
  offset?: number;
  limit?: number;
}

/**
 * The line standing for a pin-pair group (D0198): "U1: 412 pin pairs, 3 matter",
 * scored as its worst folded row (so sorting by RPN still finds it), caught by
 * what catches all of them.
 */
export function pinPairGroupLine(g: PinPairGroup, members: readonly FmeaLine[], open: boolean): FmeaLine {
  const folded = members.filter((l) => !l.matters);
  const worst = (folded.length ? folded : members).reduce((a, b) => (b.rpn > a.rpn ? b : a), (folded[0] ?? members[0])!);
  const caughtByAll = members.length ? members[0]!.detectedBy.filter((t) => members.every((l) => l.detectedBy.includes(t))) : [];
  const m = catalogueMode(g.mode);
  const how = g.neighbours === "pads" ? "neighbours from the footprint's pads" : "neighbours by consecutive pin numbers (FITTED)";
  const text = `${g.ref}: ${g.pairs} pin pairs, ${g.matter.length} matter`;
  return {
    ...worst,
    id: g.id,
    mode: m ? `${m.mode}: ${g.pairs} pin pairs` : g.mode,
    local: `${text} (${how})`,
    board: `${text}${open ? "" : `; ${folded.length} folded (signal pairs): open the group to list them`}`,
    system: "",
    detectedBy: caughtByAll,
    method: "grouped",
    tag: "pin pairs",
    rules: ["pin_bridge", g.neighbours === "pads" ? "pads_adjacent" : "pins_consecutive"],
    evidence: "",
    predicts: [],
    refs: [g.ref],
    nets: [],
    verification: "unverified",
    pairs: { group: g.id, total: g.pairs, matter: g.matter.length, folded: folded.length, open, neighbours: g.neighbours },
  } as FmeaLine;
}

/** A page of the FMEA table, sorted and filtered (the panel asks for one page, not 11k lines). */
export function pageTable(rep: FaultReport, q: TableQuery): { table: FmeaLine[]; total: number } {
  const f = (q.filter ?? "").trim().toLowerCase();
  const gaps = new Set(rep.gaps);
  const matches = (l: FmeaLine) => !f || `${l.id} ${l.mode} ${l.board} ${l.local}`.toLowerCase().includes(f);
  // Pin-pair groups (D0198): one line each; their rows that matter stay, the rest show when the group is open (or a filter finds them).
  const open = new Set(q.open ?? []);
  const groups = new Map((rep.pinPairGroups ?? []).map((g) => [g.id, { g, members: [] as FmeaLine[] }]));
  const list: FmeaLine[] = [];
  for (const l of rep.table) {
    const grp = l.group ? groups.get(l.group) : undefined;
    if (grp) grp.members.push(l);
    if (q.gapsOnly && !gaps.has(l.id)) continue;
    if (grp && !l.matters && !open.has(l.group!) && !f) continue;
    if (matches(l)) list.push(l);
  }
  for (const { g, members } of groups.values()) {
    if (!members.length) continue;
    const line = pinPairGroupLine(g, members, open.has(g.id));
    if ((!q.gapsOnly || members.some((l) => gaps.has(l.id))) && matches(line)) list.push(line);
  }
  const sort = q.sort ?? "rpn";
  list.sort((a, b) => (sort === "rpn" ? b.rpn - a.rpn : sort === "severity" ? b.severity - a.severity || b.rpn - a.rpn : 0) || a.id.localeCompare(b.id, "en", { numeric: true }));
  if (q.dir && q.dir !== (sort === "id" ? "asc" : "desc")) list.reverse();
  const offset = q.offset ?? 0;
  return { table: list.slice(offset, offset + (q.limit ?? 200)), total: list.length };
}
