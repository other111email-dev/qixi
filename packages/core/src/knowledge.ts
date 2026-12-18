/**
 * Knowledge facts (PLAN §3.1, §5.10; first slice of Phase 4, D0028): what a
 * part, pin or net is for, how it behaves, what to expect when measuring it,
 * and what happens when it fails. The "enriched netlist" is the netlist plus
 * these facts (enrich.ts).
 *
 * Facts are knowledge about the circuit, not the circuit: adding one never
 * changes connectivity, and they stay off the design's undo stack (like
 * overlays, D0024). Who wrote each fact and whether a person checked it is in
 * Project.provenance (D0016).
 */
import { z } from "zod";

/** What a fact or group member can be: a part, a pin or a net (subset of Anchor). */
export const Member = z.discriminatedUnion("type", [
  z.object({ type: z.literal("symbol"), id: z.string(), path: z.string().optional() }),
  z.object({ type: z.literal("pin"), id: z.string(), pin: z.string(), path: z.string().optional() }),
  /**
   * A net by its name; `anchor` (e19, Qixi Q0012): a pin on it, `<symbol uuid>.<pin>`, so the fact follows the net when
   * it is renamed (the file stores `net:<anchor>` with the name as alias). Set when the fact is written, refreshed on
   * load (by overlap when the pin went).
   */
  z.object({ type: z.literal("net"), name: z.string(), anchor: z.string().optional() }),
]);
export type Member = z.infer<typeof Member>;

/** A fact is about a part, a pin, a net, or a knowledge group. */
export const FactTarget = z.union([Member, z.object({ type: z.literal("group"), id: z.string() })]);
export type FactTarget = z.infer<typeof FactTarget>;


/** An equation, in LaTeX, with what its symbols mean and what it assumes. */
export const Equation = z.object({
  latex: z.string().min(1),
  /** Symbol → meaning, e.g. {"R_f": "R2, feedback resistor"} */
  where: z.record(z.string(), z.string()).default({}),
  /** Ideal, or which non-idealities it includes (the author decides what the use needs). */
  model: z.enum(["ideal", "non-ideal"]).optional(),
  assumptions: z.array(z.string()).default([]),
});
export type Equation = z.infer<typeof Equation>;

export const FactKind = z.enum([
  /** What it is for ("cathode bias resistor for V1A"). */
  "role",
  /** How it works / what it does to the signal. */
  "behaviour",
  /** A value you should measure (with `expected`); before kbSchemaVersion 20, each is a `probe` now (Qixi Q0042). */
  "expected",
  /**
   * A probe point (Qixi Q0042, with `probe`): where to measure, under what condition, and which evidence gives the
   * value (a simulation run's `.meas`, a lab capture, a person's or the datasheet's figure). No copied numbers: a run's
   * value is read live from the run (`factReading`); with no source the value is blank (Missing).
   */
  "probe",
  /** What goes wrong, and the symptoms, if it fails or drifts. */
  "failure",
  "note",
  /** A governing equation (with `equation`). */
  "equation",
  /**
   * A design decision inside the circuit (PLAN §3.6, D0086): why something is
   * the way it is, with `decision` (title, context, alternatives). Other facts
   * point at the decisions behind them with `because`.
   */
  "decision",
]);
export type FactKind = z.infer<typeof FactKind>;

/** A measurable value: e.g. DC voltage on a net, current through a part, gain of a stage. */
export const Expected = z.object({
  /** e.g. "DC voltage", "AC gain", "current", "power" */
  quantity: z.string(),
  unit: z.string(),
  nominal: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  /** e.g. "to GND, no signal, B+ = 250 V" */
  condition: z.string().optional(),
  /** How the number was obtained. */
  method: z.enum(["calculated", "estimated", "datasheet", "measured", "simulated"]),
});
export type Expected = z.infer<typeof Expected>;

/** Where a probe's value comes from (Qixi Q0042; @zhinu/kb ProbeSource). */
export const ProbeSource = z.object({
  run: z.string().optional(),
  measure: z.string().optional(),
  capture: z.string().optional(),
  unit: z.string().optional(),
  person: z.object({ nominal: z.number().optional(), min: z.number().optional(), max: z.number().optional(), method: z.string().optional(), by: z.string().optional() }).optional(),
  datasheet: z.object({ nominal: z.number().optional(), min: z.number().optional(), max: z.number().optional(), page: z.string().optional() }).optional(),
  calculated: z.object({ nominal: z.number().optional(), min: z.number().optional(), max: z.number().optional(), from: z.string().optional() }).optional(),
}).passthrough();
export type ProbeSource = z.infer<typeof ProbeSource>;

/** A probe point (Qixi Q0042): what to measure and where its value comes from, never the value copied from a run. */
export const Probe = z.object({
  quantity: z.string(),
  unit: z.string(),
  condition: z.string().optional(),
  source: ProbeSource.optional(),
});
export type Probe = z.infer<typeof Probe>;

/** A fact that is a reading to take: a probe, or an `expected` written before kbSchemaVersion 20. */
export const isProbeFact = (f: { kind: string }) => f.kind === "probe" || f.kind === "expected";

const methodOf = (m: string | undefined): Expected["method"] => (m === "calculated" || m === "estimated" || m === "datasheet" || m === "measured" || m === "simulated" ? m : "measured");

/**
 * A probe's reading as an `Expected` (what the readers of expected readings take): the person's or the datasheet's
 * figure, else `live` (the run's or capture's value, read by the host), else no number at all (Missing). An older
 * `expected` fact's own values.
 */
export function factReading(f: { kind: string; expected?: Expected | undefined; probe?: Probe | undefined }, live?: number): Expected | undefined {
  if (f.kind !== "probe") return f.expected;
  const p = f.probe;
  if (!p) return f.expected;
  const base = { quantity: p.quantity, unit: p.unit, ...(p.condition ? { condition: p.condition } : {}) };
  const src = p.source;
  if (src?.person) return { ...base, ...pickValues(src.person), method: methodOf(src.person.method) };
  if (src?.datasheet) return { ...base, ...pickValues(src.datasheet), method: "datasheet" };
  if (src?.calculated) return { ...base, ...pickValues(src.calculated), method: "calculated" };
  if (live !== undefined && Number.isFinite(live)) return { ...base, nominal: live, method: src?.run ? "simulated" : "measured" };
  return { ...base, method: src?.run ? "simulated" : "measured" };
}
const pickValues = (v: { nominal?: number | undefined; min?: number | undefined; max?: number | undefined }) => ({ ...(v.nominal !== undefined ? { nominal: v.nominal } : {}), ...(v.min !== undefined ? { min: v.min } : {}), ...(v.max !== undefined ? { max: v.max } : {}) });

/**
 * A probe's live value from a run the design holds (Qixi Q0042): an operating point's `V(<net>)` (sim-commands.ts names
 * it so). Other sources (a `.meas` in a run folder, a lab capture) are read by the host.
 */
export function probeRunValue(runs: Record<string, { op?: { voltages?: Record<string, number> } | undefined }> | undefined, probe: Probe | undefined): number | undefined {
  const src = probe?.source;
  if (!src?.run || !runs) return undefined;
  const run = runs[src.run] ?? Object.entries(runs).find(([id]) => id.startsWith(src.run!))?.[1];
  const m = /^V\((.+)\)$/.exec(src.measure ?? "");
  const v = m ? run?.op?.voltages?.[m[1]!] : undefined;
  return typeof v === "number" && Number.isFinite(v) ? Number(v.toPrecision(6)) : undefined;
}

/** Every probe's reading from its source now (person, datasheet, a run the design holds): after loading a design. */
export function refreshProbeReadings(project: { knowledge?: Record<string, Fact>; simulation?: { runs?: Record<string, unknown> } | undefined }): void {
  const runs = project.simulation?.runs as Parameters<typeof probeRunValue>[0];
  for (const f of Object.values(project.knowledge ?? {})) {
    if (f.kind !== "probe") continue;
    const r = factReading(f, probeRunValue(runs, f.probe));
    if (r) f.expected = r;
  }
}

/**
 * An `expected` reading given to `knowledge.add` as a probe (Qixi Q0042): a person's numbers are the source; a
 * datasheet's are kept as the datasheet's; with a run (`source.run`) the value is read live. An agent's number with no
 * such source is not stored ("no invented numbers", Ben 2026-12-14): `refused` says why.
 */
export function probeOf(e: Expected, by: { human: boolean; id: string }, given?: ProbeSource): { probe: Probe; refused?: string } {
  const values = pickValues(e);
  const has = Object.keys(values).length > 0;
  let source: ProbeSource | undefined = given && Object.keys(given).length ? given : undefined;
  if (!source && has && by.human) source = { person: { ...values, method: e.method, by: by.id } };
  else if (!source && has && e.method === "datasheet") source = { datasheet: values };
  // A computation is a firm basis (Ben, 2026-12-14: a value only with "a page, a computation, a run"): kept, out of
  // date with its basis like any fact; an estimate or a run's or a meter's number without the run or capture isn't.
  else if (!source && has && e.method === "calculated") source = { calculated: values };
  const refused = has && !source?.person && !source?.datasheet && !source?.calculated && !by.human
    ? `an agent's ${e.method} value isn't stored (no invented numbers, Qixi Q0042): give the probe a source (source.run with its .meas, a lab capture, or method "datasheet"), or leave nominal / min / max out and the value stays Missing until a run or a person gives it`
    : undefined;
  return { probe: { quantity: e.quantity, unit: e.unit, ...(e.condition ? { condition: e.condition } : {}), ...(source ? { source } : {}) }, ...(refused ? { refused } : {}) };
}

/** A design decision recorded in the circuit (PLAN §3.6): the "why" behind parts and facts. */
export const DesignDecision = z.object({
  title: z.string().min(1),
  context: z.string().optional(),
  alternatives: z.array(z.string()).default([]),
  consequences: z.string().optional(),
});
export type DesignDecision = z.infer<typeof DesignDecision>;

/** A person's act on a fact or group (re-confirming it after a change, retiring it). */
export const KnowledgeEvent = z.object({
  by: z.string(),
  at: z.string(),
  note: z.string().optional(),
});

/** A person said an out-of-date fact or group still holds (D0086): the old basis is kept for the record. */
export const Reconfirmation = KnowledgeEvent.extend({ from: z.string() });
export type Reconfirmation = z.infer<typeof Reconfirmation>;

/** What an agent suggests doing with a fact or group (D0086): agents only suggest, a person decides. */
export const KnowledgeSuggestion = z.object({
  action: z.enum(["reconfirm", "retire"]),
  /** The agent, e.g. "claude-opus-5-5 (chat-1)". */
  by: z.string(),
  at: z.string(),
  why: z.string().min(1),
});
export type KnowledgeSuggestion = z.infer<typeof KnowledgeSuggestion>;

/**
 * Parts, pins and nets that work together as one function (D0030): decoupling
 * caps on a rail, an op-amp with its resistors as an inverting amplifier, a
 * tube with its bias parts. Facts and equations about the function attach to
 * the group, and every member inherits them.
 */
export const KnowledgeGroup = z.object({
  uuid: z.string(),
  name: z.string().min(1),
  /** What kind of function, e.g. "decoupling", "inverting amplifier", "SRPP stage". */
  kind: z.string().min(1),
  description: z.string().optional(),
  /** Direct members. May be empty for a group made only of smaller groups (D0106). */
  members: z.array(Member),
  /** The group this one is inside (D0106): its members inherit the parent's facts too. Groups form a tree, never a cycle. */
  parent: z.string().optional(),
  /** Snapshot of the members (like Fact.basis): any member's value or wiring changing marks the group out of date. */
  basis: z.string(),
  /** A person re-confirmed the group after a member changed (D0086). */
  reconfirmed: z.array(Reconfirmation).default([]),
  /** An agent's open suggestion to re-confirm it. */
  suggestion: KnowledgeSuggestion.optional(),
});
export type KnowledgeGroup = z.infer<typeof KnowledgeGroup>;

export const Fact = z.object({
  uuid: z.string(),
  target: FactTarget,
  kind: FactKind,
  /** Markdown; math as $…$ / $$…$$. */
  text: z.string().min(1),
  expected: Expected.optional(),
  /** For kind `probe` (Qixi Q0042): what to measure and where the value comes from. */
  probe: Probe.optional(),
  equation: Equation.optional(),
  /** Functional block this belongs to, e.g. "Input stage (V1)". Lets tools group parts by function. */
  block: z.string().optional(),
  /** Where it comes from: "ECC83 datasheet", "calculated from R3, R4", … */
  sources: z.array(z.string()).default([]),
  /**
   * Snapshot of the target when the fact was written (part: library + value;
   * net: its pins). When the design changes it, the fact is shown as out of date.
   */
  basis: z.string(),
  /**
   * What the fact is about, for precedence (D0086): a member's own fact with
   * the same topic replaces an inherited one. `expected` facts get one from
   * their quantity and condition when none is given; other facts add up.
   */
  topic: z.string().min(1).optional(),
  /** For kind `decision`. */
  decision: DesignDecision.optional(),
  /** Decision facts (uuids) behind this fact, for "Why is this here?". */
  because: z.array(z.string()).default([]),
  /** A person re-confirmed it after its basis changed (newest last). */
  reconfirmed: z.array(Reconfirmation).default([]),
  /** A person retired it: kept for the record, hidden by default, not counted by the release check. */
  retired: KnowledgeEvent.optional(),
  /** An agent's open suggestion to re-confirm or retire it. */
  suggestion: KnowledgeSuggestion.optional(),
  /**
   * Shown on the sheet (Qixi Q0026): its place on a page (`page`, `at`, `style`, `box`; sheet-notes.ts NotePlace).
   * Moving the note on the sheet moves this; absent, the fact isn't drawn.
   */
  place: z.object({ page: z.string(), at: z.object({ x: z.number(), y: z.number() }) }).passthrough().optional(),
  /** Who a shown fact is for (sheet-notes.ts NOTE_AUDIENCES); `internal` never goes out in an export unless ticked. */
  audience: z.string().optional(),
});
export type Fact = z.infer<typeof Fact>;

/**
 * Release rules (D0087): which parts and groups are critical (unverified AI
 * facts on them block a release), and whether blockers stop an export. Set by
 * people only.
 */
export const ReleaseRules = z.object({
  /** Critical parts (symbol ids, any unit) and groups (every member is critical). */
  critical: z.array(z.union([z.object({ type: z.literal("symbol"), id: z.string() }), z.object({ type: z.literal("group"), id: z.string() })])).default([]),
  /** Stop exports while the release check finds blockers (default: warn only, PLAN §5.13). */
  block: z.boolean().default(false),
});
export type ReleaseRules = z.infer<typeof ReleaseRules>;

/**
 * Knowledge nodes of other kinds in a view's `knowledge.jsonl` (e19, Qixi Q0012): observations, doubts, attempts,
 * fault-notes, decisions written as plain nodes, and kinds this version doesn't know. Kept as they are, by id, so a
 * save writes them back unchanged; the knowledge base engine indexes them like any node.
 */
export const OtherKnowledgeNode = z.object({ id: z.string(), kind: z.string() }).passthrough();
export type OtherKnowledgeNode = z.infer<typeof OtherKnowledgeNode>;

/** A person's or agent's judgement on one generated FMEA row (e19): a knowledge node, one per row. */
export const FAULT_NOTE_KIND = "fault-note";
export const faultNoteId = (row: string) => `fault-note:${row}`;
