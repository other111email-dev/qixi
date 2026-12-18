/**
 * The fault library's contract (D0117, PLAN §5.19): the shared schema that
 * the generator (catalogue, simulation, rule propagation, cascades, FMEA
 * reports) and the diagnosis engine (differential diagnosis, bring-up
 * checklist) are both built against. Plain data, plain code (D0009),
 * portable (D0019).
 *
 * How it maps onto the classic methods:
 *  - FMEA (bottom-up): one `FaultRow` per part × failure mode, with its
 *    predicted effects at each level (local, board, system), severity,
 *    occurrence (priors per context) and detection (which bring-up steps or
 *    tests catch it).
 *  - Fault tree (top-down): the library read backwards. For a symptom, the
 *    OR gate is every row that predicts it; `ambiguityGroups` are the rows
 *    that no available observation tells apart.
 *  - Event tree (forward): `secondary` lists the damage a fault causes to
 *    other parts (predicted from part power vs rating), so a burnt part can
 *    be read as an effect, not only a cause.
 *
 * Hierarchy (D0114, D0198): a block's rows whose effects reach its ports are
 * the failure modes of that block one level up (`rollUp`; a board's ports are
 * its connector pins, and its roll-up is `boardModes`). Rows and catalogue
 * modes carry the `level` they belong to (everything is `board` today; IC
 * levels come with IC schematics, D0060).
 *
 * Reuses D0068's `Fault`, `Expectation` and `ProbeRef`, so debug trees can be
 * compiled from the library.
 */
import { z } from "zod";
import { Expectation, Fault, ProbeRef } from "./debug.ts";
import { VerificationLevel } from "./provenance.ts";

/**
 * v1 (2026-11-19): first version (D0117).
 * v2 (2026-11-22, D0182, D0183): rows say which solver solved them (`solver`), link
 * the circuit they were solved in (`circuit`, a file under the design's
 * sims/faults/), and name the rules that produced them (`rules`). Libraries,
 * bring-up plans and diagnoses all carry the version; `migrateFaults` brings
 * a v1 file up (nothing is lost: v1 rows just have no circuit file).
 * v3 (2026-11-23, D0198): rows and catalogue modes carry a `level` (`board` for
 * every row so far); board modes are the general roll-up, with the `block` they
 * belong to and its `level`; big parts' pin-pair rows carry the `group` they fold
 * into (`pinPairGroups`) and whether they `matter`.
 */
export const FAULTS_SCHEMA_VERSION = 3;

/**
 * The levels a block can be at, smallest first (D0198). A design uses any
 * subset: a hobby board only `board`; a chiplet build `die`, `package`, `board`.
 */
export const FaultLevel = z.enum(["transistor", "cell", "block", "die", "package", "board", "system"]);
export type FaultLevel = z.infer<typeof FaultLevel>;

/** The level one up from `l` (a board's modes are seen at `system`); undefined at the top. */
export const levelAbove = (l: FaultLevel): FaultLevel | undefined => FaultLevel.options[FaultLevel.options.indexOf(l) + 1];

/**
 * v1 → v2 (D0013): the version number, and for simulated rows the solver read
 * from their evidence ("built-in DC solver, …" → builtin; v1 said "ngspice or
 * the built-in" when the host had ngspice, which can't be split, so it stays
 * unknown). Anything that isn't a v1 file passes through for the schema to judge.
 */
export function migrateFaults(raw: unknown): unknown {
  if (!raw || typeof raw !== "object") return raw;
  let o = raw as Record<string, unknown>;
  if (o["faultsSchemaVersion"] === 1) {
    o = { ...o, faultsSchemaVersion: 2 };
    if (Array.isArray(o["rows"])) {
      o["rows"] = (o["rows"] as Record<string, unknown>[]).map((r) =>
        r && r["method"] === "simulated" && r["solver"] === undefined && typeof r["evidence"] === "string" && /^built-in DC solver/.test(r["evidence"]) ? { ...r, solver: "builtin" } : r,
      );
    }
  }
  if (o["faultsSchemaVersion"] === 2) o = migrateV2(o);
  return o;
}

/**
 * v2 → v3 (D0013, D0198): every row so far is a board-level row and every
 * board mode the board's roll-up. Pin-pair rows are not grouped here (no
 * `group`): the next Update groups them. Bring-up plans and diagnoses have
 * no rows; only their version changes.
 */
function migrateV2(o: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...o, faultsSchemaVersion: 3 };
  if (Array.isArray(o["rows"])) out["rows"] = (o["rows"] as Record<string, unknown>[]).map((r) => (r && typeof r === "object" && r["level"] === undefined ? { ...r, level: "board" } : r));
  if (Array.isArray(o["boardModes"])) {
    const block = typeof o["design"] === "string" && o["design"] ? o["design"] : "board";
    out["boardModes"] = (o["boardModes"] as Record<string, unknown>[]).map((m) => (m && typeof m === "object" ? { level: "board", block, ...m } : m));
  }
  return out;
}

/** Which DC solver solved a simulated row: Zhinü's own linear solver, or the host's ngspice (circuits with diodes). */
export const FaultSolver = z.enum(["builtin", "ngspice"]);
export type FaultSolver = z.infer<typeof FaultSolver>;

/**
 * Where a simulated row's circuit is (D0182): a file under the design's
 * folder (`sims/faults/<neighbourhood>.cir`, one per neighbourhood), the
 * row's section in it (its nodes are prefixed with it) and the line the
 * section starts on (1-based), so "Show circuit" can open it there.
 */
/**
 * Where a simulated row's circuit is (D0182), and what was solved there in a
 * few lines (`summary`, batch 5 item 2: "changed R5 1 kΩ → 10 kΩ; measure
 * +3V3 to GND, power off; good 1 kΩ vs fault 10 kΩ"). `summary` added
 * 2026-11-23, optional (older rows have none until regenerated), so no
 * version bump, as `verification` (D0117).
 */
export const FaultCircuitRef = z.object({ file: z.string().min(1), section: z.string().min(1), line: z.number().int().min(1), summary: z.array(z.string()).optional() });
export type FaultCircuitRef = z.infer<typeof FaultCircuitRef>;

export const PartClass = z.enum([
  "resistor", "capacitor_ceramic", "capacitor_electrolytic", "capacitor_tantalum", "inductor", "ferrite",
  "diode", "zener", "led", "tvs", "bjt", "mosfet", "regulator_linear", "regulator_switching", "reference",
  "opamp", "comparator", "ic_analog", "ic_digital", "mcu", "fpga", "memory", "crystal", "oscillator",
  "connector", "fuse", "switch", "relay", "transformer", "sensor", "other",
]);
export type PartClass = z.infer<typeof PartClass>;

/**
 * Where a fault comes from. Bring-up of a new build is dominated by assembly
 * and design faults; field returns by overstress and wear.
 */
export const FaultOrigin = z.enum(["part", "assembly", "design", "overstress", "wear"]);
export type FaultOrigin = z.infer<typeof FaultOrigin>;

/** What the priors are for: first-article bring-up, production test, or a unit back from the field. */
export const DiagnosisContext = z.enum(["bringup", "production", "field"]);
export type DiagnosisContext = z.infer<typeof DiagnosisContext>;

export const Source = z.object({
  /** e.g. "MIL-HDBK-338B table 6.3-x", "MIL-STD-1629A", "datasheet TPS7A02 §8.3", "agent estimate". */
  name: z.string().min(1),
  /** True when the number or mode is a guess rather than read from a source (AGENTS.md rule 7). */
  fitted: z.boolean().default(false),
});
export type Source = z.infer<typeof Source>;

/**
 * One failure mode of a part class, in the catalogue. Only freely usable
 * sources (US government handbooks, datasheets, our own findings); FMD-2016
 * and AIAG-VDA numbers are copyrighted and must not be shipped.
 */
export const FailureMode = z.object({
  /** Unique within the catalogue, e.g. "capacitor_ceramic.crack_short". */
  id: z.string().min(1),
  partClass: PartClass,
  /** Short mode name, e.g. "open", "short", "drift_high", "esr_high", "dropout", "no_start", "pinout_swapped". */
  mode: z.string().min(1),
  /** How to inject it into a circuit, when it maps onto a D0068 fault kind. */
  kind: Fault.shape.kind.optional(),
  origin: FaultOrigin,
  description: z.string().min(1),
  /** Share of this part class's failures (0–1), for the occurrence prior. */
  ratio: z.number().min(0).max(1).optional(),
  /** Relative weight per context (multiplies `ratio`); absent = 1. */
  contextWeight: z.partialRecord(DiagnosisContext, z.number().nonnegative()).optional(),
  source: Source,
  /** The level of the blocks that fail this way (v3, D0198): `board` for today's part classes. */
  level: FaultLevel.default("board"),
});
export type FailureMode = z.infer<typeof FailureMode>;

export const OperatingState = z.enum(["unpowered", "powered_idle", "running"]);
export type OperatingState = z.infer<typeof OperatingState>;

export const WaveFeature = z.enum(["present", "frequency", "amplitude", "dc_level", "rise_time", "duty"]);
export const SenseKind = z.enum(["hot", "smoke", "smell", "led", "sound", "visual"]);

/**
 * Something that can be observed on a unit, in the same terms for
 * predictions and observations, so matching is a lookup.
 */
export const Observable = z.discriminatedUnion("type", [
  /** DC voltage at `at` (red) against `ref` (black; absent = ground). */
  z.object({ type: z.literal("dc_voltage"), at: ProbeRef, ref: ProbeRef.optional() }),
  z.object({ type: z.literal("resistance"), at: ProbeRef, ref: ProbeRef.optional() }),
  /** Current drawn from a supply rail (net name). */
  z.object({ type: z.literal("supply_current"), rail: z.string().min(1) }),
  z.object({ type: z.literal("waveform"), at: ProbeRef, feature: WaveFeature }),
  /** A test or bring-up step's pass/fail (`expect.outcome` "pass" | "fail"). */
  z.object({ type: z.literal("test"), id: z.string().min(1) }),
  /** What a person notices; `at` is a part ref when it's localised ("U3 hot"). */
  z.object({ type: z.literal("sense"), kind: SenseKind, at: z.string().optional() }),
]);
export type Observable = z.infer<typeof Observable>;

/** Canonical key for an observable in a state, so predictions and observations meet. */
export function observableKey(o: Observable, state: OperatingState): string {
  const p = (r?: ProbeRef) => (!r ? "gnd" : "pin" in r ? `pin:${r.pin}` : `net:${r.net}`);
  switch (o.type) {
    case "dc_voltage":
    case "resistance":
      return `${state}|${o.type}|${p(o.at)}|${p(o.ref)}`;
    case "supply_current":
      return `${state}|supply_current|${o.rail}`;
    case "waveform":
      return `${state}|waveform|${p(o.at)}|${o.feature}`;
    case "test":
      return `${state}|test|${o.id}`;
    case "sense":
      return `${state}|sense|${o.kind}|${o.at ?? ""}`;
  }
}

export const Prediction = z.object({
  observable: Observable,
  state: OperatingState,
  expect: Expectation,
});
export type Prediction = z.infer<typeof Prediction>;

/** How a row's predictions were obtained, strongest first. */
export const PredictionMethod = z.enum(["measured", "simulated", "rules", "reasoned"]);
export type PredictionMethod = z.infer<typeof PredictionMethod>;

export const SecondaryDamage = z.object({
  ref: z.string().min(1),
  /** The mode the overstressed part is expected to fail in (catalogue id), when known. */
  mode: z.string().optional(),
  reason: z.string().min(1),
  /** Watts dissipated in the faulted circuit vs the part's rating, when simulated. */
  power: z.number().optional(),
  rating: z.number().optional(),
});
export type SecondaryDamage = z.infer<typeof SecondaryDamage>;

/** A person's check of a row (D0016 levels): who, when, and why (quote them). */
export const RowVerification = z.object({
  level: VerificationLevel,
  by: z.string().optional(),
  date: z.string().optional(),
  note: z.string().optional(),
});
export type RowVerification = z.infer<typeof RowVerification>;

/** One FMEA row: a part (or pair of pins/nets) failing in one mode, and what it does. */
export const FaultRow = z.object({
  /** Stable within the library, e.g. "C7.crack_short", "U3.7-U3.8.solder_bridge". */
  id: z.string().min(1),
  fault: Fault,
  /** Catalogue id of the failure mode (`FailureMode.id`). */
  mode: z.string().min(1),
  origin: FaultOrigin,
  partClass: PartClass.optional(),
  /** The level of the block this row is about (v3, D0198); `board` for every row a board generates. */
  level: FaultLevel.default("board"),
  /**
   * A pin-pair row of a big part (v3, D0198): the group it folds into in the
   * table ("U1.solder_bridge.pairs", one per part and mode, `pinPairGroups`).
   */
  group: z.string().optional(),
  /** Grouped pin-pair rows: whether the pair matters (a rail, ground with a rail, a clock or reset), so it stays visible. */
  matters: z.boolean().optional(),
  /** Predicted observations a unit with this fault (and no other) shows. Only what differs from a good unit is required. */
  predictions: z.array(Prediction).default([]),
  effects: z.object({
    /** At the part and its neighbours: "VOUT of U2 at 0 V". */
    local: z.string().optional(),
    /** On this board: "3V3 rail dead, MCU doesn't start, tests T3–T9 fail". */
    board: z.string().optional(),
    /** One layer up (D0114): "the camera board loses power through J2". */
    system: z.string().optional(),
  }).default({}),
  secondary: z.array(SecondaryDamage).default([]),
  /** FMEA severity 1 (no effect) … 10 (hazard / destroys the unit). */
  severity: z.number().int().min(1).max(10),
  /** Prior probability per context (unnormalised weights; the diagnosis normalises over the candidates). */
  occurrence: z.partialRecord(DiagnosisContext, z.number().nonnegative()),
  detection: z.object({
    /** Bring-up step ids and test ids that catch this fault. Empty = a coverage gap. */
    by: z.array(z.string()).default([]),
    /** FMEA detection 1 (certain to be caught) … 10 (not caught). */
    score: z.number().int().min(1).max(10),
  }),
  method: PredictionMethod,
  /** Hash of the circuit neighbourhood the row was predicted from; differs → stale. */
  basis: z.string(),
  /** Simulation run (knowledge node id, D0099) or the agent's reasoning, for "how do we know". */
  evidence: z.string().optional(),
  /** Simulated rows (v2): the solver that solved them. */
  solver: FaultSolver.optional(),
  /** Simulated rows (v2): the circuit file it was solved in, for checking it by hand or in ngspice. */
  circuit: FaultCircuitRef.optional(),
  /** Ids of the generator's rules that produced the row, the main one first (`FAULT_RULES`, v2). */
  rules: z.array(z.string()).optional(),
  /** Who predicted it: a person's handle or an agent's model id (D0016); unverified until a human says so. */
  by: z.string().min(1),
  /**
   * Whether a person checked this row (D0016). Absent = unverified. Only a
   * human may set `acknowledged` or `verified`; anyone may set `disputed`
   * with a reason. Added 2026-11-19, optional, so no version bump (D0117).
   */
  verification: RowVerification.optional(),
});
export type FaultRow = z.infer<typeof FaultRow>;

/**
 * A failure mode of a block as seen at its ports, for the level above (the
 * roll-up, D0114, D0198). For a board: its rows whose effects reach the
 * connectors, in terms of the connector pins, used by the system level.
 */
export const BoardMode = z.object({
  id: z.string().min(1),
  /** The block whose mode this is (v3): the design's name for a board; a part ref or block id below it. */
  block: z.string().min(1).default("board"),
  /** The block's level (v3): `board` for a board's modes (they are used one level up, at `system`). */
  level: FaultLevel.default("board"),
  description: z.string().min(1),
  /** Predictions in terms of the block's ports (a board's connector pins, `J1.3`). */
  predictions: z.array(Prediction).default([]),
  /** The rows of this board that cause it. */
  causes: z.array(z.string()).min(1),
  occurrence: z.partialRecord(DiagnosisContext, z.number().nonnegative()),
});
export type BoardMode = z.infer<typeof BoardMode>;

/**
 * One big part's pin-pair rows (D0198): "U1: 412 pin pairs, 3 matter". The
 * rows are all in the library (diagnosis uses every one); the table shows
 * the group and the rows that matter, and the rest when the group is opened.
 */
export const PinPairGroup = z.object({
  /** "U1.solder_bridge.pairs"; the rows' `group`. */
  id: z.string().min(1),
  ref: z.string().min(1),
  /** Catalogue id (`FailureMode.id`). */
  mode: z.string().min(1),
  /** How many pin pairs (rows) in all, and which of them matter. */
  pairs: z.number().int().nonnegative(),
  matter: z.array(z.string()).default([]),
  /** Where the neighbours came from: the footprint's pad positions, or consecutive pin numbers (FITTED). */
  neighbours: z.enum(["pads", "numbers"]),
});
export type PinPairGroup = z.infer<typeof PinPairGroup>;

export const FaultLibrary = z.preprocess(migrateFaults, z.object({
  faultsSchemaVersion: z.literal(FAULTS_SCHEMA_VERSION),
  /** The design's folder in the workspace (as in `Zhinu_Item`) and name. */
  item: z.string().optional(),
  design: z.string(),
  /** `designHash` (debug-sim.ts) at generation; rows carry their own neighbourhood `basis`. */
  designHash: z.string(),
  /** Neighbourhood id (power domain or sheet) → hash, so only changed neighbourhoods are regenerated. */
  neighbourhoods: z.record(z.string(), z.string()).default({}),
  /** Observables the library considered available (test points, connector pins, rails). */
  observables: z.array(z.object({ observable: Observable, state: OperatingState })).default([]),
  rows: z.array(FaultRow).default([]),
  /** Row ids no available observable tells apart. */
  ambiguityGroups: z.array(z.array(z.string()).min(2)).default([]),
  /** The board's roll-up (D0114, D0198): its modes as seen at its connectors. */
  boardModes: z.array(BoardMode).default([]),
  /** Big parts' pin-pair rows, one group per part and mode (v3, D0198): folded in the table, opened on demand. */
  pinPairGroups: z.array(PinPairGroup).default([]),
  generatedAt: z.string(),
  /** "simulated with ngspice 42 + rules", etc. */
  method: z.string().default(""),
}));
export type FaultLibrary = z.infer<typeof FaultLibrary>;

// ---------- Bring-up checklist ----------

/** One step of a bring-up checklist generated from the design (power rails in order, clocks, resets, interfaces). */
export const BringupStep = z.object({
  /** Stable id, also used as a test id in `FaultRow.detection.by`, e.g. "rail.3V3", "clock.Y1". */
  id: z.string().min(1),
  title: z.string().min(1),
  /** Order groups: steps in a later phase need the earlier ones to pass. */
  phase: z.enum(["inspect", "unpowered", "power", "clocks", "resets", "interfaces", "function"]),
  /** What to observe and the good unit's value; failing one drops into the diagnosis. */
  checks: z.array(Prediction).min(1),
  /** Supply settings and limits for powered steps (from knowledge: voltages, current limit). */
  supply: z.object({ rail: z.string(), volts: z.number(), currentLimit: z.number() }).optional(),
  dependsOn: z.array(z.string()).default([]),
  note: z.string().optional(),
});
export type BringupStep = z.infer<typeof BringupStep>;

export const BringupPlan = z.preprocess(migrateFaults, z.object({
  faultsSchemaVersion: z.literal(FAULTS_SCHEMA_VERSION),
  design: z.string(),
  designHash: z.string(),
  steps: z.array(BringupStep),
  generatedAt: z.string(),
}));
export type BringupPlan = z.infer<typeof BringupPlan>;

// ---------- Diagnosis ----------

/** One thing observed on a unit, from a reading, a capture, a test or a person. */
export const Observation = z.object({
  observable: Observable,
  state: OperatingState,
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional(),
  /** The person who observed it (an agent records for a person, with `recordedBy`). */
  by: z.string().min(1),
  recordedBy: z.string().optional(),
  at: z.string(),
  /** Unit log event id or capture path it came from (D0115, D0116). */
  source: z.string().optional(),
});
export type Observation = z.infer<typeof Observation>;

/** A diagnosis on one unit: the observations so far; the ranking is computed, not stored. */
export const Diagnosis = z.preprocess(migrateFaults, z.object({
  faultsSchemaVersion: z.literal(FAULTS_SCHEMA_VERSION),
  id: z.string().min(1),
  /** Unit serial (D0115), when known. */
  unit: z.string().optional(),
  item: z.string().optional(),
  context: DiagnosisContext,
  /** The library's designHash it was run against. */
  libraryHash: z.string(),
  observations: z.array(Observation).default([]),
  /** Rows a person ruled out by hand, with why. */
  ruledOut: z.array(z.object({ row: z.string(), by: z.string(), why: z.string() })).default([]),
  /** The confirmed root cause, once a person confirms it (only humans verify, D0016). */
  confirmed: z.object({ row: z.string().optional(), fault: Fault.optional(), by: z.string(), at: z.string(), repaired: z.boolean(), note: z.string().optional() }).optional(),
  closed: z.boolean().default(false),
}));
export type Diagnosis = z.infer<typeof Diagnosis>;

/** A candidate in the ranking (computed by the diagnosis engine). */
export interface Candidate {
  /** Row id, or "unknown" for the none-of-the-above hypothesis, or "A+B" for a pair. */
  row: string;
  probability: number;
  for: string[];
  against: string[];
}
