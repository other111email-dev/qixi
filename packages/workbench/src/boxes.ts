/**
 * The boxes of `useBox` (keep-typed.tsx), apart from React: per page one shown. While one waits for its answer the person
 * goes on, so another may open over it; a box that is refused meanwhile comes back when the page has none open.
 */
import { plainError } from "./plain-error.ts";

/** `key`: which box it is, so an answer that comes late is never taken for another box's. */
export interface Kept { why?: string | undefined; waiting?: boolean; key?: number }
export interface RefusedWords { refused(box: string, words: string, why: string): void; settled(box: string): void }

export function boxes<T extends object>(words: RefusedWords, changed: () => void) {
  type B = T & Kept;
  const shown = new Map<string, B>(), back = new Map<string, B[]>(), last = new Map<string, Promise<unknown>>();
  let n = 0;
  const later = (page: string, b: B) => back.set(page, [...(back.get(page) ?? []), b]);
  const show = (page: string, b: B | undefined) => {
    const next = b ?? back.get(page)?.shift();
    if (next) shown.set(page, next);
    else shown.delete(page);
    changed();
  };
  return {
    shown: (page: string): B | undefined => shown.get(page),
    open(page: string, b: B | undefined) {
      const now = shown.get(page);
      if (b) {
        // Another box while a refused one is open: that one comes back after it.
        if (now?.why && !now.waiting && now.key !== b.key) later(page, now);
        return show(page, { ...b, key: b.key ?? ++n });
      }
      if (!now || now.waiting) return;
      words.settled(String(now.key));
      show(page, undefined);
    },
    /** Send what is in `box`, after what this page sent before (a whole whiteboard is saved each time). */
    async send(page: string, box: B, f: () => Promise<unknown>, text: string) {
      const now = shown.get(page);
      if (!now || now.waiting || now.key !== box.key) return;
      const mine = () => shown.get(page)?.key === box.key;
      show(page, { ...box, waiting: true });
      const run = (last.get(page) ?? Promise.resolve()).then(f);
      last.set(page, run.catch(() => undefined));
      try {
        await run;
        words.settled(String(box.key));
        if (mine()) show(page, undefined);
      } catch (e) {
        const why = plainError(e), no = { ...box, waiting: false, why };
        words.refused(String(box.key), text, why);
        if (mine() || !shown.has(page)) show(page, no);
        else later(page, no);
      }
    },
  };
}
