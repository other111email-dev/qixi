/** A chat's answer as notifications hear of it (Q0260): that it began, how it ended once, that its agent asks. Never what is in it. */
import type { NoticeFact, NoticeSink } from "./notices.ts";

/** `stopped`: by the person, or nobody is left to hear of it. */
export type AnswerEnd = "done" | "drawing" | "failed" | "stopped";
/** An agent asks its person something, in the window whose chat it is. */
export interface AskNews { window: string; /** The person's name, as the chat knows them. */ person: string; ai: string }
/** Where a tap leads, asked when there is something to tell: an answer goes on in another window, or without one (Q0250). */
export interface AnswerPlace { chat?: string | undefined; cell?: string | undefined }

/** Counts each person's answers under way, and tells. `person`: their id; nobody signed in: nobody is told. A failure here is never the answer's. */
export function answersTold(sink: NoticeSink): { began(person: string | undefined): (how: AnswerEnd, at: AnswerPlace) => void; asks(person: string | undefined, ai: string, at: AnswerPlace): void } {
  const under = new Map<string, number>();
  const safe = (f: () => void) => {
    try {
      f();
    } catch (e) {
      console.error(`Qixi: a notification couldn't be told: ${(e as Error).message}`);
    }
  };
  const count = (person: string, by: number) => {
    const now = Math.max(0, (under.get(person) ?? 0) + by);
    if (now) under.set(person, now);
    else under.delete(person);
    sink.answering(person, now);
  };
  const tell = (f: NoticeFact, { chat, cell }: AnswerPlace) => sink.tell({ ...f, ...(chat ? { chat } : {}), ...(cell ? { cell } : {}) });
  return {
    began(person) {
      let over = person === undefined;
      if (person !== undefined) safe(() => count(person, 1));
      return (how, at) => {
        if (over) return;
        over = true;
        // Told first what there is to say, then that nothing runs any more: an app that waits gets both at once.
        if (how !== "stopped") safe(() => tell({ person: person!, kind: "answer", ...(how === "done" ? {} : { what: how }) }, at));
        safe(() => count(person!, -1));
      };
    },
    asks(person, ai, at) {
      if (person !== undefined) safe(() => tell({ person, kind: "asks", ai: ai.replace(/\s+via\s.*$/, "") }, at));
    },
  };
}
