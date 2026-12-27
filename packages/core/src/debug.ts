/**
 * Cached debug trees (D0068, PLAN §5.15): debug reasoning worked out ahead of
 * time by agents (from the enriched netlist and fault simulation) and stored
 * as knowledge, so the chat answers a failing test at once, and the tree is
 * still usable with no model at all (D0009): this file is plain code.
 *
 * A tree is for one symptom (a failing test). It lists fault hypotheses with
 * priors, and measurement steps: where to put the red and black probes, with
 * what instrument, under what conditions, what each hypothesis predicts, and
 * where each outcome leads. The runner (`debugNext`) takes the readings so
 * far, updates the hypotheses' probabilities (Bayes), and says what to measure
 * next; where the tree offers alternatives it picks the step with the largest
 * expected information gain.
 *
 * Probe points are schematic refs, `{pin: "R1.2"}` or `{net: "/VREF"}`, so the
 * probe overlays (D0067) map them to pads on the board.
 *
 * Provenance (D0016): the tree's uuid and every branch id have records in
 * Project.provenance (created through the engine's `debug.*` commands);
 * readings and findings carry the person who made them. Portable (D0019).
 */
import { z } from "zod";

/** v1 (2026-11-14): first version (D0068). */
export const DEBUG_SCHEMA_VERSION = 1;

export const FaultKind = z.enum(["open", "short", "wrong_value", "missing", "reversed", "solder_bridge", "damaged"]);
export type FaultKind = z.infer<typeof FaultKind>;

export const Fault = z.object({
  kind: FaultKind,
  /** Parts ("R2"), pins ("U1.3") or nets ("/VREF") involved; a short or bridge lists both sides. */
  refs: z.array(z.string().min(1)).min(1),
  /** e.g. the wrong value ("1k"), "short" for a damaged part that fails short. */
  detail: z.string().optional(),
});
export type Fault = z.infer<typeof Fault>;

export const Hypothesis = z.object({
  id: z.string().min(1),
  fault: Fault,
  /** Before any reading, from the builder (and, over time, from findings: `effectivePriors`). */
  prior: z.number().positive(),
  rationale: z.string().default(""),
});
export type Hypothesis = z.infer<typeof Hypothesis>;

/** What a hypothesis predicts at a step: a value (± tolerance), a range, or an outcome ("beep", "LED off"). */
export const Expectation = z.object({
  value: z.number().optional(),
  min: z.number().optional(),
  max: z.number().optional(),
  outcome: z.string().optional(),
  unit: z.string().optional(),
  /** How the number was obtained; "estimated" ones are FITTED guesses by an agent. */
  method: z.enum(["simulated", "calculated", "estimated", "measured"]).default("estimated"),
});
export type Expectation = z.infer<typeof Expectation>;

export const ProbeRef = z.union([z.object({ pin: z.string().min(1) }), z.object({ net: z.string().min(1) })]);
export type ProbeRef = z.infer<typeof ProbeRef>;

/** A range (either end open) or an outcome. */
// Outcome first: zod would otherwise read {outcome} as an empty range (unknown keys are stripped).
export const When = z.union([z.object({ outcome: z.string().min(1) }), z.object({ min: z.number().optional(), max: z.number().optional() })]);
export type When = z.infer<typeof When>;

export const Branch = z
  .object({
    /** Provenance key (Project.provenance[id]); new branches start unverified. */
    id: z.string().min(1),
    when: When,
    /** The next step, or alternatives the runner chooses between by information gain. */
    next: z.union([z.string(), z.array(z.string()).min(1)]).optional(),
    conclusion: z.string().optional(),
    note: z.string().optional(),
  })
  .refine((b) => (b.next === undefined) !== (b.conclusion === undefined), "A branch leads to a next step or a conclusion (exactly one)");
export type Branch = z.infer<typeof Branch>;

export const MeasureNode = z.object({
  id: z.string().min(1),
  title: z.string().optional(),
  probe: z.object({ red: ProbeRef, black: ProbeRef }),
  /** e.g. "DMM DC volts", "DMM ohms", "scope". */
  instrument: z.string().min(1),
  quantity: z.string().min(1),
  unit: z.string().default(""),
  /** Power on/off (what fault simulation uses), and anything else ("no load", "after 1 min warm-up"). */
  conditions: z.object({ power: z.enum(["on", "off"]).default("on"), text: z.string().optional() }).default({ power: "on" }),
  /** A good board's reading, for the explanation. */
  good: Expectation.optional(),
  expectedByHypothesis: z.record(z.string(), Expectation).default({}),
  branches: z.array(Branch).default([]),
});
export type MeasureNode = z.infer<typeof MeasureNode>;

export const Conclusion = z.object({
  id: z.string().min(1),
  likelyFaults: z.array(z.string()),
  repair: z.string().min(1),
  confidence: z.number().min(0).max(1),
});
export type Conclusion = z.infer<typeof Conclusion>;

export const Symptom = z.object({
  testId: z.string().optional(),
  quantity: z.string().optional(),
  unit: z.string().optional(),
  limits: z.object({ min: z.number().optional(), max: z.number().optional() }).optional(),
  description: z.string().min(1),
});
export type Symptom = z.infer<typeof Symptom>;

/** What was actually wrong on a unit (D0068: findings update the priors). */
export const Finding = z.object({
  at: z.string(),
  /** The person who found it (e.g. the technician). */
  by: z.string(),
  recordedBy: z.string().optional(),
  fault: Fault,
  hypothesis: z.string().optional(),
  /** True: repairing it made the test pass. */
  repaired: z.boolean(),
  run: z.string().optional(),
  note: z.string().optional(),
});
export type Finding = z.infer<typeof Finding>;

export const DebugTree = z.object({
  debugSchemaVersion: z.literal(DEBUG_SCHEMA_VERSION),
  uuid: z.string().min(1),
  symptom: Symptom,
  /** `designHash` of the design the tree was built for; differs → stale (debug-sim.ts). */
  designHash: z.string(),
  root: z.union([z.string(), z.array(z.string()).min(1)]),
  hypotheses: z.array(Hypothesis).min(1),
  nodes: z.array(MeasureNode).min(1),
  conclusions: z.array(Conclusion).default([]),
  findings: z.array(Finding).default([]),
  /** How it was built ("fault simulation with ngspice 42", "estimated by qwen3 (FITTED)"). */
  method: z.string().optional(),
});
export type DebugTree = z.infer<typeof DebugTree>;

export const Reading = z.object({
  node: z.string(),
  value: z.union([z.number(), z.string()]),
  unit: z.string().optional(),
  /** The person who measured (D0068: a human reading). */
  by: z.string(),
  recordedBy: z.string().optional(),
  at: z.string(),
});
export type Reading = z.infer<typeof Reading>;

/** One debugging session on one unit: the readings taken, in order. */
export const DebugRun = z.object({
  uuid: z.string(),
  tree: z.string(),
  /** Unit serial / traveler id (D0070), when known. */
  unit: z.string().optional(),
  readings: z.array(Reading).default([]),
  closed: z.boolean().default(false),
});
export type DebugRun = z.infer<typeof DebugRun>;

export const DebugKnowledge = z.object({
  trees: z.record(z.string(), DebugTree).default({}),
  runs: z.record(z.string(), DebugRun).default({}),
});
export type DebugKnowledge = z.infer<typeof DebugKnowledge>;

// ---------- Checks ----------

/** Problems that would make the runner misbehave: dangling ids, cycles are allowed (guarded). */
export function checkTree(tree: DebugTree): string[] {
  const errs: string[] = [];
  const nodes = new Set(tree.nodes.map((n) => n.id));
  const hyps = new Set(tree.hypotheses.map((h) => h.id));
  const concl = new Set(tree.conclusions.map((c) => c.id));
  for (const r of asList(tree.root)) if (!nodes.has(r)) errs.push(`root: no step ${r}`);
  for (const n of tree.nodes) {
    for (const h of Object.keys(n.expectedByHypothesis)) if (!hyps.has(h)) errs.push(`${n.id}: no hypothesis ${h}`);
    for (const b of n.branches) {
      for (const x of b.next === undefined ? [] : asList(b.next)) if (!nodes.has(x)) errs.push(`${n.id}: branch ${b.id} → no step ${x}`);
      if (b.conclusion && !concl.has(b.conclusion)) errs.push(`${n.id}: branch ${b.id} → no conclusion ${b.conclusion}`);
    }
  }
  for (const c of tree.conclusions) for (const h of c.likelyFaults) if (!hyps.has(h)) errs.push(`conclusion ${c.id}: no hypothesis ${h}`);
  if (new Set(tree.nodes.map((n) => n.id)).size !== tree.nodes.length) errs.push("duplicate step ids");
  return errs;
}

const asList = (x: string | string[]) => (Array.isArray(x) ? x : [x]);

// ---------- Priors from findings ----------

/**
 * How many findings the builder's priors are worth (pseudo-counts). After 10
 * repaired units, field data weighs as much as the builder's estimate.
 * A design choice, not measured.
 */
export const PRIOR_WEIGHT = 10;

export const sameFault = (a: Fault, b: Fault) =>
  a.kind === b.kind && a.refs.length === b.refs.length && [...a.refs].map((r) => r.toUpperCase()).sort().join() === [...b.refs].map((r) => r.toUpperCase()).sort().join();

/** The hypothesis a fault is, if the tree has it. */
export const hypothesisFor = (tree: DebugTree, fault: Fault) => tree.hypotheses.find((h) => sameFault(h.fault, fault));

/**
 * Normalised priors, updated by findings: p' = (W·p + c) / (W + N), where c
 * counts findings of that fault (1 when the repair fixed the unit, ½ when it
 * didn't, since the fault was real but maybe not the cause).
 */
export function effectivePriors(tree: DebugTree): Map<string, number> {
  const total = tree.hypotheses.reduce((s, h) => s + h.prior, 0);
  const counts = new Map<string, number>();
  let n = 0;
  for (const f of tree.findings) {
    const id = f.hypothesis ?? hypothesisFor(tree, f.fault)?.id;
    if (!id) continue;
    const w = f.repaired ? 1 : 0.5;
    counts.set(id, (counts.get(id) ?? 0) + w);
    n += w;
  }
  return new Map(tree.hypotheses.map((h) => [h.id, (PRIOR_WEIGHT * (h.prior / total) + (counts.get(h.id) ?? 0)) / (PRIOR_WEIGHT + n)]));
}

// ---------- Likelihoods ----------

/** A reading never rules a hypothesis out completely (probes slip, meters misread); far misses only fall to a fraction of this. */
const FLOOR = 0.02;
/** A hypothesis that says nothing about a step is neither helped nor ruled out by it. */
const NO_OPINION = 0.5;
/** Tolerance around a single expected value: ±5 %, at least this much in absolute terms. */
const REL_TOL = 0.05;
const ABS_TOL = 0.02;

/** Expected interval [lo, hi] of a numeric expectation, or undefined for outcome-only ones. */
export function interval(e: Expectation): [number, number] | undefined {
  if (e.min !== undefined || e.max !== undefined) return [e.min ?? -Infinity, e.max ?? Infinity];
  if (e.value === undefined) return undefined;
  const t = Math.max(Math.abs(e.value) * REL_TOL, ABS_TOL);
  return [e.value - t, e.value + t];
}

/** How well a reading fits what a hypothesis predicts (1 = inside, falls off outside). */
export function likelihood(value: number | string, e: Expectation | undefined): number {
  if (!e) return NO_OPINION;
  if (typeof value === "string") {
    const num = Number(value);
    if (Number.isFinite(num) && value.trim() !== "") return likelihood(num, e);
    return e.outcome === undefined ? NO_OPINION : norm(e.outcome) === norm(value) ? 1 : FLOOR;
  }
  const iv = interval(e);
  if (!iv) return NO_OPINION;
  const [lo, hi] = iv;
  if (value >= lo && value <= hi) return 1;
  const d = value < lo ? lo - value : value - hi;
  const scale = Math.max(Number.isFinite(hi - lo) ? (hi - lo) / 2 : 0, Math.abs(Number.isFinite(lo) ? lo : hi) * REL_TOL, ABS_TOL);
  const l = Math.exp(-d / scale);
  if (l > FLOOR) return l;
  // Far outside: still rank by how far, in decades, so 0.3 Ω fits "short" better than "10 kΩ".
  const bound = value < lo ? lo : hi;
  const decades = Math.abs(Math.log10(Math.abs(value) + ABS_TOL) - Math.log10(Math.abs(bound) + ABS_TOL));
  return FLOOR / (1 + decades);
}

const norm = (s: string) => s.trim().toLowerCase();

export function matches(value: number | string, w: When): boolean {
  if ("outcome" in w) return typeof value === "string" && norm(value) === norm(w.outcome);
  const v = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(v) || (typeof value === "string" && value.trim() === "")) return false;
  return (w.min === undefined || v >= w.min) && (w.max === undefined || v <= w.max);
}

/** Probability that a hypothesis's reading lands in an outcome bin. */
function pBin(e: Expectation | undefined, bin: When, nBins: number): number {
  if (!e) return 1 / nBins;
  if ("outcome" in bin) return e.outcome === undefined ? 1 / nBins : norm(e.outcome) === norm(bin.outcome) ? 1 : 0;
  const iv = interval(e);
  if (!iv) return 1 / nBins;
  const lo = Math.max(iv[0], bin.min ?? -Infinity);
  const hi = Math.min(iv[1], bin.max ?? Infinity);
  if (iv[0] === iv[1]) return lo <= hi ? 1 : 0;
  if (!Number.isFinite(iv[1] - iv[0])) return lo <= hi ? 1 / nBins : 0;
  return Math.max(0, hi - lo) / (iv[1] - iv[0]);
}

const entropy = (ps: Iterable<number>) => {
  let h = 0;
  for (const p of ps) if (p > 0) h -= p * Math.log2(p);
  return h;
};

function normalise(m: Map<string, number>): Map<string, number> {
  const s = [...m.values()].reduce((a, b) => a + b, 0);
  return new Map([...m].map(([k, v]) => [k, s > 0 ? v / s : 1 / m.size]));
}

/** Outcome bins of a step: its branches, or (none) the hypotheses' distinct expectations. */
function bins(node: MeasureNode): When[] {
  if (node.branches.length) return node.branches.map((b) => b.when);
  const out: When[] = [];
  const seen = new Set<string>();
  for (const e of Object.values(node.expectedByHypothesis)) {
    const iv = interval(e);
    const w: When | undefined = iv ? { min: iv[0], max: iv[1] } : e.outcome !== undefined ? { outcome: e.outcome } : undefined;
    if (w && !seen.has(JSON.stringify(w))) seen.add(JSON.stringify(w)), out.push(w);
  }
  return out;
}

/** Expected information gain (bits) of measuring a step, over the current probabilities. */
export function informationGain(node: MeasureNode, probs: Map<string, number>): number {
  const bs = bins(node);
  if (!bs.length) return 0;
  const n = bs.length + 1;
  // joint[b][h] = P(b | h) P(h); the last bin is "anything else".
  const joint = [...bs, null].map(() => new Map<string, number>());
  for (const [h, p] of probs) {
    const e = node.expectedByHypothesis[h];
    let rest = 1;
    bs.forEach((b, i) => {
      const q = Math.min(rest, pBin(e, b, n));
      rest -= q;
      joint[i]!.set(h, q * p);
    });
    joint[bs.length]!.set(h, Math.max(0, rest) * p);
  }
  let after = 0;
  for (const j of joint) {
    const pb = [...j.values()].reduce((a, b) => a + b, 0);
    if (pb > 0) after += pb * entropy([...j.values()].map((v) => v / pb));
  }
  return Math.max(0, entropy(probs.values()) - after);
}

// ---------- Runner ----------

export interface DebugStep {
  /** "measure": do `node` next. "concluded": the tree reached a conclusion. "off_tree": a reading fits no branch: continue live, and save the path as a new branch. "stuck": nothing left to measure. */
  status: "measure" | "concluded" | "off_tree" | "stuck";
  node?: MeasureNode;
  /** Information gain of `node` and of the alternatives it was chosen from. */
  choices?: { node: string; bits: number }[];
  conclusion?: Conclusion;
  /** The step whose reading fitted no branch. */
  offTree?: { node: string; value: number | string };
  /** Remaining hypotheses, most likely first. */
  hypotheses: { id: string; fault: Fault; probability: number; prior: number }[];
  /** Steps measured so far along the tree, with the reading used. */
  path: { node: string; value: number | string; branch?: string }[];
  explanation: string;
}

/** Steps without branches conclude when one hypothesis reaches this probability. */
export const AUTO_CONCLUDE = 0.9;

/** Latest reading per step. */
const latest = (readings: readonly Pick<Reading, "node" | "value">[]) => new Map(readings.map((r) => [r.node, r.value]));

/** Hypothesis probabilities after the readings (Bayes, readings treated as independent). */
export function posterior(tree: DebugTree, readings: readonly Pick<Reading, "node" | "value">[]): Map<string, number> {
  const p = effectivePriors(tree);
  const nodes = new Map(tree.nodes.map((n) => [n.id, n]));
  for (const [id, v] of latest(readings)) {
    const n = nodes.get(id);
    if (!n) continue;
    for (const [h, ph] of p) p.set(h, ph * likelihood(v, n.expectedByHypothesis[h]));
  }
  return normalise(p);
}

/** Given a tree and the readings so far: what to measure next, how likely each fault now is, and why. */
export function debugNext(tree: DebugTree, readings: readonly Pick<Reading, "node" | "value">[] = []): DebugStep {
  const nodes = new Map(tree.nodes.map((n) => [n.id, n]));
  const values = latest(readings);
  const probs = posterior(tree, readings);
  const priors = effectivePriors(tree);
  const hypotheses = tree.hypotheses
    .map((h) => ({ id: h.id, fault: h.fault, probability: probs.get(h.id) ?? 0, prior: priors.get(h.id) ?? 0 }))
    .sort((a, b) => b.probability - a.probability);
  const path: DebugStep["path"] = [];
  const visited = new Set<string>();
  let frontier = asList(tree.root);
  const done = (s: Omit<DebugStep, "hypotheses" | "path" | "explanation">): DebugStep => {
    const step = { ...s, hypotheses, path } as DebugStep;
    step.explanation = explain(tree, step);
    return step;
  };
  for (;;) {
    const cands = frontier.filter((id) => nodes.has(id) && !visited.has(id));
    // A step the technician already measured is where the path continues.
    const measured = cands.find((id) => values.has(id));
    if (!measured) {
      if (!cands.length) return done({ status: "stuck" });
      const choices = cands.map((id) => ({ node: id, bits: informationGain(nodes.get(id)!, probs) })).sort((a, b) => b.bits - a.bits);
      return done({ status: "measure", node: nodes.get(choices[0]!.node)!, ...(cands.length > 1 ? { choices } : {}) });
    }
    visited.add(measured);
    const node = nodes.get(measured)!;
    const value = values.get(measured)!;
    if (!node.branches.length) {
      // A step without branches (e.g. straight from fault simulation): the
      // probabilities decide. Conclude once one fault is clear, else measure
      // whichever remaining step tells most.
      path.push({ node: measured, value });
      const top = hypotheses[0]!;
      if (top.probability >= AUTO_CONCLUDE) {
        return done({ status: "concluded", conclusion: { id: "auto", likelyFaults: [top.id], repair: `Check ${faultText(top.fault)}`, confidence: top.probability } });
      }
      frontier = tree.nodes.map((n) => n.id);
      continue;
    }
    const b = node.branches.find((x) => matches(value, x.when));
    path.push({ node: measured, value, ...(b ? { branch: b.id } : {}) });
    if (!b) return done({ status: "off_tree", offTree: { node: measured, value } });
    if (b.conclusion) {
      const c = tree.conclusions.find((x) => x.id === b.conclusion);
      return c ? done({ status: "concluded", conclusion: c }) : done({ status: "stuck" });
    }
    frontier = asList(b.next!);
  }
}

// ---------- Explanation (plain text, no model needed) ----------

export const probeText = (p: ProbeRef) => ("pin" in p ? p.pin : `net ${p.net}`);

export function faultText(f: Fault): string {
  const what: Record<FaultKind, string> = {
    open: "open",
    short: "shorted",
    wrong_value: "wrong value",
    missing: "missing",
    reversed: "fitted reversed",
    solder_bridge: "solder bridge",
    damaged: "damaged",
  };
  const refs = f.kind === "short" || f.kind === "solder_bridge" ? f.refs.join(" to ") : f.refs.join(", ");
  return `${refs} ${what[f.kind]}${f.detail ? ` (${f.detail})` : ""}`;
}

const num = (v: number) => (Math.abs(v) >= 1e4 || (Math.abs(v) < 1e-2 && v !== 0) ? v.toExponential(2) : String(Math.round(v * 1000) / 1000));

export function expectationText(e: Expectation, unit = ""): string {
  const u = e.unit ?? unit;
  if (e.outcome !== undefined) return e.outcome;
  if (e.min !== undefined || e.max !== undefined) {
    if (e.min === undefined) return `below ${num(e.max!)} ${u}`.trim();
    if (e.max === undefined) return `above ${num(e.min)} ${u}`.trim();
    return `${num(e.min)}–${num(e.max)} ${u}`.trim();
  }
  return e.value === undefined ? "?" : `${num(e.value)} ${u}`.trim();
}

const whenText = (w: When, unit: string) => ("outcome" in w ? `"${w.outcome}"` : expectationText({ ...w, method: "estimated" }, unit));
const pct = (p: number) => `${Math.round(p * 100)} %`;

/** Plain-text explanation of a runner result, for the chat or a technician with no model. */
export function explain(tree: DebugTree, step: Omit<DebugStep, "explanation">): string {
  const L: string[] = [];
  const t = tree.symptom;
  L.push(`Symptom: ${t.testId ? `${t.testId}: ` : ""}${t.description}`);
  for (const p of step.path) L.push(`  measured ${p.node}: ${p.value}${p.branch ? "" : " (fits no branch)"}`);
  const top = step.hypotheses.filter((h) => h.probability >= 0.01).slice(0, 5);
  L.push(`Most likely now: ${top.map((h) => `${faultText(h.fault)} ${pct(h.probability)}`).join("; ")}`);
  if (step.status === "measure" && step.node) {
    const n = step.node;
    L.push(`Next: ${n.title ?? n.id}. Red probe on ${probeText(n.probe.red)}, black on ${probeText(n.probe.black)}; ${n.instrument}, power ${n.conditions.power}${n.conditions.text ? `, ${n.conditions.text}` : ""}.`);
    if (n.good) L.push(`  A good board reads ${expectationText(n.good, n.unit)}.`);
    for (const h of top) {
      const e = n.expectedByHypothesis[h.id];
      if (e) L.push(`  If ${faultText(h.fault)}: ${expectationText(e, n.unit)}${e.method === "estimated" ? " (estimated)" : ""}`);
    }
    for (const b of n.branches) {
      const to = b.conclusion ? `conclusion: ${tree.conclusions.find((c) => c.id === b.conclusion)?.repair ?? b.conclusion}` : `then ${asList(b.next!).join(" or ")}`;
      L.push(`  Reading ${whenText(b.when, n.unit)} → ${to}`);
    }
    if (step.choices) L.push(`  Chosen for information gain: ${step.choices.map((c) => `${c.node} ${c.bits.toFixed(2)} bits`).join(", ")}`);
  } else if (step.status === "concluded" && step.conclusion) {
    const c = step.conclusion;
    L.push(`Conclusion (${pct(c.confidence)} confidence): ${c.repair}`);
    if (c.likelyFaults.length) L.push(`  Likely: ${c.likelyFaults.map((id) => tree.hypotheses.find((h) => h.id === id)).filter((h) => !!h).map((h) => faultText(h.fault)).join("; ")}`);
  } else if (step.status === "off_tree" && step.offTree) {
    L.push(`The reading ${step.offTree.value} at ${step.offTree.node} isn't covered by this tree. Continue live; the path will be saved as a new, unverified branch.`);
  } else {
    L.push("The tree has no further steps; continue live.");
  }
  return L.join("\n");
}

// ---------- Files (knowledge/debug/) ----------

/** File name for a tree: its test id, else its uuid. */
export function debugTreePath(tree: DebugTree): string {
  // The uuid is the file's own word too: an id like `../../x` would write anywhere on the next save.
  const name = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 120);
  const key = name(tree.symptom.testId ?? "") || name(tree.uuid) || "tree";
  return `knowledge/debug/${key}.json`;
}

/** Find a tree by test id (exact, case-insensitive) or by words of its description. */
export function findDebugTree(trees: Iterable<DebugTree>, query: string): DebugTree | undefined {
  const list = [...trees];
  const q = norm(query);
  const exact = list.find((t) => t.uuid === query || (t.symptom.testId !== undefined && norm(t.symptom.testId) === q));
  if (exact) return exact;
  const words = q.split(/[^a-z0-9+.-]+/).filter((w) => w.length > 1);
  if (!words.length) return undefined;
  const score = (t: DebugTree) => {
    const text = norm(`${t.symptom.testId ?? ""} ${t.symptom.description} ${t.symptom.quantity ?? ""}`);
    return words.filter((w) => text.includes(w)).length / words.length;
  };
  const best = list.map((t) => ({ t, s: score(t) })).sort((a, b) => b.s - a.s)[0];
  return best && best.s >= 0.5 ? best.t : undefined;
}
