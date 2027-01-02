/**
 * The knowledge base from inside a Zhinü session (D0108, D0109, PLAN Phase 8
 * step 3d): what the whole knowledge base (the workspace) says about a part,
 * a net or anything else, and its health. Outside a session, the same comes
 * from `zhinu kb` and zhinu-kb-mcp (D0110).
 */
import { computeNetlist, inkSpaceKey, plainBlocks, type WikiInline, type WikiResult } from "@zhinu/core";
import { z } from "zod";
import { chainLines } from "./chain-tools.ts";
import type { ToolContext, ToolDef } from "./tools.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** A wiki page as text for an agent: prose with [text](page key) links, the infobox as rows, tables as lines. */
export function wikiText(r: WikiResult, section?: string): string {
  const L = (xs: WikiInline[]) => xs.map((x) => (typeof x === "string" ? x : /^https?:.*#page=\d+$/.test(x.to) ? x.text : `[${x.text}](${x.to})`)).join(""); // a page's number; the PDF's address stands once, in "About this reading"
  const p = r.page;
  const out = [`# ${p.title}  (page ${p.key} of ${r.name}'s Knowledge wiki, ${r.dir})`];
  if (p.lede) out.push(L(p.lede));
  if (p.infobox) {
    out.push("", "Infobox:");
    for (const row of p.infobox.rows) out.push("section" in row ? `  ${row.section}` : `  ${row.label}: ${L(row.value)}`);
    if (p.infobox.pills.length) out.push(`  In Qixi: ${p.infobox.pills.map((x) => x.label).join(", ")}`);
  }
  // One section of a chapter ("datasheet#electrical"), or the whole with its sections named first, since a datasheet is long.
  const all = p.blocks.flatMap(plainBlocks), at = section ? all.findIndex((b) => ("h" in b || "sub" in b) && b.id === section) : -1;
  const end = at < 0 ? -1 : all.findIndex((b, i) => i > at && ("h" in b || ("sub" in b && "sub" in all[at]!)));
  const sections = at < 0 ? r.nav.filter((n) => n.in === p.key) : [];
  if (sections.length) out.push("", `Sections, each readable by itself: ${sections.map((n) => `[${n.label}](${n.key})`).join(", ")}`);
  for (const b of at < 0 ? all : all.slice(at, end < 0 ? undefined : end)) {
    if ("h" in b) out.push("", `## ${b.h}`);
    else if ("sub" in b) out.push("", `### ${L(b.sub)}`);
    else if ("p" in b) out.push(L(b.p));
    else if ("list" in b) out.push(...b.list.map((x) => `- ${L(x)}`));
    else if ("math" in b) out.push(`$$ ${b.math} $$`);
    else if ("table" in b) out.push(b.table.head.join(" | "), ...b.table.rows.map((row) => row.map(L).join(" | ")));
    else if ("items" in b) out.push(...b.items.map((x) => `- [${x.title}](${x.to})${x.line ? `: ${x.line}` : ""}${x.facts ? ` (${x.facts})` : ""}`));
  }
  if (r.talk) out.push("", "Talk:", ...(r.talk.length ? r.talk.map((t) => `- [${t.id}] ${t.by}${t.model ? " (model)" : ""} ${t.at?.slice(0, 16) ?? ""}${t.resolved ? " (resolved)" : ""}: ${t.text}${t.replies.map((x) => `\n    ↳ ${x.by}: ${x.text}`).join("")}`) : ["(nothing yet)"]));
  if (r.history) out.push("", "History (newest first):", ...(r.history.length ? r.history.slice(0, 40).map((h) => `- ${h.at.slice(0, 16)} ${h.by}${h.model ? " (model)" : ""} ${h.change} ${h.recordTitle}${h.why ? ` (${h.why})` : ""}${h.id ? ` [${h.id}]` : ""}`) : ["(no changes recorded)"]));
  if (r.info) out.push("", "Page information:", ...r.info.records.map((x) => `- ${x.kind} ${x.title}: written by ${x.writtenBy}, ${x.changes} change(s), ${x.verification}${x.sources.length ? `; sources ${x.sources.join(", ")}` : ""}`), r.info.summary);
  if (r.hits) out.push("", "Search:", ...(r.hits.length ? r.hits.map((h) => `- [${h.title}](${h.key})${h.line ? `: ${h.line}` : ""}`) : ["(nothing matches)"]));
  out.push("", `Indexes: ${r.nav.map((n) => `${n.label} (${n.key}${n.count !== undefined ? `, ${n.count}` : ""})`).join(", ")}`);
  return out.join("\n");
}

export const KB_TOOLS: ToolDef[] = [
  tool(
    "wiki_page",
    "Read a page of a cell's Knowledge wiki (Qixi Q0043): the cell's knowledge as the person browses it, built live from its knowledge folder (never stored). page: home (purpose, how it works, limits), an index (parts, nets, groups, chains, equations, probes, fmea, answers, notes; features, bodies, faces, interfaces, mates, measurements, intent, decisions for a mechanical cell; experience for a library part; datasheet for a part whose sheet was read: its values, curves, pins, registers and commands with their pages, or one section of it, datasheet#electrical; registers alone; errata: its known faults) or a subject key from a link (part:<symbol uuid>, net:<name>, group:<id>, chain:<id>, equation:<id>, record:<id>, feature:<id> …). tab talk / history / info: the page's discussion, its records' changes (with ids for restore), or who wrote and verified each record. search: words to find pages. Default cell: the open one; dir (from the knowledge base's top) or cell (an id, or lib:<library>/<name> for a library part) for another. To show the person a part's or net's page, show_details with wiki: true opens it beside the schematic; for another page tell them the 📖 Knowledge row under the cell in the Workspace opens the wiki.",
    {
      page: z.string().optional().describe("home (default), an index, or a page key from a link"),
      tab: z.enum(["page", "talk", "history", "info"]).optional(),
      search: z.string().optional(),
      dir: z.string().optional().describe("The cell's folder from the knowledge base's top"),
      cell: z.string().optional().describe("A cell id, or lib:<library>/<name>"),
    },
    async ({ page, tab, search, dir, cell }, ctx) => wikiText(await ctx.call("knowledge.wiki", { ...(page ? { page } : {}), ...(tab ? { tab } : {}), ...(search ? { search } : {}), ...(dir ? { dir } : {}), ...(cell ? { cell } : {}) }), page?.split("#")[1]),
  ),
  tool(
    "wiki_talk",
    "Post on a Knowledge wiki page's Talk (Qixi Q0043), as Wikipedia's talk pages: a new topic about the page (record: one record on it, optional) or a reply to a topic (topic: its id from wiki_page tab talk; verdicts and disputes post there by themselves with an auto:… id you can reply to); resolves: true closes the topic. Written in the cell's knowledge/talk.jsonl, with your model as the author. Say only what you can back (a run, a datasheet page, the person's words); never post as if the person said it.",
    {
      page: z.string().describe("The page's key (home, part:<uuid>, chain:<id> …)"),
      text: z.string().min(1),
      title: z.string().optional(),
      topic: z.string().optional().describe("Reply to this topic"),
      record: z.string().optional().describe("The record the new topic is about"),
      resolves: z.boolean().optional(),
      dir: z.string().optional(),
      cell: z.string().optional(),
    },
    async (a, ctx) => (await ctx.call("knowledge.talk", Object.fromEntries(Object.entries(a).filter(([, v]) => v !== undefined)) as never)).message,
  ),

  tool(
    "kb_about",
    "Everything in the knowledge base (the whole folder: this cell and its knowledge, other projects, unit records, captures, notes, firmware and support docs) that is about a part, a net or anything else, grouped by kind, plus what links to it or mentions it. Use it before answering 'what do we know about X' or when debugging a part or net: measurements and history may be outside this cell's facts. Each item has its file path.",
    { target: z.string().describe("A designator (U3), a net name (VIN, /SIG_OUT) of the open cell, or any knowledge base id, path or subject (unit:0042, instrument:A-0412)") },
    async ({ target }, ctx) => {
      const project = await ctx.project();
      const symbol = project && Object.values(project.sheets).flatMap((s) => s.symbols).find((s) => s.annotations[0]?.reference === target);
      let params: { part?: string; net?: string; ref?: string } = { ref: target };
      if (symbol) params = { part: symbol.uuid };
      else if (project && computeNetlist(project).nets.some((n) => n.name === target)) params = { net: target };
      const r = await ctx.call("kb.about", params);
      const lines = [`In the knowledge base about ${r.title}:`];
      for (const g of r.groups) lines.push(`${g.kind}:`, ...g.items.map((i) => `  ${i.title} [${i.id}] (${i.path})`));
      if (r.pointsHere.length) lines.push("points here:", ...r.pointsHere.map((p) => `  ${p.via === "mention" ? `mentions "${p.text}"` : p.rel} ← ${p.from.title} (${p.from.path})`));
      // The chains and stages it is on (Qixi Q0038): from the open cell, by designator or net name.
      lines.push(...chainLines(project, symbol ? { ref: target } : "net" in params ? { net: target } : {}));
      if (lines.length === 1) lines.push("nothing yet.");
      return lines.join("\n");
    },
  ),
  tool(
    "kb_check",
    "Health of the knowledge base: broken links, link paths to update, contradictions (two facts expecting different values for the same thing), information outside its home (_kb/ownership.md), stale quotes, and how much is connected only by mentions in prose. all: also missing or stale READMEs.",
    { all: z.boolean().optional() },
    async ({ all }, ctx) => (await ctx.call("kb.check", { ...(all ? { all } : {}) })).text,
  ),
  tool(
    "kb_conflicts",
    "Conflicts a git merge of the knowledge base left undecided (Qixi Q0011): both sides changed the same field of the same object (both moved R1). Each shows Before (yours, what the file holds now) and After (the other side's), per field. The person sees them as a card on the cell's view. cell: one cell's (its id); default: the open cell's.",
    { cell: z.string().optional().describe("A cell id; default: the open cell"), all: z.boolean().optional().describe("Every cell's, not only one") },
    async ({ cell, all }, ctx) => {
      const open = all || cell ? undefined : (await ctx.call("state.get", {}))?.designId;
      const one = all ? undefined : cell ?? open;
      const r = await ctx.call("kb.conflicts", one ? { cell: one } : {});
      if (!r.conflicts.length) return "No open merge conflicts.";
      return r.conflicts.map((c) => `${c.file} ${c.id}:\n${c.fields.map((f) => `  ${f.path.join(".") || "(the whole object)"}: before ${JSON.stringify(f.ours) ?? "(none)"}, after ${JSON.stringify(f.theirs) ?? "(none)"}, was ${JSON.stringify(f.base) ?? "(none)"}`).join("\n")}`).join("\n");
    },
  ),
  tool(
    "kb_resolve_conflict",
    "Decide one merge conflict (Qixi Q0011, from kb_conflicts): take 'before' keeps yours (the file as it is), 'after' takes the other side's. Only when the person chose, or asked you to decide and agreed to your choice: it changes the cell's file.",
    { file: z.string().describe("The file, as kb_conflicts gives it"), id: z.string().describe("The conflict's id (conflict:…)"), take: z.enum(["before", "after"]) },
    async ({ file, id, take }, ctx) => {
      await ctx.call("kb.conflicts.resolve", { file, id, take });
      return `${id}: ${take === "before" ? "kept yours (before)" : "took the other side's (after)"} in ${file}.`;
    },
  ),
  tool(
    "keep_this",
    "Keep something from the raw conversation as knowledge with a cell (D0460), so it can be found later and the chat, ink or whiteboard can go: a quote from this chat, ink drawn over a view, or a whiteboard (\"keep that drawing as the enclosure idea\"). Writes a kept item (caption, what it came from, a snapshot of what it held) into the cell's knowledge; recall (kb_about, search) finds it after the source is deleted. Only when the person asks, or after you offered and they said yes (offer when a board holds a real concept). Real design data (an outline, placements) goes through the normal commands as a proposal, not this.",
    {
      caption: z.string().min(1).describe("What it is, in a few words (\"enclosure idea: two-part shell, USB at the back\")"),
      kind: z.enum(["chat", "whiteboard", "ink"]),
      id: z.string().describe("chat: this chat's id or title; whiteboard: its id or name; ink: the place's space key (as get_ink gives it)"),
      quote: z.string().optional().describe("chat: the words to keep, quoted exactly"),
      title: z.string().optional().describe("The source's title or name, for people"),
      item: z.string().optional().describe("The cell's folder name; default: the open design"),
    },
    async ({ caption, kind, id, quote, title, item }, ctx) => {
      let snapshot: unknown;
      if (kind === "whiteboard") {
        const project = await ctx.project();
        const own = project && Object.values(project.sketches).find((k) => k.id === id || k.name === id);
        if (own) snapshot = own;
        else {
          const list = (await ctx.call("kb.whiteboard.list", item ? { item } : {})).whiteboards;
          const hit = list.find((w) => w.id === id || w.name === id);
          if (hit) snapshot = (await ctx.call("kb.whiteboard.get", { id: hit.id, ...(item ? { item } : {}) })).whiteboard;
        }
        if (!snapshot) return `No whiteboard "${id}" here; nothing kept.`;
      } else if (kind === "ink") {
        const project = await ctx.project();
        const marks = project ? Object.values(project.overlays).filter((o) => o.kind === "ink" && o.ink && inkSpaceKey(o.ink.space) === id).map((o) => o.ink) : [];
        const kept = (await ctx.call("kb.ink.get", { space: id })).ink;
        if (!marks.length && !kept.length) return `No ink at "${id}"; nothing kept.`;
        snapshot = { overlays: marks, kept };
      } else if (!quote) return "To keep part of a chat, give the words to keep (quote).";
      const r = await ctx.call("kb.keep", { caption, source: { kind, id, ...(title ? { title } : {}), ...(quote ? { quote } : {}) }, ...(snapshot !== undefined ? { snapshot } : {}), ...(item ? { item } : {}) });
      return `${r.message}. The ${kind} itself is unchanged; it can be deleted now if the person wants.`;
    },
  ),
];
