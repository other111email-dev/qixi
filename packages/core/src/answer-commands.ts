/**
 * Technician answer commands (Qixi Q0039, batch 37 H4), spread into engine.ts `commands`. Templates and hand-corrected
 * answers are knowledge nodes (answers.ts), off the undo stack like the rest of the knowledge, with provenance.
 *
 *  - `answer.template.write`: a template, new or changed (its pattern, words, chain); `lang` other than the template's
 *    own writes a stored translation instead (a person's is reviewed, an agent's waits for a person).
 *  - `answer.override`: a hand-corrected answer for one template, chain stage and language, with its reason.
 *
 * An agent may not change a template or override a person wrote (it may suggest_knowledge). Removing goes through
 * `knowledge.node.status` (retire), as for other nodes.
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used inside functions here (ES module cycle).
 */
import { z } from "zod";
import { CommandError, type CommandDef } from "./engine.ts";
import { ANSWER_OVERRIDE_KIND, ANSWER_TEMPLATE_KIND, type AnswerOverrideNode, type AnswerTemplateNode, type AnswerText, answerOverrideId, answerTemplateId, isAnswerOverride, isAnswerTemplate, slugOf, templateProblems } from "./answers.ts";
import type { Actor } from "./provenance.ts";

const Lang = z.string().regex(/^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/, "a language tag such as en, es, vi, zh-Hans");

type Nodes = Record<string, Record<string, unknown>>;
const byPerson = (d: { provenance: Record<string, { createdBy?: unknown; modifiedBy?: unknown }> }, id: string) => (d.provenance[id]?.createdBy as Actor | undefined)?.kind === "human";
const def = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

type TemplateArgs = {
  id?: string | undefined;
  title?: string | undefined;
  text?: string | undefined;
  chain?: string | null | undefined;
  lang?: string | undefined;
  question?: string | undefined;
  intro?: string | undefined;
  step?: string | undefined;
  causes?: string | undefined;
  outro?: string | undefined;
};

export const answerCommands = {
  /**
   * Write a template (new: `title`, `question`, `intro`, `step`, `causes`; an existing one by `id`: any field given
   * replaces that field). `lang` other than the template's own language stores a translation of all its words.
   * `chain: null` makes it apply to any chain. Slots are checked (answers.ts `templateProblems`).
   */
  "answer.template.write": {
    args: z.object({
      id: z.string().optional(),
      title: z.string().min(1).optional(),
      text: z.string().optional(),
      chain: z.string().min(1).nullable().optional(),
      lang: Lang.optional(),
      question: z.string().min(1).optional(),
      intro: z.string().optional(),
      step: z.string().min(1).optional(),
      causes: z.string().min(1).optional(),
      outro: z.string().optional(),
    }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      d.knowledgeNodes ??= {};
      const nodes = d.knowledgeNodes as Nodes;
      const id = a.id ?? answerTemplateId(slugOf(a.title ?? a.question ?? "template"));
      const was = nodes[id];
      if (was && !isAnswerTemplate(was)) throw new CommandError(`${id} is a ${String(was.kind)}, not an answer template`);
      // A new template never takes an id something else has (a part, a walkthrough, …): its provenance would be
      // replaced by the writer's (fixE, batch 37).
      if (!was && a.id && d.provenance[id] !== undefined) throw new CommandError(`${id} is already the id of something else; leave the id out for a new template`);
      if (a.chain && !isChainId(d.knowledgeNodes, a.chain)) throw new CommandError(`No chain ${a.chain} in this cell (chain_list gives their ids)`);
      const human = ctx.actor.kind === "human";
      const tpl = was as AnswerTemplateNode | undefined;
      // A translation: the words of another language, kept in the template.
      if (tpl && a.lang && a.lang !== tpl.lang) {
        const old = tpl.translations?.[a.lang];
        if (!human && old?.origin === "human") throw new CommandError(`A person wrote the ${a.lang} translation: an agent may suggest a change (suggest_knowledge), not replace it`);
        const words: AnswerText = def({ question: a.question ?? old?.question ?? "", intro: a.intro ?? old?.intro ?? "", step: a.step ?? old?.step ?? "", causes: a.causes ?? old?.causes ?? "", outro: a.outro ?? old?.outro });
        if (!words.question || !words.step || !words.causes) throw new CommandError(`A new ${a.lang} translation needs its question, step and causes words`);
        const problems = templateProblems(words);
        if (problems.length) throw new CommandError(`The ${a.lang} words: ${problems.join("; ")}`);
        // The step and causes words carry the numbers and places: a translation keeps every slot they use.
        for (const k of ["step", "causes"] as const) {
          const lost = slotList(tpl.template[k]).filter((s) => !slotList(words[k]).includes(s));
          if (lost.length) throw new CommandError(`The ${a.lang} ${k} words must keep the template's slots (missing ${lost.map((s) => `{${s}}`).join(" ")})`);
        }
        const by = human ? ctx.actor.id : (ctx.actor as { model?: string }).model || ctx.actor.id;
        nodes[id] = { ...tpl, translations: { ...(tpl.translations ?? {}), [a.lang]: { ...words, by, origin: human ? "human" : "ai", reviewed: human } } } as never;
        ctx.touched(id);
        return;
      }
      if (tpl && !human && byPerson(d, id)) throw new CommandError("A person wrote this template: an agent may suggest a change (suggest_knowledge), not rewrite it");
      if (!tpl && (!a.title || !a.question || !a.step || !a.causes)) throw new CommandError("A new template needs a title, its question pattern (with {stage}), and the words for a step and for the causes");
      const template: AnswerText = def({ question: a.question ?? tpl!.template.question, intro: a.intro ?? tpl?.template.intro ?? "", step: a.step ?? tpl!.template.step, causes: a.causes ?? tpl!.template.causes, outro: a.outro ?? tpl?.template.outro });
      if (template.outro === "") delete template.outro;
      const problems = templateProblems(template);
      if (problems.length) throw new CommandError(problems.join("; "));
      const chain = a.chain === null ? undefined : a.chain ?? tpl?.chain;
      const node: AnswerTemplateNode = def({
        ...(tpl ?? {}),
        id,
        kind: ANSWER_TEMPLATE_KIND,
        title: a.title ?? tpl!.title,
        text: a.text ?? tpl?.text ?? `Answers "${template.question}" by walking the chain back from the stage.`,
        chain,
        about: chain ? [{ subject: `chain:${chain}` }] : undefined,
        lang: a.lang ?? tpl?.lang ?? "en",
        template,
      }) as AnswerTemplateNode;
      if (!chain) delete node.chain, delete node.about;
      // Changed words: translations made from the old words are no longer reviewed.
      if (tpl && JSON.stringify(tpl.template) !== JSON.stringify(template) && node.translations) {
        node.translations = Object.fromEntries(Object.entries(node.translations).map(([l, x]) => [l, { ...x, reviewed: false }]));
      }
      nodes[id] = node as never;
      if (tpl) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<TemplateArgs>,

  /**
   * A hand-corrected answer for one case: the template, the chain and stage, the language, the corrected text and why.
   * `inputs` is the rendered answer's key it corrects (so it shows as written for an earlier version when they change).
   * An empty `text` retires it.
   */
  "answer.override": {
    args: z.object({
      template: z.string().min(1),
      chain: z.string().min(1),
      stage: z.string().min(1),
      lang: Lang.default("en"),
      text: z.string(),
      reason: z.string().min(1),
      inputs: z.string().optional(),
    }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      d.knowledgeNodes ??= {};
      const nodes = d.knowledgeNodes as Nodes;
      const t = nodes[a.template];
      if (!isAnswerTemplate(t)) throw new CommandError(`No answer template ${a.template}`);
      const chain = nodes[a.chain] as { stages?: { id: string; name: string }[] } | undefined;
      const stage = chain?.stages?.find((s) => s.id === a.stage);
      if (!isChainId(d.knowledgeNodes, a.chain) || !stage) throw new CommandError(`No stage ${a.stage} on chain ${a.chain}`);
      const id = answerOverrideId(a.template, a.stage, a.lang);
      const was = nodes[id];
      if (was && !isAnswerOverride(was)) throw new CommandError(`${id} is a ${String(was.kind)}, not a corrected answer`);
      if (was && ctx.actor.kind !== "human" && byPerson(d, id)) throw new CommandError("A person corrected this answer: an agent may suggest a change (suggest_knowledge), not replace theirs");
      if (!a.text.trim()) {
        if (!was) throw new CommandError("Nothing to retire: no corrected answer for this case");
        nodes[id] = { ...was, status: "retired", statusHistory: [...((was.statusHistory as unknown[]) ?? []), { status: "retired", by: ctx.actor.kind === "human" ? ctx.actor.id : (ctx.actor as { model?: string }).model ?? ctx.actor.id, at: ctx.now, why: a.reason }] } as never;
        ctx.touched(id);
        return;
      }
      const node: AnswerOverrideNode = def({
        ...((was as unknown as AnswerOverrideNode | undefined) ?? {}),
        id,
        kind: ANSWER_OVERRIDE_KIND,
        title: `Corrected answer: ${t.title} at ${stage.name} (${a.lang})`,
        text: a.text,
        reason: a.reason,
        template: a.template,
        chain: a.chain,
        stage: a.stage,
        lang: a.lang,
        inputs: a.inputs,
        about: [{ subject: a.template }, { subject: `chain:${a.chain}`, alias: stage.name }],
        status: undefined,
      }) as AnswerOverrideNode;
      nodes[id] = node as never;
      if (was) ctx.touched(id);
      else ctx.created(id);
    },
  } satisfies CommandDef<{ template: string; chain: string; stage: string; lang: string; text: string; reason: string; inputs?: string | undefined }>,
};

function isChainId(nodes: Record<string, unknown> | undefined, id: string): boolean {
  const n = nodes?.[id] as Record<string, unknown> | undefined;
  return !!n && n.kind === "chain";
}

const slotList = (s: string) => [...new Set([...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!))];
