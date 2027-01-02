/**
 * Ink of the page with a 3D window open (Qixi Q0089, Q0088): what is drawn over the 3D goes to the cell the 3D window shows,
 * by Niulang's store; everything else stays in the open cell's overlays, by Zhinü's. Nothing of one is ever written to
 * the other: a stroke over a mechanical part must not land in the schematic that happens to be open.
 */
import type { InkMark, InkStore, NewInk } from "@qixi/workbench";

type Space = { type: string };
const is3d = (s: unknown) => (s as Space).type === "view" && typeof (s as { item?: unknown }).item === "string";

/** `looks`: who may only look, and so can take away their own alone. */
export function withViewInk(zhinu: InkStore, view: InkStore | undefined, looks?: string): InkStore {
  if (!view) return zhinu;
  // The same array until one of them changes (the ink layer reads it on every render).
  let a: InkMark[] | undefined, b: InkMark[] | undefined, both: InkMark[] = [];
  const marks = () => {
    const x = zhinu.marks(), y = view.marks();
    if (x !== a || y !== b) (a = x, b = y, both = y.length ? [...x, ...y] : x);
    return both;
  };
  const ofView = (id: string) => view.marks().some((m) => m.id === id);
  const erase = async (ids: string[]) => {
    const v = ids.filter(ofView), z = ids.filter((i) => !v.includes(i));
    await Promise.all([v.length ? view.erase(v) : undefined, z.length ? zhinu.erase(z) : undefined]);
  };
  return {
    ...zhinu,
    marks,
    subscribe(fn) {
      const offs = [zhinu.subscribe(fn), view.subscribe(fn)];
      return () => offs.forEach((off) => off());
    },
    add: (ink, o) => (is3d(ink.space) ? view : zhinu).add(ink, o),
    erase,
    erasable: (id) => (ofView(id) ? looks === undefined || view.marks().some((m) => m.id === id && m.by === looks) : zhinu.erasable?.(id) !== false),
    saving: () => (zhinu.saving?.() ?? 0) + (view.saving?.() ?? 0),
    async change(c: { erase: string[]; add: NewInk[] }) {
      const v = c.erase.filter(ofView), z = c.erase.filter((i) => !v.includes(i));
      const own = c.add.filter((i) => !is3d(i.space));
      const ids = z.length || own.length ? (zhinu.change ? await zhinu.change({ erase: z, add: own }) : (await zhinu.erase(z), await Promise.all(own.map((i) => zhinu.add(i, { keep: true }))))) : [];
      const over = c.add.filter((i) => is3d(i.space));
      // As one change, where the 3D's store can: the new ones are shown as the old ones go (Q0107). Else one after the other: each is written to the same file.
      const made: string[] = view.change && (v.length || over.length) ? await view.change({ erase: v, add: over }) : [];
      if (!view.change) {
        if (v.length) await view.erase(v);
        for (const i of over) made.push(await view.add(i, { keep: true }));
      }
      return c.add.map((i) => (is3d(i.space) ? made : ids).shift()!);
    },
    // Over the 3D: with the part where the 3D window has it, and changed without being read again (Niulang 0269).
    shown: (m, target) => (is3d(m.space) ? view.shown?.(m, target) : zhinu.shown?.(m, target)) ?? m.strokes,
    asKept: (m, stroke) => (is3d(m.space) ? view.asKept?.(m, stroke) : undefined),
    // Kept flat or in the model (Qixi Q0088): only ink over the 3D can be either, so an undo puts it back as it was.
    flat: (m, stroke) => is3d(m.space) && !!view.flat?.(m, stroke),
    // Words over the 3D are changed as in Niulang's page: the stroke is replaced, an ink step of its own.
    editsText: (m) => !is3d(m.space),
    describe: (space, list, t) => ((is3d(space) ? view : zhinu).describe ?? zhinu.describe!)(space, list, t),
  };
}
