/**
 * Ink the page keeps itself (Qixi Q0575): what is drawn with no cell open, or by somebody who may only look, and a stroke
 * whose saving was refused. It is this person's, in this tab, over a reload too; nobody else sees it.
 */
import { inkLifetime, type InkSpace, type Stroke } from "@zhinu/core";
import type { InkMark, InkStore, NewInk } from "../adapters.ts";
import { plainError } from "../plain-error.ts";

/** `cell`: the one it was drawn on (none: no cell was open). `why`: its saving was refused. */
export interface PageMark { id: string; space: InkSpace; strokes: Stroke[]; at: string; cell?: string; why?: string }
/** Where it is kept while the page is away (the tab's: `tabPageInk`; tests: a list). */
export interface PageInkKeep { read(): PageMark[]; write(list: PageMark[]): void }

export interface PageInk {
  /** The same array until something changes. */
  all(): readonly PageMark[];
  subscribe(fn: () => void): () => void;
  /** Some go and some come, in one step; the new ones' ids. */
  change(erase: readonly string[], add: readonly Omit<PageMark, "id" | "at">[]): string[];
}

export function pageInk(keep?: PageInkKeep): PageInk {
  let list: readonly PageMark[] = keep?.read() ?? [];
  const fns = new Set<() => void>();
  return {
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

/** In this tab, for one person, and for one knowledge base where the address names it (`/k/<id>/`, Q0111). */
export function tabPageInk(who: string): PageInkKeep {
  const name = `qixi.pageInk:${/^\/k\/([a-z0-9]{1,32})(?=\/|$)/.exec(location.pathname)?.[0].concat(":") ?? ""}${who}`;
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
        if (list.length) sessionStorage.setItem(name, JSON.stringify(list));
        else sessionStorage.removeItem(name);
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
  const mine = () => page.all().filter((m) => m.cell === undefined || m.cell === o.cell);
  const marks = () => {
    const x = store.marks(), y = page.all();
    if (x !== a || y !== b) {
      (a = x, b = y);
      const here = mine().map((m): InkMark => ({ id: m.id, space: m.space, strokes: m.strokes, by: o.who, origin: "human", kept: inkLifetime(m.space) === "persisted", at: m.at }));
      both = here.length ? [...x, ...here] : x;
    }
    return both;
  };
  const find = (id: string) => page.all().find((m) => m.id === id);
  const change = async (c: { erase: string[]; add: NewInk[] }): Promise<string[]> => {
    const here = c.erase.filter(find), there = c.erase.filter((i) => !find(i));
    const put = (why?: string) => page.change(here, c.add.map((i) => ({ space: i.space as InkSpace, strokes: i.strokes, ...(o.cell ? { cell: o.cell } : {}), ...(why ? { why } : {}) })));
    const send = (erase: string[], add: NewInk[]) => (store.change ? store.change({ erase, add }) : store.erase(erase).then(() => Promise.all(add.map((i) => store.add(i, { keep: true })))));
    // A drawing only this person saw stays so when it is moved or recoloured, also with a cell open by then.
    if (o.onlyHere || (here.length > 0 && here.every((i) => !find(i)!.why))) {
      if (there.length) await send(there, []);
      return put();
    }
    if (!there.length && !c.add.length) return put();
    try {
      const ids = await send(there, c.add);
      if (here.length) page.change(here, []);
      return ids;
    } catch (e) {
      // With saved strokes in the change those come back as they were; a new one is kept here, and that is said.
      if (there.length || !c.add.length) throw e;
      const why = plainError(e as Error);
      throw new InkKept(why, put(why));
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
    refused: () => {
      const f = failed();
      return f.length ? { count: f.reduce((n, m) => n + m.strokes.length, 0), why: f.at(-1)!.why! } : undefined;
    },
    async saveAgain() {
      const f = failed();
      if (f.length) await change({ erase: f.map((m) => m.id), add: f.map((m) => ({ space: m.space, strokes: m.strokes })) });
    },
    discard: () => void page.change(failed().map((m) => m.id), []),
  };
}
