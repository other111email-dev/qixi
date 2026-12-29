/**
 * Agent tools for technician answers (Qixi Q0039, batch 37 H4; add-on `answers`): answer a technician's question
 * (template first, rendered by code; else the chain walked back and its FMEA rows as context, and the agent says the
 * answer is its own), show where to probe (the same probe markers as show_probe, on the schematic, layout and 3D),
 * and write templates, their translations, and corrected answers. Registered in tools.ts with `inModule("answers", …)`.
 */
import { answerProbeCommand as probeCommand, type AnswerStep, type Project, type RenderedAnswer } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}

/** Put the probes of some steps up (all of them, or one by number); the first replaces earlier probes. */
export async function showSteps(ctx: ToolContext, steps: AnswerStep[], which: "all" | number): Promise<number> {
  const picked = steps.filter((s) => s.probe && (which === "all" || s.n === which));
  if (!picked.length) return 0;
  await ctx.call("dispatch", { commands: picked.map((s, i) => probeCommand(s.probe!, i === 0, `${s.n}. ${s.stage}`)) as never, why: `where to probe: ${which === "all" ? "every step" : `step ${which}`}` });
  return picked.length;
}

const stepLines = (steps: AnswerStep[]) => steps.map((s) => `${s.text}${s.causes.length ? `\n   FMEA rows: ${s.causes.map((c) => `${c.row}${c.severity !== undefined ? ` (S${c.severity})` : ""}, ${c.verification}`).join("; ")}` : ""}`).join("\n");

function answerText(a: RenderedAnswer, how: string): string {
  const words = a.words.from === "template" ? "" : a.words.from === "translation" ? ` Words: ${a.lang} translation by ${a.words.by}${a.words.reviewed ? " (reviewed)" : ", not reviewed by a person"}.` : ` Words: translated into ${a.lang} by ${a.words.by} now, not reviewed by a person (numbers filled by code).`;
  return [
    `${how} "${a.templateTitle}" (${a.template}) on chain "${a.chainTitle}", stage ${a.stageName}.${words}${a.override ? ` A person's corrected answer (${a.override.by}: ${a.override.reason})${a.override.current ? "" : "; written for an earlier version of this answer: check it still holds"}.` : ""}`,
    "",
    a.text,
    "",
    a.override ? `Probe steps (from the chain):\n${stepLines(a.steps)}` : `Steps with their FMEA rows:\n${stepLines(a.steps)}`,
  ].join("\n");
}

export const ANSWER_TOOLS: ToolDef[] = [
  tool(
    "technician_answer",
    "Answer a technician's troubleshooting question (\"no output at the phase splitter\") for the open cell. Tries the cell's answer templates first: a fitting one is rendered by code (no model) from the signal chain walked backward, the expected readings recorded on it and the FMEA rows at each stage, most likely first; give that answer as it is, saying it came from the template. When no template fits, you get the chain and stage the question names, walked back with readings and FMEA rows: answer from that and say the answer is yours, not a template's (the question log records it). `show`: put the probes up for one step (its number) or all steps, as Show does on the answer. Every question is logged in the cell's production/questions.jsonl.",
    {
      question: z.string().min(1).describe("The technician's words"),
      lang: z.string().optional().describe("Language tag of the answer (es, vi, …); default the template's own"),
      unit: z.string().optional().describe("The unit's serial, when the question is about one"),
      show: z.union([z.literal("all"), z.number().int().min(1)]).optional().describe("Show where to probe: \"all\" or a step number"),
    },
    async ({ question, lang, unit, show }, ctx) => {
      await design(ctx);
      const r = await ctx.call("answers.ask", { question, ...(lang ? { lang } : {}), ...(unit ? { unit } : {}), agent: true });
      if (r.answer) {
        const shown = show !== undefined ? await showSteps(ctx, r.answer.steps, show) : 0;
        return `${answerText(r.answer, r.answered === "override" ? "From a corrected answer of template" : "From template")}${r.note ? `\n\n${r.note}` : ""}${shown ? `\n\nShowing ${shown} probe point(s) on the schematic and layout.` : ""}`;
      }
      if (!r.context) return `No template answers this (${r.why}), and the question names no stage of a chain. Answer from the cell's knowledge (kb_about, chain_list, fmea_rows) and say the answer is yours, not a template's. If the question will come again, write a template (answer_template_write).`;
      const shown = show !== undefined ? await showSteps(ctx, r.context.steps, show) : 0;
      return [
        `No template answers this (${r.why}). Answer it yourself from this context and say the answer is yours (logged as an agent's answer):`,
        `Chain "${r.context.chainTitle}", from stage ${r.context.stageName} backward:`,
        stepLines(r.context.steps),
        shown ? `\nShowing ${shown} probe point(s).` : "",
        "If this kind of question comes again, write a template for it (answer_template_write).",
      ].join("\n");
    },
  ),

  tool(
    "answer_template_list",
    "The open cell's technician answer templates: question pattern, chain, languages with stored words (reviewed or not), who wrote and verified each.",
    {},
    async (_a, ctx) => {
      await design(ctx);
      const { templates } = await ctx.call("answers.templates", {});
      if (!templates.length) return "This cell has no answer templates. Write one with answer_template_write (e.g. \"no output at {stage}\").";
      return templates.map((t) => `${t.id}: "${t.question}" (${t.title}) on ${t.chainTitle ?? "any chain"}; ${t.lang}${t.translations.length ? `, + ${t.translations.map((x) => `${x.lang}${x.reviewed ? "" : " (not reviewed)"}`).join(", ")}` : ""}; by ${t.by}, ${t.verification}`).join("\n");
    },
  ),

  tool(
    "answer_template_write",
    "Write a technician answer template into the cell's knowledge, or change one (by id), or store its words in another language (lang other than the template's: your translation is kept as not reviewed until a person writes or confirms it). Slots: in question {stage} (required), {symptom}, {testPoint}; everywhere {stage} {chain} {symptom} {testPoint}; in step {n} {probeStage} {net} {expected} {conditions} {nextStage}; in causes {causeStage} {causes} {cases}. Write no numbers yourself: readings come from the knowledge through {expected}. A step runs per earlier stage (\"measure {net}: expect {expected}; if right the fault is in {nextStage}\"), causes once at the end. You can't change a template a person wrote.",
    {
      id: z.string().optional().describe("answer-template:<slug> to change one; omit for a new one"),
      title: z.string().optional(),
      chain: z.string().optional().describe("The chain's id it is for (chain_list); omit for any chain"),
      lang: z.string().optional(),
      question: z.string().optional(),
      intro: z.string().optional(),
      step: z.string().optional(),
      causes: z.string().optional(),
      outro: z.string().optional(),
      why: z.string().optional(),
    },
    async ({ why, ...a }, ctx) => {
      await design(ctx);
      const args = Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined));
      const r = await ctx.call("dispatch", { commands: [{ type: "answer.template.write", args }] as never, why: why ?? "answer template" });
      const id = a.id ?? r.created?.[0] ?? "the template";
      return `Wrote ${a.lang && a.id ? `the ${a.lang} words of ` : ""}${id} into the cell's knowledge, unverified. A person or another model verifies it. Try it with technician_answer.`;
    },
  ),

  tool(
    "answer_override",
    "Record a corrected answer for one case (a template on one chain stage, in one language): your words replace the rendered text for that case, with the reason (the probe steps still come from the chain). Use it when a person corrects an answer, quoting them, or when the rendered answer is wrong for a reason the knowledge can't express yet. An empty text retires it. You can't replace a person's corrected answer.",
    {
      template: z.string().describe("answer-template:<slug>"),
      chain: z.string().describe("The chain's id"),
      stage: z.string().describe("The stage's id (from technician_answer's answer, or chain_list)"),
      lang: z.string().default("en"),
      text: z.string(),
      reason: z.string().min(1),
    },
    async (a, ctx) => {
      await design(ctx);
      await ctx.call("dispatch", { commands: [{ type: "answer.override", args: a }] as never, why: a.reason });
      return a.text.trim() ? `Recorded the corrected answer for ${a.template} at stage ${a.stage} (${a.lang}), unverified.` : "Retired the corrected answer.";
    },
  ),
];
