/**
 * The person's "Agent changes" mode (D0380) as the agent's tools and prompt see it: Auto (the default,
 * changes kept when made) or Manual (D0041's proposals).
 */
import { agentEditsDefault, agentEditsOf } from "@zhinu/core";
import type { ToolContext } from "./tools.ts";

/** Whether the person asks to keep each change (Manual mode). Without a person to ask about: the server's default. */
export async function asksToKeep(ctx: Pick<ToolContext, "call">): Promise<boolean> {
  try {
    return agentEditsOf(await ctx.call("prefs.get", {})) === "propose";
  } catch {
    return agentEditsDefault() === "propose";
  }
}

/** The line the chat agent gets on every message (both apps). */
export function agentChangesLine(mode: "propose" | "direct"): string {
  return mode === "direct"
    ? "Agent changes: Auto (the person's setting). Your changes are kept as you make them: build on them and finish the job in one go, then say briefly what you changed. They're still yours, labelled AI and unverified until the person checks them; don't ask them to keep anything or to press Ctrl+Enter. They undo with \"undo what you just did\" (undo_my_last) or Ctrl+Z. Layout work follows it too: your placement, routing (autoroute) and pours are kept, so route, run_drc and write the fab files (write_jlc_fab_package, write_fab_files) without stopping; writing files into the knowledge base isn't an order. Still asking in this mode: lab supplies and console sends to a unit, uploading or ordering fab files, and anything that leaves the computer."
    : "Agent changes: Manual (the person's setting). Your changes wait as proposals (dashed, with your reason): when you finish a job, say briefly what you changed, numbered like get_proposals, and ask what to keep. In a 3D window they keep or drop each on its row in the Workspace (Keep all when several wait). Record their answer with decide_proposal, quoting them; praise isn't a decision.";
}
