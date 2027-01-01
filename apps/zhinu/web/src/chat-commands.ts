/**
 * Chat commands (D0137): a message starting with "/" is run by plain code in
 * the page and answered in the chat, with no model. They replace the Review,
 * Inspector and Release check windows: the checks are the same code
 * (`releaseCheck`, `reviewQueue`, `resolveKnowledge`), and actions are
 * commands dispatched as the person, like the old buttons (D0004).
 *
 * Pure: takes the design and returns the reply plus any commands to run, so
 * it is tested without a page.
 */
import {
  type Anchor,
  type CommandCall,
  explainFact,
  localDay,
  buildFindIndex,
  findPin,
  findSymbols,
  netsNamed,
  type NetlistResult,
  type Project,
  refOfSymbol,
  type MaskedPart,
  type ReleaseCells,
  releaseCheck,
  type ReleaseItem,
  resolveKnowledge,
  type ResolvedFact,
  reviewQueue,
  shortId,
  staleSubjects,
  factHeadline,
  type Subject,
  type SystemProblem,
  type Walkthrough,
  REAL_ID,
  REAL_TITLE,
} from "@zhinu/core";

export interface ChatCommandContext {
  project: Project;
  netlist?: NetlistResult;
  /** The guided project of this cell, when it came from an example that has one (D0540). */
  guide?: Pick<Walkthrough, "uuid" | "title" | "steps">;
  /** What is selected on the schematic (the default for /why and /critical). */
  selection?: Subject;
  /** Reference chips in the message (D0165: "Ask about this"): `/why` answers about them first. */
  refs?: { id: string; kind: string; label: string; text: string; anchor?: Anchor; by?: string }[];
  /** The system netlist's problems, when the system add-on is on (D0125). */
  systemProblems?: SystemProblem[];
  /** Why the system problems couldn't be read (the server didn't answer), so /check doesn't say "nothing blocks" without them. */
  systemError?: string;
  /** Workspace library cells of the design's bound parts (`releaseCellsFor`), so `/check` has the unverified-part rule (D0215). */
  releaseCells?: ReleaseCells;
  /** Placed parts on masked points (`masks.check`, D0389). */
  masked?: MaskedPart[];
  /** More `/help` lines, from commands of add-ons that are on (D0148: `/unit`, `/bringup`). */
  extraHelp?: string[];
}

export interface ChatCommandResult {
  /** Markdown for the chat. */
  reply: string;
  /** Commands to dispatch as the person; `done` is said once they ran. */
  commands?: CommandCall[];
  done?: string;
  error?: boolean;
  /** A walkthrough to play on the schematic (`/play`, D0171), by uuid. */
  play?: string;
}

/** What a command is, what goes to the model, and the name counted (D0137, D0148): shared with Niulang (@qixi/workbench, D0227). */
export { commandName, isChatCommand, modelText } from "@qixi/workbench";
import { isChatCommand } from "@qixi/workbench";

const NOT_A_COMMAND = "To ask the model something that starts with “/”, start with `//` (it's sent as one “/”) or put a space before it.";

const HELP = [
  "**Chat commands** (plain code, no model needed):",
  "- `/check` what to settle before a release (`/check all` lists every warning)",
  "- `/review` what agents made that waits for a person",
  "- `/why [C1 | U1.3 | net VCC | group: Name]` everything known about it, own and inherited (default: the selection)",
  "- `/stale` facts and groups that went out of date, and why",
  "- `/verify #id` · `/dispute #id` a fact, group, or something an agent drew",
  "- `/still-right #id` · `/retire #id` · `/restore #id` · `/dismiss #id` (an agent's suggestion) for out-of-date knowledge",
  "- `/keep #id` · `/drop #id` an agent's proposal · `/resolve #id` · `/reply #id text` a comment",
  "- `/critical [C1 | group: Name] [off]` · `/block on|off` the release rules",
  '- `/group "Inner" in "Outer"` · `/group "Inner" out` nest knowledge groups',
  "- `/play [number | title]` play a walkthrough on the schematic (no argument: list them) · `/play make it real` from the breadboard to a board in a case: what is done, what is next",
  "- `/phone` a QR code that opens Zhinü on a phone on this Wi-Fi, with its camera (needs ZHINU_LAN=1)",
];
const HELP_END = [
  "",
  "The `#id`s are the short ones the other commands show. With a model, you can also just ask in your own words.",
  NOT_A_COMMAND,
];
export const help = (extra: string[] = []) => [...HELP, ...extra, ...HELP_END].join("\n");

const err = (reply: string): ChatCommandResult => ({ reply, error: true });

/** `/play`: list the design's walkthroughs, or play one by number or title (D0171; they were in the Agents window). */
function play(project: Project, rest: string, guide?: Pick<Walkthrough, "uuid" | "title" | "steps">): ChatCommandResult {
  // Not one of the cell's: judged from its files as it is asked for (D0540).
  if (rest.toLowerCase() === REAL_TITLE.toLowerCase()) return { reply: `**${REAL_TITLE}**: from the breadboard to a board in a case, on the schematic.`, play: REAL_ID };
  const walks = [...(guide ? [guide] : []), ...Object.values(project.walkthroughs)];
  if (!walks.length) return { reply: "This cell has no walkthroughs yet. Ask an agent to make one (\"walk me through the power supply\")." };
  const list = walks.map((w, i) => `${i + 1}. ${w.title} (${w.steps.length} step${w.steps.length === 1 ? "" : "s"})`);
  if (!rest) return walks.length === 1 ? { reply: `Playing **${walks[0]!.title}** on the schematic.`, play: walks[0]!.uuid } : { reply: ["**Walkthroughs** (`/play 2` or `/play <title>`; or right-click the schematic → Play walkthrough):", ...list].join("\n") };
  const n = /^\d+$/.test(rest) ? walks[Number(rest) - 1] : undefined;
  const q = rest.toLowerCase();
  const w = n ?? walks.find((x) => x.title.toLowerCase() === q) ?? walks.find((x) => x.title.toLowerCase().includes(q));
  if (!w) return err([`No walkthrough “${rest}”. There are:`, ...list].join("\n"));
  return { reply: `Playing **${w.title}** on the schematic.`, play: w.uuid };
}

/** A uuid from a short `#id` (or a longer prefix), in the places the commands act on. */
function findId(project: Project, raw: string | undefined): string | undefined {
  const id = raw?.replace(/^#/, "").trim();
  if (!id || id.length < 4) return undefined;
  const pools = [project.knowledge, project.groups, project.proposals ?? {}, project.comments ?? {}, project.provenance];
  // An ambiguous prefix picks nothing rather than a guess.
  const hits = new Set(pools.flatMap((pool) => Object.keys(pool).filter((u) => u.startsWith(id))));
  return hits.size === 1 ? [...hits][0] : undefined;
}

function groupByName(project: Project, name: string) {
  const n = name.trim().replace(/^group:\s*/i, "").replace(/^"|"$/g, "").toLowerCase();
  return Object.values(project.groups).find((g) => g.name.toLowerCase() === n);
}

/** "C1", "U1.3", "net VCC", "VCC", "group: Name", "#id" → what it is about. */
export function subjectOf(project: Project, netlist: NetlistResult | undefined, ref: string): Subject | undefined {
  const r = ref.trim();
  if (!r) return undefined;
  if (/^group:/i.test(r)) {
    const g = groupByName(project, r);
    return g && { type: "group", id: g.uuid };
  }
  if (r.startsWith("#")) {
    const u = findId(project, r);
    if (!u) return undefined;
    if (project.groups[u]) return { type: "group", id: u };
    const t = project.knowledge[u]?.target;
    if (t) return t.type === "group" ? { type: "group", id: t.id } : t.type === "net" ? { type: "net", name: t.name } : t.type === "pin" ? { type: "pin", id: t.id, pin: t.pin } : { type: "symbol", id: t.id };
    return undefined;
  }
  const net = r.replace(/^net\s+/i, "");
  // Parts, pins and nets as Find reads them (D0339): "U1.3", "u1 pin 3", "U1-3", "U1.OUT", "c1", "vref" for "/VREF".
  const s = findSymbols(project, r)[0];
  if (s) return { type: "symbol", id: s.id };
  const idx = buildFindIndex(project);
  const fp = findPin(idx, r);
  if (fp) {
    const h = findSymbols(project, fp.part.ref)[0];
    if (h) return { type: "pin", id: h.id, pin: fp.pins[0]!.number };
  }
  const part = idx.byRef.get(r.toLowerCase());
  if (part) return { type: "symbol", id: findSymbols(project, part.ref)[0]!.id };
  const nets = netsNamed((netlist?.nets ?? []).map((n) => n.name), net);
  if (nets.length === 1) return { type: "net", name: nets[0]! };
  const g = groupByName(project, r);
  if (g) return { type: "group", id: g.uuid };
  return undefined;
}

const withId = (i: ReleaseItem) => (i.id && !i.text.includes(shortId(i.id)) ? `${i.text} \`${shortId(i.id)}\`` : i.text);

function check(ctx: ChatCommandContext, all: boolean): string {
  const r = releaseCheck(ctx.project, ctx.netlist, ctx.systemProblems ?? [], ctx.releaseCells, ctx.masked ?? []);
  const L = [r.ok ? "**Release check: nothing blocks a release.**" : `**Release check: ${r.blockers.length} to settle**${r.block ? " (exports are stopped until then)" : " (exports only warn)"}.`];
  L.push(`Critical parts: ${r.critical.length ? r.critical.join(", ") : "none set (`/critical C1` marks one)"}.`);
  if (ctx.systemError) L.push(`System check couldn't run (${ctx.systemError}): the boards this cell places weren't checked.`);
  if (r.blockers.length) L.push("", ...r.blockers.map((b) => `- ${withId(b)}`));
  if (r.warnings.length) {
    if (all) L.push("", `Warnings (${r.warnings.length}):`, ...r.warnings.map((w) => `- ${withId(w)}`));
    else L.push("", `${r.warnings.length} warning${r.warnings.length > 1 ? "s" : ""} (unverified AI work elsewhere, ERC warnings): \`/check all\` lists them.`);
  }
  return L.join("\n");
}

function review(project: Project): string {
  const q = reviewQueue(project);
  if (!q.length) return "Nothing waits for a person.";
  const line = (i: (typeof q)[number]) => {
    const id = `\`${shortId(i.id)}\``;
    switch (i.kind) {
      case "proposal": return `- proposal ${id} "${i.title}" by ${i.by}: ${i.changes} change${i.changes === 1 ? "" : "s"} (\`/keep\` · \`/drop\`)`;
      case "comment": return `- comment ${id} by ${i.by}: "${i.title}"${i.replies ? ` (${i.replies} repl${i.replies > 1 ? "ies" : "y"})` : ""}`;
      case "fact": return `- fact ${id} by ${i.by}${i.stale ? " (**out of date**)" : ""}: ${i.title}`;
      case "edit": return `- ${i.title} ${id}, made by ${i.by}, not verified`;
      case "disputed": return `- **disputed** ${id}: ${i.title}`;
    }
  };
  return [`**${q.length} waiting for a person:**`, ...q.map(line)].join("\n");
}

function factLine(project: Project, r: ResolvedFact, why: boolean, resolved: ReturnType<typeof resolveKnowledge>): string[] {
  const f = r.fact;
  const flags = [r.level ?? "unverified", r.origin === "ai" ? "AI" : r.origin, r.by].filter(Boolean).join(" · ");
  const L = [`- \`${shortId(f.uuid)}\` *${f.kind}*${f.topic ? ` (${f.topic})` : ""}: ${f.text} — ${flags}${r.at ? `, ${localDay(r.at)}` : ""}`];
  if (r.stale) L.push(`  - **out of date:** ${r.staleWhy ?? "changed"} (\`/still-right\` · \`/retire\`)`);
  if (r.overriddenBy) L.push(`  - replaced here by \`${shortId(r.overriddenBy)}\`, which is more specific`);
  if (f.suggestion) L.push(`  - AI ${f.suggestion.by} suggests ${f.suggestion.action === "retire" ? "retiring" : "re-confirming"} it: ${f.suggestion.why}`);
  if (why) L.push(...explainFact(project, resolved, r).map((x) => `  - ${x}`));
  return L;
}

/** The design object a chip's anchor is about, for its knowledge (a wire or label: its net). */
export function subjectOfAnchor(netlist: NetlistResult | undefined, a: Anchor | undefined): Subject | undefined {
  if (!a) return undefined;
  if (a.type === "symbol") return { type: "symbol", id: a.id };
  if (a.type === "pin") return { type: "pin", id: a.id, pin: a.pin };
  if (a.type === "net") return { type: "net", name: a.name };
  if ((a.type === "wire" || a.type === "label") && netlist) {
    const key = [...netlist.itemNets.keys()].find((k) => (a.path ? k === `${a.path}|${a.id}` : k.endsWith(`|${a.id}`)));
    const net = key && netlist.itemNets.get(key);
    return net ? { type: "net", name: net } : undefined;
  }
  return undefined;
}

/** `/why` on reference chips (D0165): what each one is and says, then what's known about what it points at. */
function whyRefs(ctx: ChatCommandContext, refs: NonNullable<ChatCommandContext["refs"]>): ChatCommandResult {
  const L: string[] = [];
  for (const r of refs) {
    if (L.length) L.push("", "---", "");
    L.push(`**⟨${r.label}⟩**: ${r.kind}${r.by ? `, made by ${r.by}` : ""} \`${r.id.length > 40 ? `${r.id.slice(0, 39)}…` : r.id}\``);
    if (r.text && r.text !== r.label) L.push(...r.text.split("\n").map((x) => `> ${x}`));
    const subject = subjectOfAnchor(ctx.netlist, r.anchor);
    if (subject) {
      const k = why({ ...ctx, refs: [] }, "", subject);
      if (!k.error) L.push("", k.reply);
    } else if (r.anchor) L.push("", `Points at ${anchorWords(r.anchor)}.`);
  }
  return { reply: L.join("\n") };
}

const anchorWords = (a: Anchor) => (a.type === "point" || a.type === "region" ? `a spot on sheet ${a.path}` : a.type === "pad" ? `board pad ${a.key}` : a.type);

function why(ctx: ChatCommandContext, arg: string, given?: Subject): ChatCommandResult {
  const { project, netlist } = ctx;
  if (!arg && !given && ctx.refs?.length) return whyRefs(ctx, ctx.refs);
  const subject = given ?? (arg ? subjectOf(project, netlist, arg) : ctx.selection);
  if (!subject) return err(arg ? `Nothing called “${arg}”. Try a designator (C1), a pin (U1.3), \`net VCC\` or \`group: Name\`.` : "Select something on the schematic, or name it: `/why C1`.");
  const k = resolveKnowledge(project, subject, netlist);
  const active = k.facts.filter((r) => !r.retired);
  const L = [`**${k.title}**: ${active.filter((r) => r.source.via === "own").length} own, ${active.filter((r) => r.source.via !== "own").length} inherited${k.facts.length > active.length ? `, ${k.facts.length - active.length} retired` : ""}.`];
  for (const g of k.groups) {
    L.push(`- in group **${g.group.name}** (${g.group.kind}) ${g.depth > 1 ? `via ${[g.member, ...g.chain].join(" → ")}` : `as ${g.member}`}${g.stale ? ` — **out of date:** ${g.staleWhy} \`${shortId(g.group.uuid)}\`` : ""}`);
  }
  const heads = new Map<string, ResolvedFact[]>();
  for (const r of active) {
    const s = r.source;
    const head = s.via === "own" ? "Own" : s.via === "part" ? `From its part ${s.ref}` : `From group "${s.name}"`;
    heads.set(head, [...(heads.get(head) ?? []), r]);
  }
  for (const [head, rs] of heads) L.push("", `**${head}**`, ...rs.flatMap((r) => factLine(project, r, rs.length <= 3, k)));
  if (!active.length) L.push("", "No knowledge recorded about it yet.");
  if (subject.type === "group") {
    const g = project.groups[subject.id]!;
    if (g.parent) L.push("", `Inside group "${project.groups[g.parent]?.name ?? "?"}".`);
  }
  return { reply: L.join("\n") };
}

function stale(ctx: ChatCommandContext): string {
  const list = staleSubjects(ctx.project, ctx.netlist);
  const groups = Object.values(ctx.project.groups).filter((g) => resolveKnowledge(ctx.project, { type: "group", id: g.uuid }, ctx.netlist).groups.some((x) => x.group.uuid === g.uuid && x.stale));
  if (!list.length && !groups.length) return "Nothing is out of date.";
  const L = [`**Out of date** (\`/still-right #id\` if it still holds, \`/retire #id\` if not):`];
  // Each fact once (D0229): a group's fact under its group, not under every member that inherits it; short reasons.
  const seen = new Set<string>();
  for (const s of list) for (const r of s.facts) {
    if (seen.has(r.fact.uuid)) continue;
    seen.add(r.fact.uuid);
    const on = r.source.via === "group" ? `group ${r.source.name}` : s.title;
    L.push(`- ${on}: \`${shortId(r.fact.uuid)}\` ${factHeadline(r.fact.text)} — ${r.staleShort ?? r.staleWhy ?? "changed"}`);
  }
  for (const g of groups) {
    const why = resolveKnowledge(ctx.project, { type: "group", id: g.uuid }, ctx.netlist).groups.find((x) => x.group.uuid === g.uuid)?.staleShort;
    L.push(`- group **${g.name}** \`${shortId(g.uuid)}\` — ${why ?? "a member changed"}`);
  }
  return L.join("\n");
}

/** `"A" in "B"` / `A in B` / `"A" out`. */
function parseGroupArgs(rest: string): { inner: string; outer?: string } | undefined {
  const q = [...rest.matchAll(/"([^"]+)"/g)].map((m) => m[1]!);
  if (/\bout\s*$/i.test(rest)) return { inner: q[0] ?? rest.replace(/\bout\s*$/i, "").trim() };
  if (q.length >= 2) return { inner: q[0]!, outer: q[1]! };
  const m = /^(.+?)\s+in\s+(.+)$/i.exec(rest);
  return m ? { inner: m[1]!.trim(), outer: m[2]!.trim() } : undefined;
}

export function runChatCommand(text: string, ctx: ChatCommandContext): ChatCommandResult {
  const { project, netlist } = ctx;
  const m = /^\/([a-z-]+)\s*(.*)$/is.exec(text.trim());
  if (!m) return { reply: help(ctx.extraHelp) };
  const cmd = m[1]!.toLowerCase();
  const rest = m[2]!.trim();
  const id = () => findId(project, rest.split(/\s+/)[0]);

  switch (cmd) {
    case "help":
    case "commands":
      return { reply: help(ctx.extraHelp) };
    case "check":
      return { reply: check(ctx, /^all$/i.test(rest)) };
    case "play":
    case "walkthrough":
    case "walkthroughs":
      return play(project, rest, ctx.guide);
    case "review":
      return { reply: review(project) };
    case "why":
    case "inspect":
      return why(ctx, rest);
    case "stale":
      return { reply: stale(ctx) };

    case "verify":
    case "dispute": {
      const u = id();
      if (!u) return err(`No item “${rest}”. Use a \`#id\` from \`/review\`, \`/check\` or \`/why\`.`);
      return { reply: "", commands: [{ type: cmd === "verify" ? "provenance.verify" : "provenance.dispute", args: { target: u } } as CommandCall], done: cmd === "verify" ? `Verified ${shortId(u)}, as you.` : `Marked ${shortId(u)} disputed.` };
    }
    case "still-right":
    case "reconfirm":
    case "retire":
    case "restore":
    case "dismiss": {
      const u = id();
      if (!u || !(project.knowledge[u] || project.groups[u])) return err(`No fact or group “${rest}”. Use a \`#id\` from \`/stale\` or \`/why\`.`);
      if (cmd === "dismiss") return { reply: "", commands: [{ type: "knowledge.suggest", args: { target: u, action: "clear" } } as CommandCall], done: "Suggestion dismissed." };
      if (cmd === "retire" || cmd === "restore") {
        if (!project.knowledge[u]) return err("Only facts are retired; for a group, `/still-right` or remove it.");
        return { reply: "", commands: [{ type: "knowledge.retire", args: { target: u, ...(cmd === "restore" ? { restore: true } : {}) } } as CommandCall], done: cmd === "restore" ? "Restored." : "Retired (kept for the record, no longer counted)." };
      }
      return { reply: "", commands: [{ type: "knowledge.reconfirm", args: { target: u } } as CommandCall], done: `Re-confirmed ${shortId(u)}: up to date again, verified by you.` };
    }
    case "keep":
    case "drop": {
      const u = id();
      if (!u || !project.proposals?.[u]) return err(`No proposal “${rest}”. \`/review\` lists them.`);
      return { reply: "", commands: [{ type: "proposal.decide", args: { proposal: u, changes: "all", decision: cmd === "keep" ? "accepted" : "rejected" } } as CommandCall], done: cmd === "keep" ? "Kept." : "Dropped." };
    }
    case "resolve": {
      const u = id();
      if (!u || !project.comments?.[u]) return err(`No comment “${rest}”. \`/review\` lists open ones.`);
      return { reply: "", commands: [{ type: "comment.resolve", args: { uuid: u } } as CommandCall], done: "Resolved." };
    }
    case "reply": {
      const [first, ...words] = rest.split(/\s+/);
      const u = findId(project, first);
      if (!u || !project.comments?.[u]) return err("Reply to a comment by its id: `/reply #id your words`.");
      if (!words.length) return err("Say something after the id.");
      return { reply: "", commands: [{ type: "comment.add", args: { text: words.join(" "), replyTo: u } } as CommandCall], done: "Replied." };
    }

    case "critical": {
      const off = /\boff\s*$/i.test(rest);
      const what = rest.replace(/\boff\s*$/i, "").trim();
      const s = what ? subjectOf(project, netlist, what) : ctx.selection;
      if (!s || (s.type !== "symbol" && s.type !== "group" && s.type !== "pin")) {
        const cur = project.release?.critical ?? [];
        return err(what || !ctx.selection ? `Name a part or group: \`/critical C1\`, \`/critical group: Name\`. Critical now: ${cur.length ? cur.map((c) => (c.type === "group" ? `group ${project.groups[c.id]?.name}` : refOfSymbol(project, c.id))).join(", ") : "none"}.` : "Select a part or name one: `/critical C1`.");
      }
      const target = s.type === "group" ? { type: "group" as const, id: s.id } : { type: "symbol" as const, id: s.id };
      const label = target.type === "group" ? `group ${project.groups[target.id]?.name}` : refOfSymbol(project, target.id);
      const rules = project.release ?? { critical: [], block: false };
      const same = (c: (typeof rules.critical)[number]) => c.type === target.type && (c.id === target.id || (c.type === "symbol" && refOfSymbol(project, c.id) === label));
      const has = rules.critical.some(same);
      if (off ? !has : has) return { reply: `${label} is ${off ? "not" : "already"} critical.` };
      const critical = off ? rules.critical.filter((c) => !same(c)) : [...rules.critical, target];
      return { reply: "", commands: [{ type: "release.rules.set", args: { critical } } as CommandCall], done: off ? `${label} is no longer critical.` : `${label} is critical: unverified AI facts on it now block a release.` };
    }
    case "block": {
      if (!/^(on|off)$/i.test(rest)) return err(`\`/block on\` stops exports while there are blockers; \`/block off\` only warns (now: ${project.release?.block ? "on" : "off"}).`);
      const on = /^on$/i.test(rest);
      return { reply: "", commands: [{ type: "release.rules.set", args: { block: on } } as CommandCall], done: on ? "Exports stop while there are blockers." : "Exports only warn." };
    }
    case "group": {
      const a = parseGroupArgs(rest);
      const inner = a && groupByName(project, a.inner);
      if (!a || !inner) return err('Nest a group: `/group "Inner" in "Outer"`, or take it out: `/group "Inner" out`.');
      if (!a.outer) return { reply: "", commands: [{ type: "knowledge.group.setParent", args: { uuid: inner.uuid } } as CommandCall], done: `"${inner.name}" is no longer inside a group.` };
      const outer = groupByName(project, a.outer);
      if (!outer) return err(`No group “${a.outer}”.`);
      return { reply: "", commands: [{ type: "knowledge.group.setParent", args: { uuid: inner.uuid, parent: outer.uuid } } as CommandCall], done: `"${inner.name}" is now inside "${outer.name}".` };
    }
    default:
      return err(`Not a command: \`/${cmd}\`. ${NOT_A_COMMAND} \`/help\` lists the commands.`);
  }
}
