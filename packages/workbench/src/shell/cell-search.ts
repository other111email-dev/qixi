/**
 * One cell search for both apps (batch 26 d9 / d14, Niulang 0221): the engine behind the Workspace's Find a cell… and
 * each window's cell pill. Moved here from Zhinü's apps/zhinu/web/src/cell-search.ts by group C so Niulang uses the same
 * matching (Ben, 2026-12-04: the Workspace search and the window pill are "the same search"); Zhinü's copy is folded
 * into this one when its window pill moves to it (group D / F, batch 26).
 *
 * The search in a window's title (batch 25 L7, D0456): click the path, type, and a cell or one of its pages opens in
 * this window. Ben, 2026-12-03: "i can type like "power board 1" or "power board sheet 1" or "pb1" and it'll all be
 * able to quickly find it [...] like /power board - sheet 1 or something".
 *
 * Matching, plain code, no AI:
 * - words in any order, each the start of a word of the name ("board pow", "/power board - sheet 1");
 * - initials and a number ("pb1": Power Board, page 1; or a cell named "Power Board 1");
 * - sheet numbers ("sheet 2", "page 2"): a page's number is its place in the hierarchy, depth first, as KiCad
 *   numbers pages it wasn't given numbers for (FITTED: Zhinü keeps no page numbers yet, D0461 adds pages);
 * - nicknames (aliases from the knowledge base, D0108) match as a name does.
 * Results: the Workspace group first (the person's cells and their pages), then Recent (opened lately, not in the
 * Workspace), then All (every other cell); batch 30 e5, D0500.
 */

export interface SearchItem {
  /** "cell:<id>" or "page:<cell id>:<sheet path>". */
  key: string;
  kind: "cell" | "page";
  cell: string;
  /** The page's sheet path (pages only). */
  path?: string;
  /** What the row shows: the cell's name, or "cell / … / page". */
  label: string;
  /** The hover text: kind and full path (D0452 §3). */
  hint: string;
  /** Words matched besides the label: the cell's name for a page, aliases, the designator. */
  words?: string[];
  /** A page's number (1 = the cell's top page). */
  number?: number;
  group: "workspace" | "recent" | "all";
  /** Last opened (ms since 1970): Recent's order with nothing typed, and its "4 min ago" note. */
  at?: number;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const wordsOf = (s: string) => norm(s).split(" ").filter(Boolean);
/** "PowerBoard_A" → power board a (camel case and underscores split too). */
const splitWords = (s: string) => wordsOf(s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2"));

/** How well an item matches (0: not at all; higher is better). */
export function score(item: SearchItem, query: string): number {
  const q = wordsOf(query);
  if (!q.length) return 1;
  const label = norm(item.label);
  const qs = q.join(" ");
  if (label === qs) return 100;
  const names = [item.label, ...(item.words ?? [])];
  const words = new Set(names.flatMap((n) => [...splitWords(n), ...wordsOf(n)]));
  if (item.number !== undefined) for (const w of ["sheet", "page", String(item.number)]) words.add(w);
  const list = [...words];
  // Words in any order: each query word starts a word of the item.
  if (q.every((w) => list.some((x) => x.startsWith(w)))) return (label.startsWith(qs) ? 60 : 40) + (item.kind === "cell" ? 2 : 0) - Math.min(10, list.length / 4);
  // Initials and a number: "pb1", "pb 1", "pbs1".
  const one = q.join("");
  const m = /^([a-z]+)(\d*)$/.exec(one);
  if (m) {
    for (const name of names) {
      const ws = splitWords(name);
      const letters = ws.filter((w) => !/^\d+$/.test(w)).map((w) => w[0]).join("");
      const digits = ws.filter((w) => /^\d+$/.test(w)).join("");
      const num = m[2] ?? "";
      if (letters === m[1] && (num === digits || (num && item.number !== undefined && String(item.number) === num && !digits))) return 30;
      if (letters.startsWith(m[1]!) && !num) return 20;
      // The cell's initials, then a page number ("pb1" for page 1 of Power Board).
      if (item.kind === "page" && num && String(item.number) === num) {
        const cellLetters = splitWords(item.words?.[0] ?? "").filter((w) => !/^\d+$/.test(w)).map((w) => w[0]).join("");
        if (cellLetters === m[1]) return 28;
      }
    }
  }
  return 0;
}

/** The items that match, best first within each group, Workspace before All. */
export function searchCells(items: SearchItem[], query: string, max = 30): SearchItem[] {
  const scored = items.map((it) => ({ it, s: score(it, query) })).filter((x) => x.s > 0);
  const rank = (g: SearchItem["group"]) => (g === "workspace" ? 0 : g === "recent" ? 1 : 2);
  scored.sort((a, b) => rank(a.it.group) - rank(b.it.group) || b.s - a.s || (a.it.number ?? 0) - (b.it.number ?? 0) || a.it.label.localeCompare(b.it.label));
  return scored.slice(0, max).map((x) => x.it);
}

/** A cell's pages as search items: its sheet instances in hierarchy order, named "cell / parent / page". */
export function pageItems(cell: { id: string; label: string; group: SearchItem["group"] }, pages: { path: string; name: string; trail: string[] }[]): SearchItem[] {
  return pages.map((p, i) => {
    const full = [cell.label, ...p.trail.slice(1)].join(" / ");
    return {
      key: `page:${cell.id}:${p.path}`,
      kind: "page" as const,
      cell: cell.id,
      path: p.path,
      label: i === 0 ? `${cell.label} / ${p.name === cell.label ? "top page" : p.name}` : full,
      hint: `Page ${i + 1} · ${full}`,
      words: [cell.label, p.name],
      number: i + 1,
      group: cell.group,
    };
  });
}

/**
 * The deep-hierarchy guard for a list (batch 26 d4): at most `perGroup` rows per group, then how many more ("N more,
 * keep typing"). Rows keep their order.
 */
export function capGroups<T extends { group: string }>(rows: T[], perGroup: number): { rows: T[]; more: Record<string, number> } {
  const n: Record<string, number> = {};
  const more: Record<string, number> = {};
  const out: T[] = [];
  for (const r of rows) {
    n[r.group] = (n[r.group] ?? 0) + 1;
    if (n[r.group]! <= perGroup) out.push(r);
    else more[r.group] = (more[r.group] ?? 0) + 1;
  }
  return { rows: out, more };
}

/**
 * The list with nothing typed (batch 30 e5, D0500, amending Qixi Q0003's Workspace-only list): the Workspace's cells in
 * the order given, then Recent (newest first), then All (by name), each cut at `perGroup` ("N more, keep typing").
 * Pages and sub-cells aren't listed until something is typed.
 */
export function emptyGroups<T extends SearchItem>(items: readonly T[], perGroup: number): { rows: T[]; more: Record<string, number> } {
  const cells = items.filter((x) => x.kind === "cell" && !x.path);
  // The Workspace gets twice the rows (it is what the person keeps; as before batch 30).
  const ws = capGroups(cells.filter((x) => x.group === "workspace"), perGroup * 2);
  const rest = capGroups([
    ...cells.filter((x) => x.group === "recent").sort((a, b) => (b.at ?? 0) - (a.at ?? 0)),
    ...cells.filter((x) => x.group === "all").sort((a, b) => a.label.localeCompare(b.label)),
  ], perGroup);
  return { rows: [...ws.rows, ...rest.rows], more: { ...ws.more, ...rest.more } };
}
