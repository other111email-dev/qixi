/**
 * Observations, doubts and attempts (e19, Qixi Q0012): knowledge nodes an agent records beside the facts, through
 * `knowledge.record`. Each goes to the cell's one knowledge file (Qixi Q0037: whatever view it touches), a unit
 * (`production/units/<serial>/`), or the project or knowledge base for what isn't about one cell. Nothing is
 * edited into what it is about: a doubt is added, an attempt is written to main even when its change never merged.
 */
import { aboutOfTarget, computeNetlist, doubtsOf, type KnowledgeNode, type Project } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

const SUBJECT = /^[a-z][a-z0-9_-]*:\S/;

/** "R4", "U1.3", "VIN", "group: Output", or a subject as written ("instrument:A-0412", "unit:0042") → an about entry. */
export function aboutOf(project: Project | undefined, s: string): { subject?: string; ref?: string; alias?: string } {
  const t = s.trim();
  if (SUBJECT.test(t) && !/^group:\s/i.test(t)) return { subject: t };
  if (!project) return { ref: t };
  const g = /^group:\s*(.+)$/i.exec(t);
  if (g) {
    const grp = Object.values(project.groups).find((x) => x.name.toLowerCase() === g[1]!.trim().toLowerCase());
    if (!grp) throw new Error(`No group "${g[1]}"`);
    return aboutOfTarget(project, { type: "group", id: grp.uuid });
  }
  const syms = Object.values(project.sheets).flatMap((d) => d.symbols);
  const sym = syms.find((x) => x.annotations.some((a) => a.reference === t));
  if (sym) return aboutOfTarget(project, { type: "symbol", id: sym.uuid });
  const pin = /^(.+)\.([^.]+)$/.exec(t);
  const psym = pin ? syms.find((x) => x.annotations.some((a) => a.reference === pin[1])) : undefined;
  if (psym && pin) return aboutOfTarget(project, { type: "pin", id: psym.uuid, pin: pin[2]! });
  const nl = computeNetlist(project);
  const net = nl.nets.find((n) => n.name === t) ?? nl.nets.find((n) => n.name === `/${t}`);
  if (net) return aboutOfTarget(project, { type: "net", name: net.name }, nl);
  // A node of the knowledge base, by id.
  return { ref: t };
}

const Level = z.enum(["schematic", "cell", "unit", "project", "kb"]).optional().describe("Where it goes: cell = this cell's knowledge (one home for everything about the cell, whatever view: parts, pins, nets, features; Qixi Q0037; schematic is the same file); unit (a unit's record, give `unit`); project or kb only for what isn't about one cell. Default: unit when `unit` is given, else cell.");
const About = z.array(z.string()).default([]).describe('What it is about: parts (R4), pins (U1.3), nets (VIN), groups ("group: Output stage"), subjects (instrument:A-0412, unit:0042, cell:<id>) or knowledge node ids');

async function record(ctx: ToolContext, kind: string, about: string[], text: string, extra: { title?: string; fields?: Record<string, unknown>; links?: { rel: string; to: string }[]; level?: "schematic" | "cell" | "unit" | "project" | "kb"; unit?: string }): Promise<string> {
  const project = await ctx.project();
  const r = await ctx.call("knowledge.record", {
    kind,
    about: about.map((a) => aboutOf(project, a)),
    text,
    ...(extra.title ? { title: extra.title } : {}),
    ...(extra.fields && Object.keys(extra.fields).length ? { fields: extra.fields } : {}),
    ...(extra.links?.length ? { links: extra.links } : {}),
    ...(extra.level ? { level: extra.level } : {}),
    ...(extra.unit ? { unit: extra.unit } : {}),
  });
  return `${r.message} (id ${r.id}; labelled as yours, unverified)`;
}

const def = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined));

/**
 * One statement, one node (Qixi Q0013, batch 28 e1), said in every record_* tool: what a person says at one time about
 * one thing is one node, `about` every subject, `parts` what differs per subject. Split only for a reason.
 */
export const ONE_STATEMENT_RULE =
  "One statement is one node: what was said or seen at one time about several things is one call, about all of them, with `parts` for what it says about each when that differs (\"R4 and R5 both look scorched, R5 worse\": one node, two parts), never one call per subject repeating the same words. Split only for a reason: different sources, different times, or things checked separately (a measurement on each unit, an observation by each technician). To change one part later, add a node with `amends` (the old node's id) and just that part; the old one stays.";

const Parts = z.array(z.object({ about: z.string(), value: z.string() })).optional().describe('What it says about each subject when that differs, e.g. [{about: "R4", value: "slightly brown"}, {about: "R5", value: "black, cracked"}]');
const Amends = z.string().optional().describe("The id of the node this one changes for the subjects in `parts`: only when the person says so, with their words in `words`");
const Words = z.string().optional().describe("The person's own words, quoted exactly (needed with `amends`)");

/** `parts` and `amends` as the node's own fields (subjects resolved like `about`; their subjects join `about`). */
function partsFields(project: Project | undefined, about: string[], parts: { about: string; value: string }[] | undefined, amends: string | undefined, words: string | undefined): { about: string[]; fields: Record<string, unknown>; links: { rel: string; to: string }[] } {
  // People only (Q0013): an amendment carries the person's words; the server checks it and the old node too.
  if (amends && !words?.trim()) throw new Error("Only the person changes what was said: quote their words (words) to amend a node, or record a new one");
  if (amends && !parts?.length) throw new Error("Name the changed part: parts [{about, value}]");
  const ps = (parts ?? []).map((x) => ({ x, a: aboutOf(project, x.about) }));
  const more = ps.filter((p) => !about.includes(p.x.about)).map((p) => p.x.about);
  const fields = ps.length ? { parts: ps.map((p) => ({ subject: p.a.subject ?? p.a.ref ?? p.x.about, value: p.x.value })) } : {};
  return { about: [...about, ...more], fields: { ...fields, ...(words?.trim() ? { words: words.trim() } : {}) }, links: amends ? [{ rel: "amends", to: amends }] : [] };
}

const Day = z.string().regex(/^\d{4}-\d\d-\d\d$/);

export const KNOWLEDGE_NODE_TOOLS: ToolDef[] = [
  tool(
    "record_observation",
    `Record what was seen on a unit or the bench: by whom, how (qualitative: 'looks scorched'; measured: a value), with which instrument and its calibration state then, under what conditions. Observations are uncertain too: say what you know about the instrument. Goes with the unit (give \`unit\`) or the level it is about. ${ONE_STATEMENT_RULE}`,
    {
      about: About,
      text: z.string().describe("What was seen, in plain words"),
      method: z.enum(["qualitative", "measured"]),
      value: z.string().optional().describe('The reading with its unit, e.g. "4.7 V"'),
      instrument: z.string().optional().describe('The instrument\'s id, e.g. "A-0412"'),
      calibration: z.string().optional().describe('Its calibration state then, e.g. "in date until 2027-01", "unknown"'),
      conditions: z.string().optional().describe('e.g. "no signal, B+ = 250 V, 25 °C"'),
      at: z.string().optional().describe("When it was seen (ISO date), only when that isn't now: the time it was recorded is in its provenance"),
      unit: z.string().optional().describe("The unit's serial, when it was seen on one unit"),
      parts: Parts,
      amends: Amends,
      words: Words,
      level: Level,
    },
    async ({ about, text, method, value, instrument, calibration, conditions, at, unit, parts, amends, words, level }, ctx) => {
      const p = partsFields(await ctx.project(), about, parts, amends, words);
      return record(ctx, "observation", p.about, text, { fields: { ...def({ method, value, instrument, calibration, conditions, at, unit }), ...p.fields }, links: p.links, ...(level ? { level } : {}), ...(unit ? { unit } : {}) });
    },
  ),
  tool(
    "record_overview",
    "Write the cell's overview (Qixi Q0043): the Home page of its Knowledge wiki. What the cell is for (purpose), how it works in signal order (how), its limits and assumptions (limits), and optionally its inputs and outputs in words. The first step of building a cell's knowledge, before roles, groups and chains. Name parts and nets as written on the schematic (R3, Net-(P2-P1)): the wiki links them. No invented values (Ben, 2026-12-14): a figure only from a run, a datasheet page or the person's words; what isn't known stays out (say it is not given). A newer overview replaces the older on the Home page; both stay in its History. Of a library part, how says what it is, purpose what it's good for, and looked the day you searched for published projects that use it, troubles people had and the maker's errata: only a day you really searched, so that 'found none' differs from 'nobody looked' (Qixi Q0597).",
    {
      purpose: z.string().min(1).describe("What the cell is for, in one or two sentences"),
      how: z.string().optional().describe("How it works, in signal order; paragraphs separated by a blank line"),
      limits: z.string().optional().describe("Limits and assumptions; what is missing"),
      function: z.string().optional().describe("One line under the title, e.g. 'A one-tube SRPP stage on an ECC83'"),
      inputs: z.string().optional(),
      outputs: z.string().optional(),
      looked: z.object({ uses: Day, troubles: Day, errata: Day }).partial().optional().describe("A library part: the days you searched, e.g. { errata: '2027-01-01' }"),
    },
    async ({ purpose, how, limits, function: fn, inputs, outputs, looked }, ctx) =>
      record(ctx, "overview", [], purpose, { title: "Overview", fields: { purpose, ...(how ? { how } : {}), ...(limits ? { limits } : {}), ...(fn ? { function: fn } : {}), ...(inputs ? { inputs } : {}), ...(outputs ? { outputs } : {}), ...(looked ? { looked } : {}) }, level: "cell" }),
  ),
  tool(
    "record_used_in",
    "Record a published project that uses this part or cell (Qixi Q0597): one call a project. Only what you opened and read. It shows under Open-source designs on the cell's Knowledge home. When you looked and found none, say so with record_overview (looked.uses) instead.",
    {
      project: z.string().min(1).describe("The project's name"),
      url: z.string().url().describe("Its public page"),
      what: z.string().min(1).describe("What the project is, in a few words"),
      role: z.string().optional().describe("What the part does there, in your own words, from the schematic or the project's own text. Not known: leave it out; never guess from a net's name"),
      schematic: z.string().url().optional().describe("The schematic you saw it in, as a link with the whole commit id in it (…/blob/<40 characters>/…), never a branch. Not seen in a schematic: leave it out"),
      opened: Day.describe("The day you read it"),
      about: About.describe("Only when it is about one part of this cell (R4); the cell itself: leave it out"),
    },
    async ({ about, ...u }, ctx) => record(ctx, "used-in", about, `${u.project}: ${u.what}`, { title: u.project, fields: def(u), level: "cell" }),
  ),
  tool(
    "record_doubt",
    "Add a doubt: about knowledge nodes (by id), or a selector such as an instrument over a time window ('readings with A-0412 from 2026-03-01 to 2026-05-15'); those then show as doubtful. Never edit a doubt into what it doubts. One doubt about several nodes for one reason is one call, about all of them (Qixi Q0013).",
    {
      about: About,
      text: z.string().describe("Why it is doubtful"),
      instrument: z.string().optional().describe("Doubt every reading taken with this instrument (within `from`–`to` when given)"),
      from: z.string().optional().describe("Window start (ISO date)"),
      to: z.string().optional().describe("Window end (ISO date)"),
      level: Level,
    },
    async ({ about, text, instrument, from, to, level }, ctx) => {
      const subjects = [...about, ...(instrument ? [`instrument:${instrument}`] : [])];
      if (!subjects.length) throw new Error("Say what is doubtful: about (node ids, parts, nets) or an instrument");
      return record(ctx, "doubt", subjects, text, { fields: def({ window: from || to ? [from ?? "0000-01-01", to ?? "9999-12-31"] : undefined }), level: level ?? (instrument && !about.length ? "kb" : undefined) });
    },
  ),
  tool(
    "record_attempt",
    `Record something that was tried, so nobody tries it again blind: what, where (a tag tried/<slug> to reopen it), the evidence (ids of sims, readings), the outcome and why it was kept or dropped. Write it whenever a change is reverted or a branch abandoned (ask the person 'why are we dropping this?'); it belongs on main even when the change never merged. Before proposing a change, look for attempts and superseded decisions on the same parts. ${ONE_STATEMENT_RULE}`,
    {
      about: About,
      text: z.string().describe("What was tried"),
      where: z.string().optional().describe('A tag or branch to reopen it, e.g. "tried/cathode-follower"'),
      outcome: z.string().describe('What happened, e.g. "oscillated at 2 MHz with long cables; reverted"'),
      why: z.string().optional().describe("Why it was dropped (or kept)"),
      evidence: z.array(z.string()).default([]).describe("Ids of sims, readings, observations that show it"),
      parts: Parts,
      amends: Amends,
      words: Words,
      level: Level,
    },
    async ({ about, text, where, outcome, why, evidence, parts, amends, words, level }, ctx) => {
      const p = partsFields(await ctx.project(), about, parts, amends, words);
      return record(ctx, "attempt", p.about, text, { fields: { ...def({ where, outcome, why }), ...p.fields }, links: [...evidence.map((to) => ({ rel: "evidence", to })), ...p.links], ...(level ? { level } : {}) });
    },
  ),
];

/**
 * Observations, doubts, attempts and other nodes of the open cell's schematic knowledge about a part, pin, net or
 * group (for get_knowledge), with the doubts that apply to each. Empty when there are none.
 */
export function otherNodesText(project: Project, target: Parameters<typeof aboutOfTarget>[1]): string[] {
  const nodes = Object.values(project.knowledgeNodes ?? {}) as KnowledgeNode[];
  if (!nodes.length) return [];
  const want = aboutOfTarget(project, target);
  let sameNet = (_s: string) => false;
  if (target.type === "net") {
    const nl = computeNetlist(project);
    const netOf = new Map<string, string>();
    for (const [k, n] of nl.itemNets) { const p = k.split("|"); if (p.length === 3) netOf.set(`${p[1]}.${p[2]}`, n); }
    sameNet = (s) => s.startsWith("net:") && netOf.get(s.slice(4)) === target.name;
  }
  const about = nodes.filter((n) => n.kind !== "fault-note" && (n.about ?? []).some((a) => a.subject === want.subject || (a.subject !== undefined && sameNet(a.subject))));
  if (!about.length) return [];
  const doubts = doubtsOf(nodes);
  const line = (n: KnowledgeNode) => {
    const extra = ["method", "value", "instrument", "where", "outcome"].filter((k) => n[k] !== undefined).map((k) => `${k} ${String(n[k])}`).join(", ");
    const d = doubts.get(n.id);
    // One statement about several subjects (Q0013): what it says about this one, and later nodes amending it for this one.
    const part = (n.parts ?? []).find((p) => p.subject === want.subject || sameNet(p.subject))?.value;
    const amendedBy = nodes.filter((m) => m.links?.some((l) => l.rel === "amends" && l.to === n.id) && (m.parts ?? []).some((p) => p.subject === want.subject || sameNet(p.subject))).map((m) => m.id);
    const amends = n.links?.find((l) => l.rel === "amends")?.to;
    return `  [${n.kind}] ${n.title ? `${n.title}: ` : ""}${part !== undefined ? `for this: ${part} (of: ${n.text ?? ""})` : (n.text ?? "")}${extra ? ` (${extra})` : ""}${n.status && n.status !== "current" ? ` (${n.status})` : ""}${amends ? ` (amends ${amends})` : ""}${amendedBy.length ? ` AMENDED by ${amendedBy.join(", ")}` : ""}${d?.length ? ` DOUBTED by ${d.join(", ")}` : ""} #${n.id}`;
  };
  return ["Also recorded (observations, doubts, attempts, …):", ...about.map(line)];
}
