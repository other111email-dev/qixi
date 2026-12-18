/**
 * Signal chains for agents (Qixi Q0038, batch 37 H2): find a chain with the trace and write it straight into the cell's
 * knowledge (Ben, 2026-12-14: "want full auto, dont need person to keep. but person can verify"), edit it, list and
 * show it, play it forward as a walkthrough (D0193) and walk it backward from a stage (D0121). Core, not an add-on:
 * knowledge works without add-ons. Plain code; the agent decides the stages, the code checks they lie on the path.
 */
import { type ChainNode, type ChainStage, type Project, type ResolvedChain, chainsOn, chainWalkBack, computeNetlist, draftFromTrace, isChainNode, resolveChain, resolveChains, resolveDraft, settleVerification, stagesFrom, stepLabel, tracePath } from "@zhinu/core";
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
const dispatch = (ctx: ToolContext, commands: unknown[], why: string) => ctx.call("dispatch", { commands: commands as never, why });

const StageIn = z.object({
  name: z.string().min(1).describe('What the stage is ("input", "V1A gain stage", "phase splitter")'),
  from: z.string().describe("Its first part or net on the path (designator or net name)"),
  to: z.string().describe("Its last part or net on the path"),
  text: z.string().optional().describe("What it does, one or two sentences (shown when the chain is played)"),
});
const Kind = z.enum(["signal", "power", "control"]);

/** A chain of the open cell by id (or its first 8 characters) or title. */
function findChain(project: Project, which: string): ChainNode {
  const all = Object.values(project.knowledgeNodes ?? {}).filter(isChainNode) as ChainNode[];
  const q = which.trim().toLowerCase();
  // Exact id first; then an id prefix, the title, a part of the title, each only when it names one chain (fixE: the
  // first of several matches was rewritten, maybe another writer's chain).
  const exact = all.find((x) => x.id === which);
  let c = exact;
  if (!c && q) {
    for (const test of [(x: ChainNode) => x.id.startsWith(which), (x: ChainNode) => x.title.toLowerCase() === q, (x: ChainNode) => x.title.toLowerCase().includes(q)]) {
      const hits = all.filter(test);
      if (hits.length > 1) throw new Error(`"${which}" names ${hits.length} chains: ${hits.map((x) => `"${x.title}" [${x.id}]`).join(", ")}. Give the id.`);
      if (hits.length === 1) {
        c = hits[0];
        break;
      }
    }
  }
  if (!c) throw new Error(all.length ? `No chain "${which}". The cell's chains: ${all.map((x) => `"${x.title}" [${x.id.slice(0, 8)}]`).join(", ")}.` : "This cell has no chains yet; write one with chain_write.");
  return c;
}

/** "verified by Ben", "not verified by anyone yet" (Q0040). */
function verdictText(project: Project, id: string): string {
  const p = project.provenance[id];
  if (!p) return "no provenance";
  const s = settleVerification(p.verification);
  const who = p.createdBy.kind === "agent" ? `by ${p.createdBy.model} (AI)` : `by ${p.createdBy.id}`;
  return `written ${who}; ${s.level === "unverified" && s.settledBy === "none" ? "not verified by anyone yet" : s.label}`;
}

function chainText(project: Project, c: ResolvedChain, full = true): string {
  const lines = [`"${c.title}" [${c.id.slice(0, 8)}], ${c.kind} chain, ${verdictText(project, c.id)}${c.outOfDate.length ? `. OUT OF DATE: ${c.outOfDate.join("; ")}` : ""}${c.retired ? " (retired)" : ""}`];
  if (c.text) lines.push(`  ${c.text}`);
  if (full) lines.push(`  path: ${c.steps.map(stepLabel).join(" → ")}`);
  for (const b of c.branches) if (full) lines.push(`  branch at ${c.steps[b.at] ? stepLabel(c.steps[b.at]!) : b.at}: ${b.steps.map(stepLabel).join(" → ")}`);
  if (full && c.side.length) lines.push(`  side parts: ${c.side.map((s) => `${s.ref}.${s.pin} on ${c.steps[s.at]?.name ?? "?"}`).join(", ")}`);
  for (const [i, s] of c.stages.entries()) lines.push(`  ${i + 1}. ${s.name}: ${s.parts.join(", ") || "no parts"}${s.nets.length ? `; nets ${s.nets.join(", ")}` : ""}${s.probe ? `; probe ${s.probe}` : ""}${full && s.text ? ` — ${s.text}` : ""}`);
  return lines.join("\n");
}

/** Trace from → to on the open cell, as the draft a chain is written from. */
function trace(project: Project, from: string, to: string) {
  const t = tracePath(computeNetlist(project).nets, from, to);
  if (!t) throw new Error(`No path from ${from} to ${to} without crossing power nets (a power chain: trace from the supply's pin, e.g. the regulator's output pin, to the load's pin).`);
  return t;
}

/** Rewrite a chain node with new fields, through chain.write. */
async function rewrite(ctx: ToolContext, node: ChainNode, change: Partial<Pick<ChainNode, "title" | "text" | "chain" | "stages" | "path" | "side" | "branches">>, why: string) {
  const n = { ...node, ...change };
  return dispatch(ctx, [{ type: "chain.write", args: { id: node.id, chain: n.chain, title: n.title, text: n.text, path: n.path, side: n.side ?? [], branches: n.branches ?? [], stages: n.stages } }], why);
}

let stageSeq = 0;
const stageId = () => `stage-${Date.now().toString(36)}-${(++stageSeq).toString(36)}`;

export const CHAIN_TOOLS: ToolDef[] = [
  tool(
    "chain_write",
    "Write a signal chain into the cell's knowledge (Qixi Q0038): the exact path from `from` to `to` (found with the trace: net → part → net, never through power nets), shunt parts on its nets found as side members (grid leaks, bypass caps), optional branches, and named stages over spans of it, each from its first to its last part or net on the path. Kinds: signal, power, control; do analog signal chains and power chains first, and whatever is critical to the design. Written straight away, unverified, with your provenance (no keep step); people and other models verify it later. Nets are anchored by pins, so a rename never breaks it; a rewire marks it out of date (rewrite it then with chain_edit refresh). id: rewrite one of yours.",
    {
      from: z.string().describe("Where it starts: a pin (J1.1), a part (V1) or a net"),
      to: z.string().describe("Where it ends: a pin, part or net"),
      kind: Kind.default("signal"),
      title: z.string().min(1),
      text: z.string().optional().describe("What the chain carries, in a sentence"),
      stages: z.array(StageIn).min(1),
      branches: z.array(z.object({ from: z.string().describe("A net on the main path"), to: z.string() })).optional().describe("Branches leaving the main path (a feedback tap, a second output)"),
      id: z.string().optional().describe("A chain to rewrite (its id)"),
    },
    async (a, ctx) => {
      const project = await design(ctx);
      const t = trace(project, a.from, a.to);
      const branches = (a.branches ?? []).map((b) => trace(project, b.from, b.to).steps);
      const d = draftFromTrace(project, { chain: a.kind, title: a.title, text: a.text ?? "", steps: t.steps, branches });
      const stages = stagesFrom(resolveDraft(project, d.path), a.stages, stageId);
      // Rewriting takes the exact id (a prefix or a title could name another chain).
      if (a.id && findChain(project, a.id).id !== a.id) throw new Error(`To rewrite a chain give its full id (${findChain(project, a.id).id}).`);
      const r = await dispatch(ctx, [{ type: "chain.write", args: { ...(a.id ? { id: a.id } : {}), chain: d.chain, title: d.title, text: d.text, path: d.path, side: d.side, branches: d.branches, stages } }], `${a.id ? "rewrote" : "wrote"} ${a.kind} chain "${a.title}"`);
      const after = (await ctx.project()) ?? project;
      const id = r.created[0] ?? (a.id ? findChain(after, a.id).id : "");
      const node = after.knowledgeNodes?.[id];
      return `${a.id ? "Rewrote" : "Wrote"} the chain into the cell's knowledge (unverified):\n${isChainNode(node) ? chainText(after, resolveChain(after, node as ChainNode)) : id}`;
    },
  ),
  tool(
    "chain_edit",
    "Change a chain of the cell (Qixi Q0038): its title, text or kind, its stages (all of them, by first and last part or net on the path), or `refresh`: trace it again between the same ends after the design changed (stages kept where their ends are still on the path). A chain a person wrote: suggest the change to them instead. To retire a chain, the person does it (knowledge status).",
    {
      chain: z.string().describe("The chain's id or title"),
      title: z.string().optional(),
      text: z.string().optional(),
      kind: Kind.optional(),
      stages: z.array(StageIn).optional(),
      refresh: z.boolean().optional().describe("Re-trace between the same end points (after a rewire)"),
      why: z.string().optional(),
    },
    async (a, ctx) => {
      const project = await design(ctx);
      const node = findChain(project, a.chain);
      const now = resolveChain(project, node);
      let path = node.path, side = node.side ?? [], branches = node.branches ?? [];
      let stages: ChainStage[] = node.stages;
      if (a.refresh) {
        const first = now.steps[0], last = now.steps[now.steps.length - 1];
        const end = (s: typeof first) => (!s || s.missing ? undefined : s.kind === "pin" ? `${s.ref}.${s.pin}` : s.kind === "part" ? s.ref : s.name);
        const from = end(first), to = end(last);
        if (!from || !to) throw new Error(`The chain's ends are gone (${now.outOfDate.join("; ")}); write it again with chain_write.`);
        // A re-trace between the ends finds the main path only: its branches would be dropped without a word (fixE).
        if (branches.length) throw new Error(`The chain has ${branches.length} branch(es), which a refresh can't re-trace; write it again with chain_write (id ${node.id}), its branches included.`);
        const d = draftFromTrace(project, { chain: node.chain, title: node.title, text: node.text, steps: trace(project, from, to).steps });
        path = d.path;
        side = d.side;
        branches = [];
        const steps = resolveDraft(project, path);
        // Keep each stage whose ends (as named now) are still on the new path.
        const named = (i: number) => (now.steps[i] ? end(now.steps[i]) : undefined);
        const keep = node.stages.flatMap((s) => {
          const f = named(s.from), t2 = named(s.to);
          if (!f || !t2) return [];
          try {
            return stagesFrom(steps, [{ name: s.name, from: f, to: t2, text: s.text }], () => s.id);
          } catch {
            return [];
          }
        });
        if (!keep.length && !a.stages) throw new Error(`After the rewire no stage's ends are on the new path (${steps.map(stepLabel).join(" → ")}); give the stages again.`);
        stages = keep;
      }
      if (a.stages) stages = stagesFrom(resolveDraft(project, path), a.stages, stageId);
      await rewrite(ctx, node, { path, side, branches, stages, ...(a.title ? { title: a.title } : {}), ...(a.text !== undefined ? { text: a.text } : {}), ...(a.kind ? { chain: a.kind } : {}) }, a.why ?? `edited chain "${node.title}"`);
      const after = (await ctx.project()) ?? project;
      return `Changed:\n${chainText(after, resolveChain(after, findChain(after, node.id)))}`;
    },
  ),
  tool(
    "chain_list",
    "The cell's signal chains (Qixi Q0038): each with its kind, stages (parts, nets, where to probe), who wrote it, who verified it, and whether it is out of date. part / net: only the chains that part or net is on, with its stages. full: the exact path too.",
    { part: z.string().optional().describe("A designator"), net: z.string().optional().describe("A net name"), full: z.boolean().optional() },
    async (a, ctx) => {
      const project = await design(ctx);
      if (a.part || a.net) {
        const on = chainsOn(project, a.part ? { ref: a.part } : { net: a.net! });
        if (!on.length) return `${a.part ?? a.net} is on none of the cell's chains.`;
        return on.map((x) => `${a.part ?? a.net} is on "${x.chain.title}" [${x.chain.id.slice(0, 8)}] (${x.role === "side" ? "a side part" : x.role === "branch" ? "a branch" : "the path"}), stage${x.stages.length === 1 ? "" : "s"} ${x.stages.map((s) => `"${s.name}"`).join(", ") || "none"}${x.chain.outOfDate.length ? "; the chain is OUT OF DATE" : ""}`).join("\n");
      }
      const all = resolveChains(project, undefined, { retired: true });
      if (!all.length) return "This cell has no chains yet. Find them with chain_write (signal and power chains first).";
      return all.map((c) => chainText(project, c, !!a.full)).join("\n\n");
    },
  ),
  tool(
    "chain_show",
    "Show a chain on the schematic (Qixi Q0038): each stage's parts and nets highlighted, a numbered marker on each stage's first part with its name. stage: only that stage. Shown to everyone with the cell open, as your overlays (clear_my_overlays with group chain:<id> removes them).",
    { chain: z.string(), stage: z.string().optional() },
    async (a, ctx) => {
      const project = await design(ctx);
      const c = resolveChain(project, findChain(project, a.chain));
      const stages = a.stage ? c.stages.filter((s) => s.id === a.stage || s.name.toLowerCase() === a.stage!.toLowerCase()) : c.stages;
      if (!stages.length) throw new Error(`No stage "${a.stage}" on "${c.title}" (stages: ${c.stages.map((s) => s.name).join(", ")})`);
      const group = `chain:${c.id}`;
      const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
      for (const s of stages) {
        const n = c.stages.indexOf(s) + 1;
        for (const m of s.members) cmds.push({ type: "overlay.add", args: { kind: "highlight", anchor: m.type === "net" ? { type: "net", name: m.name } : m, group } });
        const first = s.members.find((m) => m.type === "symbol");
        if (first) cmds.push({ type: "overlay.add", args: { kind: "step", label: `${n} ${s.name}`, anchor: first, group } });
      }
      await dispatch(ctx, cmds, `show chain "${c.title}"`);
      return `Shown on the schematic: ${stages.map((s) => `${c.stages.indexOf(s) + 1}. ${s.name}`).join(", ")}.${c.outOfDate.length ? ` The chain is OUT OF DATE (${c.outOfDate.join("; ")}): refresh it with chain_edit.` : ""} The person can also pick the chain under Knowledge on a selected part and click a stage.`;
    },
  ),
  tool(
    "chain_walkthrough",
    "Play a chain forward as a walkthrough (D0193, Qixi Q0038): one step per stage, its parts and nets highlighted, the stage's text as narration. The walkthrough follows the chain: rewriting the chain rewrites its steps. Reuses the chain's walkthrough if it has one. play: start it in the person's window (default).",
    { chain: z.string(), play: z.boolean().default(true) },
    async (a, ctx) => {
      const project = await design(ctx);
      const node = findChain(project, a.chain);
      let w = Object.values(project.walkthroughs).find((x) => x.chain === node.id)?.uuid;
      if (!w) w = (await dispatch(ctx, [{ type: "chain.walkthrough", args: { chain: node.id } }], `walkthrough of chain "${node.title}"`)).created[0]!;
      if (!a.play) return `Walkthrough ${w.slice(0, 8)} plays "${node.title}" forward; play_walkthrough starts it.`;
      try {
        const r = await ctx.call("view.play", { walkthrough: w, step: 0 });
        return `Walkthrough ${w.slice(0, 8)} plays "${node.title}" forward. ${r.delivered ? "It is playing in the person's window now (Esc or × stops it)." : "Nobody has the cell open, so it isn't playing."}`;
      } catch (e) {
        return `Walkthrough ${w.slice(0, 8)} plays "${node.title}" forward; it couldn't be started (${(e as Error).message}).`;
      }
    },
  ),
  tool(
    "chain_walk_back",
    "Walk a chain backward from a stage where a symptom shows (D0121, Qixi Q0038): the earlier stages, nearest first, each with where to probe (the stage's output net) and the cell's expected readings there (from its expected facts, with their conditions and method; none recorded: say so, never make one up). include: start with the stage itself. show: put red probe markers on those nets.",
    { chain: z.string(), stage: z.string().describe("The stage where the symptom is (name or id)"), include: z.boolean().optional(), show: z.boolean().optional() },
    async (a, ctx) => {
      const project = await design(ctx);
      const c = resolveChain(project, findChain(project, a.chain));
      const back = chainWalkBack(project, c, a.stage, { include: !!a.include });
      if (!back.length) return `"${a.stage}" is the first stage of "${c.title}": nothing before it to probe. Check its input from the source.`;
      const num = (x?: number) => (x === undefined ? undefined : String(x));
      const reading = (e: (typeof back)[number]["expected"][number]) => {
        const x = e.expected;
        const v = x ? [num(x.nominal) && `${x.nominal} ${x.unit}`, x.min !== undefined || x.max !== undefined ? `${num(x.min) ?? "…"} to ${num(x.max) ?? "…"} ${x.unit}` : undefined].filter(Boolean).join(", ") : "";
        // A probe with no value from its source (Qixi Q0042): said as missing, never filled in.
        if (e.missing) return `${e.text} (Missing: no value from its source here; a run's value shows in the technician answer and the wiki${x?.condition ? `; ${x.condition}` : ""}) [${e.fact.slice(0, 8)}]`;
        return `${e.text}${v ? ` (${v}${x?.condition ? `, ${x.condition}` : ""}, ${x?.method})` : ""} [${e.fact.slice(0, 8)}]`;
      };
      if (a.show) {
        const group = `chain-back:${c.id}`;
        const cmds: unknown[] = [{ type: "overlay.clear", args: { group, mine: true } }];
        back.forEach((b, i) => cmds.push({ type: "overlay.add", args: { kind: "probe", anchor: { type: "net", name: b.net }, label: `${i + 1} ${b.stage}`, probe: { polarity: "red", instrument: "dc_volts", conditions: [] }, group } }));
        await dispatch(ctx, cmds, `walk chain "${c.title}" back from ${a.stage}`);
      }
      const lines = [`Back from "${a.stage}" on "${c.title}"${c.outOfDate.length ? ` (OUT OF DATE: ${c.outOfDate.join("; ")})` : ""}:`];
      back.forEach((b, i) => lines.push(`${i + 1}. ${b.stage}: probe ${b.net}; ${b.expected.length ? `expected ${b.expected.map(reading).join("; ")}` : "no expected reading recorded"}`));
      return lines.join("\n");
    },
  ),
];

/** The chains and stages a part or net of the open cell is on, as lines for kb_about (empty when none). */
export function chainLines(project: Project | undefined, target: { ref?: string; net?: string }): string[] {
  if (!project) return [];
  const on = chainsOn(project, target);
  if (!on.length) return [];
  return ["chains (this cell):", ...on.map((x) => `  "${x.chain.title}" [${x.chain.id.slice(0, 8)}] ${x.chain.kind}, ${x.role === "side" ? "side part" : x.role === "branch" ? "on a branch" : "on the path"}${x.stages.length ? `, stage ${x.stages.map((s) => `"${s.name}"`).join(", ")}` : ""}${x.chain.outOfDate.length ? " (out of date)" : ""}`)];
}
