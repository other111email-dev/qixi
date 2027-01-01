/** What an agent's tag in a room says (Q0122): what is connected, never what a message says of itself. */
import type { Actor } from "@zhinu/core";

const KNOWN: Record<string, string> = { "claude-code": "Claude Code", "claude-ai": "Claude", "gemini-cli": "Gemini CLI", "mcp-client": "a program" };

/**
 * `key`: the name its person gave the program's key (Q0081), which wins. `chat`: Qixi's own chat. Else the name the
 * program gave when it connected (its id is that name and a mark for the session, @zhinu/mcp actor.ts).
 */
export function programName(actor: Actor, chat: boolean | undefined, key: string | undefined): string {
  if (key !== undefined) return clean(key);
  if (chat) return "Qixi's chat";
  const name = actor.id.replace(/-[0-9a-f]{8}$/, "");
  return KNOWN[name.toLowerCase()] ?? clean(name);
}
/** Which of its person's programs it is: the one with this key, or whatever connects without one under this name. Never Qixi's own chat, nor one without a name. */
export const programId = (name: string, key: string | undefined, chat: boolean | undefined): string | undefined => (key !== undefined ? `program:${key}` : chat || name === "a program" ? undefined : `${KEYLESS}${name}`);
export const KEYLESS = "program:=";
/** A key's name as an @ and a message's tag have it. */
export const keyName = (label: string): string => clean(label);
const clean = (s: string) => s.replace(/[^\p{L}\p{M}\p{N} ._()+-]/gu, "").trim().slice(0, 40) || "a program";
