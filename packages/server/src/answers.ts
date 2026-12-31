/**
 * Technician answers on the server (Qixi Q0039 as extended by batch 37 H4; add-on `answers`). Templates and corrected
 * answers are knowledge (core answers.ts, written by commands); here: answering a question (match, render through the
 * cache), translating on the fly with the configured model (numbers kept out of it, a power feature: without a model,
 * the reviewed languages only), the cache in `<cell>/knowledge/derived/answers/` (rebuilt when an input changes, safe to
 * delete) and the question log in `<cell>/production/questions.jsonl` (evidence of use, appended).
 */
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import {
  type Actor, ANSWER_CACHE_DIR, type AnswerContext, type AnswersMethods, type AnswerTemplateNode, type AnswerText, answerTemplates, computeNetlist, type DiagnosisContext, type Engine, type FaultLibrary,
  fmeaAtStage, groundNet, hashOf, maskForTranslation, matchQuestion, type PastCase, QUESTION_LOG_FILE, type QuestionLogLine, type RenderedAnswer, renderAnswer, type RenderInputs, resolveChains, findStage,
  type LiveProbe, type ResolvedChain, type ResolvedStage, slugOf, templateVerification, unmaskTranslation,
  withoutAsk,
} from "@zhinu/core";
import { placeOf } from "./workspace.ts";
import { probeLiveValue } from "./probe-live.ts";

type Handlers = { [M in keyof AnswersMethods]: (params: AnswersMethods[M]["params"], client: { actor: Actor }) => Promise<AnswersMethods[M]["result"]> };

export interface AnswersHost {
  engine(): Engine;
  /** The open cell's folder (absolute), when it has one. */
  dir(): string | undefined;
  /** The fault library (for the FMEA rows' effects and priors), when generated. */
  library(): Promise<FaultLibrary | undefined>;
  /** Root causes people confirmed on this cell's units (closed diagnoses), when the bring-up add-on is on. */
  cases(): Promise<PastCase[]>;
  /**
   * Translate a template's words (numbers already slots) with the configured model; throws when no model is set up.
   * Returns the model's words and who it was.
   */
  translate?(words: AnswerText, lang: string): Promise<{ words: Partial<AnswerText>; model: string }>;
  changed(): void;
  filesChanged?(): void;
}

const who = (a: Actor) => (a.kind === "human" ? a.id : a.model || a.id);

function writeAtomic(file: string, text: string) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

/** A model's answer as the template's words: the JSON object in it. */
export function parseTranslation(text: string): Partial<AnswerText> {
  const from = text.indexOf("{"), to = text.lastIndexOf("}");
  const json = from >= 0 && to > from ? text.slice(from, to + 1) : undefined;
  if (!json) throw new Error("The model's answer has no JSON object");
  const o = JSON.parse(json) as Record<string, unknown>;
  const out: Partial<AnswerText> = {};
  for (const k of ["question", "intro", "step", "causes", "outro"] as const) if (typeof o[k] === "string") out[k] = o[k] as string;
  return out;
}

export const TRANSLATE_SYSTEM = "You translate short troubleshooting text for electronics technicians. Keep every {slot} exactly as written (including {#0}-style ones), add no numbers of your own, keep it plain. Answer with one JSON object with the same keys, nothing else.";
export const translatePrompt = (w: AnswerText, lang: string) => `Translate the values of this JSON object into the language with the tag "${lang}":\n${JSON.stringify(w, null, 2)}`;

export function answersHandlers(host: AnswersHost): Handlers {
  /** The cell's own folder (the open view's dir is inside it; `knowledge/` resolves to the cell's, Q0037). */
  const cellDir = () => {
    const d = host.dir();
    return d ? dirname(placeOf(d, "knowledge")) : undefined;
  };
  /** Probes' values from their runs in the open cell (Qixi Q0042), read live. */
  const liveOf = (): LiveProbe => {
    const cell = cellDir();
    return (f) => (cell ? probeLiveValue(cell, f.probe) : undefined);
  };
  const cacheDir = () => {
    const d = host.dir();
    return d ? placeOf(d, ANSWER_CACHE_DIR) : undefined;
  };

  /** The words for a language: the template's, a stored translation, a model translation (cached), else the template's with a note. */
  async function wordsFor(t: AnswerTemplateNode, lang: string | undefined): Promise<{ words: RenderInputs["words"]; note?: string }> {
    if (!lang || lang === t.lang) return { words: { lang: t.lang, text: t.template, from: "template", reviewed: true } };
    const tr = t.translations?.[lang];
    if (tr) return { words: { lang, text: tr, from: "translation", reviewed: tr.reviewed, by: tr.by } };
    const src = hashOf(t.template);
    const dir = cacheDir();
    const file = dir ? join(dir, "translations", `${slugOf(t.id.replace(/^answer-template:/, ""))}.${slugOf(lang)}.json`) : undefined;
    if (file && existsSync(file)) {
      try {
        const c = JSON.parse(readFileSync(file, "utf8")) as { source: string; model: string; words: AnswerText };
        if (c.source === src) return { words: { lang, text: c.words, from: "model", reviewed: false, by: c.model } };
      } catch {
        // a broken cache file is rebuilt
      }
    }
    if (!host.translate) return { words: { lang: t.lang, text: t.template, from: "template", reviewed: true }, note: `No ${lang} words for this template and no model to translate them: answered in ${t.lang}.` };
    const { masked, numbers } = maskForTranslation(t.template);
    let got: { words: Partial<AnswerText>; model: string };
    try {
      got = await host.translate(masked, lang);
    } catch (e) {
      return { words: { lang: t.lang, text: t.template, from: "template", reviewed: true }, note: `No ${lang} words for this template (${e instanceof Error ? withoutAsk(e.message) : String(e)}): answered in ${t.lang}.` };
    }
    const back = unmaskTranslation(masked, got.words, numbers);
    if (!back.text) return { words: { lang: t.lang, text: t.template, from: "template", reviewed: true }, note: `The ${lang} translation by ${got.model} was refused (${back.problems.join("; ")}): answered in ${t.lang}.` };
    if (file) writeAtomic(file, `${JSON.stringify({ source: src, model: got.model, lang, madeBy: "model", reviewed: false, words: back.text }, null, 2)}\n`);
    return { words: { lang, text: back.text, from: "model", reviewed: false, by: got.model }, note: `Translated into ${lang} by ${got.model}, not reviewed by a person.` };
  }

  /** Render through the cache: the stored answer when its inputs are the same, else rendered and stored. */
  async function render(t: AnswerTemplateNode, c: ResolvedChain, st: ResolvedStage, params: RenderedAnswer["params"], lang: string | undefined, context: DiagnosisContext | undefined): Promise<{ answer: RenderedAnswer; cache: "hit" | "rebuilt" | "new"; note?: string }> {
    const state = host.engine().state;
    const lib = await host.library();
    const nl = computeNetlist(state);
    const { words, note } = await wordsFor(t, lang);
    const answer = renderAnswer(state, { template: t, chain: c, stage: st, params }, { fmea: (id) => fmeaAtStage(state, c, id, lib, context ?? "production"), cases: await host.cases(), ...(groundNet(nl) ? { ground: groundNet(nl)! } : {}), ...(words ? { words } : {}), live: liveOf() });
    const dir = cacheDir();
    if (!dir) return { answer, cache: "new", ...(note ? { note } : {}) };
    const file = join(dir, slugOf(t.id.replace(/^answer-template:/, "")), `${slugOf(c.id)}.${slugOf(st.id)}.${slugOf(answer.lang)}.json`);
    let cache: "hit" | "rebuilt" | "new" = "new";
    if (existsSync(file)) {
      try {
        const old = JSON.parse(readFileSync(file, "utf8")) as RenderedAnswer;
        if (old.key === answer.key) return { answer: old, cache: "hit", ...(note ? { note } : {}) };
        cache = "rebuilt";
      } catch {
        cache = "rebuilt";
      }
    }
    writeAtomic(file, `${JSON.stringify(answer, null, 2)}\n`);
    host.filesChanged?.();
    return { answer, cache, ...(note ? { note } : {}) };
  }

  const logLine = (line: QuestionLogLine) => {
    const d = cellDir();
    if (!d) return;
    const f = join(d, QUESTION_LOG_FILE);
    mkdirSync(dirname(f), { recursive: true });
    appendFileSync(f, `${JSON.stringify(line)}\n`);
  };

  return {
    "answers.templates": async () => {
      const state = host.engine().state;
      const chains = new Map(resolveChains(state).map((c) => [c.id, c.title]));
      return {
        templates: answerTemplates(state).map((t) => {
          const p = state.provenance[t.id]?.createdBy;
          return {
            id: t.id, title: t.title, question: t.template.question, ...(t.chain ? { chain: t.chain, ...(chains.get(t.chain) ? { chainTitle: chains.get(t.chain)! } : {}) } : {}), lang: t.lang,
            translations: Object.entries(t.translations ?? {}).map(([lang, x]) => ({ lang, reviewed: x.reviewed, by: x.by })),
            verification: templateVerification(state, t.id), by: p ? (p.kind === "human" ? p.id : ((p as { model?: string }).model ?? p.id)) : "?",
          };
        }),
      };
    },

    "answers.ask": async ({ question, lang, unit, context, agent }, client) => {
      const state = host.engine().state;
      const at = new Date().toISOString();
      const base = { at, question, lang: lang ?? "en", by: who(client.actor), ...(unit ? { unit } : {}) };
      const { match, why } = matchQuestion(state, question);
      if (match) {
        const r = await render(match.template, match.chain, match.stage, match.params, lang, context);
        const answered = r.answer.override ? "override" : "template";
        logLine({ ...base, lang: r.answer.lang, answered, template: match.template.id, chain: match.chain.id, stage: match.stage.id, cache: r.cache, words: r.answer.words.from });
        host.changed();
        return { answered, answer: r.answer, cache: r.cache, ...(r.note ? { note: r.note } : {}) };
      }
      // No template: the chain and stage the question names, walked back, for an agent to answer from.
      let ctx: AnswerContext | undefined;
      const lib = await host.library();
      for (const c of resolveChains(state)) {
        const words = question.toLowerCase();
        const st = c.stages.find((s) => words.includes(s.name.toLowerCase())) ?? c.stages.find((s) => s.probe && words.includes(s.probe.replace(/^\//, "").toLowerCase()));
        const found = st ?? findStage(c, question);
        if (!found) continue;
        const fallback: AnswerTemplateNode = { id: "answer-template:context", kind: "answer-template", title: "context", text: "", lang: "en", template: { question: "{stage}", intro: "", step: "Measure {net} ({probeStage}): {expected}; right there: in {nextStage}.", causes: "In {causeStage}: {causes}." } };
        const a = renderAnswer(state, { template: fallback, chain: c, stage: found, params: {} }, { fmea: (id) => fmeaAtStage(state, c, id, lib, context ?? "production"), cases: await host.cases(), live: liveOf() });
        ctx = { chain: c.id, chainTitle: c.title, stage: found.id, stageName: found.name, steps: a.steps };
        break;
      }
      logLine({ ...base, answered: agent ? "agent" : "none", why, ...(ctx ? { chain: ctx.chain, stage: ctx.stage } : {}) });
      host.changed();
      return { answered: "none", why, ...(ctx ? { context: ctx } : {}) };
    },

    "answers.render": async ({ template, stage, chain, lang, context }) => {
      const state = host.engine().state;
      const t = answerTemplates(state).find((x) => x.id === template || x.id === `answer-template:${template}`);
      if (!t) throw new Error(`No answer template ${template}`);
      const chains = resolveChains(state).filter((c) => c.id === (chain ?? t.chain) || (!chain && !t.chain));
      for (const c of chains) {
        const st = c.stages.find((s) => s.id === stage) ?? findStage(c, stage);
        if (st) return render(t, c, st, { stage: st.name }, lang, context);
      }
      throw new Error(`No stage "${stage}" on ${t.chain ? "the template's chain" : "any chain"}`);
    },

    "answers.cache": async ({ clean }) => {
      const dir = cacheDir();
      if (!dir || !existsSync(dir)) return { files: [], removed: 0 };
      const files: string[] = [];
      const walk = (d: string) => {
        for (const e of readdirSync(d, { withFileTypes: true })) {
          if (e.isDirectory()) walk(join(d, e.name));
          else if (e.name.endsWith(".json")) files.push(relative(cellDir()!, join(d, e.name)).split("\\").join("/"));
        }
      };
      walk(dir);
      if (!clean) return { files: files.sort(), removed: 0 };
      rmSync(dir, { recursive: true, force: true });
      host.filesChanged?.();
      return { files: [], removed: files.length };
    },

    "answers.log": async ({ limit }) => {
      const d = cellDir();
      const f = d ? join(d, QUESTION_LOG_FILE) : undefined;
      if (!f || !existsSync(f)) return { lines: [], total: 0 };
      const lines: QuestionLogLine[] = [];
      for (const l of readFileSync(f, "utf8").split("\n")) {
        if (!l.trim()) continue;
        try {
          lines.push(JSON.parse(l) as QuestionLogLine);
        } catch {
          // a torn last line (crash while appending) is skipped
        }
      }
      return { lines: lines.slice(-(limit ?? 200)), total: lines.length };
    },
  };
}
