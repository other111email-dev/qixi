/**
 * What one call drew is undone in one go (Q0210): draw_circuit makes its circuit in many changes, and "undo that" means
 * the circuit, not its last wire. Kept with the chat's link while it is open; without it undo goes change by change.
 */
import type { UndoReply } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";

type Run = { first: number; last: number };
/** `run`: the numbers, in the cell's log, of the changes that drew it (or drew it again); `back`: of those that undid it. */
interface Drawn { cell: string; /** The cell's opening the numbers are of. */ opening: string; refs: string[]; run?: Run | undefined; back?: Run | undefined }
const drawings = new WeakMap<ToolContext, Drawn[]>();

export const drawnWhole = (ctx: ToolContext, d: Run & { cell: string; opening: string; refs: string[] }) => void drawings.set(ctx, [...(drawings.get(ctx) ?? []), { cell: d.cell, opening: d.opening, refs: d.refs, run: { first: d.first, last: d.last } }]);
/** The same chat on another link (another model goes on with it). */
export const keepDrawings = (from: ToolContext, to: ToolContext) => void drawings.set(to, drawings.get(from) ?? []);

/** The newest own change undone (redone); one that is part of a drawing takes that drawing with it, whole or not at all. */
export async function undoOrRedo(ctx: ToolContext, redo: boolean, anyway: boolean): Promise<{ reply: UndoReply | null; whole?: string }> {
  const before = drawings.get(ctx) ?? [], now = before.length ? await ctx.call("state.get", {}) : undefined, cell = now?.designId;
  // The cell was closed and is opened anew: its numbers began again, and what was drawn before can't be undone any more.
  const all = before.filter((d) => d.cell !== cell || d.opening === now?.opening);
  if (all.length < before.length) drawings.set(ctx, all);
  const mine = all.flatMap((d) => (d.cell === cell && (redo ? d.back : d.run) ? [{ d, run: (redo ? d.back : d.run)! }] : []));
  const reply = await ctx.call(redo ? "redo" : "undo", { ...(anyway ? { anyway } : {}), ...(mine.length ? { runs: mine.map((x) => ({ opening: x.d.opening, ...x.run })) } : {}) });
  if (!reply || reply.refused !== undefined) return { reply };
  const hit = mine.find((x) => reply.undone[0]!.seq >= x.run.first && reply.undone[0]!.seq <= x.run.last);
  if (!hit) return { reply };
  const did = reply.run ?? { first: reply.seq, last: reply.seq }, count = did.last - did.first + 1, { refs } = hit.d;
  hit.d.run = redo ? did : undefined;
  hit.d.back = redo ? undefined : did;
  return { reply, whole: `${redo ? "Back" : "Undone"} in one go: ${refs.join(", ")} and all that was drawn with ${refs.length === 1 ? "it" : "them"}, ${count} changes.` };
}
