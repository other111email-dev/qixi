/**
 * What the ink layer does to an `InkStore`, as plain functions (batch 9, D0227): one mark per stroke,
 * removing strokes (a mark shared with strokes that stay is put back without them), one change as one
 * step, and the default words for ink in a place. Also an in-memory store (tests, a page with no server).
 */
import { describePlace, type InkDescription, inkLifetime, inkSpaceKey, type InkSpace, placeName, type PlaceInfo, type Stroke } from "@zhinu/core";
import type { InkMark, InkStore, NewInk } from "../adapters.ts";

/** A stroke in its place, as the ink layer keys it. */
export const strokeKey = (space: InkSpace, id: string) => `${inkSpaceKey(space)}\u0001${id}`;

/** Each stroke is one mark. */
export const newInk = (items: { space: InkSpace; stroke: Stroke }[]): NewInk[] => items.map(({ space, stroke }) => ({ strokes: [stroke], space }));

/** Remove strokes (by `strokeKey`): their marks go; strokes sharing a mark with ones that stay are added back on their own. */
export function inkRemoval(marks: InkMark[], keys: Set<string>): { erase: string[]; add: NewInk[] } {
  const out = { erase: [] as string[], add: [] as NewInk[] };
  for (const o of marks) {
    const hit = o.strokes.filter((s) => keys.has(strokeKey(o.space, s.id)));
    if (!hit.length) continue;
    out.erase.push(o.id);
    out.add.push(...newInk(o.strokes.filter((s) => !keys.has(strokeKey(o.space, s.id))).map((stroke) => ({ space: o.space, stroke }))));
  }
  return out;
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
