/**
 * Files an agent takes as rules, by itself or because Qixi gives them to it (Claude Code reads one in any folder it works
 * in): everyone's agents follow them, the owner's too, so only an owner changes one, whichever call would write it
 * (Q0079). `writeNode`, `writeNodes`, `writeChecked` and the server's `writeFileWhole` ask, which writes to a name somebody chose go through.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import { basename } from "node:path";

const AGENT_RULES = /^(agents|claude|gemini)([.-](local|override))?\.md$|^skill\.md$/i;
export const isAgentRules = (path: string): boolean => AGENT_RULES.test(basename(path));
export const RULES_ARE_OWNERS = "Everyone's agents follow this file, the owner's too: only an owner of this Qixi changes it";

const caller = new AsyncLocalStorage<() => boolean>();
/** Runs a call; `owner` says, when asked, whether it is an owner's. */
export const callOf = <T>(owner: () => boolean, fn: () => T): T => caller.run(owner, fn);

/** Throws when this is such a file and the call isn't an owner's (Qixi's own work, outside any call, is). */
export function mayWriteRules(path: string): void {
  if (isAgentRules(path) && caller.getStore()?.() === false) throw new Error(`${basename(path)} wasn't written. ${RULES_ARE_OWNERS}`);
}
