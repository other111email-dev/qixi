/**
 * Technician answers (layer 7 of the knowledge ladder; Qixi Q0039 as extended by batch 37 H4). Portable (D0019).
 *
 *  - An **answer template** is a knowledge node (`answer-template`): a question pattern with slots ("no output at
 *    {stage}"), and text with slots for the answer's opening, each probe step, the causes at a stage, and the end.
 *    Reviewed translations of a template are knowledge too (its `translations`, a person's marked reviewed).
 *  - **Rendering is plain code** (no model): template + chain (walked backward from the stage, D0121) + the expected
 *    readings recorded on its nets and parts + the FMEA rows at each stage (Q0039, most likely first) + past cases on
 *    units → an answer. The same inputs give the same answer, word for word. Numbers come only from the knowledge
 *    (expected readings), filled in here, never invented.
 *  - Rendered answers are a **cache** (`<cell>/knowledge/derived/answers/`, git-ignored, safe to delete): each names
 *    its inputs (hashes), and is rebuilt when one changes.
 *  - A **hand-corrected answer** for one case is a knowledge node (`answer-override`) with its reason; it replaces the
 *    rendered text for that template, chain stage and language (the probe steps still come from the chain).
 *  - **Translation on the fly** (a power feature: without a model, the reviewed languages only) translates the
 *    template's text with its slots in place; every number in the template's own words is a slot too, so numbers never
 *    pass through a model (`maskForTranslation`, `unmaskTranslation`), and code fills the slots after.
 */
import type { LiveProbe, ResolvedChain, ResolvedStage } from "./chains.ts";
import { chainWalkBack, resolveChains } from "./chains.ts";
import type { NetlistResult } from "./connectivity.ts";
import { fnv1a64 } from "./debug-sim.ts";
import type { FmeaKnowledgeLine } from "./fmea.ts";
import type { Fact } from "./knowledge.ts";
import type { Project } from "./model.ts";
import type { ProbeExpected, ProbeInstrument } from "./overlays.ts";
import { settleVerification } from "./provenance.ts";

export const ANSWER_TEMPLATE_KIND = "answer-template";
export const ANSWER_OVERRIDE_KIND = "answer-override";
/** Bumped when the renderer's output changes for the same inputs (every cached answer is then rebuilt). */
export const ANSWER_RENDERER_VERSION = 1;
/** The cache of rendered answers and model translations (Q0037's rule: code rebuilds it; git-ignored). */
export const ANSWER_CACHE_DIR = "knowledge/derived/answers";
/** The question log (evidence of use, kept): one line per question asked, in the cell's production folder. */
export const QUESTION_LOG_FILE = "production/questions.jsonl";

/** The question's parameters a pattern may name (Ben's method, later.md H: stage, test point, symptom). */
export const ANSWER_PARAMS = ["stage", "testPoint", "symptom"] as const;
export type AnswerParam = (typeof ANSWER_PARAMS)[number];

/**
 * A template's words, in one language. Slots: `{stage}`, `{chain}`, `{symptom}`, `{testPoint}` everywhere; in `step`
 * also `{n}`, `{probeStage}`, `{net}`, `{expected}`, `{conditions}`, `{nextStage}`; in `causes` `{causeStage}`,
 * `{causes}`, `{cases}`.
 */
export interface AnswerText {
  question: string;
  intro: string;
  step: string;
  causes: string;
  outro?: string;
}

/** A stored translation of a template: a person's is reviewed; an agent's waits for a person. */
export interface AnswerTranslation extends AnswerText {
  by: string;
  origin: "human" | "ai";
  reviewed: boolean;
}

export interface AnswerTemplateNode {
  id: string;
  kind: typeof ANSWER_TEMPLATE_KIND;
  title: string;
  text: string;
  about?: { subject: string; alias?: string }[];
  /** The chain it is for (a chain node's id); absent: any chain of the cell. */
  chain?: string;
  /** The language of `template` (BCP 47, "en" when not said). */
  lang: string;
  template: AnswerText;
  translations?: Record<string, AnswerTranslation>;
  status?: string;
  statusHistory?: unknown[];
  links?: unknown[];
}

export interface AnswerOverrideNode {
  id: string;
  kind: typeof ANSWER_OVERRIDE_KIND;
  title: string;
  /** The corrected answer, as the person (or agent) wrote it. */
  text: string;
  reason: string;
  template: string;
  chain: string;
  stage: string;
  lang: string;
  /** The answer's inputs when it was written: when they change, the override is shown as written for an earlier version. */
  inputs?: string;
  about?: { subject: string; alias?: string }[];
  status?: string;
  statusHistory?: unknown[];
  links?: unknown[];
}

export const answerTemplateId = (slug: string) => `${ANSWER_TEMPLATE_KIND}:${slug}`;
export const answerOverrideId = (template: string, stage: string, lang: string) => `${ANSWER_OVERRIDE_KIND}:${slugOf(template.replace(/^answer-template:/, ""))}.${slugOf(stage)}.${slugOf(lang)}`;

/** A slug for ids and file names: lower case, letters, digits and dashes. */
export function slugOf(s: string): string {
  return s.normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "x";
}

export function isAnswerTemplate(n: unknown): n is AnswerTemplateNode {
  const x = n as Record<string, unknown> | undefined;
  return !!x && x.kind === ANSWER_TEMPLATE_KIND && !!x.template && typeof (x.template as AnswerText).question === "string";
}
export function isAnswerOverride(n: unknown): n is AnswerOverrideNode {
  const x = n as Record<string, unknown> | undefined;
  return !!x && x.kind === ANSWER_OVERRIDE_KIND && typeof x.template === "string" && typeof x.stage === "string";
}

export function answerTemplates(project: Project, opts: { retired?: boolean } = {}): AnswerTemplateNode[] {
  return (Object.values(project.knowledgeNodes ?? {}) as unknown[]).filter(isAnswerTemplate).filter((t) => opts.retired || t.status !== "retired")
    .sort((a, b) => a.id.localeCompare(b.id));
}
export function answerOverrides(project: Project): AnswerOverrideNode[] {
  return (Object.values(project.knowledgeNodes ?? {}) as unknown[]).filter(isAnswerOverride).filter((t) => t.status !== "retired");
}

/** The slots a text names, sorted with repeats (to check a translation kept every one). */
export function slotsOf(text: string): string[] {
  return [...text.matchAll(/\{([A-Za-z#][\w#]*)\}/g)].map((m) => m[1]!).sort();
}

const ALLOWED_SLOTS: Record<keyof AnswerText, Set<string>> = {
  question: new Set(ANSWER_PARAMS),
  intro: new Set(["stage", "chain", "symptom", "testPoint"]),
  step: new Set(["stage", "chain", "symptom", "testPoint", "n", "probeStage", "net", "expected", "conditions", "nextStage"]),
  causes: new Set(["stage", "chain", "symptom", "testPoint", "causeStage", "causes", "cases"]),
  outro: new Set(["stage", "chain", "symptom", "testPoint"]),
};

/** Problems with a template's words (unknown slots, a pattern without {stage}); empty: fine. */
export function templateProblems(t: AnswerText): string[] {
  const out: string[] = [];
  for (const k of Object.keys(ALLOWED_SLOTS) as (keyof AnswerText)[]) {
    const v = t[k];
    if (v === undefined) continue;
    for (const s of slotsOf(v)) if (!ALLOWED_SLOTS[k].has(s)) out.push(`${k}: unknown slot {${s}} (allowed: ${[...ALLOWED_SLOTS[k]].map((x) => `{${x}}`).join(" ")})`);
  }
  if (!slotsOf(t.question).includes("stage")) out.push("question: the pattern must name {stage} (the chain stage where the symptom is)");
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// Matching a question

export interface QuestionMatch {
  template: AnswerTemplateNode;
  /** The language whose pattern matched (the template's own, or a stored translation's). */
  lang: string;
  chain: ResolvedChain;
  stage: ResolvedStage;
  params: Partial<Record<AnswerParam, string>>;
}

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const norm = (s: string) => s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** A pattern as a regular expression: slots capture, spaces stretch, case and end punctuation don't matter. */
export function patternRegex(pattern: string): { re: RegExp; names: AnswerParam[] } {
  const names: AnswerParam[] = [];
  let src = "";
  let last = 0;
  for (const m of pattern.matchAll(/\{(\w+)\}/g)) {
    src += esc(norm(pattern.slice(last, m.index))).replace(/ /g, "\\s+");
    names.push(m[1] as AnswerParam);
    src += "(.+?)";
    last = m.index! + m[0].length;
  }
  src += esc(norm(pattern.slice(last))).replace(/ /g, "\\s+");
  return { re: new RegExp(`^\\s*${src}\\s*[?.!。？！]*\\s*$`, "iu"), names };
}

/** The stage a person named: by its name (exact, then a word inside it), or by its probe net. */
export function findStage(c: ResolvedChain, said: string): ResolvedStage | undefined {
  const s = norm(said).replace(/^the /, "").replace(/ stage$/, "");
  return c.stages.find((x) => norm(x.name) === s) ?? c.stages.find((x) => x.probe && norm(x.probe.replace(/^\//, "")) === s.replace(/^\//, ""))
    ?? c.stages.find((x) => norm(x.name).includes(s) && s.length >= 3);
}

/**
 * The template a question fits, with its parameters and the chain stage it names; tried in id order, the template's
 * own pattern first, then its stored translations' patterns. `why` says what came closest when nothing fits.
 */
export function matchQuestion(project: Project, question: string, netlist?: NetlistResult): { match?: QuestionMatch; why: string } {
  const q = norm(question);
  const chains = resolveChains(project, netlist);
  let why = answerTemplates(project).length ? "No template's question pattern fits these words" : "This cell has no answer templates yet";
  for (const t of answerTemplates(project)) {
    const patterns: [string, string][] = [[t.lang, t.template.question], ...Object.entries(t.translations ?? {}).map(([l, x]) => [l, x.question] as [string, string])];
    for (const [lang, pattern] of patterns) {
      const { re, names } = patternRegex(pattern);
      const m = re.exec(q);
      if (!m) continue;
      const params: Partial<Record<AnswerParam, string>> = {};
      names.forEach((n, i) => (params[n] = m[i + 1]!.trim()));
      const candidates = chains.filter((c) => !t.chain || c.id === t.chain);
      for (const c of candidates) {
        const stage = params.stage ? findStage(c, params.stage) : undefined;
        if (stage) return { match: { template: t, lang, chain: c, stage, params }, why: "" };
      }
      why = `The words fit template "${t.title}", but "${params.stage ?? ""}" is no stage of ${t.chain ? "its chain" : "any chain"} (${candidates.flatMap((c) => c.stages.map((s) => s.name)).join(", ") || "no chains"})`;
    }
  }
  return { why };
}

// ---------------------------------------------------------------------------------------------------------------------
// Rendering

/** A past case on a unit: a diagnosis where a person confirmed the root cause (its FMEA row). */
export interface PastCase { unit: string; id: string; row?: string; repaired?: boolean }

export interface AnswerCause { id: string; row: string; ref: string; mode: string; cause: string; severity?: number; verification: string; cases: PastCase[] }

export interface AnswerProbe {
  net: string;
  black?: string;
  instrument: ProbeInstrument;
  expected?: ProbeExpected;
  conditions: string[];
}

export interface AnswerStep {
  n: number;
  /** A probe step (where to measure, what to expect, where the fault is when it is right) or the last causes step. */
  kind: "probe" | "causes";
  /** The stage measured (probe) or the stage the causes are in. */
  stage: string;
  /** The stage the fault is in when this reading is right (probe steps). */
  next?: string;
  net?: string;
  /** Expected readings recorded on the net or the stage's parts: the knowledge's own words and numbers. */
  expected: { text: string; reading: string; fact: string }[];
  probe?: AnswerProbe;
  causes: AnswerCause[];
  text: string;
}

export interface RenderedAnswer {
  renderer: number;
  template: string;
  templateTitle: string;
  chain: string;
  chainTitle: string;
  stage: string;
  stageName: string;
  lang: string;
  /** Where the words came from: the template's own language, a stored translation (reviewed or not), or a model now. */
  words: { from: "template" | "translation" | "model"; reviewed: boolean; by?: string };
  params: Partial<Record<AnswerParam, string>>;
  text: string;
  steps: AnswerStep[];
  override?: { id: string; reason: string; by: string; current: boolean };
  /** What the answer was built from: a hash per input, and the whole (`key`). */
  inputs: Record<string, string>;
  key: string;
}

export interface RenderInputs {
  /** FMEA rows at a stage, most likely first (fmeaAtStage). */
  fmea(stageId: string): FmeaKnowledgeLine[];
  /** Past cases on this cell's units. */
  cases?: PastCase[];
  /** The reference net for the black probe (ground). */
  ground?: string;
  /** A probe's value read from its source by the host (Qixi Q0042: a run's .meas); without it such a probe's value is missing. */
  live?: LiveProbe;
  /** The words to use (a translation); default the template's own. */
  words?: { lang: string; text: AnswerText; from: RenderedAnswer["words"]["from"]; reviewed: boolean; by?: string };
}

const num = (v: number) => String(Number(v.toPrecision(4)));

/** "250 V (180–300 V)", "≥ 1 V": an expected reading's numbers, as recorded; "" when it has none. */
export function readingText(e: Fact["expected"]): string {
  if (!e) return "";
  const u = e.unit ? ` ${e.unit}` : "";
  const range = e.min !== undefined && e.max !== undefined ? `${num(e.min)}–${num(e.max)}${u}` : e.min !== undefined ? `≥ ${num(e.min)}${u}` : e.max !== undefined ? `≤ ${num(e.max)}${u}` : "";
  if (e.nominal !== undefined) return `${num(e.nominal)}${u}${range ? ` (${range})` : ""}`;
  return range;
}

/** The meter setting for an expected reading's quantity (DC volts unless it says AC, resistance, current, a waveform). */
export function instrumentFor(quantity: string | undefined): ProbeInstrument {
  const q = (quantity ?? "").toLowerCase();
  if (/wave|scope|frequency|ripple|signal|gain/.test(q)) return "scope";
  if (/\bac\b|rms/.test(q)) return "ac_volts";
  if (/resist|ohm/.test(q)) return "ohms";
  if (/current|amp/.test(q)) return "current";
  return "dc_volts";
}

/** The ground net for the black probe: a net named GND (or AGND, 0, VSS, …), when the cell has one. */
export function groundNet(netlist: NetlistResult): string | undefined {
  const names = netlist.nets.map((n) => n.name);
  for (const want of [/^\/?gnd$/i, /^\/?(agnd|gnda|0|vss|gnd_?\w*|\w*_gnd)$/i]) {
    const hit = names.find((n) => want.test(n));
    if (hit) return hit;
  }
  return undefined;
}

const fill = (text: string, slots: Record<string, string>) => text.replace(/\{(\w+)\}/g, (m, k: string) => (k in slots ? slots[k]! : m));

/** Stable text of a value (sorted keys), for hashing. */
function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).sort().filter((k) => (v as Record<string, unknown>)[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const hashOf = (v: unknown) => fnv1a64(stable(v));

/**
 * Render a template on a chain stage: walking the chain backward from the stage, one probe step per earlier stage
 * (its output net, the readings recorded there; when right, the fault is in the stage after it, with its FMEA rows),
 * then the causes in the first stage. Deterministic: no clock, no model; the same inputs give the same text.
 */
export function renderAnswer(project: Project, m: Pick<QuestionMatch, "template" | "chain" | "stage" | "params">, inputs: RenderInputs): RenderedAnswer {
  const t = m.template, c = m.chain, st = m.stage;
  const words = inputs.words ?? { lang: t.lang, text: t.template, from: "template" as const, reviewed: true };
  const W = words.text;
  const symptom = m.params.symptom ?? "";
  const base: Record<string, string> = { stage: st.name, chain: c.title, symptom, testPoint: m.params.testPoint ?? st.probe?.replace(/^\//, "") ?? "" };
  const idx = c.stages.findIndex((s) => s.id === st.id);
  // Earlier stages with a probe point, nearest first, and their recorded readings (chainWalkBack: never invented).
  const back = chainWalkBack(project, c, st.id, inputs.live ? { live: inputs.live } : {});
  const stageByName = new Map<string, ResolvedStage>();
  for (const s of c.stages.slice(0, idx)) if (!stageByName.has(s.name)) stageByName.set(s.name, s);
  const cases = inputs.cases ?? [];
  const causesAt = (stageId: string): AnswerCause[] => inputs.fmea(stageId).map((l) => ({
    id: l.id, row: l.row, ref: l.ref, mode: l.mode, cause: l.cause, ...(l.severity !== undefined ? { severity: l.severity } : {}), verification: l.verification,
    cases: cases.filter((x) => x.row === l.row),
  }));
  const causeText = (cs: AnswerCause[]) => cs.length ? cs.map((x) => `${x.ref} ${x.mode}${x.cause ? ` (${x.cause})` : ""}`).join("; ") : "no FMEA rows recorded at this stage";
  const caseText = (cs: AnswerCause[]) => cs.flatMap((x) => x.cases.map((k) => `${k.unit} (${k.id}: ${x.ref} ${x.mode}${k.repaired ? ", repaired" : ""})`)).join("; ");

  const steps: AnswerStep[] = [];
  // The stage after each probe point: where the fault is when the reading there is right.
  let after: ResolvedStage = st;
  for (const p of back) {
    const s = stageByName.get(p.stage);
    if (!s) continue;
    // Missing / out of date said with the reading (Qixi Q0042: a probe's value comes from its source, live).
    const expected = p.expected.map((x) => ({ text: x.text, reading: x.missing ? "Missing: no value from its source yet" : `${readingText(x.expected)}${x.outOfDate ? " (from a run older than the circuit: out of date)" : ""}`, fact: x.fact }));
    const first = p.expected.find((x) => x.expected)?.expected;
    const conditions = [...new Set(p.expected.map((x) => x.expected?.condition).filter((x): x is string => !!x))];
    const probeExpected: ProbeExpected | undefined = first && (first.nominal !== undefined || first.min !== undefined || first.max !== undefined)
      ? { unit: first.unit, ...(first.nominal !== undefined ? { value: first.nominal } : {}), ...(first.min !== undefined ? { min: first.min } : {}), ...(first.max !== undefined ? { max: first.max } : {}) }
      : undefined;
    // A nominal with a range: the probe card shows the range (no tolerance is made up from it).
    if (probeExpected && probeExpected.value !== undefined && (probeExpected.min !== undefined || probeExpected.max !== undefined)) delete probeExpected.value;
    const causes = causesAt(after.id);
    const n = steps.length + 1;
    const slots = { ...base, n: String(n), probeStage: s.name, net: p.net.replace(/^\//, ""), nextStage: after.name, expected: expected.length ? expected.map((x) => (x.reading ? `${x.reading} (${x.text})` : x.text)).join("; ") : "no expected reading recorded", conditions: conditions.join("; ") || "as recorded", causeStage: after.name, causes: causeText(causes), cases: caseText(causes) };
    steps.push({
      n, kind: "probe", stage: s.name, next: after.name, net: p.net, expected,
      probe: { net: p.net, ...(inputs.ground ? { black: inputs.ground } : {}), instrument: instrumentFor(first?.quantity), ...(probeExpected ? { expected: probeExpected } : {}), conditions },
      causes,
      text: fill(W.step, slots),
    });
    after = s;
  }
  // The last step: the fault is in the first stage reached (or the stage itself when nothing comes before it).
  {
    const causes = causesAt(after.id);
    const n = steps.length + 1;
    steps.push({ n, kind: "causes", stage: after.name, expected: [], causes, text: fill(W.causes, { ...base, causeStage: after.name, causes: causeText(causes), cases: caseText(causes) }) });
  }
  const text = [fill(W.intro, base), ...steps.map((s) => s.text), ...(W.outro ? [fill(W.outro, base)] : [])].filter((x) => x.trim()).join("\n");

  const inputsOf: Record<string, string> = {
    renderer: String(ANSWER_RENDERER_VERSION),
    template: hashOf({ template: t.template, translations: t.translations, chain: t.chain, lang: t.lang }),
    words: hashOf(words),
    chain: hashOf({ id: c.id, title: c.title, stages: c.stages.map((s) => ({ id: s.id, name: s.name, probe: s.probe, parts: s.parts })), outOfDate: c.outOfDate }),
    readings: hashOf(steps.map((s) => s.expected)),
    fmea: hashOf(steps.map((s) => s.causes.map((x) => ({ ...x, cases: undefined })))),
    cases: hashOf(cases),
    params: hashOf(m.params),
    ground: inputs.ground ?? "",
  };
  const out: RenderedAnswer = {
    renderer: ANSWER_RENDERER_VERSION,
    template: t.id, templateTitle: t.title, chain: c.id, chainTitle: c.title, stage: st.id, stageName: st.name,
    lang: words.lang, words: { from: words.from, reviewed: words.reviewed, ...(words.by ? { by: words.by } : {}) },
    params: m.params, text, steps, inputs: inputsOf, key: hashOf(inputsOf),
  };
  // A hand-corrected answer for this template, stage and language replaces the text, with its reason.
  const ov = answerOverrides(project).find((o) => o.template === t.id && o.chain === c.id && o.stage === st.id && o.lang === words.lang);
  if (ov) {
    const p = project.provenance[ov.id];
    const by = p?.createdBy ? (p.createdBy.kind === "human" ? p.createdBy.id : (p.createdBy as { model?: string }).model ?? p.createdBy.id) : "?";
    out.override = { id: ov.id, reason: ov.reason, by, current: !ov.inputs || ov.inputs === out.key };
    out.text = ov.text;
    out.inputs.override = hashOf({ text: ov.text, reason: ov.reason });
    out.key = hashOf(out.inputs);
  }
  return out;
}

/** Who wrote and verified a template, in words ("verified by Ben", "2 models agree, no person yet", …). */
export function templateVerification(project: Project, id: string): string {
  return settleVerification(project.provenance[id]?.verification).label;
}

// ---------------------------------------------------------------------------------------------------------------------
// Translation with the numbers kept out of the model's hands

/**
 * A template's words ready for a model to translate: every number in them becomes a slot `{#k}` (so no number passes
 * through the model), slots stay as they are. `unmaskTranslation` puts the numbers back and refuses a translation
 * that lost, added or changed a slot.
 */
export function maskForTranslation(t: AnswerText): { masked: AnswerText; numbers: string[] } {
  const numbers: string[] = [];
  const mask = (s: string) => s.replace(/\{\w+\}|[-+]?\d+(?:[.,]\d+)*(?:[eE][-+]?\d+)?/g, (m) => {
    if (m.startsWith("{")) return m;
    numbers.push(m);
    return `{#${numbers.length - 1}}`;
  });
  const masked: AnswerText = { question: mask(t.question), intro: mask(t.intro), step: mask(t.step), causes: mask(t.causes), ...(t.outro !== undefined ? { outro: mask(t.outro) } : {}) };
  return { masked, numbers };
}

export function unmaskTranslation(masked: AnswerText, translated: Partial<AnswerText>, numbers: string[]): { text?: AnswerText; problems: string[] } {
  const problems: string[] = [];
  const out: Partial<AnswerText> = {};
  for (const k of ["question", "intro", "step", "causes", "outro"] as const) {
    const src = masked[k];
    if (src === undefined) continue;
    const tr = translated[k];
    if (typeof tr !== "string" || !tr.trim()) {
      problems.push(`${k}: missing in the translation`);
      continue;
    }
    if (slotsOf(src).join(",") !== slotsOf(tr).join(",")) problems.push(`${k}: the slots changed (${slotsOf(src).join(" ")} → ${slotsOf(tr).join(" ")})`);
    // A digit outside a slot is a number the model wrote itself: refused.
    if (/\d/.test(tr.replace(/\{[\w#]+\}/g, ""))) problems.push(`${k}: the translation has a number of its own`);
    out[k] = tr.replace(/\{#(\d+)\}/g, (_, i: string) => numbers[Number(i)] ?? "");
  }
  return problems.length ? { problems } : { text: out as AnswerText, problems };
}

/**
 * The `probe.show` command for one step's probe (the shared red / black probe markers, D0340): net anchors, so the
 * layout picks the best pad and the 3D board follows. The first of several replaces earlier probes.
 */
export function answerProbeCommand(p: AnswerProbe, replace: boolean, note?: string) {
  return {
    type: "probe.show" as const,
    args: {
      red: { anchor: { type: "net" as const, name: p.net } },
      ...(p.black ? { black: { anchor: { type: "net" as const, name: p.black } } } : {}),
      instrument: p.instrument,
      ...(p.expected ? { expected: p.expected } : {}),
      conditions: p.conditions,
      ...(note ? { note } : {}),
      replace,
    },
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// The question log

export interface QuestionLogLine {
  at: string;
  question: string;
  lang: string;
  /** Who asked: a person's handle, or an agent's model id. */
  by: string;
  /** How it was answered: from a template, a person's corrected answer, by an agent from the chain and FMEA, or not. */
  answered: "template" | "override" | "agent" | "none";
  template?: string;
  chain?: string;
  stage?: string;
  /** The cache: the answer was there and current, rebuilt, or new. */
  cache?: "hit" | "rebuilt" | "new";
  /** Where the words came from (template, stored translation, a model now). */
  words?: RenderedAnswer["words"]["from"];
  unit?: string;
  why?: string;
}
