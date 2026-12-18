/**
 * Session methods for technician answers (Qixi Q0039, batch 37 H4; add-on `answers`), merged into protocol.ts
 * `Methods`. Templates and corrected answers are written with the commands `answer.template.write` / `answer.override`;
 * these methods answer, render (through the cache in `knowledge/derived/answers/`), and read the question log.
 */
import type { QuestionLogLine, RenderedAnswer } from "./answers.ts";
import type { DiagnosisContext } from "./faults.ts";

/** What an agent gets when no template fits: the chain walked back and the FMEA rows, to answer from (and say so). */
export interface AnswerContext {
  chain: string;
  chainTitle: string;
  stage: string;
  stageName: string;
  steps: RenderedAnswer["steps"];
}

export interface AnswerTemplateSummary {
  id: string;
  title: string;
  question: string;
  chain?: string;
  chainTitle?: string;
  lang: string;
  /** Languages with stored words, and whether a person reviewed them. */
  translations: { lang: string; reviewed: boolean; by: string }[];
  verification: string;
  by: string;
}

export interface AnswersMethods {
  /** The cell's answer templates. */
  "answers.templates": { params: Record<string, never>; result: { templates: AnswerTemplateSummary[] } };
  /**
   * Answer a technician's question: the first template whose pattern fits (and names a stage of a chain), rendered by
   * code through the cache; in `lang` from a stored translation, else translated now by the configured model (with the
   * numbers kept out of it), else the template's own words with `note` saying so. Logged in `production/questions.jsonl`.
   * Without a fitting template, `context` (a chain and stage named in the question, when found) is for an agent to
   * answer from, and the log says the agent answered (`agent: true`) or that it fell through.
   */
  "answers.ask": {
    params: { question: string; lang?: string; unit?: string; context?: DiagnosisContext; agent?: boolean };
    result: { answered: "template" | "override" | "none"; answer?: RenderedAnswer; cache?: "hit" | "rebuilt" | "new"; why?: string; note?: string; context?: AnswerContext };
  };
  /** Render one template on one chain stage (the cache as for ask; not logged). */
  "answers.render": { params: { template: string; stage: string; chain?: string; lang?: string; context?: DiagnosisContext }; result: { answer: RenderedAnswer; cache: "hit" | "rebuilt" | "new"; note?: string } };
  /** The cache of rendered answers: list it, or delete it all (`clean`); it is rebuilt on demand. */
  "answers.cache": { params: { clean?: boolean }; result: { files: string[]; removed: number } };
  /** The question log, newest last (`limit`, default 200). */
  "answers.log": { params: { limit?: number }; result: { lines: QuestionLogLine[]; total: number } };
}
