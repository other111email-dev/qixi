/**
 * Signal chain commands (Qixi Q0038, batch 37 H2), spread into engine.ts `commands`. A chain is a knowledge node of
 * kind `chain` (chains.ts): written whole (the agent's trace and stages, or a person's edit), kept off the undo stack
 * like the rest of the knowledge, with provenance; nothing here deletes one (`knowledge.node.status` retires it, a
 * person's word). Writing a chain also rewrites the walkthroughs that play it (D0193), so they follow it.
 *
 * Note on imports: engine.ts imports this file, so CommandError is only used inside functions here (ES module cycle).
 */
import { z } from "zod";
import { CommandError, type CommandDef } from "./engine.ts";
import { CHAIN_KIND, CHAIN_KINDS, type ChainKind, type ChainNode, type ChainStage, type ChainStep, chainAbout, chainBasis, chainWalkSteps, isChainNode, resolveChain } from "./chains.ts";
import { computeNetlist } from "./connectivity.ts";
import { knowledgeIds } from "./knowledge-jsonl.ts";
import type { Project } from "./model.ts";
import type { Actor } from "./provenance.ts";

const Step = z.union([
  z.object({ pin: z.string().min(1), alias: z.string().optional() }).strict(),
  z.object({ net: z.string().min(1), alias: z.string().optional() }).strict(),
  z.object({ part: z.string().min(1), path: z.string().optional(), alias: z.string().optional(), in: z.string().min(1), out: z.string().min(1) }).strict(),
]);
const Side = z.object({ part: z.string().min(1), path: z.string().optional(), alias: z.string().optional(), pin: z.string().min(1), at: z.number().int().min(0) });
const Branch = z.object({ at: z.number().int().min(0), path: z.array(Step).min(1) });
const Stage = z.object({ id: z.string().min(1), name: z.string().min(1), from: z.number().int().min(0), to: z.number().int().min(0), text: z.string().optional() });

type ChainArgs = {
  id?: string | undefined;
  chain: ChainKind;
  title: string;
  text: string;
  path: z.output<typeof Step>[];
  side: z.output<typeof Side>[];
  branches: z.output<typeof Branch>[];
  stages: z.output<typeof Stage>[];
};

const def = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as T;

export const chainCommands = {
  /**
   * Write a chain (new, or `id` to replace one): its kind, title, text, exact path, side members, branches and stages.
   * The basis (each net's pins now) and `about` (every part and net) are filled in here. Stages must lie on the path,
   * in order; at least one. An agent may not overwrite a chain a person wrote. Status and its history are kept.
   */
  "chain.write": {
    args: z.object({
      id: z.string().optional(),
      chain: z.enum(CHAIN_KINDS),
      title: z.string().min(1),
      text: z.string().default(""),
      path: z.array(Step).min(2),
      side: z.array(Side).default([]),
      branches: z.array(Branch).default([]),
      stages: z.array(Stage).min(1),
    }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      const project = d as Project;
      d.knowledgeNodes ??= {};
      const was = a.id ? (d.knowledgeNodes[a.id] as Record<string, unknown> | undefined) : undefined;
      if (a.id && was && !isChainNode(was)) throw new CommandError(`${a.id} is a ${String(was.kind)}, not a chain`);
      // A new chain never takes an id something else has (a fact, a walkthrough, a part…): its provenance would be
      // replaced by the writer's and two lines of knowledge.jsonl would share the id (fixE, batch 37).
      if (a.id && !was && (d.provenance[a.id] !== undefined || knowledgeIds(project).has(a.id))) throw new CommandError(`${a.id} is already the id of something else; leave the id out for a new chain`);
      if (was && ctx.actor.kind !== "human" && (d.provenance[a.id!]?.createdBy as Actor | undefined)?.kind === "human") throw new CommandError("This chain was written by a person: an agent may suggest a change (suggest_knowledge), not overwrite it");
      const n = a.path.length;
      const ids = new Set<string>();
      for (const s of a.stages) {
        if (s.from > s.to) throw new CommandError(`Stage "${s.name}" runs backwards (${s.from} > ${s.to})`);
        if (s.to >= n) throw new CommandError(`Stage "${s.name}" ends past the path (step ${s.to} of ${n})`);
        if (ids.has(s.id)) throw new CommandError(`Two stages have the id ${s.id}`);
        ids.add(s.id);
      }
      for (const x of [...a.side, ...a.branches]) if (x.at >= n || !("net" in a.path[x.at]!)) throw new CommandError(`A side part or branch must hang off a net of the path (step ${x.at})`);
      const nl = computeNetlist(project);
      const id = a.id ?? ctx.newId();
      const node: ChainNode = def({
        ...(was ? { status: was.status, statusHistory: was.statusHistory, links: was.links } : {}),
        id,
        kind: CHAIN_KIND,
        chain: a.chain,
        title: a.title,
        text: a.text,
        about: chainAbout(a.path as ChainStep[], a.side, a.branches as never),
        path: a.path as ChainStep[],
        side: a.side.length ? a.side : undefined,
        branches: a.branches.length ? (a.branches as never) : undefined,
        stages: a.stages as ChainStage[],
        basis: chainBasis(project, a.path as ChainStep[], a.branches as never, nl),
      }) as ChainNode;
      // Every pin, part and net it names must exist now (a chain is written from the design as it is).
      const r = resolveChain(project, node, nl);
      if (r.outOfDate.length) throw new CommandError(`The chain doesn't match the design: ${r.outOfDate.join("; ")}`);
      d.knowledgeNodes[id] = node as never;
      if (was) ctx.touched(id);
      else ctx.created(id);
      // Walkthroughs that play this chain follow it (D0193).
      for (const w of Object.values(d.walkthroughs)) {
        if (w.chain !== id) continue;
        const steps = chainWalkSteps(r);
        if (steps.length) {
          w.steps = steps as never;
          ctx.touched(w.uuid);
        }
      }
    },
  } satisfies CommandDef<ChainArgs>,

  /**
   * Remove a chain, as `knowledge.remove` removes a fact: a person any, an agent only its own. A walkthrough that
   * played it keeps its steps and stops following it. (To keep it with its history instead, a person retires it.)
   */
  "chain.remove": {
    args: z.object({ id: z.string().min(1) }),
    annotation: true,
    capability: "annotate",
    apply(d, a, ctx) {
      const node = d.knowledgeNodes?.[a.id];
      if (!isChainNode(node)) throw new CommandError(`No chain ${a.id}`);
      const by = d.provenance[a.id]?.createdBy as Actor | undefined;
      if (ctx.actor.kind !== "human" && !(by && by.kind === "agent" && by.id === ctx.actor.id && by.model === ctx.actor.model)) throw new CommandError("Agents can only remove their own chains");
      delete d.knowledgeNodes![a.id];
      for (const w of Object.values(d.walkthroughs)) if (w.chain === a.id) {
        delete w.chain;
        ctx.touched(w.uuid);
      }
      ctx.touched(a.id);
    },
  } satisfies CommandDef<{ id: string }>,

  /**
   * A walkthrough that plays a chain forward (D0193): one step per stage, rewritten whenever the chain is. `title`
   * defaults to the chain's.
   */
  "chain.walkthrough": {
    args: z.object({ chain: z.string().min(1), title: z.string().optional() }),
    annotation: true,
    apply(d, a, ctx) {
      const node = d.knowledgeNodes?.[a.chain];
      if (!isChainNode(node)) throw new CommandError(`No chain ${a.chain}`);
      const r = resolveChain(d as Project, node as ChainNode, computeNetlist(d as Project));
      const steps = chainWalkSteps(r);
      if (!steps.length) throw new CommandError(`Chain "${r.title}" has no stage to show`);
      const uuid = ctx.newId();
      d.walkthroughs[uuid] = { uuid, title: a.title ?? `${r.title}, forward`, kind: "explain", chain: a.chain, steps } as never;
      ctx.created(uuid);
    },
  } satisfies CommandDef<{ chain: string; title?: string | undefined }>,
};
