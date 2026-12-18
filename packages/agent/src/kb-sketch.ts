/**
 * `sketch`, `clear_sketch` and `get_ink` from a host app's chat (Niulang; Zhinü D0349, batch 15 item 6): the open
 * item's whiteboards and ink, kept in the knowledge base through `kb.whiteboard.*` and `kb.ink.*` (Zhinü D0226),
 * never a Zhinü design open in another window. A whiteboard is a view of the open cell (Qixi Q0031,
 * `<cell>/views/whiteboard/`); with no cell open there is none to draw on (no knowledge base whiteboards). The 3D view's ink comes with its camera and size, so the
 * agent can hand it to niulang_draw_read as it is.
 */
import { type AgentShape, agentInkScale, agentStrokes, type InkSpace, inkSpaceKey, type KbInk, type Stroke } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";
import { appName, type ToolTarget } from "./window-target.ts";

type Board = { id: string; name: string; item?: string };

/** The whiteboards a window sees: its cell's (Qixi Q0031: a whiteboard is a view of a cell; none with no cell open). */
async function boardsOf(ctx: ToolContext, t: ToolTarget): Promise<Board[]> {
  return t.item ? (await ctx.call("kb.whiteboard.list", { item: t.item.id })).whiteboards : [];
}

const where = (t: ToolTarget) => (t.item ? `${t.item.title}'s` : "the open cell's");

/** A whiteboard of the open cell by name or id; a new name makes one in the cell's whiteboard view when `create`. */
export async function kbWhiteboardFor(ctx: ToolContext, t: ToolTarget, wanted: string | undefined, create: boolean): Promise<{ space: Extract<InkSpace, { type: "scratch" }>; created?: string; board: Board }> {
  if (!t.item) throw new Error("A whiteboard is a view of a cell (Qixi Q0031): open a cell first (there are no knowledge base whiteboards)");
  const name = wanted?.trim() || "Ideas";
  const all = await boardsOf(ctx, t);
  const have = all.find((b) => b.id === name) ?? all.find((b) => b.name.toLowerCase() === name.toLowerCase());
  if (have) return { space: { type: "scratch", page: have.id, name: have.name }, board: have };
  if (!create) throw new Error(`No whiteboard "${name}" in ${where(t)} whiteboard view. Whiteboards: ${all.map((b) => `"${b.name}"`).join(", ") || "none"}`);
  const { id } = await ctx.call("kb.whiteboard.put", { whiteboard: { id: "", name, strokes: [], shapes: [] }, item: t.item.id });
  return { space: { type: "scratch", page: id, name }, created: name, board: { id, name, item: t.item.id } };
}

/** Draw an agent's shapes on a whiteboard in the knowledge base: one kept ink mark per shape (played back one at a time). */
export async function kbSketch(ctx: ToolContext, t: ToolTarget, a: { whiteboard?: string | undefined; replace: boolean; title?: string | undefined }, shapes: AgentShape[]): Promise<string> {
  const { space, created, board } = await kbWhiteboardFor(ctx, t, a.whiteboard, true);
  const key = inkSpaceKey(space);
  let old = 0;
  if (a.replace) old = await removeAgentInk(ctx, key);
  const scale = agentInkScale(space);
  const id = `ag-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  // With the item, so the ink file lives in the item's folder beside its whiteboard (kb.ink.put files it by `item`).
  const kept = { ...space, ...(board.item ? { item: board.item } : {}) } as Record<string, unknown>;
  let drawn = 0;
  for (const [i, sh] of shapes.entries()) {
    const strokes = agentStrokes([sh], { ...scale, idPrefix: `${id}-${i + 1}` });
    if (!strokes.length) continue;
    await ctx.call("kb.ink.put", { space: key, ink: { space: kept, strokes } });
    drawn++;
  }
  const labels = shapes.flatMap((s) => ("label" in s && s.label ? [s.label] : s.kind === "text" ? [s.text] : []));
  return [
    `Drew ${drawn} shape${drawn === 1 ? "" : "s"} on ${created ? "a new " : ""}whiteboard "${space.name}" (${board.id}), ${where(t)} in ${appName(t.app)}${a.replace && old ? " (replacing your earlier ink there)" : ""}${labels.length ? `: ${labels.map((l) => `"${l}"`).join(", ")}` : ""}.`,
    `It is in ${t.item ? `${t.item.title}'s` : "the cell's"} whiteboard view (its Whiteboard row in the Workspace); nothing else in the cell changed. get_ink reads what the person draws over it.`,
  ].join("\n");
}

/** Remove the caller's own (agent) ink in one place; how many marks went. The session keeps an agent off anyone else's. */
async function removeAgentInk(ctx: ToolContext, space: string): Promise<number> {
  const { ink } = await ctx.call("kb.ink.get", { space });
  const ids = ink.filter((m) => m.origin === "ai").map((m) => m.id);
  if (!ids.length) return 0;
  // Another agent's ink in the list makes nothing go only if none is ours: then it's "none of yours".
  return (await ctx.call("kb.ink.remove", { space, ids }).catch(() => ({ removed: 0 }))).removed;
}

/** The places with ink in a window: the item's (its 3D view at every camera, its whiteboards) or the knowledge base's. */
export async function inkPlaces(ctx: ToolContext, t: ToolTarget): Promise<string[]> {
  const listed = (await ctx.call("kb.ink.list", t.item ? { item: t.item.id } : {})).spaces.map((s) => s.space);
  const boards = await boardsOf(ctx, t);
  return [...new Set([...listed, ...boards.map((b) => inkSpaceKey({ type: "scratch", page: b.id }))])];
}

/** `clear_sketch` from a host app's chat: the caller's ink on one whiteboard, or everywhere in the window. */
export async function kbClearSketch(ctx: ToolContext, t: ToolTarget, a: { whiteboard?: string | undefined }): Promise<string> {
  const places = a.whiteboard ? [inkSpaceKey((await kbWhiteboardFor(ctx, t, a.whiteboard, false)).space)] : await inkPlaces(ctx, t);
  let gone = 0;
  for (const p of places) gone += await removeAgentInk(ctx, p);
  return gone ? `Removed ${gone} sketch stroke group${gone === 1 ? "" : "s"}.` : "None of your sketches there.";
}

const r1 = (n: number) => Math.round(n * 10) / 10;
/** At most `max` points of a stroke, evenly picked (ends kept), rounded to 0.1. */
const fewer = (s: Stroke, max = 48) => {
  const p = s.points;
  const pick = p.length <= max ? p : Array.from({ length: max }, (_, i) => p[Math.round((i * (p.length - 1)) / (max - 1))]!);
  return pick.map((q) => ({ x: r1(q.x), y: r1(q.y) }));
};
const kindOf = (s: Stroke) => (s.shape === "text" ? `text "${s.text ?? ""}"` : s.shape ?? s.tool ?? "pen");

/** One place's marks in words; a 3D view's with what niulang_draw_read takes. */
function placeText(space: Record<string, unknown>, marks: KbInk[], names: Map<string, string>): string {
  const strokes = marks.flatMap((m) => m.strokes);
  const who = [...new Set(marks.map((m) => (m.origin === "ai" ? `agent ${m.by}` : m.by)))].join(", ");
  const kinds = [...new Set(strokes.map(kindOf))].join(", ");
  if (space.type === "view") {
    const draw = { item: space.item, camera: space.camera, size: space.size, strokes: strokes.filter((s) => s.shape !== "text").map((s) => fewer(s)) };
    // Where each stroke is in the model (Niulang D0220, 0222): exact points, what it lies on, lost faces, Show through.
    const read = marks.flatMap((m) => (m.world ?? []).filter((w) => w.kind !== "flat" && w.words).map((w) => `- ${w.words}${w.through ? " (shown through the part)" : ""} [mark ${m.id}, stroke ${w.stroke}]`));
    const lost = marks.flatMap((m) => (m.world ?? []).filter((w) => w.lost)).length;
    return [
      `On the 3D view of ${String(space.title ?? space.item)} (camera ${JSON.stringify(space.camera)}, view ${JSON.stringify(space.size)} px), ${who} drew ${strokes.length} stroke${strokes.length === 1 ? "" : "s"} (${kinds}). For niulang_draw_read: ${JSON.stringify(draw)}`,
      ...(read.length ? ["In the model (read by code from the drawing camera, mm; it follows its faces when the part changes):", ...read] : []),
      ...(lost ? [`${lost} stroke${lost === 1 ? "" : "s"} lost ${lost === 1 ? "its face" : "their faces"} in a change: kept where ${lost === 1 ? "it" : "they"} last ${lost === 1 ? "was" : "were"}, drawn dimmed.`] : []),
    ].join("\n");
  }
  if (space.type === "scratch") {
    const xs = strokes.flatMap((s) => s.points.map((p) => p.x)), ys = strokes.flatMap((s) => s.points.map((p) => p.y));
    const box = xs.length ? ` within (${r1(Math.min(...xs))}, ${r1(Math.min(...ys))})–(${r1(Math.max(...xs))}, ${r1(Math.max(...ys))}) mm` : "";
    return `On whiteboard "${names.get(String(space.page)) ?? String(space.name ?? space.page)}", ${who} drew ${strokes.length} stroke${strokes.length === 1 ? "" : "s"} (${kinds})${box}. Strokes (mm): ${JSON.stringify(strokes.filter((s) => s.shape !== "text").map((s) => fewer(s, 24)))}`;
  }
  return `In ${String(space.title ?? space.name ?? space.type)}, ${who} drew ${strokes.length} stroke${strokes.length === 1 ? "" : "s"} (${kinds}).`;
}

/** `get_ink` from a host app's chat: the person's latest drawing in that window (or every place with `all`), with any agent ink there. */
export async function kbGetInk(ctx: ToolContext, t: ToolTarget, a: { all: boolean; person?: string | undefined; latest?: (at: string) => void }): Promise<string> {
  const places = await inkPlaces(ctx, t);
  const got = (await Promise.all(places.map(async (space) => ({ space, ink: (await ctx.call("kb.ink.get", { space })).ink })))).filter((p) => p.ink.length);
  const human = got.flatMap((p) => p.ink.filter((m) => m.origin === "human" && (!a.person || m.by === a.person)).map((m) => ({ key: p.space, m })));
  if (!human.length) return `No ink in ${where(t)} ${appName(t.app)} window (its 3D view and whiteboards). The person draws with Draw in ${appName(t.app)}'s top bar.`;
  human.sort((x, y) => (x.m.at < y.m.at ? 1 : -1));
  a.latest?.(human[0]!.m.at);
  const keys = a.all ? [...new Set(human.map((h) => h.key))] : [human[0]!.key];
  const boards = await boardsOf(ctx, t);
  const names = new Map(boards.map((b) => [b.id, b.name]));
  const out = keys.map((k) => {
    const p = got.find((g) => g.space === k)!;
    const marks = p.ink.filter((m) => m.origin === "ai" || !a.person || m.by === a.person);
    return placeText(marks.find((m) => m.origin === "human")!.space, marks, names);
  });
  return [...out, `Ink marks: ${keys.flatMap((k) => got.find((g) => g.space === k)!.ink.map((m) => m.id)).join(", ")}`].join("\n");
}

/**
 * `show_ink_through` from a host app's chat (Niulang 0222): Show through on or off for 3D view ink, by mark id (as
 * get_ink lists them), all its strokes or the ones named. Anyone's ink: it changes how ink is drawn, not what was
 * drawn; the session keeps who set it and when.
 */
export async function kbInkThrough(ctx: ToolContext, t: ToolTarget, a: { marks: string[]; strokes?: string[] | undefined; on: boolean }): Promise<string> {
  const places = await inkPlaces(ctx, t);
  let changed = 0;
  const found = new Set<string>();
  const notes: string[] = [];
  for (const space of places) {
    const { ink } = await ctx.call("kb.ink.get", { space });
    const here = ink.filter((m) => a.marks.includes(m.id)).map((m) => m.id);
    if (!here.length) continue;
    here.forEach((id) => found.add(id));
    try {
      changed += (await ctx.call("kb.ink.through", { space, marks: here, ...(a.strokes?.length ? { strokes: a.strokes } : {}), on: a.on })).changed;
    } catch (e) {
      notes.push(String((e as Error).message ?? e));
    }
  }
  if (notes.length && !changed) throw new Error(notes.join("; "));
  const missing = a.marks.filter((m) => !found.has(m));
  if (!found.size) throw new Error(`No ink ${a.marks.join(", ")} in ${where(t)} 3D view. get_ink lists the marks.`);
  return `${a.on ? "Showing" : "Stopped showing"} ${changed} stroke${changed === 1 ? "" : "s"} through the part${missing.length ? ` (not found: ${missing.join(", ")})` : ""}. The person sees it drawn see-through where the part is in front of it.`;
}
