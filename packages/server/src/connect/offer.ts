/** Who may use the AI on their own computer here, and how a program there is refused (Q0270). Apart from host.ts for the gate and the front. */
import type { ServerResponse } from "node:http";
import { CONNECT_STATUS, type ConnectAi, type ConnectRefusal, type ConnectRefusalKind } from "@zhinu/core";
import { personKey } from "../access/store.ts";

/** Whom whoever runs this server lets use it, by their names in the list of people; `*`: everybody on it. Nobody without the setting. */
export function connectFor(env: Record<string, string | undefined> = process.env): (person: string) => boolean {
  if (env["QIXI_CONNECT_FOR"]?.split(",").some((n) => n.trim() === "*")) return () => true;
  const names = new Set((env["QIXI_CONNECT_FOR"] ?? "").split(",").filter((n) => n.trim()).map(personKey));
  return (person) => names.has(personKey(person));
}

/**
 * Whom it also lets use Claude Code that way (Q0470): only those whom a setting of its own names, and nobody by `*`, here or in the other one. Whether
 * its maker allows this for others than whoever runs the server isn't settled, so nobody gets it without having been named.
 */
export function connectClaudeFor(env: Record<string, string | undefined> = process.env): (person: string) => boolean {
  const names = new Set((env["QIXI_CONNECT_CLAUDE_FOR"] ?? "").split(",").filter((n) => n.trim() && n.trim() !== "*").map(personKey)), any = connectFor(env);
  return (person) => names.has(personKey(person)) && any(person);
}
/** Of the AIs that came later, those that this person is offered (`CONNECT_LATER`). */
export const laterFor = (person: string, claude: (person: string) => boolean): ConnectAi[] => (claude(person) ? ["claude"] : []);

/** An owner can make a sign-in link in anybody's name (Q0117). */
export const NEW_BROWSER = "This browser is new: first say in an earlier one of yours, in Your account, that it is you. Then your computer answers here too";
export const NO_PICTURES = "Pictures, files and marks don't go to your computer's AI yet. Send only words, or choose another AI for this";

/** Before what the program on somebody's computer says itself. */
export const PROGRAM_SAYS = " The program on your computer says: ";
/** The part of a refusal that is Qixi's own words: what the program says is for its person alone, not for a file. */
export const saidByQixi = (why: string): string => why.split(PROGRAM_SAYS)[0]!;

export const HEAD = { "content-type": "application/json", "cache-control": "no-store", "x-content-type-options": "nosniff" };
export function refuse(res: ServerResponse, error: ConnectRefusalKind, says: string, more: Record<string, string> = {}): void {
  if (res.headersSent || res.destroyed) return;
  res.writeHead(CONNECT_STATUS[error], { ...HEAD, ...(error === "large" ? { connection: "close" } : {}), ...more });
  res.end(JSON.stringify({ error, says } satisfies ConnectRefusal));
}
