/**
 * The cell's history for agents (D0171): what changed, who did it, when and why, from the same
 * record `zhinu log` prints (the saved `history/YYYY-MM.jsonl`, `history/log.jsonl` before v25; D0022, D0482, plus what changed since the last
 * save). It replaces the Agents window's Activity list (batch 3 item 12, Ben: "as long as knowledge
 * is stored and ai agent can retrieve it efficiently and human can go audit the text files").
 * One call answers "what did the agent change on RV1 yesterday?": filters, paging, short lines,
 * and the file's path so the agent can point the person to it.
 */
import { type Actor, actorLabel, type HistoryBatch } from "@zhinu/core";
import { z } from "zod";
import type { ToolContext, ToolDef } from "./tools.ts";
import { restOfDrawing } from "./undo-whole.ts";

const tool = <S extends z.ZodRawShape>(name: string, description: string, shape: S, run: (args: z.infer<z.ZodObject<S>>, ctx: ToolContext) => Promise<string>): ToolDef => ({
  name,
  description,
  input: z.object(shape) as unknown as z.ZodObject<z.ZodRawShape>,
  run: run as ToolDef["run"],
});

/** Kinds of change, matched on the change's words (history.ts `describe`). Anything else is matched as words. */
const KINDS: Record<string, RegExp> = {
  parts: /^(placed|moved|dragged|rotated|mirrored|deleted|set |changed .* (field|value)|replaced|used )/i,
  wiring: /^(added (wire|bus|junction|label|sheet pin|a junction)|broke|wired|connected|deleted (wire|label|bus))/i,
  notes: /^(drew|changed overlay|removed overlay|cleared overlays|showed probes|showed step|cleared step marks|cleared probe|created walkthrough|removed walkthrough)/i,
  knowledge: /(fact|knowledge|group|recorded)/i,
  proposals: /propos|^(kept|dropped|replaced|refused)/i,
  sheets: /sheet/i,
};

/** "today", "yesterday", "3h", "2d", "30m", or an ISO date/time → a time in ms. */
export function parseWhen(s: string, now: number): number | undefined {
  const t = s.trim().toLowerCase();
  const day = new Date(now);
  day.setHours(0, 0, 0, 0);
  if (t === "today") return day.getTime();
  if (t === "yesterday") return day.getTime() - 86_400_000;
  const rel = /^(\d+(?:\.\d+)?)\s*(m|min|h|d|w)$/.exec(t);
  if (rel) return now - Number(rel[1]) * { m: 60_000, min: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 }[rel[2] as "m"];
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? undefined : ms;
}

const who = (a: Actor) => (a.kind === "agent" ? `AI ${a.model}` : a.kind === "human" ? a.id : actorLabel(a));
const matchesWho = (a: Actor, q: string) => {
  const w = q.trim().toLowerCase();
  if (["ai", "agent", "agents", "model"].includes(w)) return a.kind === "agent";
  if (["human", "person", "people", "me", "user"].includes(w)) return a.kind === "human";
  return [a.id, a.kind === "agent" ? a.model : "", a.kind === "agent" ? (a.onBehalfOf ?? "") : "", actorLabel(a)].some((x) => x.toLowerCase().includes(w));
};
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** R1 matches "R1" and "R1.2", not "R10"; a net name the same way. */
const mentions = (text: string, part: string) => new RegExp(`(^|[^\\w/+-])${escape(part)}(?![\\w])`, "i").test(text);
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const stamp = (iso: string) => (/^\d{4}-\d\d-\d\dT\d\d:\d\d/.test(iso) ? `${iso.slice(0, 10)} ${iso.slice(11, 16)}` : iso);

export interface HistoryFilter {
  who?: string | undefined;
  since?: string | undefined;
  until?: string | undefined;
  kind?: string | undefined;
  part?: string | undefined;
  text?: string | undefined;
}

/** One line per change, newest first, matching all filters. Exported for tests. */
export function historyLines(batches: readonly HistoryBatch[], f: HistoryFilter, now: number): { lines: string[]; problems: string[] } {
  const problems: string[] = [];
  const since = f.since ? parseWhen(f.since, now) : undefined;
  const until = f.until ? parseWhen(f.until, now) : undefined;
  if (f.since && since === undefined) problems.push(`since "${f.since}" isn't a time (try "yesterday", "3h", "2d" or 2026-11-21)`);
  if (f.until && until === undefined) problems.push(`until "${f.until}" isn't a time`);
  const kindRe = f.kind ? (KINDS[f.kind.trim().toLowerCase()] ?? new RegExp(escape(f.kind.trim()), "i")) : undefined;
  const lines: string[] = [];
  for (const b of [...batches].reverse()) {
    if (f.who && !matchesWho(b.actor, f.who)) continue;
    // "layout" / "board": the layout's own history (D0318); "schematic": the rest.
    const k = f.kind?.trim().toLowerCase();
    if ((k === "layout" || k === "board") && b.area !== "layout") continue;
    if ((k === "files" || k === "programs") && b.area !== "files") continue;
    if (k === "schematic" && b.area) continue;
    const from = Date.parse(b.from), to = Date.parse(b.to);
    if (since !== undefined && !Number.isNaN(to) && to < since) continue;
    if (until !== undefined && !Number.isNaN(from) && from > until) continue;
    for (const c of [...b.changes].reverse()) {
      if (kindRe && k !== "layout" && k !== "board" && k !== "schematic" && k !== "files" && k !== "programs" && !kindRe.test(c.text)) continue;
      if (f.part && !mentions(c.text, f.part)) continue;
      if (f.text && !`${c.text} ${c.why ?? ""}`.toLowerCase().includes(f.text.toLowerCase())) continue;
      lines.push(`#${b.area === "layout" ? "L" : b.area === "files" ? "F" : ""}${b.batch} ${stamp(b.to)} ${who(b.actor)}: ${clip(c.text, 110)}${c.why && c.why !== c.text ? ` (why: ${clip(c.why, 60)})` : ""}`);
    }
  }
  return { lines, problems };
}

export const HISTORY_TOOLS: ToolDef[] = [
  tool(
    "cell_history",
    'What changed in the open cell: who did it (a person, an AI model), when, what and why, newest first, one short line per change. Filters (all optional, combined): who ("ai", "human", a name or model id), since / until ("today", "yesterday", "3h", "2d", or a date), kind ("parts", "wiring", "notes", "knowledge", "proposals", "sheets", "layout" for edits, proposals, keeps and drops on the board, "schematic", "files" for programs and text files changed by hand, or any word such as "deleted"), part (a designator or net name: R1 matches R1 and R1.2, not R10), text (words in the change or its reason). Paging: limit (default 30) and offset. "#121" is the saved batch number (one per person or agent per save); "#L12" a layout change (views/layout/history/YYYY-MM.jsonl), "#F3" a program or text file. Also says where the history file is, so you can point the person to it. Use it for "what did you change on RV1 yesterday?", "who moved C3?", "what happened while I was away?".',
    {
      who: z.string().optional(),
      since: z.string().optional(),
      until: z.string().optional(),
      kind: z.string().optional(),
      part: z.string().optional(),
      text: z.string().optional(),
      limit: z.number().int().min(1).max(200).default(30),
      offset: z.number().int().min(0).default(0),
    },
    async ({ limit, offset, ...f }, ctx) => {
      const project = await ctx.project();
      if (!project) return "No cell is open. Use list_cells and open_cell first.";
      const batches = await ctx.call("query.history", {});
      const { lines, problems } = historyLines(batches, f, Date.now());
      const dir = await ctx.call("files.list", {}).then((r) => r.design?.dir, () => undefined);
      const file = dir ? `${dir.replace(/\/$/, "")}/history/YYYY-MM.jsonl` : "history/YYYY-MM.jsonl in the cell's schematic view";
      // F2 (e17, D0483): the layout view's month files, beside the schematic view (views/layout/history/YYYY-MM.jsonl).
      const layoutFile = dir ? `${dir.replace(/\/$/, "").replace(/\/views\/schematic$/, "/views/layout")}${/\/views\/schematic\/?$/.test(dir) ? "" : "/layout"}/history/YYYY-MM.jsonl` : "views/layout/history/YYYY-MM.jsonl";
      const where = `History file: ${file} (one file per month since design format v25, D0482; one JSON line per batch: id, at, by, each change and why; unsaved changes are written there on the next save). \`zhinu log <design folder>\` prints it too. The layout's own changes ("#L…": edits, proposals, keeps, drops): ${layoutFile}.`;
      const filters = Object.entries(f).filter(([, v]) => v).map(([k, v]) => `${k}=${String(v)}`).join(", ");
      if (problems.length) return [...problems.map((p) => `- ${p}`), where].join("\n");
      if (!lines.length) return `No changes${filters ? ` matching ${filters}` : ""} in ${project.name}'s history (${batches.length} batches in all).\n${where}`;
      const page = lines.slice(offset, offset + limit);
      const more = offset + page.length < lines.length ? ` Next page: offset=${offset + page.length}.` : "";
      return [`${lines.length} change${lines.length === 1 ? "" : "s"}${filters ? ` matching ${filters}` : ""}, newest first; ${offset + 1}–${offset + page.length} shown.${more}`, ...page, where].join("\n");
    },
  ),
  tool(
    "undo_my_last",
    'Undo your own newest change to the cell (D0362), or redo your newest undo (redo: true). Only your own: the person\'s Ctrl+Z undoes theirs. Use it when the person says "undo that" / "undo what you just did" about your change. Says what it undid. If someone made a later change that sits on yours (the person wired the part you placed), it is refused with who and what: tell the person, and only with their go-ahead call again with anyway: true, which takes both in one step.',
    { redo: z.boolean().default(false), anyway: z.boolean().default(false) },
    async ({ redo, anyway }, ctx) => {
      const r = await ctx.call(redo ? "redo" : "undo", anyway ? { anyway } : {});
      if (!r) return redo ? "Nothing of yours to redo." : "Nothing of yours to undo in this cell (only changes from this chat session count).";
      if (r.refused !== undefined) return `${r.refused} (Ask the person before using anyway: true.)`;
      // One call's drawing goes, and comes back, whole.
      const whole = await restOfDrawing(ctx, redo, r.undone[0]?.seq, r.seq);
      return `${r.note.replace(/\(you\)/g, "(yours)")}${whole}`;
    },
  ),
];
