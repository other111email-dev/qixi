/**
 * Ink the page keeps itself (Qixi Q0575): what is drawn with no cell open, or by somebody who may only look, and a stroke
 * whose saving was refused. It is this person's, in this tab, over a reload too; nobody else sees it.
 */
import { inkLifetime, type InkSpace, isDesignSpace, type Stroke } from "@zhinu/core";
import type { InkMark, InkStore, NewInk } from "../adapters.ts";
import { isSignedOut, keptInTab } from "../chat/chat-kept.ts";
import { MAYBE_DONE, plainError } from "../plain-error.ts";

/** `cell`: the one it was drawn on (none: no cell was open). `why`: its saving was refused. */
export interface PageMark { id: string; space: InkSpace; strokes: Stroke[]; at: string; cell?: string; why?: string }
/** A stroke only this person sees, as the page hands it out: the cell it was drawn on ("": none). Every copy keeps it (moved,
 * recoloured, remembered by an undo step), so whatever brings the stroke back keeps it here. It is never sent. */
type PageStroke = Stroke & { pageOnly?: string };
const only = (s: Stroke) => (s as PageStroke).pageOnly;
const unmarked = ({ pageOnly: _, ...s }: PageStroke): Stroke => s;

/** Where it is kept while the page is away (the tab's: `tabPageInk`; tests: a list). */
export interface PageInkKeep { read(): PageMark[]; write(list: PageMark[]): void }

export interface PageInk {
  /** The same array until something changes. */
  all(): readonly PageMark[];
  subscribe(fn: () => void): () => void;
  /** Some go and some come, in one step; the new ones' ids. */
  change(erase: readonly string[], add: readonly Omit<PageMark, "id" | "at">[]): string[];
  /** One at a time: what asks while it runs gets the same answer. */
  once(run: () => Promise<void>): Promise<void>;
}

export function pageInk(keep?: PageInkKeep): PageInk {
  let list: readonly PageMark[] = keep?.read() ?? [];
  const fns = new Set<() => void>();
  let running: Promise<void> | undefined;
  return {
    once: (run) => (running ??= run().finally(() => void (running = undefined))),
    all: () => list,
    subscribe: (fn) => (fns.add(fn), () => void fns.delete(fn)),
    change(erase, add) {
      // The stroke's id in it: what the chat was shown is remembered by the mark's id.
      const made = add.map((a): PageMark => ({ ...a, id: `page-${a.strokes[0]?.id}`, at: new Date().toISOString() }));
      const gone = new Set([...erase, ...made.map((m) => m.id)]);
      list = [...list.filter((m) => !gone.has(m.id)), ...made];
      keep?.write([...list]);
      for (const f of [...fns]) f();
      return made.map((m) => m.id);
    },
  };
}

/** In this tab, for one person, and for one knowledge base where the address names it (`/k/<id>/`, Q0111). It goes with the sign-out, as what waits in the chat does. */
export function tabPageInk(who: string): PageInkKeep {
  const name = `qixi.chat:ink:${/^\/k\/([a-z0-9]{1,32})(?=\/|$)/.exec(location.pathname)?.[0].concat(":") ?? ""}${who}`;
  return {
    read() {
      try {
        const had = JSON.parse(sessionStorage.getItem(name) ?? "[]") as unknown;
        return Array.isArray(had) ? (had as PageMark[]) : [];
      } catch {
        return [];
      }
    },
    write(list) {
      try {
        if (list.length && !isSignedOut()) {
          keptInTab(name);
          sessionStorage.setItem(name, JSON.stringify(list));
        } else sessionStorage.removeItem(name);
      } catch {
        /* full or private: it is there until the page goes */
      }
    },
  };
}

/** Refused, but still in sight: `kept` are the marks that show it (as Q0107 has it). */
class InkKept extends Error {
  readonly kept: string[];
  constructor(why: string, kept: string[]) {
    super(why);
    this.kept = kept;
  }
}

/**
 * The cell's store with the page's ink. `cell`: the one open (""; none). `onlyHere`: nothing can be saved there by this
 * person, so what is drawn is the page's from the start; else only what was refused.
 */
export function withPageInk(store: InkStore, page: PageInk, o: { cell: string; onlyHere: boolean; who: string }): InkStore {
  let a: InkMark[] | undefined, b: readonly PageMark[] | undefined, both: InkMark[] = [];
  /** The mark of a drawing only this person sees; one that was refused was meant for the cell. */
  const shownAs = (m: PageMark): Stroke[] => (m.why ? m.strokes : m.strokes.map((s): PageStroke => ({ ...s, pageOnly: m.cell ?? "" })));
  /** Said to be refused, and there all the same: the answer was lost. */
  const landed = (m: PageMark, is: (stroke: string) => boolean) => !!m.why && m.strokes.every((s) => is(s.id));
  const inStore = (l = store.marks()) => {
    const ids = new Set(l.flatMap((m) => m.strokes.map((s) => s.id)));
    return (id: string) => ids.has(id);
  };
  const mine = () => {
    const l = page.all().filter((m) => m.cell === undefined || m.cell === o.cell);
    return l.some((m) => m.why) ? ((is) => l.filter((m) => !landed(m, is)))(inStore()) : l;
  };
  const marks = () => {
    const x = store.marks(), y = page.all();
    if (x !== a || y !== b) {
      (a = x, b = y);
      const here = mine().map((m): InkMark => ({ id: m.id, space: m.space, strokes: shownAs(m), by: o.who, origin: "human", kept: inkLifetime(m.space) === "persisted", at: m.at }));
      both = here.length ? [...x, ...here] : x;
      // Its copy here goes for good, or it would be back when the saved one is erased. Not while the page is being drawn.
      const is = y.some((m) => m.why) ? inStore(x) : undefined, done = is ? y.filter((m) => landed(m, is)).map((m) => m.id) : [];
      if (done.length) queueMicrotask(() => page.change(done, []));
    }
    return both;
  };
  const find = (id: string) => page.all().find((m) => m.id === id);
  const change = async (c: { erase: string[]; add: NewInk[] }): Promise<string[]> => {
    const here = c.erase.filter(find), there = c.erase.filter((i) => !find(i));
    // A drawing only this person saw stays so, also with a cell open by then: by its own mark, and where it is changed into another.
    const swapped = here.length > 0 && here.every((i) => !find(i)!.why);
    const own = c.add.map((i) => o.onlyHere || swapped || i.strokes.some((x) => only(x) !== undefined));
    const mark = (i: NewInk, why?: string) => {
      const space = i.space as InkSpace, was = i.strokes.map(only).find((x) => x !== undefined);
      const cell = was === undefined || isDesignSpace(space) ? o.cell : was;
      return { space, strokes: i.strokes.map(unmarked), ...(cell ? { cell } : {}), ...(why ? { why } : {}) };
    };
    const put = (erase: string[], add: NewInk[], why?: string) => page.change(erase, add.map((i) => mark(i, why)));
    const send = (erase: string[], add: NewInk[]) => (store.change ? store.change({ erase, add }) : store.erase(erase).then(() => Promise.all(add.map((i) => store.add(i, { keep: true })))));
    const stay = c.add.filter((_, n) => own[n]), go = c.add.filter((_, n) => !own[n]);
    if (!go.length) {
      // Their own goes even where the others' can't; ink that is changed goes first, or a copy of others' would be left here.
      if (there.length && !stay.length && here.length) put(here, []);
      if (there.length) await send(there, []);
      return put(here, stay);
    }
    // What was refused is let go once it is saved.
    const late = here.filter((i) => find(i)!.why), kept = put(here.filter((i) => !late.includes(i)), stay);
    try {
      const ids = await send(there, go);
      if (late.length) page.change(late, []);
      return own.map((x) => (x ? kept : ids).shift()!);
    } catch (e) {
      // With saved strokes in the change those come back as they were; a new one is kept here, and that is said.
      if (there.length) throw e;
      const why = plainError(e as Error);
      throw new InkKept(why, put(late, go, why));
    }
  };
  const failed = () => mine().filter((m) => m.why);
  return {
    ...store,
    marks,
    subscribe(fn) {
      const offs = [store.subscribe(fn), page.subscribe(fn)];
      return () => offs.forEach((off) => off());
    },
    change,
    add: (ink) => change({ erase: [], add: [ink] }).then((ids) => ids[0]!),
    erase: (ids) => change({ erase: ids, add: [] }).then(() => undefined),
    editsText: (m) => !find(m.id) && store.editsText?.(m) !== false,
    onPage: (id) => !!find(id),
    erasable: (id) => !!find(id) || (!o.onlyHere && store.erasable?.(id) !== false),
    asDrawn(stroke) {
      const m = page.all().find((x) => !x.why && x.strokes.some((s) => s.id === stroke.id));
      return m ? ({ ...stroke, pageOnly: m.cell ?? "" } as PageStroke) : stroke;
    },
    refused: () => {
      const f = failed();
      return f.length ? { count: f.reduce((n, m) => n + m.strokes.length, 0), why: f.at(-1)!.why!, ...(f.some((m) => m.why === MAYBE_DONE) ? { maybe: true } : {}) } : undefined;
    },
    saveAgain: () => page.once(async () => {
      if (!failed().length) return;
      // Where the answer may have been lost, what is there is asked first: again would make a second one.
      const look = store.saved && failed().some((m) => m.why === MAYBE_DONE), there = look ? await store.saved!(o.cell) : undefined;
      // Another cell was opened meanwhile: the stroke isn't for that one, so it stays as it was.
      if ((look && !there) || (store.openCell && store.openCell() !== o.cell)) return;
      const done = there ? failed().filter((m) => landed(m, (id) => there.has(id))).map((m) => m.id) : [];
      if (done.length) page.change(done, []);
      const f = failed();
      if (f.length) await change({ erase: f.map((m) => m.id), add: f.map((m) => ({ space: m.space, strokes: m.strokes })) });
    }),
    discard: () => void page.change(failed().map((m) => m.id), []),
  };
}
