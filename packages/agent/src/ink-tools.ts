/**
 * Agent tool for ink (D0074): the person's latest hand-drawn marks over the
 * schematic or the board, in words (by Zhinü's own code, describeInk) with
 * the anchors of what they hit. Registered in tools.ts with one line.
 */
import { acrossWords, computeNetlist, describeInk, type InkAcross, InkSpace, inkSpaceKey, type Overlay, placeName, type Project, type Stroke } from "@zhinu/core";
import { z } from "zod";
import { inkPlaces, kbGetInk, kbInkThrough } from "./kb-sketch.ts";
import type { ToolContext, ToolDef } from "./tools.ts";
import { isKbTarget, type ToolTarget, toolTarget } from "./window-target.ts";

async function design(ctx: ToolContext): Promise<Project> {
  const p = await ctx.project();
  if (!p) throw new Error("No cell is open. Use list_cells and open_cell first (or ask the user to open one in Zhinü).");
  return p;
}

const spaceKey = (o: Overlay) => inkSpaceKey(o.ink!.space);

/** Ink overlays drawn by people, newest first (by provenance time). */
export function humanInk(project: Project, person?: string): Overlay[] {
  return Object.values(project.overlays)
    .filter((o) => {
      const by = project.provenance[o.uuid]?.createdBy;
      return o.kind === "ink" && o.ink && by?.kind === "human" && (!person || by.id === person);
    })
    .sort((a, b) => (project.provenance[b.uuid]!.createdAt < project.provenance[a.uuid]!.createdAt ? -1 : 1));
}

/**
 * Strokes drawn across windows (Qixi Q0030), each one mark with its places in order: the newest, or every one.
 * Only those on the open cell or through its places (batch 35 fix A: `touching`); every one with nothing open.
 * Empty with no knowledge base (or an older session). `newest`: when the newest listed was drawn.
 */
export async function acrossInkText(ctx: ToolContext, a: { all: boolean; person?: string | undefined; touching?: { items?: string[]; spaces?: string[] } | undefined }): Promise<{ text: string; newest?: string }> {
  let list: InkAcross[];
  try {
    list = (await ctx.call("kb.ink.across.list", a.touching ? { touching: a.touching } : {})).across;
  } catch {
    return { text: "" };
  }
  list = list.filter((x) => x.origin === "ai" || !a.person || x.by === a.person).sort((x, y) => (x.at < y.at ? 1 : -1));
  if (!list.length) return { text: "" };
  const shown = a.all ? list : list.slice(0, 1);
  return {
    text: [`Drawn across windows (each is one mark; its places in the order it was drawn through them)${a.all || list.length === 1 ? "" : `, the newest of ${list.length}`}:`, ...shown.map((x) => `- ${acrossWords(x)}`)].join("\n"),
    newest: list[0]!.at,
  };
}

/** The cell the chat's window has open (a Zhinü design, a host app's item), if any: what get_ink and draw_across are about. */
const targetCell = (t: ToolTarget) => (isKbTarget(t) ? t.item?.id : t.designId);

/** Two parts of get_ink's answer, newest first (by when each was drawn; one without a time last). */
const byTime = (parts: { text: string; at?: string | undefined }[]) =>
  parts.filter((p) => p.text).sort((x, y) => (y.at ?? "").localeCompare(x.at ?? "")).map((p) => p.text);

const DrawAcrossInput = z.object({
  places: z.array(z.object({
    space: z.record(z.string(), z.unknown()).describe('The place, as get_ink and get_session_map give it: {"type":"sheet","path":"/root"}, {"type":"board","side":"top"}, {"type":"pdf","doc":…,"page":2}, {"type":"panel","panel":…,"view":…}, {"type":"file","path":…}, {"type":"scratch","page":…}, a 3D view with its camera'),
    points: z.array(z.object({ x: z.number(), y: z.number() })).min(1).max(2000).describe("The stroke's points in that place's own units (sheet and board mm; a page, window or file px; a 3D view px at its camera)"),
    name: z.string().max(200).optional().describe("How the place is called, if you know better than its default name"),
  })).min(2).max(16).describe("The places the one stroke goes through, in order"),
  color: z.string().max(40).default("blue"),
  arrow: z.boolean().default(false).describe("End with an arrow head in the last place"),
});

export const INK_TOOLS: ToolDef[] = [
  {
    name: "get_ink",
    description:
      "What the person drew over the schematic, the layout or anywhere else in Zhinü (a datasheet page, a table, the 3D view…), or from Niulang's chat on the open cell (its 3D view with each drawing's camera, ready for niulang_draw_read, and its whiteboards), in words and with the parts, pins, nets and pads it marks (elsewhere: where on the page or window, and the words under it). By default their latest drawing (all ink in the place they drew last); `all` gives every place. Ink an agent sketched in the same place (yours too) is included and each mark says who drew it, so a reply drawn over your sketch reads as: Ben crossed out agent …'s box 'LDO'. Handwriting isn't read; ask them, or look at the picture if they showed you one. A stroke drawn across two or more windows is one mark (Qixi Q0030): it is listed once with every place it touches, in the order it went through them, and what it marks in each.",
    input: z.object({
      all: z.boolean().default(false).describe("Every place with ink, not only the latest"),
      person: z.string().optional().describe("Only this person's ink (default: anyone's)"),
      window: z.string().optional().describe("Only when the tool says it's ambiguous: the window whose ink to read, by its handle"),
    }) as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async ({ all, person, window }: { all: boolean; person?: string; window?: string }, ctx: ToolContext) => {
      // The chat's own window (D0349): from Niulang's chat, the open item's ink (its 3D view at every camera, its whiteboards).
      const t = await toolTarget(ctx, window);
      // Strokes drawn across windows (Q0030): one mark each, both places in order; only the open cell's (fix A).
      const cell = targetCell(t);
      const touching = !cell ? undefined : isKbTarget(t) ? { items: [cell], spaces: await inkPlaces(ctx, t).catch(() => [] as string[]) } : { items: [cell] };
      const across = await acrossInkText(ctx, { all, ...(person ? { person } : {}), touching });
      const acrossText = across.text;
      if (isKbTarget(t)) {
        let latest: string | undefined;
        const one = await kbGetInk(ctx, t, { all, ...(person ? { person } : {}), latest: (at) => (latest = at) });
        return acrossText ? (/^No ink in /.test(one) ? acrossText : byTime([{ text: one, at: latest }, { text: acrossText, at: across.newest }]).join("\n")) : one;
      }
      // No cell open: a stroke across windows still reads (it is in the knowledge base, not in a cell).
      const project = acrossText ? await ctx.project() : await design(ctx);
      if (!project) return acrossText;
      const ink = humanInk(project, person);
      if (!ink.length) return acrossText || "No ink on this cell. The person can draw anywhere with Draw in Zhinü's top bar (or its hotkey).";
      const latest = spaceKey(ink[0]!);
      const places = new Set(all ? ink.map(spaceKey) : [latest]);
      // With any agent ink in the same places (D0128), so a reply drawn over a sketch reads as one: "Ben crossed out agent …'s box "LDO"".
      const agents = person ? [] : Object.values(project.overlays).filter((o) => o.kind === "ink" && o.ink && project.provenance[o.uuid]?.createdBy.kind === "agent" && places.has(spaceKey(o)));
      const chosen = [...(all ? ink : ink.filter((o) => spaceKey(o) === latest)), ...agents].sort((a, b) => (project.provenance[b.uuid]!.createdAt < project.provenance[a.uuid]!.createdAt ? -1 : 1));
      const needsBoard = chosen.some((o) => o.ink!.space.type === "board");
      const board = needsBoard ? (await ctx.call("layout.file", {}))?.board : undefined;
      const d = describeInk(project, [...chosen].reverse(), computeNetlist(project), board);
      const who = [...new Set(ink.filter((o) => places.has(spaceKey(o))).map((o) => project.provenance[o.uuid]!.createdBy.id))].join(", ");
      const oneText = [
        `${who} drew ${chosen.length - agents.length} stroke group${chosen.length - agents.length > 1 ? "s" : ""}${agents.length ? ` (with ${agents.length} by agents in the same place${places.size > 1 ? "s" : ""})` : ""}. ${d.text || "(nothing recognisable)"}`,
        needsBoard && !board ? "(Layout ink, but the cell has no layout to compare it with: shapes only.)" : "",
        d.anchors.length ? `Anchors: ${JSON.stringify(d.anchors)}` : "",
        `Ink overlays: ${chosen.map((o) => o.uuid).join(", ")}`,
      ].filter(Boolean).join("\n");
      // The one-place ink and the strokes across windows, the newer first (fix A).
      return byTime([{ text: oneText, at: project.provenance[ink[0]!.uuid]?.createdAt }, { text: acrossText, at: across.newest }]).join("\n");
    }) as ToolDef["run"],
  },
  {
    name: "show_ink_through",
    description:
      "Niulang's 3D view: draw ink see-through where the part is in front of it (Show through, Niulang 0222), or stop. By mark id as get_ink lists them ([mark …, stroke …]); all of a mark's strokes, or only `strokes`. Works on anyone's ink (it changes how ink is drawn, not what was drawn); who set it and when is kept. Only for ink on the 3D view of the cell in the chat's window.",
    input: z.object({
      marks: z.array(z.string()).min(1).describe("Ink mark ids (from get_ink)"),
      strokes: z.array(z.string()).optional().describe("Only these strokes of the marks (default: all)"),
      on: z.boolean().default(true).describe("true: show through; false: hidden behind the part again"),
      window: z.string().optional().describe("Only when the tool says it's ambiguous: the window, by its handle"),
    }) as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async ({ marks, strokes, on, window }: { marks: string[]; strokes?: string[]; on: boolean; window?: string }, ctx: ToolContext) => {
      const t = await toolTarget(ctx, window);
      if (!isKbTarget(t)) return "Show through is for ink on Niulang's 3D view; Zhinü's schematic and layout ink is always on top.";
      return kbInkThrough(ctx, t, { marks, strokes, on });
    }) as ToolDef["run"],
  },
  {
    name: "draw_across",
    description:
      "Draw one stroke that goes across two or more places (Qixi Q0030), e.g. from R1 on the schematic to its pad on the layout, or from a datasheet line to the part it's about: kept once, as one mark, with every place as an anchor, in both apps' windows. Give each place and the stroke's points there in that place's own units, in order. Each window shows its piece over its own content. For ink in one place, use sketch. Labelled as yours; you can remove only your own (clear_my_overlays doesn't; ask the person, or the person erases it).",
    input: DrawAcrossInput as unknown as z.ZodObject<z.ZodRawShape>,
    run: (async (a: z.infer<typeof DrawAcrossInput>, ctx: ToolContext) => {
      const id = `ai-${globalThis.crypto.randomUUID()}`;
      const anchors = a.places.map((p, i) => {
        const r = InkSpace.safeParse(p.space);
        if (!r.success) throw new Error(`Place ${i + 1} isn't a place Zhinü knows: ${JSON.stringify(p.space)}`);
        const space = r.data;
        // Sheets, the board and whiteboards are in mm; the rest in px.
        const mm = space.type === "sheet" || space.type === "board" || space.type === "scratch";
        const piece: Stroke = { id: `${id}.${i + 1}`, points: p.points, width: mm ? 0.35 : 2, color: a.color, tool: "pen", ...(a.arrow && i === a.places.length - 1 && p.points.length > 1 ? { shape: "arrow" as const, points: [p.points[0]!, p.points.at(-1)!] } : {}) };
        return { space, name: p.name ?? placeName(space), piece, touches: [], marks: [] };
      });
      // On the chat window's open cell too (fix A), so get_ink on that cell lists it.
      const cell = targetCell(await toolTarget(ctx).catch(() => ({ app: "zhinu" }) as ToolTarget));
      const items = [...new Set([...(cell ? [cell] : []), ...anchors.flatMap((x) => (x.space.type === "view" ? [x.space.item] : []))])];
      await ctx.call("kb.ink.across.put", { across: { id, items, anchors } });
      return `Drew one stroke across ${anchors.length} places, in order: ${anchors.map((x, i) => `${i + 1}. ${x.name}`).join("; ")}. [ink ${id}]`;
    }) as ToolDef["run"],
  },
];
