/** A message in one's own chat that calls several AIs (Qixi Q0450): they answer in the order written, each with the answers before its own. */
import { type AiChoice, type ChatEvent, type Methods, ROOM_LIMITS } from "@zhinu/core";
import { MEMBER_LIMITS } from "@zhinu/rooms-core";
import type { Turn } from "./chat-turns.ts";

export interface Row {
  /** Which one in the order it is: 0, the first. */
  n: number;
  /** Its name, as it was called. */
  me: string;
  next: { ai: AiChoice; called: string }[];
  /** The person's own programs that the message called as well (Q0510): they answer in their own time. */
  programs: string[];
  /** What those before it said. */
  said: { by: string; words: string }[];
  /** When their exchanges were saved: they aren't told again as earlier talk. */
  at: string[];
}

const nameOf = (x: unknown): string => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, 80) : "");

/** `next`, from a page: who is called after `ai`. */
export function firstInRow(next: Methods["chat.send"]["params"]["next"], ai: AiChoice | undefined, called: string | undefined, programs: readonly string[] = []): Row {
  if (next !== undefined && (!Array.isArray(next) || !next.every((x) => x && typeof x === "object" && typeof x.ai === "string" && nameOf(x.called)))) throw new Error("An AI is called by its id and its name");
  const list = (next ?? []).map((x) => ({ ai: x.ai, called: nameOf(x.called) }));
  if (list.length && (!ai || new Set([ai, ...list.map((x) => x.ai)]).size !== list.length + 1)) throw new Error("Each AI is called once in a message");
  if (list.length + programs.length >= ROOM_LIMITS.calls) throw new Error(`A message calls at most ${ROOM_LIMITS.calls} AIs`);
  return { n: 0, me: nameOf(called) || "the first", next: list, programs: [...programs], said: [], at: [] };
}

/**
 * What the AI is told of the others. `own`: an AI on their own computer, which gets no words but its person's and Qixi's own (Q0270), so no
 * answers; and of the names letters and digits only, since an admin may have given them (Q0510).
 */
export function rowLine(r: Row, own: boolean): string {
  if (!r.n && !r.next.length && !r.programs.length) return "";
  if (own) {
    const others = [...r.said.map((s) => s.by), ...r.next.map((x) => x.called), ...r.programs].map(plainName).filter(Boolean);
    return `[This message also went to: ${others.join(", ") || "others"}. You don't see their answers. Answer for yourself only.]`;
  }
  const one = r.programs.length === 1, beside = r.programs.length ? ` It also went to ${r.programs.join(", ")}, which ${one ? "works in a window of its" : "work in windows of their"} own: you don't see what ${one ? "it answers" : "they answer"}.` : "";
  if (!r.n && !r.next.length) return `[You are ${r.me}.${beside} Answer for yourself only.]`;
  const all = [...r.said.map((s) => s.by), r.me, ...r.next.map((x) => x.called)].join(", ");
  const head = `[This message calls several AIs, which answer in this order: ${all}. You are ${r.me}. Answer for yourself only${r.next.length ? "; those after you see your answer" : ""}.${beside}]`;
  if (!r.said.length) return head;
  // The newest whole, when they are too long together.
  let left: number = MEMBER_LIMITS.characters;
  const said = r.said.toReversed().map((s) => {
    const words = s.words || "(no answer)", t = words.length > left ? `${words.slice(0, left)}\n… (cut here)` : words;
    left = Math.max(0, left - words.length);
    return `${s.by}: ${t}`;
  }).toReversed().join("\n\n");
  return `${head}\n[Answered to it before you, by other AIs; for context only]\n${said}\n[End of it]`;
}

const plainName = (s: string): string => s.replace(/[^\p{L}\p{N} ._()+-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40);

export const notAskedOf = (names: readonly string[]): string => `${names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)} weren't` : `${names[0]} wasn't`} asked.`;

/** An answer as a page that comes to it, or that the next one in a row begins for, is told of it. */
export const resumeOf = (t: Turn): Extract<ChatEvent, { type: "resume" }> => ({
  type: "resume", id: t.id, question: t.question, ...(t.at ? { at: t.at } : {}), ...(t.called !== undefined ? { called: t.called } : {}), ...(t.calledAi ? { calledAi: t.calledAi } : {}), ...(t.follows ? { follows: t.follows } : {}),
  ...(t.saved ? (t.saved.length ? { saved: t.saved } : {}) : t.attachments.length ? { attachments: t.attachments } : {}), events: t.events, running: t.running, ...(!t.running && t.over !== undefined ? { over: new Date(t.over).toISOString() } : {}),
});
