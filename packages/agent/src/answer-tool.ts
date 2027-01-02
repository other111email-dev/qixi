/**
 * How the chat and the MCP bridge run a tool for an agent: as `runTool`, and under the answer what the agent hasn't
 * written down yet of its own work, where that is due (Qixi Q0592). Tools that call each other use `runTool`.
 */
import { followUndo, stillMissing } from "./document-tools.ts";
import { runTool, type ToolContext, type ToolDef } from "./tools.ts";

export async function answerTool(name: string, args: unknown, ctx: ToolContext, extra: readonly ToolDef[] = []): ReturnType<typeof runTool> {
  const r = await runTool(name, args, ctx, extra);
  if (r.isError) return r;
  if (name === "undo_my_last") await followUndo(ctx).catch(() => undefined);
  // Never in the way of the tool's own answer.
  const more = await stillMissing(name, ctx).catch(() => undefined);
  return more ? { ...r, text: `${r.text}\n\n${more}` } : r;
}
