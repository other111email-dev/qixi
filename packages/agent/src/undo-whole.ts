/**
 * What one call drew is undone in one go (Q0210): draw_circuit makes its circuit in many changes, and "undo that" means
 * the circuit, not its last wire. Kept with the chat's link while it is open; without it undo goes change by change.
 */
import type { ToolContext } from "./tools.ts";

/** `first`…`last`: its changes' numbers in the cell's log. `back`: how many were undone in one go, and the number of the last of those undos. */
interface Drawn { cell: string; first: number; last: number; refs: string[]; back?: { count: number; seq: number } | undefined }
const drawings = new WeakMap<ToolContext, Drawn[]>();

export const drawnWhole = (ctx: ToolContext, d: Drawn) => void drawings.set(ctx, [...(drawings.get(ctx) ?? []), d]);
/** The same chat on another link (another model goes on with it). */
export const keepDrawings = (from: ToolContext, to: ToolContext) => void drawings.set(to, drawings.get(from) ?? []);

/** After one undo (or redo) that took change `took` and is change `seq` itself: the rest of the drawing it belonged to. Says so in words. */
export async function restOfDrawing(ctx: ToolContext, redo: boolean, took: number | undefined, seq: number): Promise<string> {
  const all = drawings.get(ctx);
  if (!all?.length || took === undefined) return "";
  const cell = (await ctx.call("state.get", {}))?.designId;
  const d = all.find((x) => x.cell === cell && (redo ? x.back?.seq === took : !x.back && took >= x.first && took <= x.last));
  if (!d) return "";
  const what = `${d.refs.join(", ")} and all that was drawn with ${d.refs.length === 1 ? "it" : "them"}`;
  const there = async () => {
    const refs = new Set(Object.values((await ctx.project())?.sheets ?? {}).flatMap((s) => s.symbols.flatMap((x) => x.annotations.map((a) => a.reference))));
    return d.refs.some((r) => refs.has(r));
  };
  let count = 1, last = seq;
  while (redo ? count < d.back!.count : await there()) {
    const r = await ctx.call(redo ? "redo" : "undo", {});
    if (!r || r.refused !== undefined) {
      if (redo) d.back = undefined;
      return `\nThe drawing (${what}) went only in part, ${count} of its changes: ${r?.refused ?? "nothing more of yours is left"}`;
    }
    count++;
    last = r.seq;
  }
  if (redo) Object.assign(d, { first: seq, last, back: undefined });
  else d.back = { count, seq: last };
  return `\n${redo ? "Back" : "Undone"} in one go: ${what}, ${count} changes.`;
}
