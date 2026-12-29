/**
 * Agent tools for technology files (D0410–D0413): list and read them, copy one into the workspace, import KiCad
 * rules, propose rule changes read from a fab's page (each with the line quoted), and the refresh check. Kept per
 * the person's Agent changes setting (D0380); a fab's review of an order is the person's to record (D0016).
 * Plain code (D0009); registered in tools.ts under the "layout" add-on.
 */
import { parseTechLength } from "@zhinu/board";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const mm = (nm: number) => `${+(nm / 1e6).toFixed(4)} mm`;

export const TECHNOLOGY_TOOLS: ToolDef[] = [
  tool(
    "technology_list",
    "The technologies (fab processes, chip PDKs, mechanical processes) a cell can be made in: Zhinü's shipped ones (JLC 2 / 4 / 6 layer, GF180MCU, JLCCNC sheet metal) and the knowledge base's own (technologies/<id>/ in the knowledge base: README.md + technology.json, Qixi Q0010; seeded with copies of the shipped ones, D0449; a copy with a shipped id used in its place), each with when its rules were last checked against their source, how many proposals are open, and a PDK's pin (installed here or where to get it). Kinds the layout doesn't read (sheet-metal: Niulang's base flange takes it as `technology`) are listed apart.",
    {},
    async (_a, ctx) => {
      const r = await ctx.call("layout.technology.list", {});
      const lines = r.technologies.map((t) => `${t.id}: ${t.name} (${t.kind}, ${t.copper} conductor layers${t.stackup ? `, ${t.stackup}` : ""}, ${t.rules} rules; ${t.where}${t.shipped ? `, copy of Zhinü's v${t.shipped.version}${t.shipped.edited ? ", edited" : ""}${t.shipped.newer ? `; Zhinü now ships v${t.shipped.newer}: review the difference (technology_update)` : t.shipped.differs ? "; Zhinü's shipped file has changed since: review the difference (technology_update)" : ""}` : t.replacesShipped ? ", replaces Zhinü's" : ""}${t.openProposals ? `; ${t.openProposals} open proposals` : ""}${t.pin ? `; pinned to ${t.pin.name} @ ${t.pin.version}: ${t.pdk?.installed ? `installed at ${t.pdk.path}` : `not installed here: get it at ${t.pdk?.where ?? t.pin.version}`}` : ""}). ${t.checked.line}`);
      const others = (r.others ?? []).map((o) => `${o.id}: ${o.name} (${o.kind}${o.version ? ` v${o.version}` : ""}; ${o.where}; not for the layout: read by the tool that knows ${o.kind})`);
      return [...lines, ...(others.length ? ["Other kinds:", ...others] : [])].join("\n");
    },
  ),
  tool(
    "technology_get",
    "One technology's file: every rule with its value, why, source and the line it quotes (or the PDK deck rule), its sources with when each was last checked, its proposals. Read this before proposing changes.",
    { id: z.string() },
    async ({ id }, ctx) => {
      const r = await ctx.call("layout.technology.get", { id });
      return `${r.where === "kb" ? `Knowledge base file ${r.path}` : "Zhinü's shipped file"}. ${r.checked.line}\n${r.text}`;
    },
  ),
  tool(
    "technology_copy",
    "Copy a technology into the knowledge base, to edit or add to: as `id` (a new technology, e.g. for another fab), or the same id (the knowledge base's copy is then used in place of Zhinü's).",
    { from: z.string(), id: z.string().optional(), name: z.string().optional(), why: z.string() },
    async ({ from, id, name, why }, ctx) => {
      const r = await ctx.call("layout.technology.save", { from, ...(id ? { id } : {}), ...(name ? { name } : {}), why });
      return `Saved ${r.technology.id} (${r.technology.name}) as ${r.path}.`;
    },
  ),
  tool(
    "technology_import_kicad",
    "Make a knowledge base technology from KiCad rules: a fab's or community's .kicad_dru and / or a .kicad_pro's board setup (a path on this computer, or the text). Layers come from `base` (default jlc-2layer-1.6mm). Each rule cites its KiCad text; rules that can't be technology records (net classes, lengths, conditions) are listed and stay KiCad rules.",
    { id: z.string(), name: z.string(), dru_path: z.string().optional(), dru_text: z.string().optional(), pro_path: z.string().optional(), pro_text: z.string().optional(), base: z.string().optional(), url: z.string().optional().describe("Where the files came from") },
    async ({ id, name, dru_path, dru_text, pro_path, pro_text, base, url }, ctx) => {
      const dru = dru_path || dru_text ? { ...(dru_path ? { path: dru_path } : {}), ...(dru_text !== undefined ? { text: dru_text } : {}) } : undefined;
      const pro = pro_path || pro_text ? { ...(pro_path ? { path: pro_path } : {}), ...(pro_text !== undefined ? { text: pro_text } : {}) } : undefined;
      const r = await ctx.call("layout.technology.importKicad", { id, name, ...(dru ? { dru } : {}), ...(pro ? { pro } : {}), ...(base ? { base } : {}), ...(url ? { url } : {}) });
      return `Saved ${r.technology.id} as ${r.path}: ${r.technology.rules} rules.${r.notCarried.length ? `\nStay KiCad rules (${r.notCarried.length}):\n- ${r.notCarried.join("\n- ")}` : ""}`;
    },
  ),
  tool(
    "technology_propose",
    "Propose changes to a technology's rules from a fab's capability page you read (in the browser): each change with the page's line quoted word for word. set: a new min / max for a rule; add: a new rule (new_rule: id, check, layer, why; its min here); remove. Lengths as text with a unit (\"0.35 mm\", \"4 mil\"). Kept at once (labelled AI, unverified) when the person applies agent changes at once; otherwise they stay open for the person. A shipped technology gets a knowledge base copy first.",
    {
      id: z.string(),
      changes: z.array(z.object({
        op: z.enum(["set", "add", "remove"]),
        rule: z.string(),
        min: z.string().optional(),
        max: z.string().optional(),
        quote: z.string().optional().describe("The source's line, word for word"),
        source: z.string().optional().describe("Source id in the technology (e.g. jlc-capabilities) or the page's URL"),
        new_rule: z.object({ check: z.string(), layer: z.string().optional(), other: z.string().optional(), why: z.string() }).optional(),
        why: z.string(),
      })),
    },
    async ({ id, changes }, ctx) => {
      const t = (await ctx.call("layout.technology.get", { id })).technology;
      const src = (s?: string) => (s ? t.sources?.find((x) => x.id === s || x.url === s) : t.sources?.[0]);
      const r = await ctx.call("layout.technology.propose", {
        id,
        changes: changes.map((c) => {
          const min = c.min !== undefined ? parseTechLength(c.min, `${c.rule}.min`) : undefined;
          const max = c.max !== undefined ? parseTechLength(c.max, `${c.rule}.max`) : undefined;
          const s = src(c.source);
          const newRule = c.op === "add" && c.new_rule ? { id: c.rule, check: c.new_rule.check, ...(c.new_rule.layer ? { layer: c.new_rule.layer } : {}), ...(c.new_rule.other ? { other: c.new_rule.other } : {}), ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), why: c.new_rule.why, source: s?.url ?? c.source ?? "agent-read page", ...(c.quote && s ? { cite: { source: s.id, quote: c.quote } } : {}) } : undefined;
          return { op: c.op, rule: c.rule, ...(min !== undefined ? { min } : {}), ...(max !== undefined ? { max } : {}), ...(newRule ? { newRule } : {}), ...(c.quote ? { quote: c.quote } : {}), ...(c.source ? { source: c.source } : {}), why: c.why };
        }),
      });
      return `${r.kept ? `${r.kept} kept (AI, unverified: the person can check them)` : ""}${r.kept && r.open ? "; " : ""}${r.open ? `${r.open} open for the person to keep or reject` : ""} in ${r.path}:\n${r.proposals.map((p) => `- [${p.id}] ${p.op} ${p.rule}${p.min !== undefined ? ` min ${mm(p.min)}` : ""}${p.max !== undefined ? ` max ${mm(p.max)}` : ""}: ${p.why}`).join("\n")}`;
    },
  ),
  tool(
    "technology_refresh",
    "Refresh check of a technology against its source (a fab's capability page): every cited rule's line found again and its value compared. Read the page in the browser first and pass its text (page_text, the whole page); without it the server fetches the source's URL (online only). Differences come back as proposals (kept per the person's Agent changes setting); the source's checked date moves to today. Suggested when a fab export says the rules were last checked over 90 days ago.",
    { id: z.string(), source: z.string().optional(), page_text: z.string().optional() },
    async ({ id, source, page_text }, ctx) => {
      const r = await ctx.call("layout.technology.refresh", { id, ...(source ? { source } : {}), ...(page_text !== undefined ? { text: page_text } : {}) });
      const changed = r.findings.filter((f) => f.status === "changed"), missing = r.findings.filter((f) => f.status === "missing");
      return [
        `${r.findings.length} rules checked against the source on ${r.checked}: ${r.findings.length - changed.length - missing.length} the same${changed.length ? `, ${changed.length} changed` : ""}${missing.length ? `, ${missing.length} not found` : ""}. Saved in ${r.path}.`,
        ...changed.map((f) => `- ${f.rule}: ${mm(f.have!)} → ${mm(f.now!)} ("${f.line}")`),
        ...missing.map((f) => `- ${f.rule}: its line wasn't found${f.line ? ` (near "${f.line}")` : ""}; check the page by hand`),
        ...r.proposals.map((p) => `Proposal [${p.id}] ${p.rule}: ${p.status === "kept" ? "kept (AI, unverified)" : "open for the person"}`),
      ].join("\n");
    },
  ),
  tool(
    "technology_update",
    "A seeded copy of one of Zhinü's technologies (technologies/ in the knowledge base, D0449) against the version Zhinü ships now (D0466): what taking it would change, rule by rule. With take, the copy becomes Zhinü's file whole (order reviews kept on rules still there; the old copy kept in _kb/local/migrations/); only when the person's Agent changes is Auto, otherwise tell the person the differences and let them take it (Files → technologies/<id>.tech.json → Review). A copy edited here needs replace_edits too. Boards keep their own copy.",
    { id: z.string(), take: z.boolean().optional(), replace_edits: z.boolean().optional() },
    async ({ id, take, replace_edits }, ctx) => {
      const r = await ctx.call("layout.technology.update", { id, ...(take ? { take: true } : {}), ...(replace_edits ? { replaceEdits: true } : {}) });
      return r.text;
    },
  ),
];
