/**
 * The cell search (batch 25 L7, Zhinü D0456; batch 26 d4, d17, D0469): the cell pill in each window's white row and
 * the Workspace's Find a cell… use this one engine, so they find the same things in the same order. Plain code, no AI.
 *
 * Ben, 2026-12-03: "i can type like "power board 1" or "power board sheet 1" or "pb1" and it'll all be able to quickly
 * find it". 2026-12-04 (d17): "user can do quick search like search for "vme-wren 1" or "top" or "vme-wren page 1" or
 * "vme-wren p1" or variations and search can find them. then in the dropdown, put each page as row directly beneath its
 * associated cell. also please completely write out "page 1" etc to be clear".
 *
 * Matching:
 * - words in any order, each the start of a word of the cell's name (or a nickname, D0108), or of the page's name;
 * - a page by number: a bare number ("vme-wren 1"), "p1", "page 1", "sheet 1", in any order with the cell's words;
 * - initials and a number ("pb1": page 1 of Power Board, or a cell named "Power Board 1").
 * Rows (`searchGroups`): Workspace, then Recent (opened lately, not in the Workspace), then All (batch 30 e5, D0500:
 * all three with nothing typed too); in each, cells best first, each cell's matching pages indented right
 * under it ("page 1" then the page's name). The deep-hierarchy guard (d4): a cell shows at most a few pages, then
 * "N more pages, keep typing"; a group at most `cellsPerGroup` cells, then "N more, keep typing"; a sub-cell placed many
 * times is one row with its count ("bitcell ×64", made by the caller from core's `pageSummary`).
 */

export interface SearchItem {
  /** "cell:<id>", "page:<cell id>:<sheet path>", "sub:<cell id>:<file>". */
  key: string;
  kind: "cell" | "page";
  /** The cell (knowledge base id) it opens. */
  cell: string;
  /** The page's sheet path (pages; a sub-cell: its first instance). */
  path?: string;
  /** A cell: its name. A page: the page's own name ("top", "fpga-power"). */
  label: string;
  /** The hover text: kind and full path (D0452 §3). */
  hint: string;
  /** Words matched besides the label: nicknames, a designator, the id. */
  words?: string[];
  /** A page: its cell's name (so "vme p1" finds page 1 of vme-wren). */
  cellLabel?: string;
  /** A page's number (1 = the cell's top page). */
  number?: number;
  /** Workspace (the person's cells), Recent (opened lately, not in the Workspace: batch 30 e5, D0500) or All. */
  group: SearchGroupId;
  /** Muted words on the right ("this window", "projects/mic-pre", "×4 in ecc83-pp"). */
  note?: string;
  /** Last used (ms since 1970): the Workspace's order with nothing typed. */
  at?: number;
}

export type SearchGroupId = "workspace" | "recent" | "all";
/** The groups in the order they're listed. */
export const SEARCH_GROUPS: readonly SearchGroupId[] = ["workspace", "recent", "all"];
export const SEARCH_GROUP_TITLE: Record<SearchGroupId, "Workspace" | "Recent" | "All"> = { workspace: "Workspace", recent: "Recent", all: "All" };

export interface SearchRow {
  key: string;
  /** What the row says (a page: its name; "page 7" is `sub`). */
  label: string;
  /** Muted words before the label ("page 7"). */
  sub?: string;
  hint?: string;
  note?: string;
  /** A page under its cell. */
  indent?: boolean;
  /** The thing picked; absent on a "N more…, keep typing" row. */
  item?: SearchItem;
}

export interface SearchGroup {
  group: SearchGroupId;
  title: "Workspace" | "Recent" | "All";
  rows: SearchRow[];
  /** "12 more, keep typing" when the group was cut. */
  more?: string;
}

export interface SearchOptions {
  /** Pages shown under one cell before "N more pages, keep typing" (d17: "the best few"). */
  pagesPerCell?: number;
  /** Cells per group before "N more, keep typing" (d4). */
  cellsPerGroup?: number;
  /** With nothing typed: this cell's pages show under it (the window's own cell). */
  pagesOf?: string;
}

export const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
const wordsOf = (s: string) => norm(s).split(" ").filter(Boolean);
/** "PowerBoard_A" → power board a (camel case and underscores split too). */
const splitWords = (s: string) => wordsOf(s.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/([A-Za-z])(\d)/g, "$1 $2"));
const wordSet = (names: string[]) => [...new Set(names.flatMap((n) => [...splitWords(n), ...wordsOf(n)]))];
const initials = (name: string) => splitWords(name).filter((w) => !/^\d+$/.test(w)).map((w) => w[0]).join("");
const digitsOf = (name: string) => splitWords(name).filter((w) => /^\d+$/.test(w)).join("");

export interface ParsedQuery {
  /** The words that aren't about the page number. */
  words: string[];
  /** A page number asked for with "p1", "page 1", "sheet 1". */
  page?: number;
  /** Bare numbers: a page number, or part of a name ("Power Board 1"). */
  nums: string[];
  /** The segments of a typed path ("top/bitcell 3/…"), when the query has a slash between words. */
  path?: string[];
  /** "page" or "sheet" with no number ("vme-wren page"): list the cell's pages. */
  pageWord?: boolean;
}

/** Reads a query: "vme-wren page 1", "vme p1", "sheet 3 power", "top/regulators". */
export function parseQuery(query: string): ParsedQuery {
  const raw = query.trim();
  const segs = raw.split("/").map((s) => s.trim()).filter(Boolean);
  const path = segs.length > 1 ? segs : undefined;
  const ws = wordsOf(raw);
  const words: string[] = [];
  const nums: string[] = [];
  let page: number | undefined;
  let pageWord = false;
  for (let i = 0; i < ws.length; i++) {
    const w = ws[i]!;
    const p = /^(?:p|pg|page|sheet)(\d+)$/.exec(w);
    if (p) {
      page = Number(p[1]);
      continue;
    }
    if ((w === "p" || w === "pg" || w === "page" || w === "sheet") && /^\d+$/.test(ws[i + 1] ?? "")) {
      page = Number(ws[++i]);
      continue;
    }
    if ((w === "page" || w === "pages" || w === "sheet") && ws.length > 1) {
      pageWord = true;
      continue;
    }
    if (/^\d+$/.test(w)) nums.push(w);
    else words.push(w);
  }
  return { words, nums, ...(page !== undefined ? { page } : {}), ...(path ? { path } : {}), ...(pageWord ? { pageWord } : {}) };
}

/** How well a cell matches (0: not at all; higher is better). */
function cellScore(item: SearchItem, q: ParsedQuery, raw: string): number {
  const all = [...q.words, ...q.nums];
  if (!all.length && q.page === undefined) return 1;
  const label = norm(item.label);
  const qs = norm(raw);
  if (label === qs) return 100;
  const names = [item.label, ...(item.words ?? [])];
  const list = wordSet(names);
  // Words in any order, page words included (a cell named "Page 2 tests" or "Power Board 1").
  const every = [...all, ...(q.page !== undefined ? [String(q.page)] : [])];
  if (all.length && every.every((w) => list.some((x) => x.startsWith(w)))) return (label.startsWith(qs) ? 60 : 40) + 2 - Math.min(10, list.length / 4);
  // Initials and a number: "pb1", "pb 1" (a cell named "Power Board 1"), or initials alone ("pb").
  const m = /^([a-z]+)(\d*)$/.exec(wordsOf(raw).join(""));
  if (m) for (const name of names) {
    if (initials(name) === m[1] && (m[2] ?? "") === digitsOf(name)) return 30;
    if (!m[2] && initials(name).startsWith(m[1]!) && m[1]!.length > 1) return 20;
  }
  return 0;
}

/** How well a page matches (0: not at all). A page is listed only when the query says something about pages. */
function pageScore(item: SearchItem, q: ParsedQuery, raw: string): number {
  const n = item.number;
  const cellWords = wordSet([item.cellLabel ?? "", ...(item.words ?? [])]);
  const pageWords = wordSet([item.label]);
  // "pb1", "vw2": the cell's initials and the page number.
  const joined = wordsOf(raw).join("");
  const m = /^([a-z]+)(\d+)$/.exec(joined);
  if (m && q.page === undefined && wordsOf(raw).length <= 2 && n !== undefined && String(n) === m[2] && initials(item.cellLabel ?? "") === m[1]) return 28;
  // The number: asked for ("p1", "page 1"), or a bare number that isn't part of the cell's name.
  let num = q.page;
  const nameDigits = new Set([...cellWords, ...pageWords].filter((w) => /^\d+$/.test(w)));
  const bare = q.nums.filter((d) => !nameDigits.has(d));
  if (num === undefined && bare.length === 1) num = Number(bare[0]);
  if (bare.length > (q.page === undefined ? 1 : 0)) return 0;
  if (num !== undefined && n !== num) return 0;
  // Every word starts a word of the cell's name or of the page's.
  let onPage = 0;
  for (const w of q.words) {
    if (pageWords.some((x) => x.startsWith(w))) onPage++;
    else if (!cellWords.some((x) => x.startsWith(w))) return 0;
  }
  // Only the cell's words: the cell's row, not every page of it ("vme-wren page" asks for its pages).
  if (num === undefined && !onPage) return q.pageWord && q.words.length ? 10 + (n === 1 ? 1 : 0) - Math.min(9, (n ?? 0) / 1000) : 0;
  const exact = q.words.length && norm(item.label) === q.words.filter((w) => !cellWords.includes(w) || pageWords.includes(w)).join(" ");
  return (num !== undefined ? 50 : 0) + (onPage ? 20 : 0) + (exact ? 15 : 0) + (n === 1 ? 1 : 0);
}

/** How well an item matches the query (0: not at all; higher is better). */
export function score(item: SearchItem, query: string): number {
  const q = parseQuery(query);
  return item.kind === "page" ? pageScore(item, q, query) : cellScore(item, q, query);
}

/** The items that match, best first within each group, Workspace before All (a flat list; the rows are `searchGroups`). */
export function searchCells(items: SearchItem[], query: string, max = 30): SearchItem[] {
  const scored = items.map((it) => ({ it, s: score(it, query) })).filter((x) => x.s > 0);
  const rank = (g: SearchItem["group"]) => SEARCH_GROUPS.indexOf(g);
  scored.sort((a, b) => rank(a.it.group) - rank(b.it.group) || b.s - a.s || (a.it.number ?? 0) - (b.it.number ?? 0) || a.it.label.localeCompare(b.it.label));
  return scored.slice(0, max).map((x) => x.it);
}

const pageRow = (p: SearchItem): SearchRow => ({ key: p.key, label: p.label, sub: `page ${p.number ?? "?"}`, hint: p.hint, indent: true, item: p, ...(p.note ? { note: p.note } : {}) });
const cellRow = (c: SearchItem): SearchRow => ({ key: c.key, label: c.label, hint: c.hint, item: c, ...(c.note ? { note: c.note } : {}) });
const morePages = (cell: string, n: number): SearchRow => ({ key: `more:${cell}`, label: `${n} more page${n === 1 ? "" : "s"}, keep typing`, indent: true });

/**
 * The rows to show for a query: Workspace, then Recent, then All; each cell with its matching pages right under it.
 * `best` is the row Enter opens (the best match: a page when the query named one). With nothing typed (batch 30 e5,
 * D0500, amending Q0003's list): the Workspace and Recent by last used, then All by name, each group cut at
 * `cellsPerGroup` ("N more, keep typing").
 */
export function searchGroups(items: SearchItem[], query: string, opts: SearchOptions = {}): { groups: SearchGroup[]; best?: SearchRow } {
  const perCell = opts.pagesPerCell ?? 3;
  const perGroup = opts.cellsPerGroup ?? 10;
  const q = parseQuery(query);
  const typed = !!query.trim();
  const cells = items.filter((i) => i.kind === "cell");
  const pagesBy = new Map<string, SearchItem[]>();
  for (const p of items) if (p.kind === "page") pagesBy.set(p.cell, [...(pagesBy.get(p.cell) ?? []), p]);
  const groups: SearchGroup[] = [];
  let best: { row: SearchRow; s: number } | undefined;
  for (const g of SEARCH_GROUPS) {
    const mine = cells.filter((c) => c.group === g);
    const entries: { cell: SearchItem; s: number; pages: { p: SearchItem; s: number }[] }[] = [];
    if (!typed) {
      // A sub-cell inside a cell ("bitcell ×64") is listed with nothing typed only in the Workspace, under its cell's group.
      const listed = g === "workspace" ? mine : mine.filter((c) => !c.path);
      const sorted = g === "all" ? [...listed].sort((a, b) => a.label.localeCompare(b.label)) : [...listed].sort((a, b) => (b.at ?? 0) - (a.at ?? 0));
      for (const c of sorted) {
        const pages = c.cell === opts.pagesOf && !c.path ? (pagesBy.get(c.cell) ?? []).map((p) => ({ p, s: 1 })) : [];
        entries.push({ cell: c, s: 1, pages });
      }
    } else {
      // A page of a cell the list doesn't have as a cell row still shows under its cell's name.
      const byCell = new Map<string, SearchItem>(mine.filter((c) => !c.path).map((c) => [c.cell, c]));
      for (const c of mine) {
        const s = cellScore(c, q, query);
        const pages = c.path ? [] : (pagesBy.get(c.cell) ?? []).filter((p) => p.group === g).map((p) => ({ p, s: pageScore(p, q, query) })).filter((x) => x.s > 0);
        if (s > 0 || pages.length) entries.push({ cell: c, s: Math.max(s, ...pages.map((x) => x.s)), pages });
      }
      for (const [id, list] of pagesBy) {
        if (byCell.has(id)) continue;
        const pages = list.filter((p) => p.group === g).map((p) => ({ p, s: pageScore(p, q, query) })).filter((x) => x.s > 0);
        if (pages.length) entries.push({ cell: { key: `cell:${id}`, kind: "cell", cell: id, label: pages[0]!.p.cellLabel ?? id, hint: `Cell · ${id}`, group: g }, s: Math.max(...pages.map((x) => x.s)), pages });
      }
      entries.sort((a, b) => b.s - a.s || (b.cell.at ?? 0) - (a.cell.at ?? 0) || a.cell.label.localeCompare(b.cell.label));
    }
    if (!entries.length) continue;
    const rows: SearchRow[] = [];
    for (const e of entries.slice(0, perGroup)) {
      const row = cellRow(e.cell);
      rows.push(row);
      const cs = typed ? cellScore(e.cell, q, query) : 1;
      if (cs > 0 && (!best || cs > best.s)) best = { row, s: cs };
      const pages = [...e.pages].sort((a, b) => b.s - a.s || (a.p.number ?? 0) - (b.p.number ?? 0));
      const shown = typed ? pages.slice(0, perCell) : pages.slice(0, perCell).sort((a, b) => (a.p.number ?? 0) - (b.p.number ?? 0));
      for (const x of typed ? shown.sort((a, b) => b.s - a.s || (a.p.number ?? 0) - (b.p.number ?? 0)) : shown) {
        const r = pageRow(x.p);
        rows.push(r);
        if (typed && (!best || x.s > best.s)) best = { row: r, s: x.s };
      }
      if (pages.length > shown.length) rows.push(morePages(e.cell.cell, pages.length - shown.length));
    }
    const cut = entries.length - Math.min(entries.length, perGroup);
    groups.push({ group: g, title: SEARCH_GROUP_TITLE[g], rows, ...(cut > 0 ? { more: `${cut} more, keep typing` } : {}) });
  }
  // Nothing typed: the first row (the front cell, or the window's own page list).
  if (!typed) best = undefined;
  return { groups, ...(best ? { best: best.row } : {}) };
}

/** A cell's pages as search items (core's `PageEntry`s: path, name, number). */
export function pageItems(cell: { id: string; label: string; group: SearchItem["group"] }, pages: { path: string; name: string; trail: string[]; number?: number; ref?: string }[]): SearchItem[] {
  return pages.map((p, i) => {
    const number = p.number ?? i + 1;
    // The top page reads "top" (M1 §1): its own name is the cell's (the design's name), said once in the cell's row.
    const name = number === 1 ? "top" : p.name;
    const full = [cell.label, ...p.trail.slice(1)].join(" / ");
    return {
      key: `page:${cell.id}:${p.path}`,
      kind: "page" as const,
      cell: cell.id,
      path: p.path,
      label: name,
      cellLabel: cell.label,
      hint: `Page ${number} · ${full}${p.ref ? ` · ${p.ref}` : ""}`,
      words: p.ref ? [p.ref] : [],
      number,
      group: cell.group,
    };
  });
}

/** Sub-cells (sheet files placed below the top page) as one row each, with how often they're placed (d4's guard). */
export function subCellItems(cell: { id: string; label: string; group: SearchItem["group"] }, subs: { file: string; name: string; count: number; path: string; in: string[] }[]): SearchItem[] {
  return subs.map((s) => ({
    key: `sub:${cell.id}:${s.file}`,
    kind: "cell" as const,
    cell: cell.id,
    path: s.path,
    label: s.name,
    hint: `Cell inside ${cell.label} · placed ${s.count} time${s.count === 1 ? "" : "s"} · ${s.file}`,
    words: [s.file.replace(/\.kicad_sch$/, "")],
    note: `×${s.count > 1e6 ? s.count.toExponential(1) : s.count} in ${s.in[0] ?? cell.label}`,
    group: cell.group,
  }));
}
