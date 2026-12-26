/**
 * What the ink layer does to an `InkStore`, as plain functions (batch 9, D0227): one mark per stroke,
 * removing strokes (a mark shared with strokes that stay is put back without them), one change as one
 * step, and the default words for ink in a place. Also an in-memory store (tests, a page with no server).
 */
import { describePlace, type InkDescription, inkLifetime, inkSpaceKey, type InkSpace, placeName, type PlaceInfo, type Stroke } from "@zhinu/core";
import type { InkMark, InkStore, NewInk } from "../adapters.ts";

/** A stroke in its place, as the ink layer keys it. */
export const strokeKey = (space: InkSpace, id: string) => `${inkSpaceKey(space)}\u0001${id}`;

/** Each stroke is one mark; one kept flat on a 3D view says so (Qixi Q0088). */
export const newInk = (items: { space: InkSpace; stroke: Stroke; flat?: boolean }[]): NewInk[] => items.map(({ space, stroke, flat }) => ({ strokes: [stroke], space, ...(flat ? { flat } : {}) }));

/** Remove strokes (by `strokeKey`): their marks go; strokes sharing a mark with ones that stay are added back on their own (`flat`: which of those stay flat on a 3D view). */
export function inkRemoval(marks: InkMark[], keys: Set<string>, flat?: InkStore["flat"]): { erase: string[]; add: NewInk[] } {
  const out = { erase: [] as string[], add: [] as NewInk[] };
  for (const o of marks) {
    const hit = o.strokes.filter((s) => keys.has(strokeKey(o.space, s.id)));
    if (!hit.length) continue;
    out.erase.push(o.id);
    out.add.push(...newInk(o.strokes.filter((s) => !keys.has(strokeKey(o.space, s.id))).map((stroke) => ({ space: o.space, stroke, ...(flat?.(o, stroke.id) ? { flat: true } : {}) }))));
  }
  return out;
}

/** A changed copy put back is flat or in 3D as the stroke it takes the place of is now, not as it was at the change (Qixi Q0088). */
export function sameFlat<I extends { flat?: boolean }>(now: readonly I[], back: readonly I[], isFlat: (i: I) => boolean | undefined): void {
  back.forEach((b, n) => {
    const flat = now[n] && isFlat(now[n]);
    if (flat) b.flat = true;
    else if (flat === false) delete b.flat;
  });
}

/**
 * Strokes put back by an undo or a redo, each under a new id; every step kept in `steps` that names one follows it (in
 * place). Under its old id a stroke put back couldn't be told from the copy of it already removed, as long as the page
 * hadn't heard of the removal: it was hidden with that copy, and the next change removed a mark that was gone, which the
 * session refused (batch 46 item 1: a redo right after an undo did nothing). Returns copies: what is shown while they are
 * on their way isn't changed by a later undo.
 */
export function putBack<I extends { space: InkSpace; stroke: Stroke }>(items: readonly I[], steps: readonly object[], newId: () => string): I[] {
  const ids = new Map(items.map((i) => [strokeKey(i.space, i.stroke.id), newId()]));
  const rename = (i: I) => {
    const id = ids.get(strokeKey(i.space, i.stroke.id));
    if (id) i.stroke = { ...i.stroke, id };
  };
  const seen = new Set<I>();
  const visit = (s: object) => {
    const x = s as { items?: I[]; before?: I[]; after?: I[]; steps?: object[] };
    for (const l of [x.items, x.before, x.after]) if (Array.isArray(l)) for (const i of l) if (i.stroke && !seen.has(i)) (seen.add(i), rename(i));
    x.steps?.forEach(visit);
  };
  steps.forEach(visit);
  for (const i of items) if (!seen.has(i)) (seen.add(i), rename(i));
  return items.map((i) => ({ ...i }));
}

/** One change to the store (Zhinü: one dispatch, so one entry in the design's history); the ids of the marks added. */
export function applyInkChange(store: InkStore, c: { erase: string[]; add: NewInk[] }): Promise<string[]> {
  if (store.change) return store.change(c);
  return (c.erase.length ? store.erase(c.erase) : Promise.resolve()).then(() => Promise.all(c.add.map((x) => store.add(x, { keep: inkLifetime(x.space) === "persisted" }))));
}

/** The words for ink in a place when the app has no describer of its own: the place, where in it, the words under it. */
export function describeMarks(space: InkSpace, marks: InkMark[], strokesOf: (m: InkMark) => Stroke[], info: PlaceInfo | undefined): InkDescription {
  return describePlace(space, marks.flatMap(strokesOf), info ?? { name: placeName(space) });
}

/** Ink kept in memory: every mark by its id, `by` the given person. */
export function memoryInk(by = "human", origin: "human" | "ai" = "human"): InkStore & { list: InkMark[] } {
  let list: InkMark[] = [];
  let n = 0;
  const fns = new Set<() => void>();
  const changed = () => fns.forEach((f) => f());
  const store = {
    get list() {
      return list;
    },
    marks: () => list,
    subscribe: (f: () => void) => (fns.add(f), () => void fns.delete(f)),
    async add(ink: NewInk, opts: { keep: boolean }) {
      const id = `ink-${++n}`;
      list = [...list, { id, space: ink.space, strokes: ink.strokes, by, origin, kept: opts.keep, at: new Date(n * 1000).toISOString() }];
      changed();
      return id;
    },
    async erase(ids: string[]) {
      list = list.filter((m) => !ids.includes(m.id));
      changed();
    },
  };
  return store;
}
