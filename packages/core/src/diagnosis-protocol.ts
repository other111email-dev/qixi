/**
 * Session methods for bring-up and differential diagnosis on units (D0121),
 * merged into protocol.ts `Methods`. Runs and diagnoses belong to a unit
 * (D0115) and live in the knowledge base under `units/<serial>/`.
 */
import type { BringupRun, StepResult } from "./bringup.ts";
import type { DiagnosisResult } from "./diagnosis.ts";
import type { Fault } from "./debug.ts";
import type { BringupPlan, BringupStep, Diagnosis, DiagnosisContext, FaultLibrary, Observable, OperatingState } from "./faults.ts";
import type { LabDmmFunction, LabSupplyChannel } from "./lab-protocol.ts";
import type { PlotData } from "./plot.ts";

/** An observation as a client sends it; `by` and `at` come from the session (an agent records for its person). */
export interface ObservationInput {
  observable: Observable;
  state: OperatingState;
  value: number | string;
  unit?: string;
  /** Unit log event id or capture path. */
  source?: string;
}

export interface BringupRunView {
  run: BringupRun;
  /** The next step to do, if any. */
  next?: BringupStep;
  /** Steps waiting on a failed one. */
  blocked: { step: string; by: string[] }[];
  /** Latest result per step id. */
  results: Record<string, StepResult>;
  text: string;
}

export interface DiagnosisView {
  diagnosis: Diagnosis;
  result: DiagnosisResult;
  library: { design: string; designHash: string; rows: number; method: string; generatedAt: string; /** The design changed since the library was made. */ stale: boolean; path?: string };
  /** The run it was opened from, when it was. */
  run?: string;
  text: string;
}

export interface DiagnosisSummary {
  id: string;
  unit: string;
  context: DiagnosisContext;
  observations: number;
  top?: { row: string; title: string; probability: number };
  confirmed?: Diagnosis["confirmed"];
  closed: boolean;
  at: string;
}

/** What an agent's bench action will do, shown before a person approves it (D0116 queue). */
export interface BenchAction {
  instrument: string;
  kind: "dmm" | "scope" | "supply";
  summary: string;
}

export interface DiagnosisMethods {
  /** The bring-up checklist for a unit's design (`serial`), a design folder (`item`), or the open design. */
  "bringup.plan": { params: { serial?: string; item?: string }; result: BringupPlan & { notes: string[]; text: string } };
  /** Start a bring-up run on a unit (the plan is snapshotted into the run). `library`: diagnose failures against this one instead of the design's. */
  "bringup.run.start": { params: { serial: string; library?: FaultLibrary }; result: BringupRunView };
  "bringup.run.get": { params: { serial: string; id?: string }; result: BringupRunView };
  "bringup.run.list": { params: { serial: string }; result: { id: string; at: string; passed: number; failed: number; steps: number; closed: boolean }[] };
  /**
   * Record values (and/or a status) for a step. Numbers are logged as readings
   * on the unit. Without `status`, pass/fail is judged from the checks; a
   * `status` the values contradict is refused from an agent, and from a person
   * needs a `note` (recorded as an override). A
   * failed step opens a diagnosis (unless `diagnose: false`) seeded with the
   * run's observations.
   */
  "bringup.run.record": { params: { serial: string; id: string; step: string; values?: { check: number; value: number | string; unit?: string; source?: string; via?: string }[]; status?: "pass" | "fail" | "skipped"; note?: string; diagnose?: boolean }; result: BringupRunView & { status?: "pass" | "fail" | "skipped"; diagnosis?: DiagnosisView } };
  /** Read one check of a step from an instrument (DMM or scope), then record it. From an agent, a person approves it first. */
  "bringup.run.read": { params: { serial: string; id: string; step: string; check: number; instrument: string; channel?: number }; result: BringupRunView & { value: number | string; status?: "pass" | "fail" | "skipped"; diagnosis?: DiagnosisView; plot?: PlotData } };
  /**
   * Set a bench supply for a powered step through D0118's `lab.supply.set`:
   * checked against the plan's volts and current limit, refused while the
   * steps before it haven't passed (a person may override, with why: logged
   * on the unit), then the supply's own checks; from an agent, one approval.
   * `channel`: the supply channel (default: the one whose card limits name the rail).
   */
  "bringup.supply": { params: { serial: string; id: string; rail: string; volts: number; currentLimit: number; instrument: string; channel?: number; output?: boolean; /** A person powers up although unpowered checks haven't passed: why (agents can't). */ override?: string }; result: { message: string; channel?: LabSupplyChannel } };

  /** Open a diagnosis on a unit. `library`: use this one instead of the design's (tests, a library from elsewhere). */
  "diagnosis.start": { params: { serial: string; context?: DiagnosisContext; library?: FaultLibrary; observations?: ObservationInput[]; run?: string }; result: DiagnosisView };
  "diagnosis.get": { params: { serial: string; id: string }; result: DiagnosisView };
  "diagnosis.list": { params: { serial?: string; item?: string }; result: DiagnosisSummary[] };
  "diagnosis.observe": { params: { serial: string; id: string; observations: ObservationInput[] }; result: DiagnosisView };
  /** Waveform features (present, frequency, amplitude, dc_level, rise_time, duty) from a capture CSV, as observations at `net`. */
  "diagnosis.observeCapture": { params: { serial: string; id: string; path: string; net: string; channel?: number; state?: OperatingState }; result: DiagnosisView & { features: Record<string, number | string> } };
  /** The ranking (with pairs forced on or off). */
  "diagnosis.rank": { params: { serial: string; id: string; pairs?: boolean }; result: DiagnosisView };
  /** What to measure next, and show it as a probe overlay on the schematic and board (`show`). */
  "diagnosis.next": { params: { serial: string; id: string; show?: boolean }; result: { next?: DiagnosisResult["next"]; shown: boolean; text: string } };
  "diagnosis.ruleOut": { params: { serial: string; id: string; row: string; why: string }; result: DiagnosisView };
  /** A person confirms the root cause (only humans, D0016); feeds the design's priors. */
  "diagnosis.confirm": { params: { serial: string; id: string; row?: string; fault?: Fault; repaired: boolean; note?: string }; result: DiagnosisView };
  /**
   * Take the suggested (or a given) measurement with an instrument: a DMM
   * read, or a scope capture whose features become observations and whose
   * waveform comes back with the simulated one overlaid. From an agent, a
   * person approves it first (D0116 queue).
   */
  "diagnosis.measure": { params: { serial: string; id: string; instrument: string; observable?: Observable; state?: OperatingState; function?: LabDmmFunction; channel?: number }; result: DiagnosisView & { value: number | string; plot?: PlotData; action: BenchAction } };
}
