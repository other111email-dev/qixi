/**
 * What was typed stays in its box until the answer is in (batch 47 item 7). Boxes used to close or empty when something
 * was sent; with the connection gone, or a full disk, the words went with a passing message. Now the box closes when the
 * answer is yes; when it is no it stays with its words, and says why beside it.
 */
import { type CSSProperties, useEffect, useRef, useState } from "react";
import { boxes, type Kept } from "./boxes.ts";
import { plainError } from "./plain-error.ts";
import { lostWords } from "./settings/not-saved.ts";

/**
 * Refused words by box. When the boxes go with words still refused, or the answer is no after they went, the words are
 * said under the bar.
 */
function useRefusedWords() {
  const kept = useRef(new Map<string, { words: string; why: string }>()), gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      for (const k of kept.current.values()) lostWords(k.words, k.why);
      kept.current.clear();
    };
  }, []);
  return {
    refused(box: string, words: string, why: string) {
      if (gone.current) lostWords(words, why);
      else kept.current.set(box, { words, why });
    },
    settled: (box: string) => void kept.current.delete(box),
  };
}

export interface Answer {
  /** Why the last try was refused; gone once one works. */
  why: string | undefined;
  /** Sent, no answer yet: the box takes no typing (it would be lost when it closes). */
  waiting: boolean;
  /** True when the answer is yes. A second call while one waits (Enter, then the box is left) does nothing and is false. `words`: what the box holds. */
  send(f: () => Promise<unknown>, words: string): Promise<boolean>;
  clear(): void;
}

export function useAnswer(): Answer {
  const [why, setWhy] = useState<string>();
  const [waiting, setWaiting] = useState(false);
  const busy = useRef(false);
  const kept = useRefusedWords();
  return {
    why,
    waiting,
    clear: () => (kept.settled(""), setWhy(undefined)),
    async send(f, words) {
      if (busy.current) return false;
      busy.current = true;
      setWaiting(true);
      try {
        await f();
        kept.settled("");
        setWhy(undefined);
        return true;
      } catch (e) {
        kept.refused("", words, plainError(e));
        setWhy(plainError(e));
        return false;
      } finally {
        busy.current = false;
        setWaiting(false);
      }
    },
  };
}

/**
 * The box open on a drawing with several pages (a whiteboard): one per page, so turning to another page neither shows it
 * there nor loses it. `open(undefined)` closes it. While it waits another may open (boxes.ts): only a box that isn't
 * `waiting` is being typed in. Its `key` is the element's, so each box takes the focus as it opens.
 */
export function useBox<T extends object>(page: string | undefined): { box: (T & Kept) | undefined; open(b: (T & Kept) | undefined): void; send(f: () => Promise<unknown>, words: string): Promise<void> } {
  const [, draw] = useState(0);
  const kept = useRefusedWords();
  const all = useRef<ReturnType<typeof boxes<T>>>(undefined);
  all.current ??= boxes<T>(kept, () => draw((n) => n + 1));
  const b = all.current, box = page === undefined ? undefined : b.shown(page);
  return {
    box,
    open: (x) => { if (page !== undefined) b.open(page, x); },
    send: async (f, words) => { if (page !== undefined && box) await b.send(page, box, f, words); },
  };
}

/** Beside a box that kept its words: why. `at`: over a drawing, by the box's top-left corner; `under`: the box's height, for one too near the top. */
export function Refused({ why, at, under = 36, fixed }: { why: string | undefined; at?: { x: number; y: number }; under?: number; fixed?: boolean }) {
  if (!why) return null;
  const style: CSSProperties | undefined = at && { position: fixed ? "fixed" : "absolute", left: at.x, ...(at.y > 48 ? { top: at.y - 4, transform: "translateY(-100%)" } : { top: at.y + under }) };
  return <p className={`box-refused${at ? " over" : ""}`} role="alert" data-testid="box-refused" style={style}>Not saved: {why}</p>;
}
