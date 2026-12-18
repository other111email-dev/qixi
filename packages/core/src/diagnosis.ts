/**
 * Differential diagnosis (D0121, PLAN §5.19): given a design's fault library
 * (D0117) and what has been observed on one unit, rank the faults that
 * explain it, with the evidence for and against each, and say what to measure
 * next. Plain code, no model (D0009); portable (D0019).
 *
 * How it ranks (Bayes, as the D0068 runner):
 *  - Hypotheses: every library row not ruled out by hand, an "unknown"
 *    (none of the above) hypothesis that always keeps some prior mass, and
 *    pairs of rows when no single row fits well (or when one row's
 *    secondary damage is another row: the burnt part as an effect).
 *  - Prior: the row's occurrence for the context (bring-up, production,
 *    field), updated by root causes people confirmed on other units of the
 *    same design (pseudo-counts, like D0068's `effectivePriors`).
 *  - Likelihood of each observation under a row: D0068's soft `likelihood`
 *    against the row's prediction for that observable (matched by
 *    `observableKey`). A row predicts only what differs from a good unit, so
 *    where it says nothing it is taken to predict the good unit's value (from
 *    the bring-up plan), softly: absence of a prediction is weak evidence.
 *  - Unknown: a flat likelihood, a little better than a miss, worse than a fit.
 *
 * Next measurement: over every observable not yet observed, the expected
 * information gain (D0068 `informationGain`) divided by a cost that puts
 * unpowered before powered, a DMM before a scope, and powering up last when a
 * likely fault would damage the board. At the system level, swapping a board
 * with a known-good one is a measurement too (`systemLibrary`).
 */
import { type Expectation, expectationText, type Fault, faultText, informationGain, interval, likelihood, type MeasureNode, PRIOR_WEIGHT, type ProbeRef, probeText, sameFault } from "./debug.ts";
import { type Candidate, type Diagnosis, levelAbove, type DiagnosisContext, type FaultLibrary, type FaultRow, FAULTS_SCHEMA_VERSION, type Observable, type Observation, observableKey, type OperatingState, type Prediction } from "./faults.ts";
import { UNITS_DIR } from "@zhinu/kb";

/** Where a design's fault library lives, inside the design's knowledge folder (`knowledgeDirFor`, D0108; D0121; the generator writes it, D0117). */
export const FAULT_LIBRARY_PATH = "faults/library.json";
/** Where diagnoses and bring-up runs live under a unit (D0115 layout, D0121). */
export const diagnosisPath = (serial: string, id: string) => `${UNITS_DIR}/${serial}/diagnoses/${id}.json`;

/** Share of prior mass the none-of-the-above hypothesis always keeps. A design choice (FITTED), not measured. */
export const UNKNOWN_PRIOR = 0.05;
/** Unknown's likelihood for an abnormal observation (better than a miss, worse than a fit) and a normal one. */
const UNKNOWN_ABNORMAL = 0.3;
const UNKNOWN_NORMAL = 0.8;
/** A row that says nothing about an observable is taken to predict the good value; a miss then costs no more than this. */
const DEFAULT_FLOOR = 0.05;
/**
 * Prior of a pair A+B = PAIR_FACTOR · p(A) · p(B) / mean p: a second
 * independent fault of average likelihood is five times rarer than one.
 * First articles often have several faults, so not much rarer. FITTED.
 */
const PAIR_FACTOR = 0.2;
/** P(the secondary part was damaged | the primary fault): FITTED. */
const SECONDARY_P = 0.5;
/** An observation counts as explained by a hypothesis at this likelihood or better. */
const EXPLAINED = 0.5;
/** How many top single rows pairs are formed from. */
const PAIR_POOL = 12;
/** Below this posterior a row is listed as ruled out by the evidence. */
const RULED_OUT_BY_EVIDENCE = 0.002;

export const UNKNOWN = "unknown";

// ---------- Observables ----------

const GROUND = /^(GND[A-Z0-9_]*|[ADP]GND|VSS[A-Z0-9_]*|0V|EARTH|CHASSIS|SGND|PGND)$/i;
/** A ground net's name ("GND", "/GND", "AGND", "VSS"): a probe reference there is the same as none (D0117: absent ref = ground). */
export const isGround = (net: string) => GROUND.test(net.replace(/^\//, ""));

/**
 * An observable in its canonical form, so predictions and observations meet
 * whoever wrote them: net names without the leading "/", and a reference on a
 * ground net dropped (absent ref = ground, D0117).
 */
export function canonicalObservable(o: Observable): Observable {
  const ref = (r: ProbeRef): ProbeRef => ("net" in r ? { net: r.net.replace(/^\//, "") } : r);
  switch (o.type) {
    case "dc_voltage":
    case "resistance": {
      const { ref: r, ...rest } = o;
      return { ...rest, at: ref(o.at), ...(r && !("net" in r && isGround(r.net)) ? { ref: ref(r) } : {}) };
    }
    case "waveform": return { ...o, at: ref(o.at) };
    case "supply_current": return { ...o, rail: o.rail.replace(/^\//, "") };
    default: return o;
  }
}

/** Key for matching: canonical observable; test results match by id whatever the state (a step's pass/fail is one fact). */
export function matchKey(o: Observable, state: OperatingState): string {
  // The generator (D0117) predicts every powered observable in powered_idle; the checklist reads clocks
  // and interfaces "running". A library can't tell the two apart on one observable, so they match as one (FITTED).
  return o.type === "test" ? `*|test|${o.id}` : observableKey(canonicalObservable(o), state === "running" ? "powered_idle" : state);
}

/** An observable with its probe points renamed through `aliases` (`observableAliases`, D0121). */
export function aliasObservable(o: Observable, aliases: Readonly<Record<string, string>>): Observable {
  // A pin is its net; a net alias (a crystal's other pin) only for waveforms: its DC levels differ.
  const ref = (r: ProbeRef, clock: boolean): ProbeRef => {
    const net = "net" in r ? r.net.replace(/^\//, "") : aliases[`pin:${r.pin}`];
    if (net === undefined) return r;
    return { net: (clock ? aliases[`net:${net}`] : undefined) ?? net };
  };
  switch (o.type) {
    case "dc_voltage":
    case "resistance": return { ...o, at: ref(o.at, false), ...(o.ref ? { ref: ref(o.ref, false) } : {}) };
    case "waveform": return { ...o, at: ref(o.at, true) };
    default: return o;
  }
}

const norm = (s: string) => s.trim().toLowerCase();
const PASS = new Set(["pass", "passed", "ok", "good", "yes", "true"]);
const FAIL = new Set(["fail", "failed", "bad", "no", "false"]);
const PRESENT = new Set(["present", "yes", "true", "1", "on", "seen"]);

/** An observation's value in the terms predictions use ("pass"/"fail", "present"/"absent", numbers). */
export function canonicalValue(o: Observable, v: number | string): number | string {
  if (o.type === "test" && typeof v === "string") return PASS.has(norm(v)) ? "pass" : FAIL.has(norm(v)) ? "fail" : v;
  if (o.type === "waveform" && o.feature === "present") return (typeof v === "number" ? v > 0 : PRESENT.has(norm(v))) ? "present" : "absent";
  if (o.type === "sense" && typeof v === "string") return norm(v);
  return v;
}

export function observableText(o: Observable): string {
  const ref = (r?: ProbeRef) => (r ? probeText(r) : "GND");
  switch (o.type) {
    case "dc_voltage": return `DC volts at ${ref(o.at)} to ${ref(o.ref)}`;
    case "resistance": return `resistance ${ref(o.at)} to ${ref(o.ref)}`;
    case "supply_current": return `current drawn from ${o.rail}`;
    case "waveform": return `${o.feature.replace("_", " ")} of the waveform at ${ref(o.at)}`;
    case "test": return `step/test ${o.id}`;
    case "sense": return `${o.kind}${o.at ? ` at ${o.at}` : ""}`;
  }
}

const stateText = (s: OperatingState) => (s === "unpowered" ? "power off" : s === "powered_idle" ? "powered, idle" : "running");

// ---------- What each row predicts ----------

/** The good unit's values, by match key (from the bring-up plan's checks). */
export type GoodValues = Map<string, Prediction>;

export function goodValues(checks: Iterable<Prediction>): GoodValues {
  const m: GoodValues = new Map();
  for (const c of checks) m.set(matchKey(c.observable, c.state), c);
  return m;
}

interface Expect {
  e: Expectation;
  /** From the row itself (true) or the good unit's value assumed for it (false). */
  explicit: boolean;
  /** It differs from the good unit (an abnormal prediction). */
  abnormal: boolean;
}

const TESTS_PASS: Expectation = { outcome: "pass", method: "estimated" };
const TESTS_FAIL: Expectation = { outcome: "fail", method: "estimated" };

/** Ids of every test or step any row is detected by, so a good unit is known to pass them. */
function knownTests(lib: Pick<FaultLibrary, "rows">): Set<string> {
  return new Set(lib.rows.flatMap((r) => r.detection.by));
}

/**
 * A bare predicted value ("0 Ω", "0 V", as the generator writes a short or a
 * dead rail, D0117) gets the tolerance a bench reading has, so 2 Ω on a
 * shorted rail fits "0 Ω" instead of ruling the short out (FITTED: meter
 * leads, traces, a regulator's leakage; not from a standard). Ranges and
 * outcomes are left alone.
 */
const ABS: Record<string, number> = { "Ω": 10, ohm: 10, V: 0.1, A: 0.005, Hz: 0 };
const REL: Record<string, number> = { "Ω": 0.1, ohm: 0.1, V: 0.05, A: 0.1, Hz: 0.01 };
export function withTolerance(e: Expectation): Expectation {
  if (e.value === undefined || e.min !== undefined || e.max !== undefined) return e;
  const u = e.unit ?? "";
  const tol = Math.max(Math.abs(e.value) * (REL[u] ?? 0.05), ABS[u] ?? 0);
  if (!(tol > 0)) return e;
  const min = u === "Ω" || u === "ohm" || u === "A" || u === "Hz" ? Math.max(0, e.value - tol) : e.value - tol;
  return { ...e, min, max: e.value + tol };
}

/** A row's expectation for an observable: its own prediction, else (tests) its detection, else the good value. */
function rowExpect(row: FaultRow | undefined, key: string, good: GoodValues, tests: Set<string>): Expect | undefined {
  const own = row?.predictions.find((p) => matchKey(p.observable, p.state) === key);
  if (own) return { e: withTolerance(own.expect), explicit: true, abnormal: true };
  if (key.startsWith("*|test|")) {
    const id = key.slice("*|test|".length);
    if (row && row.detection.by.includes(id)) return { e: TESTS_FAIL, explicit: true, abnormal: true };
    if (tests.has(id) || good.has(key)) return { e: TESTS_PASS, explicit: false, abnormal: false };
    return undefined;
  }
  const g = good.get(key);
  return g ? { e: g.expect, explicit: false, abnormal: false } : undefined;
}

/** A sense observation at a part a row's secondary damage names ("U2 hot") is explained by that row. */
function secondaryExplains(row: FaultRow, o: Observable): string | undefined {
  if (o.type !== "sense" || !o.at) return undefined;
  const at = o.at.toUpperCase();
  const s = row.secondary.find((x) => x.ref.toUpperCase() === at);
  return s ? `${s.ref} overstressed: ${s.reason}` : undefined;
}

/** A row faulting this part directly ("U2 hot" when U2 itself has failed short). */
const rowTouches = (row: FaultRow, ref: string) => row.fault.refs.some((r) => r.toUpperCase().split(".")[0] === ref.toUpperCase());

// ---------- Priors (with learning from confirmed root causes) ----------

/** A root cause a person confirmed on some unit (from a closed diagnosis), for learning priors. */
export interface ConfirmedCause {
  row?: string;
  fault?: Fault;
  context: DiagnosisContext;
  repaired: boolean;
}

/** A row's occurrence weight for a context: that context's, else the mean of the others, else a small default. */
export function occurrenceFor(row: Pick<FaultRow, "occurrence">, ctx: DiagnosisContext): number {
  const o = row.occurrence;
  if (o[ctx] !== undefined) return o[ctx]!;
  const vals = Object.values(o).filter((v): v is number => typeof v === "number");
  return vals.length ? vals.reduce((a, b) => a + b, 0) / vals.length : 0.01;
}

/**
 * Normalised priors over the rows for a context, updated by confirmed root
 * causes of the same design in the same context: p' = (W·p + c) / (W + N),
 * c = 1 per repaired confirmation of the row, ½ when the repair didn't fix it
 * (D0068's rule, per design and mode).
 */
export function learnedPriors(rows: readonly FaultRow[], ctx: DiagnosisContext, confirmed: readonly ConfirmedCause[] = []): Map<string, number> {
  const raw = rows.map((r) => [r.id, Math.max(occurrenceFor(r, ctx), 1e-9)] as const);
  const total = raw.reduce((s, [, v]) => s + v, 0) || 1;
  const counts = new Map<string, number>();
  let n = 0;
  for (const c of confirmed) {
    if (c.context !== ctx) continue;
    const row = rows.find((r) => r.id === c.row) ?? (c.fault ? rows.find((r) => sameFault(r.fault, c.fault!)) : undefined);
    if (!row) continue;
    const w = c.repaired ? 1 : 0.5;
    counts.set(row.id, (counts.get(row.id) ?? 0) + w);
    n += w;
  }
  return new Map(raw.map(([id, p]) => [id, (PRIOR_WEIGHT * (p / total) + (counts.get(id) ?? 0)) / (PRIOR_WEIGHT + n)]));
}

const CHECK_ORDER = ["disputed", "unverified", "acknowledged", "verified"] as const;
/** A row's verification (absent = unverified); of several rows the least checked. */
function leastChecked(rows: readonly FaultRow[]): NonNullable<RankedCandidate["verification"]> {
  const vs = rows.map((r) => {
    const v = r.verification;
    return { level: (v?.level ?? "unverified") as (typeof CHECK_ORDER)[number], ...(v?.by ? { by: v.by } : {}), ...(v?.note ? { note: v.note } : {}) };
  });
  return vs.sort((a, b) => CHECK_ORDER.indexOf(a.level) - CHECK_ORDER.indexOf(b.level))[0]!;
}
export const verificationText = (v: NonNullable<RankedCandidate["verification"]>) => (v.level === "unverified" ? "row unverified" : `row ${v.level}${v.by ? ` by ${v.by}` : ""}`);

// ---------- Ranking ----------

export interface RankedCandidate extends Candidate {
  kind: "single" | "pair" | "unknown";
  /** The rows (one, or two for a pair). */
  rows: string[];
  prior: number;
  /** Plain-text title: "C7 shorted (crack_short)". */
  title: string;
  /** For a pair whose second row is damage the first causes. */
  secondary?: string;
  severity?: number;
  /** Rows in one of the library's ambiguity groups with this one. */
  ambiguousWith?: string[];
  /** Whether a person checked the row (D0117 `FaultRow.verification`); a pair: the less checked of the two. Absent: no row (unknown). */
  verification?: { level: "unverified" | "acknowledged" | "verified" | "disputed"; by?: string; note?: string };
}

export interface RuledOut {
  row: string;
  title: string;
  by: string;
  why: string;
  /** "person": ruled out by hand; "evidence": its probability fell below 0.2 %. */
  how: "person" | "evidence";
}

export interface NextMeasurement {
  observable: Observable;
  state: OperatingState;
  key: string;
  bits: number;
  cost: number;
  score: number;
  /** What a good unit reads, and what the top candidates predict. */
  good?: Expectation;
  predictions: { row: string; expect: Expectation }[];
  /** e.g. "DMM ohms", "scope", "look", "swap the board". */
  instrument: string;
  why: string;
  /** Other options, best first (for the "why this one" view). */
  alternatives: { key: string; text: string; bits: number; cost: number; score: number }[];
}

export interface DiagnosisResult {
  candidates: RankedCandidate[];
  ruledOut: RuledOut[];
  next?: NextMeasurement;
  /** Share of the abnormal observations the best single row explains (1 = all of them). */
  fit: number;
  /** Whether pairs were considered, and why. */
  pairs: "none" | "secondary" | "poor-fit";
  /** Observations that matched no observable the library knows (so nothing was learned from them). */
  unmatched: string[];
  explanation: string;
}

export interface DiagnosisRankOptions {
  /** Good unit values (the bring-up plan's checks, `planChecks`). */
  good?: Iterable<Prediction>;
  /** Root causes confirmed on other units of the design, for learning priors. */
  confirmed?: readonly ConfirmedCause[];
  /** Force pairs on (true) or off (false); default: when no single row fits well. */
  pairs?: boolean;
  /** How many candidates to return (default 10; ruled-out are separate). */
  limit?: number;
  /** Probe-point aliases (`observableAliases`): pins as their nets, a crystal's pins as one clock. */
  aliases?: Readonly<Record<string, string>>;
}

const rowTitle = (r: FaultRow) => `${faultText(r.fault)} (${r.mode.split(".").pop()})`;

interface Hyp {
  id: string;
  kind: RankedCandidate["kind"];
  rows: FaultRow[];
  prior: number;
  secondary?: string;
}

/** Latest observation per match key, in canonical terms. */
function latestObservations(obs: readonly Observation[]): Map<string, { o: Observation; v: number | string }> {
  const m = new Map<string, { o: Observation; v: number | string }>();
  for (const o of obs) m.set(matchKey(o.observable, o.state), { o, v: canonicalValue(o.observable, o.value) });
  return m;
}

/** An observation is abnormal when it misses the good value (or, with none known, any row predicts it explicitly). */
function isAbnormal(key: string, v: number | string, good: GoodValues, tests: Set<string>): boolean {
  const g = rowExpect(undefined, key, good, tests);
  if (!g) return true;
  return likelihood(v, g.e) < 0.5;
}

/** Likelihood of a hypothesis for one observation, and the reason in words when it matters. */
/**
 * Likelihood of a hypothesis for one observation. `neutral`: it has no opinion
 * (no prediction, no good value to assume): it then scores like the unknown
 * hypothesis and doesn't count as explaining the reading.
 */
function hypLikelihood(h: Hyp, key: string, o: Observation, v: number | string, good: GoodValues, tests: Set<string>, abnormal: boolean): { l: number; neutral?: boolean; for?: string; against?: string } {
  const silent = { l: abnormal ? UNKNOWN_ABNORMAL : UNKNOWN_NORMAL, neutral: true };
  const what = `${observableText(o.observable)} (${stateText(o.state)}) = ${o.value}${o.unit ? ` ${o.unit}` : ""}`;
  if (h.kind === "unknown") return silent;
  // A pair: whichever row predicts something abnormal here speaks for the pair (both: the better fit).
  let best: { l: number; ex?: Expect; row: FaultRow; sec?: string } | undefined;
  for (const row of h.rows) {
    const sec = secondaryExplains(row, o.observable);
    if (sec) {
      best = { l: 1, row, sec };
      break;
    }
    const ex = rowExpect(row, key, good, tests);
    // A sense observation at a part this row faults directly fits it.
    const touches = !ex && o.observable.type === "sense" && !!o.observable.at && rowTouches(row, o.observable.at);
    if (!ex && !touches) continue;
    let l = ex ? likelihood(v, ex.e) : 0.9;
    if (ex && !ex.explicit) l = Math.max(l, DEFAULT_FLOOR);
    const cand = { l, row, ...(ex ? { ex } : {}) };
    if (!best || (ex?.abnormal && !best.ex?.abnormal) || ((ex?.abnormal ?? false) === (best.ex?.abnormal ?? false) && l > best.l)) best = cand;
  }
  if (!best) return silent;
  if (best.sec) return { l: 1, for: `${what}: explained as damage (${best.sec})` };
  const ex = best.ex;
  if (!ex) return { l: best.l };
  const pred = expectationText(ex.e);
  if (best.l >= 0.8 && (ex.abnormal || abnormal)) return { l: best.l, for: `${what}: ${h.kind === "pair" ? `${best.row.id} ` : ""}predicts ${pred}${ex.e.method === "estimated" ? " (estimated)" : ""}` };
  if (best.l < 0.3) return { l: best.l, against: `${what}: ${h.kind === "pair" ? `${best.row.id} ` : ""}${ex.explicit ? "predicts" : "would leave it at the good value,"} ${pred}` };
  return { l: best.l };
}

/** Rank the library's rows (and pairs, and unknown) against a diagnosis's observations. */
export function rankCandidates(lib: FaultLibrary, dx: Pick<Diagnosis, "observations" | "ruledOut" | "context">, opts: DiagnosisRankOptions = {}): DiagnosisResult {
  if (opts.aliases && Object.keys(opts.aliases).length) {
    const a = opts.aliases;
    const al = <T extends { observable: Observable }>(x: T): T => ({ ...x, observable: aliasObservable(x.observable, a) });
    const { aliases: _a, ...rest } = opts;
    return rankCandidates(
      { ...lib, observables: lib.observables.map(al), rows: lib.rows.map((r) => ({ ...r, predictions: r.predictions.map(al) })) },
      { ...dx, observations: dx.observations.map(al) },
      { ...rest, ...(opts.good ? { good: [...opts.good].map(al) } : {}) },
    );
  }
  const good = goodValues(opts.good ?? []);
  const tests = knownTests(lib);
  const manual = new Map(dx.ruledOut.map((r) => [r.row, r]));
  const live = lib.rows.filter((r) => !manual.has(r.id));
  const priors = learnedPriors(lib.rows, dx.context, opts.confirmed);
  const liveMass = live.reduce((s, r) => s + (priors.get(r.id) ?? 0), 0) || 1;
  const obs = latestObservations(dx.observations);
  const known = new Set<string>([
    ...lib.observables.map((x) => matchKey(x.observable, x.state)),
    ...lib.rows.flatMap((r) => r.predictions.map((p) => matchKey(p.observable, p.state))),
    ...[...tests].map((t) => `*|test|${t}`),
    ...good.keys(),
  ]);
  const unmatched: string[] = [];
  const used: [string, { o: Observation; v: number | string }, boolean][] = [];
  for (const [k, x] of obs) {
    const senseExplained = x.o.observable.type === "sense" && x.o.observable.at && lib.rows.some((r) => secondaryExplains(r, x.o.observable) || rowTouches(r, (x.o.observable as { at: string }).at));
    if (!known.has(k) && !senseExplained) {
      unmatched.push(`${observableText(x.o.observable)} (${stateText(x.o.state)})`);
      continue;
    }
    used.push([k, x, isAbnormal(k, x.v, good, tests)]);
  }

  // Singles + unknown.
  const singles: Hyp[] = live.map((r) => ({ id: r.id, kind: "single", rows: [r], prior: ((priors.get(r.id) ?? 0) / liveMass) * (1 - UNKNOWN_PRIOR) }));
  const unknown: Hyp = { id: UNKNOWN, kind: "unknown", rows: [], prior: UNKNOWN_PRIOR };
  const score = (h: Hyp) => {
    let l = 1;
    const f: string[] = [], a: string[] = [];
    let abnL = 0, abnN = 0;
    for (const [k, x, abn] of used) {
      const r = hypLikelihood(h, k, x.o, x.v, good, tests, abn);
      l *= r.l;
      if (r.for) f.push(r.for);
      if (r.against) a.push(r.against);
      if (abn) abnL += !r.neutral && r.l >= EXPLAINED ? 1 : 0, abnN++;
    }
    return { l, for: f, against: a, fit: abnN ? abnL / abnN : 1 };
  };
  const scored = new Map<string, { h: Hyp; l: number; for: string[]; against: string[]; fit: number }>();
  for (const h of [...singles, unknown]) scored.set(h.id, { h, ...score(h) });
  const bestFit = Math.max(0, ...singles.map((h) => scored.get(h.id)!.fit));

  // Pairs: a row and the damage it causes, always; any two of the best rows, when nothing fits well.
  const byId = new Map(live.map((r) => [r.id, r]));
  const pairs: Hyp[] = [];
  const seen = new Set<string>();
  const addPair = (a: FaultRow, b: FaultRow, prior: number, secondary?: string) => {
    const id = [a.id, b.id].join("+");
    if (seen.has(id) || seen.has([b.id, a.id].join("+"))) return;
    seen.add(id);
    pairs.push({ id, kind: "pair", rows: [a, b], prior, ...(secondary ? { secondary } : {}) });
  };
  for (const a of live) {
    for (const s of a.secondary) {
      for (const b of live) {
        if (b === a || !rowTouches(b, s.ref)) continue;
        if (s.mode && b.mode !== s.mode) continue;
        addPair(a, b, singles.find((x) => x.id === a.id)!.prior * SECONDARY_P, `${b.id} as damage from ${a.id}: ${s.reason}`);
      }
    }
  }
  const poor = used.some(([, , abn]) => abn) && bestFit < 1;
  const meanPrior = singles.length ? singles.reduce((s, h) => s + h.prior, 0) / singles.length : 1;
  const wantPairs = opts.pairs ?? poor;
  if (wantPairs) {
    const pool = [...singles].sort((x, y) => scored.get(y.id)!.l * y.prior - scored.get(x.id)!.l * x.prior).slice(0, PAIR_POOL);
    for (let i = 0; i < pool.length; i++) for (let j = i + 1; j < pool.length; j++) {
      const a = byId.get(pool[i]!.id)!, b = byId.get(pool[j]!.id)!;
      addPair(a, b, (PAIR_FACTOR * pool[i]!.prior * pool[j]!.prior) / meanPrior);
    }
  }
  // A pair that explains no more than its better half is no hypothesis of its own (secondary-damage pairs stay).
  for (const h of pairs) {
    const s = { h, ...score(h) };
    if (!h.secondary && s.l <= Math.max(...h.rows.map((r) => scored.get(r.id)!.l)) * 1.0001) continue;
    scored.set(h.id, s);
  }

  // Posterior.
  let total = 0;
  for (const s of scored.values()) total += s.h.prior * s.l;
  const post = (s: { h: Hyp; l: number }) => (total > 0 ? (s.h.prior * s.l) / total : 0);
  const groups = lib.ambiguityGroups;
  const all: RankedCandidate[] = [...scored.values()].map((s) => {
    const p = post(s);
    const single = s.h.kind === "single" ? s.h.rows[0]! : undefined;
    const amb = single ? groups.find((g) => g.includes(single.id))?.filter((x) => x !== single.id) : undefined;
    return {
      row: s.h.id,
      kind: s.h.kind,
      rows: s.h.rows.map((r) => r.id),
      probability: p,
      prior: s.h.prior,
      title: s.h.kind === "unknown" ? "none of the above (a fault the library doesn't have)" : s.h.rows.map(rowTitle).join(" + "),
      for: s.h.kind === "unknown" && poor ? [`no single fault in the library explains every abnormal reading (the best explains ${Math.round(bestFit * 100)} %)`, ...s.for] : s.for,
      against: s.against,
      ...(s.h.secondary ? { secondary: s.h.secondary } : {}),
      ...(single ? { severity: single.severity } : s.h.rows.length ? { severity: Math.max(...s.h.rows.map((r) => r.severity)) } : {}),
      ...(amb?.length ? { ambiguousWith: amb } : {}),
      ...(s.h.rows.length ? { verification: leastChecked(s.h.rows) } : {}),
    };
  });
  // A part that a likely fault would have damaged: say so on the part's own row (replace it, but find the cause first).
  for (const c of all) {
    if (c.kind !== "single") continue;
    const row = byId.get(c.row)!;
    for (const other of all) {
      if (other.kind !== "single" || other === c || other.probability < 0.05) continue;
      const cause = byId.get(other.row)!;
      const s = cause.secondary.find((x) => rowTouches(row, x.ref));
      if (s) c.against.push(`may be an effect of ${cause.id} (${s.reason}): find the cause before replacing ${s.ref}`);
    }
  }
  all.sort((a, b) => b.probability - a.probability || a.row.localeCompare(b.row));
  const ruledOut: RuledOut[] = [
    ...dx.ruledOut.map((r) => ({ row: r.row, title: lib.rows.find((x) => x.id === r.row) ? rowTitle(lib.rows.find((x) => x.id === r.row)!) : r.row, by: r.by, why: r.why, how: "person" as const })),
    ...all.filter((c) => c.kind === "single" && c.probability < RULED_OUT_BY_EVIDENCE && c.against.length).map((c) => ({ row: c.row, title: c.title, by: "evidence", why: c.against[0]!, how: "evidence" as const })),
  ];
  const outIds = new Set(ruledOut.map((r) => r.row));
  const limit = opts.limit ?? 10;
  const visible = all.filter((c) => !outIds.has(c.row) && (c.kind !== "pair" || c.probability >= 0.01));
  let candidates = visible.slice(0, limit);
  // The unknown hypothesis is always shown.
  if (!candidates.some((c) => c.kind === "unknown")) candidates = [...candidates.slice(0, limit - 1), all.find((c) => c.kind === "unknown")!];
  const pairsMode: DiagnosisResult["pairs"] = wantPairs ? "poor-fit" : pairs.length ? "secondary" : "none";
  const hyps = new Map([...scored.values()].map((s) => [s.h.id, s.h]));
  const next = nextMeasurement(lib, obs, all.filter((c) => !outIds.has(c.row) && c.probability > 1e-4).map((c) => ({ c, h: hyps.get(c.row)! })), good, tests);
  const result: DiagnosisResult = { candidates, ruledOut, ...(next ? { next } : {}), fit: bestFit, pairs: pairsMode, unmatched, explanation: "" };
  result.explanation = explainDiagnosis(result, used.length);
  return result;
}

// ---------- Next measurement ----------

/** Relative cost of a measurement: instrument × how far up the power sequence it is. A design choice (FITTED). */
export function measurementCost(o: Observable, state: OperatingState): { cost: number; instrument: string } {
  const inst = (() => {
    switch (o.type) {
      case "sense": return { c: 0.5, i: o.kind === "visual" ? "look (magnifier)" : o.kind === "hot" ? "touch / thermal camera" : o.kind };
      case "resistance": return { c: 1, i: "DMM ohms" };
      case "dc_voltage": return { c: 1, i: "DMM DC volts" };
      case "supply_current": return { c: 1, i: "supply current readout" };
      case "waveform": return { c: 2, i: "scope" };
      case "test": return o.id.startsWith("swap.") ? { c: 4, i: "swap the board with a known-good one" } : { c: 1.5, i: "run the step/test" };
    }
  })();
  const s = state === "unpowered" ? 1 : state === "powered_idle" ? 1.5 : 2;
  return { cost: inst.c * s, instrument: inst.i };
}

function probeOf(o: Observable): MeasureNode["probe"] {
  const gnd: ProbeRef = { net: "GND" };
  switch (o.type) {
    case "dc_voltage":
    case "resistance": return { red: o.at, black: o.ref ?? gnd };
    case "waveform": return { red: o.at, black: gnd };
    case "supply_current": return { red: { net: o.rail }, black: gnd };
    case "test": return { red: { net: o.id }, black: gnd };
    case "sense": return { red: { net: o.at ?? "board" }, black: gnd };
  }
}

function nextMeasurement(lib: FaultLibrary, observed: Map<string, unknown>, live: { c: RankedCandidate; h: Hyp }[], good: GoodValues, tests: Set<string>): NextMeasurement | undefined {
  // Every observable anyone could measure, not yet observed.
  const options = new Map<string, { observable: Observable; state: OperatingState }>();
  const add = (observable: Observable, state: OperatingState) => {
    const k = matchKey(observable, state);
    if (!observed.has(k) && !options.has(k)) options.set(k, { observable, state });
  };
  for (const x of lib.observables) add(x.observable, x.state);
  for (const g of good.values()) add(g.observable, g.state);
  for (const r of lib.rows) for (const p of r.predictions) add(p.observable, p.state);
  if (!options.size || live.length < 2) return undefined;
  const probs = new Map(live.map(({ c }) => [c.row, c.probability]));
  // Probability that a likely fault damages the board when powered (severity ≥ 8 or secondary damage predicted).
  const danger = live.reduce((s, { c, h }) => s + (h.rows.some((r) => r.severity >= 8 || r.secondary.length > 0) ? c.probability : 0), 0);
  const scoredOpts = [...options.entries()].map(([key, { observable, state }]) => {
    const exp: Record<string, Expectation> = {};
    const preds: { row: string; expect: Expectation }[] = [];
    for (const { c, h } of live) {
      if (h.kind === "unknown") continue;
      let e: Expect | undefined;
      for (const r of h.rows) {
        const x = rowExpect(r, key, good, tests);
        if (x && (!e || (x.abnormal && !e.abnormal))) e = x;
      }
      if (e) {
        exp[c.row] = e.e;
        if (e.abnormal && preds.length < 6) preds.push({ row: c.row, expect: e.e });
      }
    }
    const node: MeasureNode = { id: key, probe: probeOf(observable), instrument: "", quantity: observable.type, unit: "", conditions: { power: state === "unpowered" ? "off" : "on" }, expectedByHypothesis: exp, branches: [] };
    const bits = informationGain(node, probs);
    const { cost: base, instrument } = measurementCost(observable, state);
    const cost = state === "unpowered" ? base : base * (1 + 3 * danger);
    const g = rowExpect(undefined, key, good, tests);
    return { key, observable, state, bits, cost, score: bits / cost, instrument, preds, ...(g && !key.startsWith("*|test|") ? { good: g.e } : {}) };
  }).filter((x) => x.bits > 1e-3).sort((a, b) => b.score - a.score || a.cost - b.cost);
  const best = scoredOpts[0];
  if (!best) return undefined;
  const why = [
    `${observableText(best.observable)}, ${stateText(best.state)}, with ${best.instrument}: ${best.bits.toFixed(2)} bits for cost ${best.cost.toFixed(1)}.`,
    ...(danger > 0.2 && best.state === "unpowered" ? [`Measured unpowered first: ${Math.round(danger * 100)} % of the likely faults could damage the board when it is powered.`] : []),
    ...(best.bits < 0.1 ? ["Little to learn from it: the library's measurements barely tell the remaining candidates apart; inspect the top candidate, or add an observable the generator can predict."] : []),
  ].join(" ");
  return {
    observable: best.observable, state: best.state, key: best.key, bits: best.bits, cost: best.cost, score: best.score,
    ...(best.good ? { good: best.good } : {}), predictions: best.preds, instrument: best.instrument, why,
    alternatives: scoredOpts.slice(1, 6).map((x) => ({ key: x.key, text: `${observableText(x.observable)} (${stateText(x.state)})`, bits: x.bits, cost: x.cost, score: x.score })),
  };
}

// ---------- Explanation ----------

const pct = (p: number) => (p >= 0.995 ? "99 %" : p < 0.01 ? "<1 %" : `${Math.round(p * 100)} %`);

export function explainDiagnosis(r: Omit<DiagnosisResult, "explanation">, observed: number): string {
  const L: string[] = [];
  L.push(observed ? `From ${observed} observation(s):` : "No observations yet; ranked by how often each fault happens.");
  for (const c of r.candidates.slice(0, 6)) {
    L.push(`  ${pct(c.probability)}  ${c.title}${c.verification ? ` [${verificationText(c.verification)}]` : ""}${c.ambiguousWith?.length ? ` (can't be told apart from ${c.ambiguousWith.join(", ")} with the available measurements)` : ""}`);
    if (c.secondary) L.push(`        ${c.secondary}`);
    for (const f of c.for.slice(0, 3)) L.push(`        for: ${f}`);
    for (const a of c.against.slice(0, 2)) L.push(`        against: ${a}`);
  }
  if (r.pairs === "poor-fit") L.push(`No single fault explains every abnormal reading (the best explains ${Math.round(r.fit * 100)} %), so pairs of faults were considered too.`);
  if (r.ruledOut.length) L.push(`Ruled out: ${r.ruledOut.slice(0, 8).map((x) => `${x.row} (${x.how === "person" ? `${x.by}: ${x.why}` : "by the readings"})`).join("; ")}`);
  if (r.unmatched.length) L.push(`Not used (the library predicts nothing there): ${r.unmatched.join("; ")}`);
  if (r.next) {
    const n = r.next;
    L.push(`Next: ${n.why}`);
    if (n.good) L.push(`  A good unit reads ${expectationText(n.good)}.`);
    for (const p of n.predictions.slice(0, 4)) L.push(`  If ${p.row}: ${expectationText(p.expect)}${p.expect.method === "estimated" ? " (estimated)" : ""}`);
  } else {
    L.push("Nothing left in the library tells the remaining candidates apart; inspect the top candidate.");
  }
  return L.join("\n");
}

// ---------- System level (D0114): boards as blocks, swap with a known-good board ----------

/**
 * A library one layer up, for an assembly: each installed board's `boardModes`
 * become rows (prefixed with the slot, "A2:3V3_out_dead"), their connector
 * predictions keep the board's pins under the slot ("A2/J1.3"), and for each
 * slot "swap with a known-good board" is a test observable: the symptom
 * follows the board for its own modes and stays for every other.
 */
export function systemLibrary(assembly: { design: string; designHash: string }, boards: { slot: string; library: FaultLibrary }[], at: string): FaultLibrary {
  const rows: FaultRow[] = [];
  const slots = boards.map((b) => b.slot);
  const prefix = (slot: string, r: ProbeRef): ProbeRef => ("pin" in r ? { pin: `${slot}/${r.pin}` } : { net: `${slot}/${r.net}` });
  const mapObs = (slot: string, o: Observable): Observable => {
    switch (o.type) {
      case "dc_voltage":
      case "resistance": return { ...o, at: prefix(slot, o.at), ...(o.ref ? { ref: prefix(slot, o.ref) } : {}) };
      case "waveform": return { ...o, at: prefix(slot, o.at) };
      default: return o;
    }
  };
  for (const b of boards) {
    for (const m of b.library.boardModes) {
      const causes = m.causes.map((c) => b.library.rows.find((r) => r.id === c)).filter((r): r is FaultRow => !!r);
      rows.push({
        id: `${b.slot}:${m.id}`,
        fault: { kind: "damaged", refs: [b.slot], detail: m.description },
        mode: `board.${m.id}`,
        origin: causes[0]?.origin ?? "part",
        // A board's modes are rows of the level above it (D0198 roll-up).
        level: levelAbove(m.level) ?? "system",
        predictions: [
          ...m.predictions.map((p) => ({ ...p, observable: mapObs(b.slot, p.observable) })),
          ...slots.map((s) => ({ observable: { type: "test" as const, id: `swap.${s}` }, state: "running" as const, expect: { outcome: s === b.slot ? "follows" : "stays", method: "estimated" as const } })),
        ],
        effects: { system: m.description },
        secondary: [],
        severity: Math.max(1, ...causes.map((r) => r.severity)),
        occurrence: m.occurrence,
        detection: { by: [], score: 5 },
        method: "reasoned",
        basis: b.library.designHash,
        evidence: `board mode of ${b.library.design}, caused by ${m.causes.join(", ")}`,
        by: causes[0]?.by ?? "generator",
      });
    }
  }
  return {
    faultsSchemaVersion: FAULTS_SCHEMA_VERSION, design: assembly.design, designHash: assembly.designHash, neighbourhoods: {},
    observables: slots.map((s) => ({ observable: { type: "test" as const, id: `swap.${s}` }, state: "running" as const })),
    rows, ambiguityGroups: [], boardModes: [], pinPairGroups: [], generatedAt: at, method: "system level from the boards' modes (D0114, D0121)",
  };
}

/** Is this observation's value inside a step check's expectation? (bring-up pass/fail) */
export function checkPasses(check: Prediction, value: number | string): boolean {
  const v = canonicalValue(check.observable, value);
  const e = check.expect;
  if (e.outcome !== undefined) return typeof v === "string" && norm(v) === norm(e.outcome);
  const iv = interval(e);
  const n = typeof v === "number" ? v : Number(v);
  return !!iv && Number.isFinite(n) && n >= iv[0] && n <= iv[1];
}
