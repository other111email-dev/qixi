/**
 * Where an agent's show / draw tools go (Zhinü D0349, batch 15 item 6): the window its chat is in. From Niulang's
 * chat, `sketch` and `get_ink` work on the open item's whiteboards and ink in the knowledge base (`kb.whiteboard.*`,
 * `kb.ink.*`), never on a Zhinü design the person has open in another window (it used to: "Floss pick dimensions"
 * landed in ecc83-pp's whiteboards). The session answers `window.target`; an older session (or a test context
 * without it) means Zhinü, as before.
 */
import type { ToolContext } from "./tools.ts";

export interface ToolTarget {
  /** "zhinu", or a host add-on's app ("niulang"). */
  app: string;
  window?: string;
  designId?: string;
  /** The item open in that window (a host app's), if any; none: the knowledge base's own. */
  item?: { id: string; title: string };
}

/** The caller's window, or the one named by its handle. Throws when it's ambiguous (the tool says so instead of guessing). */
export async function toolTarget(ctx: ToolContext, window?: string): Promise<ToolTarget> {
  let r: { app: string; window?: string; designId?: string; item?: { id: string; title: string }; ambiguous?: string };
  try {
    r = await ctx.call("window.target", window ? { window } : {});
  } catch (e) {
    if (window) throw e;
    return { app: "zhinu" };
  }
  if (typeof r?.ambiguous === "string") throw new Error(r.ambiguous);
  return typeof r?.app === "string" ? r : { app: "zhinu" };
}

/** A host app's window (Niulang): the kept-in-the-knowledge-base path. */
export const isKbTarget = (t: ToolTarget) => t.app !== "zhinu";

/** The app's name in words. */
export const appName = (app: string) => (app === "niulang" ? "Niulang" : app === "zhinu" ? "Zhinü" : app);
