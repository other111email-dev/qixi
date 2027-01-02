/**
 * The boxes of `useBox` (keep-typed.tsx), apart from React: per page one shown. While one waits for its answer the person
 * goes on, so another may open over it; a box that is refused meanwhile comes back when the page has none open. One thing
 * (`about`: a note, a drawing) has one box: asked for again while its words wait or were refused, that box is shown.
 */
import { plainError } from "./plain-error.ts";

/** `key`: which box it is, so an answer that comes late is never taken for another box's. */
export interface Kept { why?: string | undefined; waiting?: boolean; key?: number }
export interface RefusedWords { refused(box: string, words: string, why: string): void; settled(box: string): void }

export function boxes<T extends { text: string }>(about: (b: T) => string | undefined, words: RefusedWords, changed: () => void) {
  type B = T & Kept;
  const shown = new Map<string, B>(), back = new Map<string, B[]>(), sent = new Map<string, B[]>();
  let n = 0;
  const add = (to: Map<string, B[]>, page: string, b: B) => to.set(page, [...(to.get(page) ?? []), b]);
  const drop = (from: Map<string, B[]>, page: string, key: number | undefined) => from.set(page, (from.get(page) ?? []).filter((x) => x.key !== key));
  const show = (page: string, b: B | undefined) => {
    const next = b ?? back.get(page)?.shift();
    if (next) shown.set(page, next);
    else shown.delete(page);
    changed();
  };
  return {
    shown: (page: string): B | undefined => shown.get(page),
    /** Words in a box that isn't on this page: no field shows them. */
    elsewhere: (page: string | undefined): boolean => [...shown].some(([p, b]) => p !== page && !!b.text.trim()) || [back, sent].some((m) => [...m.values()].some((l) => l.some((b) => !!b.text.trim()))),
    open(page: string, b: B | undefined) {
      const now = shown.get(page);
      if (!b) {
        if (!now || now.waiting) return;
        words.settled(String(now.key));
        return show(page, undefined);
      }
      const what = b.key === undefined ? about(b) : undefined;
      const has = what === undefined ? undefined : [now, ...(sent.get(page) ?? []), ...(back.get(page) ?? [])].find((x) => x && about(x) === what);
      if (has && has === now) return;
      const next: B = has ?? { ...b, key: b.key ?? ++n };
      drop(back, page, next.key);
      // Another box while a refused one is open: that one comes back after it.
      if (now?.why && !now.waiting && now.key !== next.key) add(back, page, now);
      // The words to say if the window goes are the ones in the box now.
      if (next.why && !next.waiting) words.refused(String(next.key), next.text, next.why);
      show(page, next);
    },
    /** Why it was refused, if it was. */
    async send(page: string, box: B, f: () => Promise<unknown>): Promise<string | undefined> {
      const now = shown.get(page);
      if (!now || now.waiting || now.key !== box.key) return;
      const mine = () => shown.get(page)?.key === box.key;
      const waits = { ...box, waiting: true };
      words.settled(String(box.key));
      add(sent, page, waits);
      show(page, waits);
      try {
        await f();
        drop(sent, page, box.key);
        words.settled(String(box.key));
        if (mine()) show(page, undefined);
      } catch (e) {
        const why = plainError(e), no = { ...box, waiting: false, why };
        drop(sent, page, box.key);
        words.refused(String(box.key), box.text, why);
        if (mine() || !shown.has(page)) show(page, no);
        else add(back, page, no);
        return why;
      }
    },
  };
}
