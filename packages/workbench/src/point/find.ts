/**
 * Finding a control by the name an agent says (Qixi Q0127): "Files", "the Simulate button", "Run". Pure, so it is tested without
 * a page; what is on the page, and what lies behind a menu there, comes from page.ts.
 */
export interface Control<E = Element> {
  el: E;
  /** The name a screen reader says first, then the words on it, then its title when it has neither. */
  names: string[];
  /** The window it is in, by its title. */
  where?: string;
  /** In the bar: what an agent means when it names no window. */
  bar?: boolean;
  /** Its name is what somebody made or wrote (a row, a link, a field's words): found by exactly that name only, and never told. */
  content?: boolean;
}
/** Something that has to be opened to see what is in it. */
export interface Behind<E = Element> {
  /** For the agent: what was opened. */
  what: string;
  /** What is in it, where that can be told without opening it. */
  holds?: () => Control<E>[];
  open(): Promise<void> | void;
  /** As it was before, when what was looked for isn't in it. */
  shut?(): void;
}
export interface Place<E = Element> {
  shown(): Control<E>[];
  behind(): Behind<E>[];
  /** The open windows, the one in front first. */
  windows(): { title: string; front: boolean; show(): Promise<void> | void }[];
  /** Those that are tabs of one window, by title, the one in front first. */
  tabs?(): string[][];
}
export type Found<E = Element> =
  | { el: E; name: string; where?: string; opened?: string; others?: string[] }
  | { there: string[]; windows: string[]; tabs?: string[][] };

/** For comparing: no case, no "…", "▾" or "×" at the end; those alone are a name too. */
export const fold = (s: string): string => {
  const t = s.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim(), cut = t.replace(/[^\p{L}\p{N})+%?]+$/u, "").replace(/^[^\p{L}\p{N}(+?]+/u, "");
  return cut || t;
};
/** As an agent may say it: "the Files button". */
const plain = (s: string): string => fold(s).replace(/^the /, "").replace(/ (button|menu|tab|field|box|window)$/, "");

/** 4: the name itself; 3: the words on it, where a screen reader hears others; 2: it begins with it; 1: the words are in it. 0: not it. */
export function fits(asked: string, names: readonly string[]): number {
  let best = 0;
  for (const a of new Set([fold(asked), plain(asked)])) {
    if (!a) continue;
    names.forEach((n, i) => {
      const f = fold(n);
      const at = ` ${f.replace(/[^\p{L}\p{N}+%?]+/gu, " ")} `.indexOf(` ${a.replace(/[^\p{L}\p{N}+%?]+/gu, " ").trim() || a} `);
      best = Math.max(best, f === a ? (i ? 3 : 4) : at === 0 ? 2 : at > 0 ? 1 : 0);
    });
  }
  return best;
}
const isIn = (window: string, c: Control<unknown>): boolean => {
  const w = plain(window);
  return /^(top |bottom )?bar$/.test(w) ? !!c.bar : !!c.where && fits(window, [c.where]) > 0;
};

interface Hit<E> { c: Control<E>; n: number; from?: Behind<E> }

export async function find<E>(page: Place<E>, asked: string, window?: string): Promise<Found<E>> {
  let opened: string | undefined;
  if (window) {
    // Open, but behind another one (on a phone all but one are).
    const w = page.windows().map((x) => ({ x, n: fits(window, [x.title]) })).filter((x) => x.n).sort((a, b) => b.n - a.n)[0]?.x;
    if (w && !w.front) {
      await w.show();
      opened = `the window ${w.title}`;
    }
  }
  const hits = (list: Control<E>[], from?: Behind<E>): Hit<E>[] => list.flatMap((c) => {
    const m = window && !isIn(window, c) ? 0 : fits(asked, c.names);
    // With no window named the bar is meant: the words on its button count as its name, before a tab called the same.
    // On "Windows: Settings" they only say what is chosen now: anything called so comes first.
    const n = m !== 3 ? m : c.names[0]!.includes(": ") ? 1 : c.bar && !window ? 4 : 3;
    return n && (!c.content || n >= 3) ? [{ c, n, ...(from ? { from } : {}) }] : [];
  });
  // Best name first; then what is in sight; then the bar. In the order of the page otherwise.
  const best = (all: Hit<E>[]) => all.map((h, i) => ({ h, i })).sort((a, b) => b.h.n - a.h.n || +!!a.h.from - +!!b.h.from || +!!b.h.c.bar - +!!a.h.c.bar || a.i - b.i).map((x) => x.h);
  const behind = page.behind();
  const all = best([...hits(page.shown()), ...behind.flatMap((b) => (b.holds ? hits(b.holds(), b) : []))]);
  const answer = (h: Hit<E>, others: Hit<E>[]): Found<E> => ({
    el: h.c.el, name: h.c.names[0]!, ...(h.c.where ? { where: h.c.where } : {}), ...(opened ? { opened } : {}),
    ...(others.length ? { others: others.map((o) => o.c.where ?? "the page") } : {}),
  });
  const same = (h: Hit<E>, list: Hit<E>[]) => list.filter((o) => o !== h && o.n === h.n && o.c.el !== h.c.el);
  if (!all.length || all[0]!.n < 3) {
    // What nobody can see without opening it: only where nothing has the name itself.
    for (const b of behind.filter((x) => !x.holds)) {
      const was = new Set(page.shown().map((c) => c.el));
      await b.open();
      const now = best(hits(page.shown().filter((c) => !was.has(c.el))));
      if (now[0] && now[0].n > (all[0]?.n ?? 0)) {
        opened = b.what;
        return answer(now[0], same(now[0], now));
      }
      b.shut?.();
    }
  }
  const h = all[0];
  if (h?.from) {
    await h.from.open();
    opened = h.from.what;
  }
  if (h) return answer(h, same(h, all));
  const told = page.shown().filter((c) => !c.content), some = told.filter((c) => !window || isIn(window, c)), list = some.length ? some : told;
  const tabs = page.tabs?.();
  return { there: [...new Set(list.map((c) => c.names[0]!))].slice(0, 60), windows: page.windows().map((w) => w.title), ...(tabs?.length ? { tabs } : {}) };
}
