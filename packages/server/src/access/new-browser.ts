/**
 * What a browser that its person hasn't confirmed (Q0117) can't do: set going an agent that has its person's rights (Q0572). Somebody else may
 * have signed in there. It works in Qixi as that person meanwhile, but a program on their computer, or Claude Code on the server's, can do more
 * than the browser can, and would take its words for its person's. The mark on the words is guidance to a model; this is what holds.
 *
 * Asked in the session's one gate (`checkAccess`), before anything is kept, so nothing waits to go on later. So is a program whose key was made
 * in such a browser (`AccessStore.unconfirmed`). Every method of these families has its line, or the type check fails:
 *
 *   free    sets none of its person's agents going, or only ends or reads something
 *   inside  whom it calls is known only there: `isNew` of RoomsHost and TasksHost, `route` of AiHost for the AIs themselves, and the session's
 *           `mayStart` for what asks the server's AI without a chat
 *   (p, c)  whether these parameters do
 */
import type { Methods } from "@zhinu/core";

export const NEW_BROWSER = "This browser is new: first say in an earlier one of yours, in Your account, that it is you";

const NEW_KEY = "This program's key was made in a browser that isn't confirmed: its person first says in an earlier one of theirs, in Your account, that it is them";
/** As whoever asks is told it: a person in such a browser, or a program whose key was made in one. */
export const notConfirmed = (program: boolean): string => (program ? NEW_KEY : NEW_BROWSER);
/** Claude Code runs with the rights of the server's computer, for a picture too: whichever way these settings of the server's own AI start it. */
export const startsClaudeCode = (c: { provider?: unknown; images?: { via?: unknown } | undefined } | undefined): boolean => c?.provider === "claude-code" || c?.images?.via === "claude-code";

export interface NewBrowserContext {
  /** The id of the OK to one's own agents (`agentService`). */
  ownAgents: string | undefined;
  /** A card of this very window's own chat with an AI that can do no more than the window. */
  ownCard(id: string): boolean;
}
/** Those, and what asks the server's AI without a chat. */
type Family = Extract<keyof Methods, `${"rooms" | "tasks" | "chat" | "ai" | "agents" | "safety"}.${string}` | "answers.ask" | "knowledge.verifyWithModel" | "sketch.recognize" | "image.schematic">;
type Line = "free" | "inside" | ((p: Record<string, unknown>, c: NewBrowserContext) => boolean);

export const FROM_A_NEW_BROWSER = {
  // Their own chat: a program that is called there (Q0490, Q0510). Which AI answers is the AI host's (`route`).
  "chat.note": (p) => p["program"] !== undefined,
  "chat.send": (p) => p["programs"] !== undefined && !(Array.isArray(p["programs"]) && !p["programs"].length),
  // A yes to what an agent asks for, and more that it may do unasked. Claude Code's own cards, and those of programs.
  "chat.permission": (p, c) => p["answer"] !== "deny" && !c.ownCard(String(p["id"])),
  "chat.agent": (p) => p["mode"] !== undefined && p["mode"] !== "manual" && p["mode"] !== "plan",
  "chat.configure": (p) => startsClaudeCode(p["config"] as Parameters<typeof startsClaudeCode>[0]),
  "agents.always": "free",
  // What waits for the OK to one's own agents goes to them with it.
  "safety.ai.ok": (p, c) => c.ownAgents !== undefined && String(p["id"]).trim() === c.ownAgents,
  "safety.mine": "free", "safety.rules": "free", "safety.ai.withdraw": "free", "safety.block": "free", "safety.unblock": "free",

  "rooms.write": "inside", "rooms.answer": "inside", "rooms.mine": "inside", "rooms.discord.me": "inside", "rooms.discord.isMe": "inside",
  "tasks.do": "inside", "tasks.mine": "inside", "tasks.add": "inside",
  "ai.program.code": "inside", "ai.program.antigravity": "inside",
  "answers.ask": "inside", "knowledge.verifyWithModel": "inside", "sketch.recognize": "inside", "image.schematic": "inside",
  "chat.status": "free", "chat.attachment": "free", "chat.history": "free", "chat.now": "free", "chat.list": "free", "chat.open": "free",
  "chat.rename": "free", "chat.delete": "free", "chat.stop": "free", "chat.reset": "free", "chat.windows": "free", "chat.recent": "free",
  "chat.commandUsage": "free",
  "ai.state": "free", "ai.offered": "free", "ai.key.save": "free", "ai.key.remove": "free", "ai.model.save": "free", "ai.model.remove": "free",
  "ai.model.limits": "free", "ai.person": "free", "ai.more": "free", "ai.off": "free", "ai.mine": "free", "ai.choose": "free",
  "ai.own.set": "free", "ai.own.remove": "free", "ai.ask": "free", "ai.programs": "free", "ai.program.add": "free", "ai.program.end": "free",
  "rooms.list": "free", "rooms.read": "free", "rooms.remove": "free", "rooms.react": "free", "rooms.people": "free", "rooms.file": "free",
  "rooms.news": "free", "rooms.hint": "free", "rooms.watch": "free", "rooms.own.programs": "free", "rooms.own.back": "free", "rooms.own.picture": "free", "rooms.own.answer": "free",
  "rooms.ai.pause": "free", "rooms.ai.stop": "free", "rooms.start": "free", "rooms.set": "free", "rooms.delete": "free", "rooms.discord.notMe": "free",
  "rooms.discord.code": "free", "rooms.discord.unlink": "free", "rooms.discord.state": "free",
  "tasks.list": "free", "tasks.get": "free", "tasks.changes": "free", "tasks.here": "free", "tasks.forMe": "free", "tasks.hint": "free",
  "tasks.next": "free", "tasks.say": "free",
} satisfies Record<Family, Line>;

export function checkNewBrowser(method: string, p: Record<string, unknown>, c: NewBrowserContext, program = false): void {
  const line = (FROM_A_NEW_BROWSER as Record<string, Line>)[method];
  if (typeof line === "function" && line(p, c)) throw new Error(notConfirmed(program));
}
