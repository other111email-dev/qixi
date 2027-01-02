/**
 * Agents write down what they design, without being asked (Qixi Q0592). Three pieces, all for agents only:
 * - `document_cell`: what each part and net is for, the choices and the groups, in one call; without arguments, what is
 *   still missing in the agent's own work (packages/core/src/knowledge-check.ts finds it, plain code).
 * - `stillMissing`: after the calls that finish a piece of work, what is still missing, each thing once (answer-tool.ts
 *   puts it under the answer, for the chat and the MCP bridge alike).
 * - `withRole`: the tools that place a part take what it is for, since the reason is known then.
 *
 * Everything is written with the knowledge commands that were there (D0028, D0030, Q0043), as the agent's and unverified.
 * A person meets none of this: no window, count or line in the chat tells of a gap.
 */
import { type Fact, type FactTarget, isStale, type KnowledgeGap, knowledgeGaps, type Member, type Project, type Provenance, saysNothing, settleVerification, targetBasis } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";

// ---- whose work ----------------------------------------------------------------------------------------------------

/** What is remembered of one agent's session: nothing of it is stored in the cell. */
interface Session {
  /** Gaps it was told of already. */
  told: Set<string>;
  /** Its person said no documentation, in their words. */
  leftOut?: string;
  /** Parts of its own without a purpose when it was last told. */
  parts: number;
  /** The facts a second reader was named for already. */
  read: Set<string>;
  /** Earlier ids of the same chat (another model went on with it). */
  ids: Set<string>;
  /** Qixi's own chat: it has its facts read by itself (`haveItRead`), so its agent isn't told to. */
  chat?: boolean;
  /** What went with an undone drawing, for a redo. */
  gone: Gone[];
}
const sessions = new WeakMap<ToolContext, Session>();
const sessionOf = (ctx: ToolContext): Session => {
  let s = sessions.get(ctx);
  if (!s) sessions.set(ctx, (s = { told: new Set(), parts: 0, read: new Set(), ids: new Set(), gone: [] }));
  const me = ctx.me?.();
  if (me?.kind === "agent") s.ids.add(me.id);
  return s;
};
/** The same chat on another link, as `keepDrawings`. */
export const keepDocumenting = (from: ToolContext, to: ToolContext): void => void sessions.set(to, sessionOf(from));
export const isChat = (ctx: ToolContext): void => void (sessionOf(ctx).chat = true);
/** The person said so, in their words: nothing is asked for any more in this session. */
export const leaveOut = (ctx: ToolContext, quote: string): void => void (sessionOf(ctx).leftOut = quote);
export const leftOut = (ctx: ToolContext): boolean => sessionOf(ctx).leftOut !== undefined;

/** Made by this agent in this session. */
const mineOf = (ctx: ToolContext) => {
  const { ids } = sessionOf(ctx);
  return (p: Provenance | undefined): boolean => p?.createdBy.kind === "agent" && ids.has(p.createdBy.id);
};
/** What the engine lets this agent take back: its own, by the same model (engine.ts `sameActor`), and no person has settled it. */
const takesBack = (ctx: ToolContext, project: Project) => {
  const me = ctx.me?.();
  return (id: string): boolean => {
    const p = project.provenance[id], by = p?.createdBy;
    return !!p && me?.kind === "agent" && by?.kind === "agent" && by.id === me.id && by.model === me.model && settleVerification(p.verification).settledBy !== "person";
  };
};
/**
 * Made during one message of the chat. Claude Code answers in it over its own connection (`bridged`), under a name that
 * the chat isn't told: then also what a Claude Code with the same model did for the same person in that time.
 */
export const madeSince = (ctx: ToolContext, since: string, bridged = false) => {
  const mine = mineOf(ctx), me = ctx.me?.();
  return (p: Provenance | undefined): boolean => {
    if (!p || p.createdAt < since) return false;
    const by = p.createdBy;
    return mine(p) || (bridged && me?.kind === "agent" && by.kind === "agent" && /^claude-code-/.test(by.id) && by.model === me.model && by.onBehalfOf === me.onBehalfOf);
  };
};

// ---- what is said --------------------------------------------------------------------------------------------------

const MOST_PARTS = 12, MOST = 6;
const some = (l: string[], most: number) => `${l.slice(0, most).join(", ")}${l.length > most ? ` and ${l.length - most} more` : ""}`;
const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** The gaps in a few lines, and the one call that fills them. */
export function gapsText(gaps: readonly KnowledgeGap[]): string {
  const of = (k: KnowledgeGap["kind"]) => gaps.filter((g) => g.kind === k);
  const parts = of("part"), lines: string[] = [];
  if (of("overview").length) lines.push("- what the cell is for (overview)");
  const stale = of("stale");
  for (const g of stale.slice(0, MOST)) lines.push(`- out of date since a change: ${g.of} #${g.fact!.id.slice(0, 8)} "${short(g.fact!.text, 60)}" (${g.fact!.again ? "give it again as it is now" : "suggest_knowledge"})`);
  if (stale.length > MOST) lines.push(`- and ${stale.length - MOST} more out of date`);
  const plain = parts.filter((g) => !g.draft), drafts = parts.filter((g) => g.draft);
  const name = (g: KnowledgeGap) => `${g.of}${g.value ? ` ${short(g.value, 24)}` : ""}`;
  if (plain.length) lines.push(`- what it is for: ${some(plain.map(name), MOST_PARTS)}`);
  if (drafts.length) lines.push(`- what it is for, from your own reason when you placed it, if it holds: ${some(drafts.map((g) => `${name(g)} ("${short(g.draft!, 70)}")`), MOST)}`);
  if (of("decision").length) lines.push(`- why this one and not another: ${some(of("decision").map(name), MOST)}`);
  for (const g of of("source").slice(0, MOST)) lines.push(`- where ${g.of} is from, in #${g.fact!.id.slice(0, 8)} "${short(g.fact!.text, 60)}"`);
  if (of("net").length) lines.push(`- what the net carries: ${some(of("net").map((g) => g.of), MOST_PARTS)}`);
  for (const g of of("group")) lines.push(`- which of these work together as one function: ${some(g.of.split(", "), MOST_PARTS)}`);
  return lines.join("\n");
}

const HOW = 'Write only what the schematic, a datasheet, a run or your person supports, with no estimated numbers; what you can\'t tell is "Not known: …", or leave it open.';
/** How each thing begins that an agent is told under a tool's answer; a person who opens the call in the chat isn't shown it (`withoutNote`). */
const NOTES = ["Not written down yet, of what you made", "Your person wants another AI to read"];
export function withoutNote(text: string): string {
  const at = NOTES.map((n) => text.indexOf(`\n\n${n}`)).filter((i) => i >= 0);
  return at.length ? text.slice(0, Math.min(...at)) : text;
}
const head = "Not written down yet, of what you made in this cell. It is part of the work: do it now with one document_cell call, without asking or telling your person.";

/** Calls after which a piece of work may be finished, so that what is missing is said. */
const FINISHES = new Set(["check_cell", "check_readability", "release_check", "draw_circuit", "export_kicad", "export_pdf", "export_netlist", "write_fab_files", "write_jlc_fab_package"]);
/** Calls that draw: after many parts it is said without waiting for a check. */
const DRAWS = new Set(["place_part", "place_library_part", "place_array", "place_nport", "connect", "add_label", "add_power", "use_part", "bind_part"]);
const MANY = 10;

/** Two cells may have one name. */
const cellKey = (p: Project) => `${p.name}|${p.sheets[p.rootFile]?.uuid ?? ""}`;

/** What an agent is told after this call, beside its answer; undefined: nothing. */
export async function stillMissing(name: string, ctx: ToolContext): Promise<string | undefined> {
  const finishes = FINISHES.has(name);
  if ((!finishes && !DRAWS.has(name)) || ctx.me?.()?.kind !== "agent") return undefined;
  const s = sessionOf(ctx);
  if (s.leftOut !== undefined) return undefined;
  const project = await ctx.project();
  if (!project) return undefined;
  const mine = mineOf(ctx);
  if (!finishes) {
    const own = Object.values(project.sheets).reduce((n, d) => n + d.symbols.filter((x) => (d.libSymbols[x.libId]?.power ?? "none") === "none" && mine(project.provenance[x.uuid])).length, 0);
    if (own < s.parts) s.parts = own; // another cell
    if (own - s.parts < MANY) return undefined;
    s.parts = own;
  }
  const gaps = knowledgeGaps(project, { mine }), cell = cellKey(project);
  const fresh = gaps.filter((g) => !s.told.has(`${cell}|${g.key}`));
  // While it is still drawing, only what it knows best now: what the parts are for.
  const now = finishes ? fresh : fresh.filter((g) => g.kind === "part");
  if (now.length) {
    for (const g of now) s.told.add(`${cell}|${g.key}`);
    return `${head}\n${gapsText(now)}\n${HOW}`;
  }
  return finishes && !gaps.length ? secondReaderLine(ctx, project, mine) : undefined;
}

// ---- the second reading (off unless the person names a model) --------------------------------------------------------

/** Most facts one message has read: each is a question to a model. */
export const READ_AT_ONCE = 8;

/** The agent's own facts that nobody has looked at, newest first. */
export const unread = (project: Project, mine: (p: Provenance | undefined) => boolean): string[] =>
  Object.values(project.knowledge)
    .filter((f) => !f.retired && mine(project.provenance[f.uuid]) && !project.provenance[f.uuid]!.verification.history.length)
    .map((f) => f.uuid)
    .reverse();

export const secondReader = async (ctx: ToolContext): Promise<string | undefined> => (await ctx.call("prefs.get", {})).secondReader || undefined;

/** For an agent that Qixi can only tell: the call that has its facts read, when its person has chosen a reader. */
async function secondReaderLine(ctx: ToolContext, project: Project, mine: (p: Provenance | undefined) => boolean): Promise<string | undefined> {
  const s = sessionOf(ctx);
  if (s.chat) return undefined;
  const ids = unread(project, mine).filter((id) => !s.read.has(id)).slice(0, READ_AT_ONCE);
  if (!ids.length) return undefined;
  const model = await secondReader(ctx);
  if (!model) return undefined;
  for (const id of ids) s.read.add(id);
  return `Your person wants another AI to read what you wrote down: verify_with_model {"model": ${JSON.stringify(model)}, "items": ${JSON.stringify(ids.map((id) => id.slice(0, 8)))}}. Mend what it disputes, if it is right.`;
}

// ---- writing it down ----------------------------------------------------------------------------------------------

/** "R4", "U1.3", "fb", "group: Feedback" → what the fact is about, and the names that say nothing new about it. */
async function aimAt(ctx: ToolContext, project: Project, of: string): Promise<{ target: FactTarget; names: string[] }> {
  const g = /^group:\s*(.+)$/i.exec(of.trim());
  if (g) {
    const group = Object.values(project.groups).find((x) => x.name.toLowerCase() === g[1]!.trim().toLowerCase());
    if (!group) throw new Error(`there is no group "${g[1]}"`);
    return { target: { type: "group", id: group.uuid }, names: [group.name] };
  }
  const a = (await ctx.call("query.resolve", { target: of.trim() })).anchors[0];
  if (a?.type === "net") return { target: a, names: [a.name] };
  if (a?.type !== "symbol" && a?.type !== "pin") throw new Error("not a part, pin, net or group");
  const s = Object.values(project.sheets).flatMap((d) => d.symbols).find((x) => x.uuid === a.id);
  return { target: a.type === "pin" ? { type: "pin", id: a.id, pin: a.pin } : { type: "symbol", id: a.id }, names: s ? [s.fields["Value"] ?? "", s.libId, s.fields["MPN"] ?? ""] : [] };
}
const sameTarget = (a: FactTarget, b: FactTarget) => a.type === b.type && (a.type === "net" ? a.name === (b as typeof a).name : a.id === (b as typeof a).id && (a.type !== "pin" || a.pin === (b as typeof a).pin));

interface Role { of: string; is: string; source?: string | undefined; /** The very symbol, where a part has several units. */ id?: string | undefined }

/**
 * The commands that say what things are for. One of the agent's own on the same thing is replaced (its history keeps the
 * old words, Q0042); anybody else's, and one a person has settled, stays.
 */
async function roleCommands(ctx: ToolContext, roles: readonly Role[]): Promise<{ commands: unknown[]; kept: string[]; not: string[] }> {
  const project = await ctx.project(), commands: unknown[] = [], kept: string[] = [], not: string[] = [];
  if (!project) throw new Error("No cell is open");
  const back = takesBack(ctx, project), replaced = new Set<string>();
  for (const r of roles) {
    try {
      const aim = await aimAt(ctx, project, r.of), { names } = aim, target: FactTarget = r.id ? { type: "symbol", id: r.id } : aim.target;
      if (saysNothing(r.is, names)) throw new Error("that only says what it is, which the schematic shows; say what it does here, or leave it open");
      const there = Object.values(project.knowledge).filter((f) => f.kind === "role" && !f.retired && sameTarget(f.target, target));
      const own = there.filter((f) => back(f.uuid));
      if (there.some((f) => f.text.trim() === r.is.trim() && !own.includes(f))) throw new Error("that is written already");
      for (const f of own) if (!replaced.has(f.uuid)) replaced.add(f.uuid), commands.push({ type: "knowledge.remove", args: { uuid: f.uuid } });
      commands.push({ type: "knowledge.add", args: { target, kind: "role", text: r.is.trim(), sources: r.source ? [r.source] : [], because: [] } });
      kept.push(r.of);
    } catch (e) {
      not.push(`${r.of}: ${(e as Error).message}`);
    }
  }
  return { commands, kept, not };
}

/** Keeps what parts are for, as the tool that placed them was told. A word for the answer only when something wasn't kept. */
export async function keepRoles(ctx: ToolContext, roles: readonly Role[], why: string): Promise<string> {
  if (!roles.length) return "";
  try {
    await ctx.reload?.();
    const { commands, not } = await roleCommands(ctx, roles);
    if (commands.length) await ctx.call("dispatch", { commands: commands as never, why });
    return not.length ? ` What it is for wasn't kept: ${not.join("; ")}.` : "";
  } catch (e) {
    return ` What it is for wasn't kept (${(e as Error).message}).`;
  }
}

export const ROLE_ARG = z.string().optional().describe('What it does in this circuit, and why this value if you know: "feedback, sets the gain with R5". Kept in the cell\'s knowledge as yours. Not what the part is; no numbers you can\'t source');

/** A tool that places one part, taking `role` too: kept with the part it placed. */
export function withRole(t: ToolDef): ToolDef {
  return {
    ...t,
    input: z.object({ ...t.input.shape, role: ROLE_ARG }) as unknown as ToolDef["input"],
    run: (async ({ role, ...args }: { role?: string; why?: string }, ctx: ToolContext) => {
      if (!role?.trim()) return t.run(args as never, ctx);
      const symbols = (p: Project | undefined) => Object.values(p?.sheets ?? {}).flatMap((d) => d.symbols);
      const before = new Set(symbols(await ctx.project()).map((x) => x.uuid));
      const out = await t.run(args as never, ctx);
      const text = typeof out === "string" ? out : out.text, ref = /^Placed ([A-Za-z]+\d+[A-Z]?) \(/.exec(text)?.[1];
      await ctx.reload?.();
      const id = symbols(await ctx.project()).find((x) => !before.has(x.uuid) && x.annotations.some((y) => y.reference === ref))?.uuid;
      const said = ref ? await keepRoles(ctx, [{ of: ref, is: role, id }], args.why ?? `what ${ref} is for`) : " What it is for wasn't kept: the part isn't on the sheet yet.";
      return typeof out === "string" ? text + said : { ...out, text: text + said };
    }) as ToolDef["run"],
  };
}

const source = z.string().optional().describe('Where a number or claim is from: "datasheet p. 7", "run dc-1", "Ben: …", "R5 / R4"');

export const DOCUMENT_TOOLS: ToolDef[] = [
  {
    name: "document_cell",
    description:
      "Writes down why the open cell is as it is, in one call: what parts and nets are for, the choices and their reasons, what works together, and what the cell is for. Kept in its knowledge as yours, unverified. Do it by yourself for what you design, as part of the work. " +
      `Without arguments: what is still missing in what you made (whole_cell: in all of it). ${HOW} A role says what a part does here, never what it is ("10k resistor" is refused). One of yours on the same thing is replaced. Equations, probe points and notes: add_knowledge.`,
    input: z.object({
      roles: z.array(z.object({ of: z.string().describe("R4, U1.3, a net (fb)"), is: z.string(), source })).optional(),
      decisions: z.array(z.object({ of: z.string().describe('R4, fb or "group: name"'), choice: z.string().describe("What was chosen, in a few words"), why: z.string(), instead_of: z.array(z.string()).optional().describe("Only what was really weighed"), source })).optional(),
      groups: z.array(z.object({ name: z.string(), kind: z.string().describe('"inverting amplifier", "decoupling"'), members: z.array(z.string()).min(1), does: z.string().describe("What they do together") })).optional(),
      overview: z.object({ purpose: z.string(), how: z.string().optional().describe("How it works, in signal order"), limits: z.string().optional() }).optional(),
      whole_cell: z.boolean().optional(),
      leave_out: z.string().optional().describe("Only when your person said they want no documentation: their words. Holds for this session"),
    }) as unknown as ToolDef["input"],
    run: (async (a: { roles?: Role[]; decisions?: { of: string; choice: string; why: string; instead_of?: string[]; source?: string }[]; groups?: { name: string; kind: string; members: string[]; does: string }[]; overview?: { purpose: string; how?: string; limits?: string }; whole_cell?: boolean; leave_out?: string }, ctx: ToolContext) => {
      if (a.leave_out?.trim()) {
        leaveOut(ctx, a.leave_out.trim());
        return "Nothing more is asked for in this session.";
      }
      if (!(await ctx.project())) throw new Error("No cell is open. Use list_cells and open_cell first.");
      // Asked for after all.
      if (a.roles || a.decisions || a.groups || a.overview) delete sessionOf(ctx).leftOut;
      const did: string[] = [], not: string[] = [];
      const write = async (what: string, commands: unknown[], why: string) => {
        if (!commands.length) return false;
        try {
          await ctx.call("dispatch", { commands: commands as never, why });
          return true;
        } catch (e) {
          not.push(`${what}: ${(e as Error).message}`);
          return false;
        }
      };
      const n = (k: number, one: string) => `${k} ${one}${k === 1 ? "" : "s"}`;
      // Groups first: a role or a choice may be about one.
      let groups = 0;
      for (const g of a.groups ?? []) {
        try {
          const project = (await ctx.project())!, members: Member[] = [];
          if (saysNothing(g.does, [g.name])) throw new Error("say what they do together");
          for (const m of g.members) members.push((await aimAt(ctx, project, m)).target as Member);
          if (members.some((m) => (m as FactTarget).type === "group")) throw new Error("its members are parts, pins and nets");
          if (await write(`group ${g.name}`, [{ type: "knowledge.group.create", args: { name: g.name, kind: g.kind, description: g.does, members } }], "what works together")) groups++;
        } catch (e) {
          not.push(`group ${g.name}: ${(e as Error).message}`);
        }
      }
      if (groups) did.push(n(groups, "group"));
      if (a.roles?.length) {
        const r = await roleCommands(ctx, a.roles);
        if (await write("roles", r.commands, "what each is for")) did.push(n(r.kept.length, "role"));
        not.push(...r.not);
      }
      const choices: unknown[] = [];
      let made = 0;
      const untrue = new Set<string>();
      for (const d of a.decisions ?? []) {
        try {
          const { target, names } = await aimAt(ctx, (await ctx.project())!, d.of);
          if (saysNothing(d.why, [...names, d.choice])) throw new Error("that gives no reason");
          // A choice of its own that a change made untrue is replaced; others stand beside it.
          const project = (await ctx.project())!, back = takesBack(ctx, project);
          for (const f of Object.values(project.knowledge)) if (f.kind === "decision" && !f.retired && sameTarget(f.target, target) && back(f.uuid) && !untrue.has(f.uuid) && isStale(project, f)) untrue.add(f.uuid), choices.push({ type: "knowledge.remove", args: { uuid: f.uuid } });
          made++;
          choices.push({ type: "knowledge.add", args: { target, kind: "decision", text: d.why.trim(), decision: { title: d.choice, alternatives: d.instead_of ?? [] }, sources: d.source ? [d.source] : [], because: [] } });
        } catch (e) {
          not.push(`${d.of}: ${(e as Error).message}`);
        }
      }
      if (await write("decisions", choices, "why it was chosen")) did.push(n(made, "decision"));
      if (a.overview) did.push(...(await keepOverview(ctx, a.overview).then(() => ["the overview"], (e: Error) => (not.push(`overview: ${e.message}`), []))));
      await ctx.reload?.();
      const project = (await ctx.project())!, s = sessionOf(ctx);
      const gaps = knowledgeGaps(project, a.whole_cell ? {} : { mine: mineOf(ctx) });
      for (const g of gaps) s.told.add(`${cellKey(project)}|${g.key}`);
      const reader = gaps.length || !did.length || a.whole_cell ? undefined : await secondReaderLine(ctx, project, mineOf(ctx)).catch(() => undefined);
      return [
        ...(did.length ? [`Written down: ${did.join(", ")}.`] : []),
        ...(not.length ? [`Not written: ${not.join("; ")}.`] : []),
        gaps.length ? `Still open:\n${gapsText(gaps)}` : "Nothing is missing.",
        ...(reader ? [reader] : []),
      ].join("\n");
    }) as unknown as ToolDef["run"],
  },
];

/** What the cell is for, as its wiki's Home says it (Q0043). */
export const keepOverview = (ctx: ToolContext, o: { purpose: string; how?: string; limits?: string }, why = "what the cell is for"): Promise<unknown> => {
  if (saysNothing(o.purpose)) return Promise.reject(new Error("say what the cell is for"));
  // The command that knowledge.record runs for the open cell, with the reason the agent gave.
  const args = { kind: "overview", about: [], text: o.purpose, title: "Overview", fields: { purpose: o.purpose, ...(o.how ? { how: o.how } : {}), ...(o.limits ? { limits: o.limits } : {}) }, links: [] };
  return ctx.call("dispatch", { commands: [{ type: "knowledge.node.add", args }] as never, why });
};

// ---- an undone drawing ---------------------------------------------------------------------------------------------

/** A fact or group of the agent's own whose parts an undo took. */
type Gone = { fact: Fact } | { group: { uuid: string; name: string; kind: string; description?: string | undefined; members: Member[] } };

/**
 * Undo and redo leave knowledge alone (it isn't on anybody's undo stack), so without this the purposes of an undone
 * drawing would stay and show as out of date for people. After an agent's own undo or redo: what it wrote of things that
 * are gone goes too, and comes back with them. The overview stays: only a person retires one.
 */
export async function followUndo(ctx: ToolContext): Promise<void> {
  if (ctx.me?.()?.kind !== "agent") return;
  await ctx.reload?.();
  const project = await ctx.project(), s = sessionOf(ctx);
  if (!project) return;
  const back = takesBack(ctx, project), missing = (t: FactTarget) => targetBasis(project, t) === "missing";
  const commands: unknown[] = [], facts = Object.values(project.knowledge), now: Gone[] = [];
  const groups = Object.values(project.groups).filter((g) => back(g.uuid) && g.members.length && g.members.every(missing));
  const ofGone = (f: Fact) => f.target.type === "group" && groups.some((g) => g.uuid === (f.target as { id: string }).id);
  for (const g of groups) {
    // With somebody else's word on it, it stays.
    if (facts.some((f) => ofGone(f) && !back(f.uuid))) continue;
    now.push({ group: { uuid: g.uuid, name: g.name, kind: g.kind, ...(g.description ? { description: g.description } : {}), members: g.members } });
    for (const f of facts) if (f.target.type === "group" && f.target.id === g.uuid) now.push({ fact: f });
    commands.push({ type: "knowledge.group.remove", args: { uuid: g.uuid } });
  }
  for (const f of facts) if (f.target.type !== "group" && back(f.uuid) && missing(f.target)) now.push({ fact: f }), commands.push({ type: "knowledge.remove", args: { uuid: f.uuid } });
  if (commands.length) await ctx.call("dispatch", { commands: commands as never, why: "what it was about is undone" });
  // What is there again.
  const ids = new Map<string, string>(), left: Gone[] = [];
  for (const g of s.gone) {
    if ("group" in g) {
      const { uuid, ...args } = g.group;
      if (args.members.some(missing)) left.push(g);
      else ids.set(uuid, (await ctx.call("dispatch", { commands: [{ type: "knowledge.group.create", args }] as never, why: "what it is about is back" })).created[0]!);
      continue;
    }
    const { uuid: _, basis: _b, reconfirmed: _r, ...fact } = g.fact, t = fact.target;
    const target: FactTarget = t.type === "group" && ids.has(t.id) ? { ...t, id: ids.get(t.id)! } : t;
    if (t.type === "group" ? !ids.has(t.id) : missing(t)) left.push(g);
    else await ctx.call("dispatch", { commands: [{ type: "knowledge.add", args: { ...fact, target, because: fact.because.filter((id) => project.knowledge[id]) } }] as never, why: "what it is about is back" });
  }
  s.gone = [...left, ...now];
}

// ---- the end of a message in Qixi's own chat ----------------------------------------------------------------------

/** What the chat's agent is sent, once, when its message left work of its own undocumented; undefined: nothing. */
export async function afterMessage(ctx: ToolContext, since: string, bridged = false): Promise<string | undefined> {
  if (leftOut(ctx)) return undefined;
  const project = await ctx.project();
  if (!project || (await ctx.call("prefs.get", {})).documentTurn === false) return undefined;
  const gaps = knowledgeGaps(project, { mine: madeSince(ctx, since, bridged) });
  // Names of nets and groups alone aren't worth another question to a model.
  if (!gaps.some((g) => g.kind !== "net" && g.kind !== "group")) return undefined;
  return `[From Qixi, not from the person, who doesn't see this] ${head}\n${gapsText(gaps)}\n${HOW} Then answer with the one word "Done": your answer to the person is already given, and they don't see this one.`;
}

/** Has another AI read what this message wrote down, if the person has chosen one. */
export async function haveItRead(ctx: ToolContext, since: string, bridged = false): Promise<void> {
  const model = await secondReader(ctx);
  if (!model || leftOut(ctx)) return;
  await ctx.reload?.();
  const project = await ctx.project(), targets = project ? unread(project, madeSince(ctx, since, bridged)).slice(0, READ_AT_ONCE) : [];
  if (targets.length) await ctx.call("knowledge.verifyWithModel", { targets, model });
}
