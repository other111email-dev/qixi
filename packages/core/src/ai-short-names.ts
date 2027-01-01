/**
 * What a person's AIs are called after an @ (docs/batch-58-at.md): the same in their own chat, in shared rooms and on Discord. The order is
 * part of the name, since the second "Claude" is "Claude 2": so whoever names them gives all that they know of.
 */
import { aiNames, type NamedAi } from "./agent-names.ts";
import type { AiChoice } from "./ai-protocol.ts";
import { CONNECT_AIS, type ConnectAi } from "./connect-protocol.ts";

/** `name`: what an admin called a server's AI. `held`: its key is only on this device, so that others' pages and the server don't know of it. */
export interface KnownAi { id: AiChoice; name?: string; model?: string; held?: boolean }

const ORDER = ["server:", "own:gemini", "own:anthropic", "own:compat", "connect:", "computer", "program"];
const place = (a: KnownAi): number => (a.held ? ORDER.length : 0) + ORDER.findIndex((o) => a.id.startsWith(o));
const short = (model: string): string => model.split("/").pop()!.replace(/:.*$/, "").replace(/[^\p{L}\p{N} .+-]/gu, " ").trim().slice(0, 40) || "AI";
/** The family a model belongs to, as people say it; else the model's own name. */
export function modelName(model: string): string {
  const m = model.toLowerCase();
  return /claude/.test(m) ? "Claude" : /gemini/.test(m) ? "Gemini" : /(^|\/)(gpt-(?!oss)|chatgpt|o\d)/.test(m) ? "ChatGPT" : short(model);
}

/** Those that an @ can name ("none" and "connect", whichever is there, are no AI of their own). A program with a window of its own is "coding agent", whatever it is. */
export function namedAis(ais: readonly KnownAi[]): NamedAi[] {
  const all = ais.filter((a) => a.id !== "none" && a.id !== "connect").map((a, i) => ({ a, i })).sort((x, y) => place(x.a) - place(y.a) || x.i - y.i);
  return aiNames(all.map(({ a }) => ({
    id: a.id,
    name: a.id === "program" ? "coding agent" : a.id === "own:gemini" ? "Gemini" : a.id === "own:anthropic" ? "Claude" : a.id.startsWith("connect:") ? CONNECT_AIS[a.id.slice(8) as ConnectAi] ?? a.id.slice(8) : a.name ?? modelName(a.model ?? ""),
  })));
}
