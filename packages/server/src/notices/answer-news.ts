/** A chat's answer as notifications hear of it (Q0260): that it began, how it ended once, that its agent asks. Never what is in it. */
import type { ChatEvent } from "@zhinu/core";
import type { NoticeSink } from "./notices.ts";
import { drew } from "./words.ts";

export interface AnswerNews {
  /** The conversation, the same from "began" to its end. */
  of?: object;
  /** The window it is in now: another one after its person came back. */
  window: string;
  /** The person's name, as the chat knows them. */
  person: string;
  ai: string;
  /** `stopped`: by the person, or nobody is left to answer. */
  what: "began" | "asks" | "done" | "drawing" | "failed" | "stopped";
}

/** Listens to one answer's events. */
export function answerNews(say: (what: AnswerNews["what"]) => void): { hears(e: ChatEvent): void; over(how: AnswerNews["what"]): void } {
  const tools: string[] = [];
  let failed = false, ended = false;
  const over = (how: AnswerNews["what"]) => {
    if (ended) return;
    ended = true;
    say(how);
  };
  say("began");
  return {
    over,
    hears(e) {
      if (e.type === "tool_call") tools.push(e.name);
      else if (e.type === "error") failed = true;
      else if (e.type === "text") failed = false; // it went on after the error
      else if (e.type === "done") over(failed ? "failed" : drew(tools) ? "drawing" : "done");
    },
  };
}

/** What the session knows of a window besides. */
export interface Where { person?: string | undefined; chat?: string | undefined; cell?: string | undefined }

/** Counts each person's answers under way, and tells. */
export function answersTold(sink: NoticeSink, where: (n: AnswerNews) => Where): (n: AnswerNews) => void {
  const under = new Map<string, number>(), whose = new WeakMap<object, string>();
  return (n) => {
    // A failure here is never the answer's.
    try {
      const w = where(n), person = n.what === "began" || n.what === "asks" ? w.person : ((n.of && whose.get(n.of)) ?? w.person);
      if (person === undefined) return;
      const place = { ...(w.chat ? { chat: w.chat } : {}), ...(w.cell ? { cell: w.cell } : {}) };
      if (n.what !== "asks") {
        const now = Math.max(0, (under.get(person) ?? 0) + (n.what === "began" ? 1 : -1));
        if (now) under.set(person, now);
        else under.delete(person);
        if (n.of) n.what === "began" ? whose.set(n.of, person) : whose.delete(n.of);
        // Told first what there is to say, then that nothing runs any more: an app that waits gets both at once.
        if (n.what === "done" || n.what === "drawing" || n.what === "failed") sink.tell({ person, kind: "answer", ...(n.what === "done" ? {} : { what: n.what }), ...place });
        sink.answering(person, now);
        return;
      }
      sink.tell({ person, kind: "asks", ai: n.ai.replace(/\s+via\s.*$/, ""), ...place });
    } catch (e) {
      console.error(`Qixi: a notification couldn't be told: ${(e as Error).message}`);
    }
  };
}
