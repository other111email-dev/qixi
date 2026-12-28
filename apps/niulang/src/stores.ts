/**
 * Niulang's adapters for the shared workbench (batch 9 items 9, Niulang D0019): ink and whiteboards are
 * kept in the knowledge base through the session's `kb.ink.*` and `kb.whiteboard.*` (Zhinü D0226), never
 * written by the app itself (hard rule 3). Portable: `call` is any session client's `call`.
 */
import { describePlace, fitStrokes, inkLifetime, inkSpaceKey, type InkSpace, type InkWorld, type KbInk, type Stroke, type KbWhiteboard, type KbInkMethods, type KbWhiteboardMethods, placeName } from "@zhinu/core";
import type { InkMark, InkStore, NewInk, WhiteboardStore } from "@qixi/workbench";
import { type InkKeep, unsavedInk } from "./ink-unsaved.ts";
import { flatStroke, isView, type ViewInkMark } from "./view-ink.ts";

type KbMethods = KbInkMethods & KbWhiteboardMethods;
/** What the stores need of a session client. */
export type KbCall = <M extends keyof KbMethods>(method: M, params: KbMethods[M]["params"]) => Promise<KbMethods[M]["result"]>;
/** The session's kbInk event (Zhinü D0349): kept ink or a whiteboard changed, by anyone (an agent's sketch). */
export type KbInkEvent = { space?: string; whiteboard?: string; item?: string; by: string; across?: string };
export type KbInkEvents = (fn: (e: KbInkEvent) => void) => () => void;

const markOf = (k: KbInk): ViewInkMark => ({ id: k.id, space: k.space as InkSpace, strokes: k.strokes, by: k.by, origin: k.origin, kept: true, at: k.at, ...(k.world ? { world: k.world } : {}) });

/** Reads a 3D view's new ink into the model (Niulang D0220): the 3D view sets it while it shows an item. */
export type InkEmbed = (ink: NewInk) => InkWorld[] | InkRead | undefined;
/** A reading with the strokes to keep for it: drawn on a part that was moved for show, both are kept where the assembly has the part. */
export interface InkRead { world: InkWorld[]; strokes: Stroke[] }

/** Niulang's ink store: the shared one, plus the 3D view's reading of its ink in the model (Niulang D0220). */
export type NiulangInkStore = InkStore & {
  load(): Promise<void>;
  /**
   * A 3D window's reader (Niulang 0222), one per window: new view ink of `cell` is read by a window showing that cell
   * (the one whose camera it was drawn at, `here`, first), so two windows on two cells each read their own. Returns
   * its removal (a window closing takes out only its own).
   */
  addEmbed(window: string, cell: string, fn: InkEmbed, here?: (ink: NewInk) => boolean): () => void;
  /**
   * How a 3D window's camera shows this cell's marks now: with the parts moved for show (a joint driven, a walkthrough, a
   * run), in px of the view as drawn. `moved` says that they moved. Returns its removal.
   */
  showAs(window: string, cell: string, fn: (mark: InkMark) => Stroke[], here: (space: InkSpace) => boolean): () => void;
  moved(): void;
  /** Whether this window writes followed ink back for its cell: only the first window open on it (no duplicate writes). */
  follows(window: string, cell: string): boolean;
  /** "Keep it flat": the mark's strokes kept again with no place in the model (2D view ink, as before L4). */
  flatten(id: string): Promise<void>;
  /** "Put it in 3D", its counterpart (Qixi Q0088): these marks' flat strokes read into the model, from the camera they were drawn at. */
  putIn3d(ids: string[]): Promise<void>;
  /** Show through on or off for these strokes (Niulang 0222), through the session (`kb.ink.through`, who and when kept). */
  through(strokes: { mark: string; stroke: string }[], on: boolean): Promise<void>;
  /**
   * Ink that followed its face (Niulang 0222): each mark rewritten in place with its strokes where they are now (still
   * who drew it, when). Quietly: a write that fails (an older session) leaves the ink where the file says.
   */
  rewrite(list: { id: string; world: InkWorld[]; strokes: Stroke[] }[]): Promise<void>;
  /** Strokes on a cell that couldn't be saved (still shown, and tried again), and why (Qixi Q0107). */
  notSaved(cell: string): { count: number; why: string } | undefined;
  /** The same of all other cells (one may be gone, and has no window to say it). */
  notSavedElsewhere(cell: string): { count: number; why: string; cells: string[] } | undefined;
  /** Give up the unsaved strokes of all other cells. */
  discardElsewhere(cell: string): Promise<void>;
  /** Try those again now. */
  saveAgain(): Promise<void>;
  /** The connection is over: what isn't saved is kept for the next store. */
  close(): void;
};

/** A 3D window's draw target: strokes say with it which window they were drawn in. */
export const targetOf = (window: string, cell: string | undefined) => `view:${window}:${cell}`;

/** The words for the chat (and agents): the place as before, then each stroke's reading in the model, exact (Niulang D0220). */
function describeWithWorld(space: InkSpace, marks: InkMark[], info: Parameters<typeof describePlace>[2]): ReturnType<typeof describePlace> {
  const d = describePlace(space, marks.flatMap((m) => m.strokes), info);
  const read = marks.flatMap((m) => ((m as ViewInkMark).world ?? []).filter((w) => w.kind !== "flat" && w.words)).map((w) => `- ${w.words}`);
  return read.length ? { ...d, text: `${d.text}\nIn the model (read by code from the drawing camera, mm):\n${read.join("\n")}` } : d;
}

/**
 * Ink kept in the knowledge base, one file per place (`kb.ink.*`). `load()` reads every place with ink;
 * after each change only that place is read again (the session sends no ink events yet, S1's note).
 * Ink that isn't kept (`keep: false`) lives in this page only. A stroke is shown as soon as it is added, with its place
 * in the model, and saved behind that (ink-unsaved.ts, Qixi Q0107). `keep`: where unsaved ink outlives a reload; `me`: whose
 * ink is drawn here.
 */
export function kbInkStore(call: KbCall, events?: KbInkEvents, keep?: InkKeep, me?: string): NiulangInkStore {
  /** The 3D windows' readers, by window id. */
  const embeds = new Map<string, { cell: string; fn: InkEmbed; here?: (ink: NewInk) => boolean }>();
  /** How they show marks now, by window id. */
  const shows = new Map<string, { cell: string; fn: (mark: InkMark) => Stroke[]; here: (space: InkSpace) => boolean }>();
  /** Marks by space key. */
  const byKey = new Map<string, InkMark[]>();
  const local: InkMark[] = [];
  let all: InkMark[] = [];
  const fns = new Set<() => void>();
  const changed = () => {
    all = [...[...byKey].flatMap(([k, l]) => unsaved.over(k, l.filter((m) => !going.has(m.id) && !swapped.has(m.id)))), ...unsaved.marks(), ...local];
    for (const f of fns) f();
  };
  /** Saved marks being erased: out of sight at once. */
  const going = new Set<string>();
  /** The same for marks being changed for others, until it is known how that went. */
  const swapped = new Set<string>();
  const keyOf = (id: string) => [...byKey].find(([, l]) => l.some((m) => m.id === id))?.[0];
  /** The newest reading of each place asked for: an older answer that comes in after it is dropped, and waits for it. */
  const newest = new Map<string, Promise<void>>();
  /** When the reading a place has now was asked for: `load` keeps one that is newer than its list. */
  const readAt = new Map<string, number>();
  let asks = 0;
  const reread = (key: string): Promise<void> => {
    const asked = ++asks;
    const mine: Promise<void> = call("kb.ink.get", { space: key }).then(({ ink }) => {
      const last = newest.get(key);
      if (last && last !== mine) return last;
      readAt.set(key, asked);
      if (ink.length) byKey.set(key, ink.map(markOf));
      else byKey.delete(key);
      return undefined;
    });
    newest.set(key, mine);
    return mine;
  };
  const unsaved = unsavedInk({
    put: async (space, ink, replaces) => (await call("kb.ink.put", { space, ink: { ...ink, space: ink.space as unknown as Record<string, unknown> }, ...(replaces ? { replaces } : {}) })).id,
    remove: async (space, id) => void (await call("kb.ink.remove", { space, ids: [id] })),
    through: async (space, id, strokes, on) => void (await call("kb.ink.through", { space, marks: [id], strokes, on })),
    reread, saved: (key) => byKey.get(key) ?? [], changed: () => changed(),
  }, keep, me);
  /**
   * "Put it in 3D" and "Keep it flat" on their way: what each stroke is to be, by its id, from the click until this page
   * has read it back. An Undo pressed in between asks `flat`, and would otherwise put the stroke back as it was before
   * the click (Qixi Q0088).
   */
  const onItsWay = new Map<string, boolean>();
  const settling = async (strokes: string[], flat: boolean, run: () => Promise<void>) => {
    for (const id of strokes) onItsWay.set(id, flat);
    try {
      await run();
    } finally {
      for (const id of strokes) if (onItsWay.get(id) === flat) onItsWay.delete(id);
    }
  };
  let n = 0;
  // Someone else's change (an agent sketching from the chat, another window): that place is read again.
  events?.((e) => {
    if (e.space) void reread(e.space).then(changed, () => undefined);
  });
  /** The reading of new 3D view ink: never in the way of keeping it (a failed reading keeps it flat). */
  const worldFor = (ink: NewInk): InkRead | undefined => {
    if (ink.space.type !== "view") return undefined;
    const cell = (ink.space as { item?: string }).item;
    const all = [...embeds.values()].filter((e) => e.cell === cell);
    const [drawnIn] = [...embeds].filter(([k]) => ink.from && ink.from === targetOf(k, cell)).map(([, e]) => e);
    const here = (e: (typeof all)[number]) => { try { return !!e.here?.(ink); } catch { return false; } };
    for (const e of new Set([...(drawnIn ? [drawnIn] : []), ...all.filter(here), ...all.filter((e) => !here(e))])) {
      try {
        const w = e.fn(ink);
        const read = Array.isArray(w) ? { world: w, strokes: ink.strokes } : w;
        if (read?.world.length) return read;
      } catch {
        // a failing reader keeps it flat (or the next window reads it)
      }
    }
    return undefined;
  };
  /** Strokes kept flat at their camera, read into nothing (as "Keep it flat", Niulang D0220). */
  const flatWorld = (strokes: Stroke[]): InkWorld[] | undefined => (strokes.length ? strokes.map((st) => ({ stroke: st.id, kind: "flat" as const, points: [], words: "" })) : undefined);
  /** Show new ink and say how to save it. */
  const begin = (ink: NewInk) => {
    // There before, and only put back or given another look: as it was kept, never read again (Niulang 0269).
    if (ink.kept && !ink.dragged) {
      const id = ink.strokes[0]!.id, was = ink.kept.reading as InkWorld | undefined, stroke = { ...ink.kept.stroke, id };
      const words = was?.words.replace(/^text "[\s\S]*" lying/, () => `text "${stroke.text ?? ""}" lying`);
      return unsaved.add({ space: ink.kept.space as InkSpace, strokes: [stroke], ...(was ? { world: [{ ...was, stroke: id, words: words! }] } : ink.kept.flat ? { world: flatWorld([stroke])! } : {}), ...(was?.through ? { through: [[id, true]] } : {}) });
    }
    // Started on the 3D view, it is read into the model; asked flat, or started in another window, it is pinned to its camera (Qixi Q0088).
    const read = ink.flat ? undefined : worldFor(ink);
    const world = ink.flat ? flatWorld(ink.strokes) : read?.world;
    // Dragged: still shown through the part, if it was.
    const through = ink.dragged ? (ink.kept?.reading as InkWorld | undefined)?.through : undefined;
    const seen = through ? world?.map((w) => (w.kind === "flat" ? w : { ...w, through })) : world;
    return unsaved.add({ space: ink.space as InkSpace, strokes: read?.strokes ?? ink.strokes, ...(seen ? { world: seen } : {}), ...(seen?.some((w) => w.through) ? { through: ink.strokes.map((x) => [x.id, true]) } : {}) });
  };
  const addLocal = (ink: NewInk) => {
    const id = `local-${++n}`;
    local.push({ id, space: ink.space, strokes: ink.strokes, by: "human", origin: "human", kept: false, at: new Date().toISOString() });
    changed();
    return id;
  };
  const store: NiulangInkStore = {
    notSaved: (cell) => unsaved.failed(cell),
    notSavedElsewhere: (cell) => unsaved.failedElsewhere(cell),
    discardElsewhere: (cell) => store.erase(unsaved.elsewhere(cell)),
    saveAgain: () => unsaved.again(),
    saving: () => unsaved.saving(),
    close: () => unsaved.close(),
    addEmbed(window, cell, fn, here) {
      const e = { cell, fn, ...(here ? { here } : {}) };
      embeds.set(window, e);
      for (const f of fns) f();
      return () => {
        if (embeds.get(window) !== e) return;
        embeds.delete(window);
        for (const f of fns) f();
      };
    },
    showAs(window, cell, fn, here) {
      const e = { cell, fn, here };
      shows.set(window, e);
      changed();
      return () => {
        if (shows.get(window) !== e) return;
        shows.delete(window);
        changed();
      };
    },
    moved: () => changed(),
    shown(mark, target) {
      if (mark.space.type !== "view") return mark.strokes;
      const cell = (mark.space as { item?: string }).item;
      const all = [...shows].filter(([, e]) => e.cell === cell);
      const w = all.find(([k]) => target === targetOf(k, cell)) ?? all.find(([, e]) => e.here(mark.space as InkSpace));
      return w?.[1].fn(mark) ?? mark.strokes;
    },
    asKept(mark, id) {
      const stroke = mark.strokes.find((x) => x.id === id);
      const flat = flatStroke(mark, id);
      // On its way to flat, or into 3D: neither is kept yet.
      if (!stroke || !isView(mark.space as InkSpace) || (onItsWay.has(id) && onItsWay.get(id) !== flat)) return undefined;
      const reading = (mark as ViewInkMark).world?.find((w) => w.stroke === id);
      return { space: mark.space, stroke, ...(flat ? { flat } : {}), ...(reading ? { reading } : {}) };
    },
    follows(window, cell) {
      const first = [...embeds].find(([, e]) => e.cell === cell)?.[0];
      return first === undefined || first === window;
    },
    async flatten(id) {
      const mine = unsaved.mark(id);
      // Flat where it is on screen now, also on a part moved for show.
      if (mine) return unsaved.change(id, { world: flatWorld(mine.strokes)!, strokes: store.shown!(mine) });
      id = unsaved.now(id);
      const key = keyOf(id);
      const m = key ? byKey.get(key)?.find((x) => x.id === id) : undefined;
      if (!key || !m) return;
      const world = flatWorld(m.strokes)!, strokes = store.shown!(m);
      // Rewritten in place: still Ben's, drawn when it was (not restamped by whoever pressed the chip).
      await settling(m.strokes.map((st) => st.id), true, async () => {
        await call("kb.ink.put", { space: key, ink: { space: m.space as unknown as Record<string, unknown>, strokes, world }, replaces: id });
        await reread(key);
        changed();
      });
    },
    async putIn3d(ids) {
      let unread = 0;
      const puts: { key: string; id: string; m: ViewInkMark; world: InkWorld[]; strokes: Stroke[]; read: string[] }[] = [];
      const mine: Promise<void>[] = [];
      for (const id of ids.map(unsaved.now)) {
        const key = keyOf(id);
        const m = unsaved.mark(id) ?? (key ? byKey.get(key)?.find((x) => x.id === id) : undefined) as ViewInkMark | undefined;
        if (!m || !(key || unsaved.has(id))) continue;
        const flat = m.strokes.filter((st) => flatStroke(m, st.id));
        const read = flat.length ? worldFor({ space: m.space, strokes: flat }) : undefined;
        if (!read) {
          unread += flat.length;
          continue;
        }
        const world = m.strokes.flatMap((st) => read.world.find((w) => w.stroke === st.id) ?? m.world?.find((w) => w.stroke === st.id) ?? []);
        const strokes = m.strokes.map((st) => read.strokes.find((x) => x.id === st.id) ?? st);
        if (unsaved.has(id)) mine.push(unsaved.change(id, { world, strokes }));
        else puts.push({ key: key!, id, m, world, strokes, read: read.world.filter((w) => w.kind !== "flat").map((w) => w.stroke) });
      }
      await settling(puts.flatMap((x) => x.read), false, async () => {
        const keys = new Set<string>();
        try {
          for (const { key, id, m, world, strokes } of puts) {
            // Rewritten in place, as Keep it flat: still who drew it, when.
            await call("kb.ink.put", { space: key, ink: { space: m.space as unknown as Record<string, unknown>, strokes, world }, replaces: id });
            keys.add(key);
          }
        } finally {
          for (const k of keys) await reread(k);
          if (keys.size) changed();
        }
      });
      await Promise.all(mine);
      if (unread) throw new Error(`${unread === 1 ? "A stroke" : `${unread} strokes`} couldn't be read into the model, and stay${unread === 1 ? "s" : ""} flat`);
    },
    async through(list, on) {
      const byKey = new Map<string, { marks: Set<string>; strokes: Set<string> }>();
      const mine = new Map<string, string[]>();
      for (const { mark: shown, stroke } of list) {
        const mark = unsaved.now(shown);
        if (unsaved.has(mark)) {
          mine.set(mark, [...(mine.get(mark) ?? []), stroke]);
          continue;
        }
        const key = keyOf(mark);
        if (!key) continue;
        const g = byKey.get(key) ?? { marks: new Set(), strokes: new Set() };
        g.marks.add(mark);
        g.strokes.add(stroke);
        byKey.set(key, g);
      }
      await Promise.all([...mine].map(([id, strokes]) => unsaved.showThrough(id, strokes, on)));
      for (const [space, g] of byKey) {
        await call("kb.ink.through", { space, marks: [...g.marks], strokes: [...g.strokes], on });
        await reread(space);
      }
      changed();
    },
    async rewrite(list) {
      const keys = new Set<string>();
      for (const { id: shown, world, strokes } of list) {
        const id = unsaved.now(shown);
        if (unsaved.has(id)) {
          unsaved.change(id, { world, strokes }).catch(() => undefined);
          continue;
        }
        const key = keyOf(id);
        const m = key ? byKey.get(key)?.find((x) => x.id === id) : undefined;
        if (!key || !m) continue;
        try {
          await call("kb.ink.put", { space: key, ink: { space: m.space as unknown as Record<string, unknown>, strokes, world }, replaces: id });
          keys.add(key);
        } catch {
          // an older session, or the ink went meanwhile: it stays where the file says
        }
      }
      for (const k of keys) await reread(k);
      if (keys.size) changed();
    },
    flat: (m, stroke) => isView(m.space as InkSpace) && (onItsWay.get(stroke) ?? flatStroke(m, stroke)),
    describe(space, marks, target) {
      const s = space as InkSpace;
      const info = target?.info?.(s) ?? { name: target?.name(s) ?? placeName(s) };
      // Where in the view: by the size it was drawn at.
      return isView(s) ? describeWithWorld(s, marks.map((m) => ({ ...m, strokes: fitStrokes(m.strokes, m.space, s) })), { ...info, size: { w: s.size[0], h: s.size[1] } }) : describeWithWorld(s, marks, info);
    },
    async load() {
      unsaved.bringBack();
      // Every place's ink in one call (batch 41 v1: was one kb.ink.get per place, 13 on Ben's knowledge base). A server
      // from before (no `ink` in the answer) is read place by place as then.
      const asked = ++asks;
      const { spaces } = await call("kb.ink.list", { marks: true });
      // The list takes a while: a stroke saved meanwhile (here or in another window) isn't in it, and that place was read again.
      const older = (key: string) => (readAt.get(key) ?? 0) < asked;
      for (const key of [...byKey.keys()]) if (older(key)) byKey.delete(key);
      await Promise.all(spaces.map(async (s) => {
        if (!older(s.space)) return;
        if (!s.ink) return reread(s.space);
        if (s.ink.length) byKey.set(s.space, s.ink.map(markOf));
      }));
      changed();
    },
    marks: () => all,
    subscribe(fn) {
      fns.add(fn);
      return () => void fns.delete(fn);
    },
    async add(ink: NewInk, { keep }) {
      return keep ? begin(ink).save() : addLocal(ink);
    },
    async change({ erase, add }) {
      // The new ones are shown as the old ones go, and sent when those are gone from the file.
      const olds = erase.map(unsaved.now).flatMap((id) => {
        const key = unsaved.has(id) ? undefined : keyOf(id);
        return key ? [{ key, mark: byKey.get(key)!.find((m) => m.id === id)! }] : [];
      });
      for (const o of olds) swapped.add(o.mark.id);
      const news = add.map((ink) => (inkLifetime(ink.space) === "persisted" ? begin(ink) : addLocal(ink)));
      try {
        if (erase.length) await store.erase(erase);
      } catch (e) {
        // The answer may be what got lost. Only when the old ones are all known to be in the file still are they shown
        // again and the new ones let go; else the new ones may be the only copy: they are saved, and the old ones erased later.
        const read = new Map(await Promise.all([...new Set(olds.map((o) => o.key))].map(async (k) => [k, await reread(k).then(() => true, () => false)] as const)));
        const there = (o: (typeof olds)[number]) => !!byKey.get(o.key)?.some((m) => m.id === o.mark.id);
        if (olds.length === erase.length && olds.every((o) => read.get(o.key) && there(o))) {
          for (const o of olds) swapped.delete(o.mark.id);
          for (const x of news) if (typeof x !== "string") x.forget();
          for (const x of news) if (typeof x === "string") local.splice(local.findIndex((m) => m.id === x), 1);
          changed();
          throw e;
        }
        for (const o of olds) if (!read.get(o.key) || there(o)) unsaved.eraseLater(o.key, [o.mark]);
      } finally {
        for (const o of olds) swapped.delete(o.mark.id);
      }
      return Promise.all(news.map((x) => (typeof x === "string" ? x : x.save())));
    },
    async erase(ids) {
      const groups = new Map<string, string[]>();
      const mine: Promise<void>[] = [];
      for (const shown of ids) {
        const id = unsaved.now(shown);
        if (unsaved.has(id)) {
          mine.push(unsaved.erase(id));
          continue;
        }
        const i = local.findIndex((m) => m.id === id);
        if (i >= 0) {
          local.splice(i, 1);
          continue;
        }
        const k = keyOf(id);
        if (k) groups.set(k, [...(groups.get(k) ?? []), id]);
      }
      const out = [...groups.values()].flat();
      for (const id of out) going.add(id);
      changed();
      try {
        for (const [space, list] of groups) {
          await call("kb.ink.remove", { space, ids: list });
          await reread(space);
        }
        await Promise.all(mine);
      } finally {
        for (const id of out) going.delete(id);
        changed();
      }
    },
  };
  return store;
}

/**
 * The cell whose whiteboards the window shows (batch 36 f2): the cell asked for, as soon as it is a known cell (a
 * whiteboard needs no 3D model, so the window doesn't wait for the 3D open, nor flash "Open a cell" during it); the
 * open model's cell otherwise. `opening`: a cell is asked for that isn't known yet (the item list still loading).
 */
export function whiteboardItem(s: { selected?: string | undefined; items: readonly { id: string }[]; model?: { id: string } | undefined; opening?: { state: string } | undefined }): { item: string | undefined; opening: boolean } {
  const known = !!s.selected && s.items.some((i) => i.id === s.selected);
  const item = known ? s.selected : s.model?.id;
  return { item, opening: !!s.selected && !known && s.opening?.state !== "missing" && s.opening?.state !== "failed" };
}

/**
 * The open cell's whiteboards (Qixi Q0031: a whiteboard is a view of a cell, `<cell>/views/whiteboard/`, each board a
 * page; Niulang D0080 before) through `kb.whiteboard.*` with `item`. No knowledge base whiteboards, and none with no
 * cell open. Never made by opening the window: ＋ Whiteboard, the Workspace's Add a view… › Whiteboard, or an agent.
 */
export function kbWhiteboardStore(call: KbCall, item?: string, events?: KbInkEvents): WhiteboardStore & { close(): void; setItem(item: string | undefined): void } {
  const fns = new Set<() => void>();
  const changed = () => {
    for (const f of fns) f();
  };
  // A board changed by anyone (an agent's sketch from the chat, another window): the panel reads again.
  const off = events?.((e) => (e.whiteboard || e.space?.startsWith("scratch:")) && changed());
  /** Of one item: what is asked for there stays there, also when the window moves on before it is done. */
  const of = (it: string | undefined) => {
    const at = it ? { item: it } : {};
    return {
      list: async () => (it ? (await call("kb.whiteboard.list", { item: it })).whiteboards.map(({ id, name }) => ({ id, name })) : []),
      // The open cell's board (copied cells share board ids, D0468; batch 35 fix W 1).
      get: async (id: string) => (await call("kb.whiteboard.get", { id, ...at })).whiteboard,
      // A new board is the item's; one that exists stays where it is (the session keeps its folder).
      put: async (board: KbWhiteboard) => void (await call("kb.whiteboard.put", { whiteboard: board, ...at })),
      rename: async (id: string, name: string) => void (await call("kb.whiteboard.rename", { id, name, ...at })),
      async remove(id: string) {
        await call("kb.whiteboard.remove", { id, ...at });
        changed();
      },
    };
  };
  return {
    // The cell whose whiteboard view this is (none: nothing to list or add to).
    get home() {
      return item;
    },
    /** The item open now (the window's); the panel reads again. */
    setItem(next) {
      if (next === item) return;
      item = next;
      changed();
    },
    here: () => of(item),
    list: () => of(item).list(),
    get: (id) => of(item).get(id),
    put: (board) => of(item).put(board),
    rename: (id, name) => of(item).rename(id, name),
    remove: (id) => of(item).remove(id),
    subscribe(fn) {
      fns.add(fn);
      return () => void fns.delete(fn);
    },
    close: () => off?.(),
  };
}
