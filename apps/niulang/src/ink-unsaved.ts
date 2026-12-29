/**
 * Ink on its way to the knowledge base (Qixi Q0107). A stroke is shown from the moment the pen lifts, with its place in
 * the model, and saved behind that. Until it is, it is this page's: what is done to it meanwhile (Keep it flat, Put it
 * in 3D, Show through, erased) is shown at once and follows it to the file. One that can't be saved stays in sight, is
 * said, and is tried again.
 */
import { keepOverReload } from "@qixi/workbench/reconnect";
import { inkSpaceKey, type InkSpace, type InkWorld, type Stroke } from "@zhinu/core";
import type { InkMark } from "@qixi/workbench";
import type { ViewInkMark } from "./view-ink.ts";

/** What of an unsaved stroke is kept over a reload: enough to send it again. */
export interface KeptInk {
  space: InkSpace; strokes: Stroke[]; world?: InkWorld[]; at: string;
  /** Show through asked for and not in the file yet, by stroke. */
  through?: [string, boolean][];
  /** Erased, but it may be in the file: it was sent and no answer came. */
  gone?: true;
}
/** Where unsaved ink is kept while the page is away (the browser's: `tabInkKeep`; tests: a list). */
export interface InkKeep { read(): KeptInk[]; write(list: KeptInk[]): void; close?(): void }

/** Not saved, but not lost: `kept` are the marks still shown and tried again (erase them to give up). */
export class InkNotSaved extends Error {
  readonly kept: string[];
  constructor(why: string, kept: string[]) {
    const said = why.replace(/[.\s]+$/, "");
    super(kept.length ? `Not saved yet: ${said}. The drawing stays here and is tried again.` : `Not erased from the knowledge base yet: ${said}. It is tried again.`);
    this.kept = kept;
  }
}

/** What the saving needs of the store and the session. */
export interface InkSaving {
  put(key: string, ink: { space: InkSpace; strokes: Stroke[]; world?: InkWorld[] }, replaces?: string): Promise<string>;
  remove(key: string, id: string): Promise<void>;
  through(key: string, id: string, strokes: string[], on: boolean): Promise<void>;
  /** Read a place again. */
  reread(key: string): Promise<void>;
  /** The saved marks of a place, as last read. */
  saved(key: string): readonly InkMark[];
  changed(): void;
}

interface Unsaved {
  id: string;
  key: string;
  /** As it is shown, and as it is to be saved. */
  mark: ViewInkMark;
  /** Its id in the knowledge base, once it has one, and what was sent last. */
  real?: string;
  /** It was sent, so it may be in the file though no answer came. */
  asked?: true;
  sent?: { strokes: Stroke[]; world: InkWorld[] | undefined };
  through: Map<string, boolean>;
  gone?: true;
  /** Why the last try failed. */
  why?: string;
  tries: number;
  running?: Promise<void>;
  timer?: ReturnType<typeof setTimeout>;
}

/** Tried again after these (FITTED); then only when asked (Try again) or when the page connects anew. */
export const RETRY_MS = [2000, 5000, 15_000, 30_000, 60_000];
let made = 0;

/** `who`: the person's id, as their saved ink has it (what goes along to the chat is looked up by it). */
export function unsavedInk(s: InkSaving, keep?: InkKeep, who = "human") {
  const list = new Map<string, Unsaved>();
  /** What an unsaved mark became, for a button pressed just as it was saved. */
  const became = new Map<string, string>();
  let closed = false;
  const store = () => {
    if (!closed) keep?.write([...list.values()].map(({ mark: m, through, gone }) => ({ space: m.space, strokes: m.strokes, at: m.at!, ...(m.world ? { world: m.world } : {}), ...(through.size ? { through: [...through] } : {}), ...(gone ? { gone } : {}) })));
  };
  const changed = () => (store(), s.changed());
  const ids = (strokes: readonly Stroke[]) => strokes.map((x) => x.id).join("\n");
  const drop = (e: Unsaved) => {
    clearTimeout(e.timer);
    list.delete(e.id);
    // Saved after this store was closed: the next one needn't send it again.
    if (closed) keep?.write(keep.read().filter((k) => ids(k.strokes) !== ids(e.mark.strokes)));
  };

  /** Its saved mark, by the strokes: for one whose answer was lost. */
  const inFile = (e: Unsaved) => s.saved(e.key).find((m) => ids(m.strokes) === ids(e.mark.strokes));

  /** Until the file says what is shown. */
  async function save(e: Unsaved): Promise<void> {
    let removed = false;
    const dirty = () => (e.gone ? !removed : e.mark.world !== e.sent!.world || e.mark.strokes !== e.sent!.strokes || e.through.size > 0);
    do {
      const now = { strokes: e.mark.strokes, world: e.mark.world };
      const ink = { space: e.mark.space, strokes: now.strokes, ...(now.world ? { world: now.world.map(({ through: _, ...w }) => w) } : {}) }; // Show through is said by who sets it, on its own
      if (!e.real) {
        if (e.gone) {
          if (!e.asked) break;
          await s.reread(e.key);
          const there = inFile(e);
          if (!there) break;
          e.real = there.id;
          continue;
        }
        e.asked = true;
        e.real = await s.put(e.key, ink);
        e.sent = now;
        became.set(e.id, e.real);
      } else if (e.gone) {
        await s.remove(e.key, e.real);
        removed = true;
      } else if (now.world !== e.sent!.world || now.strokes !== e.sent!.strokes) {
        await s.put(e.key, ink, e.real);
        e.sent = now;
      } else if (e.through.size) {
        const want = [...e.through];
        for (const on of [true, false]) {
          const strokes = want.filter(([, v]) => v === on).map(([k]) => k);
          if (strokes.length) await s.through(e.key, e.real, strokes, on);
        }
        for (const [k, v] of want) if (e.through.get(k) === v) e.through.delete(k);
      }
      if (!dirty()) await s.reread(e.key); // and once more round if something was asked meanwhile
    } while (dirty());
    // Nothing waits from here: the saved mark takes its place in one step.
    drop(e);
    changed();
  }
  /** Save it (or go on saving it). Throws `InkNotSaved` when it didn't work; it is tried again then. */
  function run(e: Unsaved): Promise<void> {
    if (closed) return Promise.resolve();
    clearTimeout(e.timer);
    return (e.running ??= save(e).then(() => undefined, async (x: unknown) => {
      const why = x instanceof Error ? x.message : String(x);
      // Erased before it was ever saved, or removed by someone else meanwhile: nothing left to save.
      const over = (e.gone && !e.real && !e.asked) || (e.real && (await s.reread(e.key).then(() => !s.saved(e.key).some((m) => m.id === e.real), () => false)));
      if (over) {
        drop(e);
        changed();
        return;
      }
      e.why = why;
      const ms = RETRY_MS[e.tries++];
      if (ms !== undefined && !closed) e.timer = setTimeout(() => { run(e).catch(() => undefined); }, ms);
      changed();
      throw new InkNotSaved(why, e.gone ? [] : [e.id]);
    }).finally(() => { delete e.running; }));
  }
  const add = (ink: KeptInk): Unsaved => {
    // The stroke's id in it: another page's "unsaved-1" is another drawing (what was shown to the chat is remembered by id).
    const e: Unsaved = { id: `unsaved-${++made}-${ink.strokes[0]?.id}`, key: inkSpaceKey(ink.space), through: new Map(ink.through ?? []), tries: 0, mark: undefined as never, ...(ink.gone ? { gone: true, asked: true } : {}) };
    e.mark = { id: e.id, space: ink.space, strokes: ink.strokes, by: who, origin: "human", kept: true, at: ink.at, ...(ink.world ? { world: ink.world } : {}) };
    list.set(e.id, e);
    return e;
  };

  const cellOf = (e: Unsaved) => (e.mark.space as { item?: string }).item;
  const failing = (of: (item: string | undefined) => boolean) => [...list.values()].filter((e) => e.why && !e.gone && of(cellOf(e)));
  const said = (f: Unsaved[]) => (f.length ? { count: f.reduce((n, e) => n + e.mark.strokes.length, 0), why: f.at(-1)!.why! } : undefined);

  return {
    /** Shown from now on; `save` sends it, `forget` takes it back. */
    add(ink: Omit<KeptInk, "at">): { save(): Promise<string>; forget(): void } {
      const e = add({ ...ink, at: new Date().toISOString() });
      changed();
      return { save: async () => (await run(e), e.real ?? e.id), forget: () => (drop(e), changed()) };
    },
    /** Saved marks to be erased where that failed, and it isn't known whether they are gone: out of sight, and tried again. */
    eraseLater(key: string, marks: readonly InkMark[]): void {
      for (const m of marks) {
        const e = add({ space: m.space as InkSpace, strokes: m.strokes, at: m.at ?? new Date().toISOString(), gone: true });
        e.real = m.id;
        e.key = key;
        run(e).catch(() => undefined);
      }
      changed();
    },
    /** What the last page (or the last connection) had not saved: shown again and sent. Sent twice is kept once (`kb.ink.put`). */
    bringBack(): void {
      closed = false; // React may run an effect, its end and the effect again on one store
      const had = (keep?.read() ?? []).filter((k) => ![...list.values()].some((e) => ids(e.mark.strokes) === ids(k.strokes)));
      const back = had.map(add);
      if (back.length) changed();
      for (const e of back) run(e).catch(() => undefined);
    },
    /** The marks shown: these in place of their saved copies, so none is drawn twice when one arrives. */
    over(key: string, saved: readonly InkMark[]): InkMark[] {
      const mine = [...list.values()].filter((e) => e.key === key);
      return mine.length ? saved.filter((m) => !mine.some((e) => m.id === e.real || ids(m.strokes) === ids(e.mark.strokes))) : [...saved];
    },
    marks: (): InkMark[] => [...list.values()].filter((e) => !e.gone).map((e) => e.mark),
    has: (id: string) => list.has(id),
    /** The id a mark has now: another once it is saved. */
    now: (id: string) => (list.has(id) ? id : became.get(id) ?? id),
    mark: (id: string): ViewInkMark | undefined => list.get(id)?.mark,
    /** Another place in the model, or other strokes: shown at once. */
    change(id: string, to: { world?: InkWorld[]; strokes?: Stroke[] }): Promise<void> {
      const e = list.get(id)!;
      e.mark = { ...e.mark, ...to };
      for (const w of to.world ?? []) if (w.kind === "flat") e.through.delete(w.stroke); // nothing to show through any more
      changed();
      return run(e);
    },
    showThrough(id: string, strokes: string[], on: boolean): Promise<void> {
      const e = list.get(id)!;
      for (const k of strokes) e.through.set(k, on);
      // Only drawn here: `through` isn't part of what is sent, so the reading keeps its identity in `sent`.
      const world = e.mark.world?.map((w) => {
        if (!strokes.includes(w.stroke) || w.kind === "flat") return w;
        const { through: _, ...rest } = w;
        return on ? { ...rest, through: { by: who, at: new Date().toISOString(), origin: "human" as const } } : rest;
      });
      const same = e.sent && e.sent.world === e.mark.world;
      e.mark = { ...e.mark, ...(world ? { world } : {}) };
      if (same) e.sent = { ...e.sent!, world };
      changed();
      return run(e);
    },
    /** Gone from sight now, and from the file once it is there. */
    erase(id: string): Promise<void> {
      const e = list.get(id)!;
      e.gone = true;
      // Never sent: there is nothing to remove. Sent without an answer, it is looked for in the file.
      if (!e.real && !e.running && !e.asked) {
        drop(e);
        changed();
        return Promise.resolve();
      }
      changed();
      return run(e);
    },
    /** How many are on their way now (not those that failed and wait). */
    saving: () => [...list.values()].filter((e) => e.running).length,
    /** Ink of a cell that couldn't be saved, and why. */
    failed: (item: string) => said(failing((i) => i === item)),
    /** The same of all other cells: one may be gone, and then no window of its own can say it. */
    failedElsewhere(item: string): { count: number; why: string; cells: string[] } | undefined {
      const f = failing((i) => i !== item), sum = said(f);
      return sum && { ...sum, cells: [...new Set(f.map((e) => (e.mark.space as { title?: string; item?: string }).title ?? cellOf(e) ?? ""))] };
    },
    /** The ids of those. */
    elsewhere: (item: string) => failing((i) => i !== item).map((e) => e.id),
    async again(): Promise<void> {
      const all = await Promise.allSettled([...list.values()].filter((e) => e.why).map((e) => ((e.tries = 0), run(e))));
      const bad = all.find((r) => r.status === "rejected");
      if (bad) throw bad.reason;
    },
    /** The connection is over: nothing more is sent from here. What isn't saved stays kept for the next (`bringBack`). */
    close(): void {
      closed = true;
      for (const e of list.values()) clearTimeout(e.timer);
      keep?.close?.();
    },
  };
}

/** Its name in the tab: the person's, and the knowledge base's where the address names one (`/k/<id>/`, Qixi Q0111: a server with several). */
export const keptInkName = (who: string, pathname: string): string => `qixi.unsavedInk:${/^\/k\/([a-z0-9]{1,32})(?=\/|$)/.exec(pathname)?.[0].concat(":") ?? ""}${who}`;

/**
 * The tab keeps unsaved ink over a reload, as it does unsaved text (Zhinü D0534): for the same person, in this tab only.
 * While there is any, closing the page asks first (a stroke is normally saved long before anyone could).
 */
export function tabInkKeep(who: string): InkKeep {
  const name = keptInkName(who, location.pathname);
  const ask = (e: BeforeUnloadEvent) => e.preventDefault();
  let kept = true, leaving = false, any = false;
  const asks = (on: boolean) => (on && !leaving ? window.addEventListener : window.removeEventListener).call(window, "beforeunload", ask as EventListener);
  let off: (() => void) | undefined;
  return {
    read() {
      // The page loads itself again after the server was away: it may, when the ink is kept.
      off ??= keepOverReload({ keep: () => kept, leave: () => ((leaving = true), asks(false)), stay: () => ((leaving = false), asks(any)) });
      try {
        const had = JSON.parse(sessionStorage.getItem(name) ?? "[]") as unknown;
        return Array.isArray(had) ? (had as KeptInk[]) : [];
      } catch {
        return []; // not ours to read
      }
    },
    write(list) {
      any = list.length > 0;
      if (off) asks(any);
      try {
        if (list.length) sessionStorage.setItem(name, JSON.stringify(list));
        else sessionStorage.removeItem(name);
        kept = true;
      } catch {
        kept = !list.length; // full or private: then only the question before closing keeps it
      }
    },
    close: () => (off?.(), (off = undefined), asks(false)),
  };
}
