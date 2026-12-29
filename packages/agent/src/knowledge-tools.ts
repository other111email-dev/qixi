/**
 * Agent tools for the Phase 4 knowledge layer (D0086, D0087): resolved
 * knowledge with inheritance ("what does C1 inherit from its groups?"), the
 * release check, and suggestions to re-confirm or retire out-of-date facts
 * (agents suggest; only a person re-confirms or retires). Registered in
 * tools.ts with one line.
 */
import { DEFAULT_FILTER, explainFact, type KnowledgeFilter, passesFilter, type Project, releaseCellsFor, releaseCheck, releaseText, type ResolvedFact, type ResolvedKnowledge, shortId, systemBlocks } from "@zhinu/core";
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

/** Filter arguments shared by the knowledge tools. */
export const FilterArgs = {
  origin: z.array(z.enum(["human", "ai", "imported"])).default([]).describe("Only facts from these origins (default: all)"),
  verification: z.array(z.enum(["unverified", "acknowledged", "verified", "disputed"])).default([]).describe("Only facts at these verification levels (default: all)"),
  retired: z.boolean().default(false).describe("Include facts a person retired"),
};
export const filterOf = (a: { origin: KnowledgeFilter["origins"]; verification: KnowledgeFilter["levels"]; retired: boolean }): KnowledgeFilter => ({ origins: a.origin, levels: a.verification, retired: a.retired });

function value(f: ResolvedFact["fact"]): string {
  const e = f.expected;
  const val = e ? ` [${e.quantity}: ${e.nominal ?? ""}${e.min !== undefined || e.max !== undefined ? ` (${e.min ?? "…"}–${e.max ?? "…"})` : ""} ${e.unit}${e.condition ? `, ${e.condition}` : ""}; ${e.method}]` : "";
  const eq = f.equation ? ` $$${f.equation.latex}$$${Object.keys(f.equation.where).length ? ` where ${Object.entries(f.equation.where).map(([k, v]) => `${k}: ${v}`).join(", ")}` : ""}` : "";
  const dec = f.decision ? ` [decision: ${f.decision.title}${f.decision.alternatives.length ? `; instead of ${f.decision.alternatives.join(", ")}` : ""}]` : "";
  return `${eq}${val}${dec}`;
}

function line(project: Project, r: ResolvedFact): string {
  const f = r.fact;
  const who = r.origin === "imported" ? "imported" : project.provenance[f.uuid]?.createdBy.kind === "agent" ? `AI ${(project.provenance[f.uuid]!.createdBy as { model: string }).model}` : (r.by ?? "?");
  const flags = [
    who,
    r.level ?? "unverified",
    ...(r.stale ? [`OUT OF DATE: ${r.staleWhy}`] : []),
    ...(r.overriddenBy ? [`replaced here by ${shortId(r.overriddenBy)}`] : []),
    ...(r.retired ? ["retired"] : []),
    ...(f.suggestion ? [`AI suggests ${f.suggestion.action}`] : []),
  ];
  const pin = f.target.type === "pin" && r.source.via === "own" ? ` pin ${f.target.pin}` : "";
  return `  - ${shortId(f.uuid)} [${f.kind}${pin}${f.topic ? ` · topic ${f.topic}` : ""}${f.block ? ` · ${f.block}` : ""}] ${f.text}${value(f)} (${flags.join(", ")})`;
}

/** Resolved knowledge as text: own facts, then each source it inherits from, with precedence and out-of-date reasons. */
export function resolvedText(project: Project, r: ResolvedKnowledge, filter: KnowledgeFilter = DEFAULT_FILTER, why = false): string {
  const shown = r.facts.filter((x) => passesFilter(x, filter));
  const hidden = r.facts.length - shown.length;
  const out = [`${r.title}: ${shown.filter((x) => x.source.via === "own").length} own and ${shown.filter((x) => x.source.via !== "own").length} inherited facts${hidden ? ` (${hidden} hidden by the filter${filter.retired ? "" : " or retired"})` : ""}.`];
  if (r.groups.length) out.push(`Groups: ${r.groups.map((g) => `"${g.group.name}" (${g.group.kind}, ${g.depth > 1 ? `through ${[g.member, ...g.chain].join(" → ")}` : `as ${g.member}`}${g.stale ? `, OUT OF DATE: ${g.staleWhy}` : ""})`).join(", ")}`);
  const sections = new Map<string, ResolvedFact[]>();
  for (const x of shown) {
    const s = x.source;
    const key = s.via === "own" ? "Own:" : s.via === "part" ? `From its part ${s.ref}:` : s.depth > 1 ? `From group "${s.name}" (${s.kind}), through ${[s.member, ...s.chain].join(" → ")}:` : `From group "${s.name}" (${s.kind}):`;
    sections.set(key, [...(sections.get(key) ?? []), x]);
  }
  for (const [head, xs] of sections) {
    out.push(head);
    for (const x of xs) {
      out.push(line(project, x));
      if (why) for (const w of explainFact(project, r, x)) out.push(`      why: ${w}`);
    }
  }
  if (!shown.length) out.push("  (no facts)");
  return out.join("\n");
}

/** "#3f9a12bc" or a uuid → a fact or group uuid. */
function itemId(project: Project, item: string): string {
  const id = item.trim().replace(/^#/, "");
  const groupName = item.replace(/^group:\s*/i, "");
  const byName = Object.values(project.groups).find((g) => g.name.toLowerCase() === groupName.toLowerCase());
  if (/^group:/i.test(item) && byName) return byName.uuid;
  const uuid = Object.keys(project.knowledge).find((u) => u.startsWith(id)) ?? Object.keys(project.groups).find((u) => u.startsWith(id));
  if (!uuid || id.length < 4) throw new Error(`No fact or group "${item}". Use the #id shown by get_knowledge, or "group: Name".`);
  return uuid;
}

export const KNOWLEDGE_TOOLS: ToolDef[] = [
  tool(
    "release_check",
    "What blocks a release of this cell, like an ERC for knowledge and review (plain code, no AI): out-of-date and disputed facts, unverified AI facts on critical parts (a person marks parts critical), your and other agents' open suggestions and proposals, open review comments, ERC errors; warnings for unverified AI facts and edits elsewhere, and for parts on points a mask that is on masks (D0389: \"extended: setup fee\"). Run it before an export or when the person asks if the cell is ready. You can't settle blockers yourself: verifying, re-confirming and retiring are the person's; tell them what's open and offer to walk through it.",
    { warnings: z.number().int().min(0).default(30).describe("How many warnings to list") },
    async ({ warnings }, ctx) => {
      const p = await design(ctx);
      // Blocks for other boards: their problems count like ERC's (D0125).
      const sys = systemBlocks(p).length ? await ctx.call("system.netlist", {}).then((r) => r.netlist.problems, () => []) : [];
      // Workspace library cells of bound parts, for the unverified-part rule (D0215).
      const cells = await releaseCellsFor(p, (library, cell) => ctx.call("libraries.cell", { library, cell }).then((r) => r.cell));
      // Placed parts on masked points (D0389): masks are workspace files, so the session says which.
      const masked = await ctx.call("masks.check", {}).then((r) => r.parts, () => []);
      // The cell's table (Q0007): every row's parts exist, part numbers unique.
      const table = await ctx.call("cell.table", {}).then((r) => (r.table ? { table: r.table } : r.findings.length ? { error: r.findings.map((f) => f.message).join("; ") } : undefined), () => undefined);
      return releaseText(releaseCheck(p, undefined, sys, cells, masked, table), warnings);
    },
  ),

  tool(
    "suggest_knowledge",
    'Suggest that the person re-confirm or retire facts (usually ones shown OUT OF DATE after a value, part or wiring change), or re-confirm a group. Only a person can re-confirm or retire; your suggestion shows with the fact (in /why, /stale and the release check) until they decide, by telling you or with /still-right or /retire. Say why. action "clear" takes your suggestion back.',
    {
      items: z
        .array(z.object({ item: z.string().describe('A fact id (e.g. "#3f9a12bc") or a group ("group: U3 decoupling")'), action: z.enum(["reconfirm", "retire", "clear"]), why: z.string().optional() }))
        .min(1),
    },
    async ({ items }, ctx) => {
      const project = await design(ctx);
      const cmds = items.map((it) => ({ type: "knowledge.suggest", args: { target: itemId(project, it.item), action: it.action, ...(it.why ? { why: it.why } : {}) } }));
      await ctx.call("dispatch", { commands: cmds as never, why: "suggesting what to do with out-of-date knowledge" });
      return `Recorded ${items.length} suggestion${items.length > 1 ? "s" : ""}. The person decides: tell them, and they answer you or type /still-right or /retire with the fact's #id.`;
    },
  ),
];
