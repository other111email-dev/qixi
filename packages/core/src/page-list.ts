/**
 * A cell's pages (Zhinü D0456 L7, D0461, D0469): every sheet instance with the page number Zhinü's KiCad export writes
 * for it, its name and the names above it. Shared by the page (the cells it has loaded), the session (`cell.pages`, for
 * the person's other Workspace cells), the Workspace tree (design-items.ts), the windows' title search, and the export
 * itself (kicad-io export.ts numbers the sheet boxes Zhinü made with `pageNumbers`).
 *
 * **Numbers are the export's (D0469 §1, batch 26 core review 1, 2).** A sheet box that came from KiCad keeps its own
 * `(instances … (page "n"))` text on export, so its page keeps KiCad's number (KiCad's `video` demo numbers its root
 * boxes 7, 8, 5, 3, 6, 2, 4 in file order). Every other page (boxes made in Zhinü, a cell's extra pages, symbols with a
 * schematic behind them) gets the next number no KiCad page uses, in the export's order: what a page places as sheet
 * boxes, then the cell's extra pages (D0461: `adaptPages` adds their boxes after the page's own), then symbols with a
 * schematic behind them (D0166: `adaptSymbolViews` adds those boxes last). That is the default export ("sheet"); a
 * "flatten" export has no pages for symbol views, so its later Zhinü-made pages number lower (unique either way).
 *
 * **The deep-hierarchy guard (batch 26 d4, D0469).** A design that places a cell 64 times on each of 10 levels has
 * more pages than can be listed (64⁹). So nothing here lists every instance to count them: each cell's size (its
 * pages, its sub-cells' pages, recursively) is computed once per sheet file and multiplied, so page numbers, the total
 * and how many times each sub-cell is placed ("bitcell ×64") cost O(files × children), whatever the depth. Instances are
 * listed lazily: the first `limit` in order (`pageSummary`), the children of one instance (`pageChildren`), or the
 * ones a typed path names (`pagesAtPath`). A size is memoised per (file, from KiCad or not) only when no cycle was cut
 * below it (a symbol view of a cell inside itself is left a plain symbol, as sheetInstances does; which one is cut
 * depends on the files above, review 11).
 *
 * Paths are sheetInstances' (connectivity.ts). Portable: no Node.
 */
import { cellPages, pageSegment } from "./pages.ts";
import type { Project, SheetDoc, SheetRef } from "./model.ts";
import { symbolViews } from "./symbol-views.ts";

export interface PageEntry {
  /** The sheet instance path ("/<root uuid>/<box uuid>"). */
  path: string;
  /** Its name: the sheet box's name (a symbol with a schematic behind it: designator and value), the cell's name for the top page, an extra page's `pageName`. */
  name: string;
  /** Names from the top page down to this one. */
  trail: string[];
  /** Its page number, as Zhinü's KiCad export writes it: KiCad's own for an imported box, else the next free one in hierarchy order (D0469). */
  number?: number;
  /** The sheet file shown on this page. */
  file?: string;
  /** An extra page of a multi-page cell (D0461): its number within the cell (2, 3, …). */
  cellPage?: number;
  /** The sub-sheet box's designator (A1…, design format v24, D0469). */
  ref?: string;
  /** How many pages this one holds, itself included (its sub-cells' pages, and for a cell its extra pages). */
  size?: number;
  /** Placed by a symbol with a schematic behind it (D0166), not a sheet box. */
  viaSymbol?: true;
}

/** A sub-cell of the design (a sheet file placed somewhere below the top page), listed once however often it is placed. */
export interface SubCell {
  /** Its first page's file. */
  file: string;
  /** Its name where it is first placed (the sheet box's name). */
  name: string;
  /** How many times it is placed in the whole hierarchy (a 64-wide, 3-deep tree: 64³ for the bottom cell). */
  count: number;
  /** Its first instance (the page opened when it is picked). */
  path: string;
  number: number;
  /** The names of the cells that place it directly. */
  in: string[];
  /** Its pages (1 for most cells, D0461). */
  pages: number;
}

interface Node extends PageEntry {
  number: number;
  file: string;
  /** The cell's first page file (an extra page: its cell's). */
  cell: string;
  /** Files on the way down (a symbol view of one of them would contain itself: left a plain symbol, as sheetInstances does). */
  above: string[];
  /** An extra page node (its children are what that page places). */
  extra?: true;
  /** Its number is KiCad's (an imported box under an imported parent instance); its imported boxes keep theirs too. */
  kicad: boolean;
  /** How many free-numbered pages come before it (it, if free, takes the next free number). */
  pos: number;
  /** Free-numbered pages in it, itself included. */
  free: number;
}

interface Kid { file: string; seg: string; name: string; ref?: string; via?: true; box?: SheetRef }
type Size = { all: number; free: number; cut: boolean };

const stem = (file: string) => file.replace(/\.kicad_sch$/, "").split("/").pop() ?? file;
const PAGE_RE = /\(path\s+"([^"]*)"\s*\(page\s+"([^"]*)"\s*\)/g;

/** KiCad's page numbers of an imported sheet box, by the parent instance path (from its kept text). */
function kicadPages(doc: SheetDoc, box: SheetRef): Map<string, number> | undefined {
  const raw = doc.kicad?.items[box.uuid];
  if (!raw) return undefined;
  const out = new Map<string, number>();
  for (const m of raw.matchAll(PAGE_RE)) {
    const n = Number(m[2]);
    if (Number.isInteger(n) && n > 0) out.set(m[1]!, n);
  }
  return out.size ? out : undefined;
}

/** What a page places as sheet boxes, and as symbols with a schematic behind them (each in sheetInstances' order). */
function placed(project: Pick<Project, "sheets">, doc: SheetDoc, above: readonly string[]): { boxes: Kid[]; views: Kid[]; cut: boolean } {
  const boxes: Kid[] = [], views: Kid[] = [];
  let cut = false;
  for (const s of doc.sheets) {
    if (!project.sheets[s.file]) continue;
    if (above.includes(s.file)) (cut = true);
    else boxes.push({ file: s.file, seg: s.uuid, name: s.name || stem(s.file), box: s, ...(s.ref ? { ref: s.ref } : {}) });
  }
  for (const v of symbolViews(doc, project)) {
    if (above.includes(v.file)) {
      cut = true;
      continue;
    }
    const ref = v.symbol.annotations[0]?.reference ?? "";
    const value = v.symbol.fields["Value"] ?? "";
    views.push({ file: v.file, seg: v.symbol.uuid, name: [ref, value && value !== ref ? value : ""].filter(Boolean).join(" ") || stem(v.file), via: true });
  }
  return { boxes, views, cut };
}

/** The page walker of one project: sizes memoised per cell file, children on demand. */
export class PageTree {
  readonly project: Pick<Project, "sheets" | "rootFile" | "name">;
  private sizes = new Map<string, Size>();
  private boxPages = new Map<SheetRef, Map<string, number> | undefined>();
  /** Page numbers KiCad's own boxes keep, ascending (free numbers skip them). */
  private taken: number[];
  constructor(project: Pick<Project, "sheets" | "rootFile" | "name">) {
    this.project = project;
    const taken = new Set<number>();
    if (this.rootFromKicad()) taken.add(1);
    for (const doc of Object.values(project.sheets)) for (const b of doc.sheets) for (const n of this.pagesOf(doc, b)?.values() ?? []) taken.add(n);
    this.taken = [...taken].sort((a, b) => a - b);
  }

  private rootFromKicad(): boolean {
    return !!this.project.sheets[this.project.rootFile]?.kicad;
  }
  private pagesOf(doc: SheetDoc, box: SheetRef): Map<string, number> | undefined {
    if (!this.boxPages.has(box)) this.boxPages.set(box, kicadPages(doc, box));
    return this.boxPages.get(box);
  }

  /** The (pos+1)-th page number no KiCad box keeps. */
  private nthFree(pos: number): number {
    let k = pos + 1;
    for (const t of this.taken) {
      if (t <= k) k++;
      else break;
    }
    return k;
  }

  /**
   * One instance of the cell whose first page is `file`: its pages, itself included, and how many of them are
   * free-numbered (all, unless the instance came from KiCad: then its KiCad boxes keep their numbers). `above`: the
   * files over it (a cell is not followed into itself). Big numbers stay finite, not exact past 2⁵³.
   */
  private sizeOf(file: string, kicad: boolean, above: readonly string[]): Size {
    const key = `${file}|${kicad ? 1 : 0}`;
    const known = this.sizes.get(key);
    if (known) return known;
    if (above.includes(file)) return { all: 0, free: 0, cut: true };
    const pages = cellPages(this.project, file);
    const inner = [...above, file, ...pages.map((d) => d.file).filter((f) => f !== file)];
    const r: Size = { all: 1, free: kicad ? 0 : 1, cut: false };
    pages.forEach((doc, i) => {
      if (i > 0) (r.all += 1, r.free += 1);
      const k = placed(this.project, doc, inner);
      r.cut ||= k.cut;
      for (const b of [...k.boxes, ...k.views]) {
        // A KiCad box below a KiCad instance of its first page keeps its number; anything else is free.
        const sub = this.sizeOf(b.file, kicad && i === 0 && !!b.box && !!this.pagesOf(doc, b.box), inner);
        r.all += sub.all;
        r.free += sub.free;
        r.cut ||= sub.cut;
      }
    });
    if (!r.cut) this.sizes.set(key, r);
    return r;
  }

  /** The pages one instance of the cell whose first page is `file` holds, itself included. */
  size(file: string): number {
    return this.sizeOf(file, false, []).all;
  }

  /** The top page (number 1). */
  root(): Node {
    const file = this.project.rootFile;
    const doc = this.project.sheets[file];
    const kicad = this.rootFromKicad();
    const sz = this.sizeOf(file, kicad, []);
    return { path: doc ? `/${doc.uuid}` : "/", name: this.project.name, trail: [this.project.name], number: 1, file, cell: file, above: [file], size: sz.all, kicad, pos: 0, free: sz.free };
  }

  /** An instance's children in the export's order, numbered: its page's sheet boxes, then (a cell instance) the cell's extra pages, then symbols with a schematic behind them. */
  children(n: Node): Node[] {
    const out: Node[] = [];
    let pos = n.pos + (n.kicad ? 0 : 1);
    const pages = n.extra ? [this.project.sheets[n.file]!] : cellPages(this.project, n.cell);
    if (!pages[0]) return out;
    const above = n.extra ? n.above : [...n.above, ...pages.map((d) => d.file).filter((f) => !n.above.includes(f))];
    const add = (doc: SheetDoc, kids: Kid[], parent: Node, kicadParent: boolean, into: Node[]) => {
      for (const k of kids) {
        const kp = kicadParent && k.box ? this.pagesOf(doc, k.box)?.get(parent.path) : undefined;
        const kicad = kp !== undefined;
        const sz = this.sizeOf(k.file, kicad, above);
        into.push({ path: `${parent.path}/${k.seg}`, name: k.name, trail: [...parent.trail, k.name], number: kicad ? kp : this.nthFree(pos), file: k.file, cell: k.file, above: [...above, k.file], size: sz.all, kicad, pos, free: sz.free, ...(k.ref ? { ref: k.ref } : {}), ...(k.via ? { viaSymbol: true as const } : {}) });
        pos += sz.free;
      }
    };
    const first = placed(this.project, pages[0], above);
    add(pages[0], first.boxes, n, n.kicad && !n.extra, out);
    if (!n.extra) {
      pages.slice(1).forEach((pg, i) => {
        const k = i + 2;
        const name = pg.pageName ?? `${n.name}, page ${k}`;
        const node: Node = { path: `${n.path}/${pageSegment(pg)}`, name, trail: [...n.trail, name], number: this.nthFree(pos), file: pg.file, cell: n.cell, above, extra: true, cellPage: k, size: 0, kicad: false, pos, free: 0, ...(n.viaSymbol ? { viaSymbol: true as const } : {}) };
        out.push(node);
        const before = pos;
        pos += 1;
        const inner = placed(this.project, pg, above);
        const sub: Node[] = [];
        add(pg, [...inner.boxes, ...inner.views], node, false, sub);
        node.free = pos - before;
        node.size = 1 + sub.reduce((t, x) => t + (x.size ?? 1), 0);
      });
    }
    add(pages[0], first.views, n, false, out);
    return out;
  }

  /** The instance at `path` (walking down from the top page), or undefined. */
  at(path: string): Node | undefined {
    let cur = this.root();
    if (path === cur.path || path === "") return cur;
    if (!path.startsWith(`${cur.path}/`)) return undefined;
    for (const seg of path.slice(cur.path.length + 1).split("/")) {
      const next = this.children(cur).find((c) => c.path === `${cur.path}/${seg}`);
      if (!next) return undefined;
      cur = next;
    }
    return cur;
  }
}

/**
 * Above this many pages nothing walks every instance (sheetInstances, the netlist, ERC, parts by instance): the
 * Workspace tree, `cell.items` and the page's own design state count pages instead (D0469's guard, batch 26 core
 * review 3). Real designs stay far below it (KiCad's biggest demo has 33 pages).
 */
export const PAGE_WALK_LIMIT = 5000;

/** How many pages the design has (counted, not listed), or 0 without a top page. */
export function pageTotal(project: Pick<Project, "sheets" | "rootFile" | "name">): number {
  return project.sheets[project.rootFile] ? new PageTree(project).size(project.rootFile) : 0;
}

/** Too many pages to walk them all (see PAGE_WALK_LIMIT). */
export const tooManyPagesToWalk = (project: Pick<Project, "sheets" | "rootFile" | "name">): boolean => pageTotal(project) > PAGE_WALK_LIMIT;

/** Every instance's page number by path, as the KiCad export writes it (small designs: it lists them all). */
export function pageNumbers(project: Pick<Project, "sheets" | "rootFile" | "name">): Map<string, number> {
  const t = new PageTree(project);
  const out = new Map<string, number>();
  if (!project.sheets[project.rootFile]) return out;
  const walk = (n: Node) => {
    out.set(n.path, n.number);
    for (const c of t.children(n)) walk(c);
  };
  walk(t.root());
  return out;
}

const strip = (n: Node): PageEntry => ({ path: n.path, name: n.name, trail: n.trail, number: n.number, file: n.file, size: n.size ?? 1, ...(n.cellPage ? { cellPage: n.cellPage } : {}), ...(n.ref ? { ref: n.ref } : {}), ...(n.viaSymbol ? { viaSymbol: true as const } : {}) });

/**
 * A page as a row of the Workspace tree: "page 7 · fpga-power", written out as the pill and its list say it (batch 27
 * e6; was "p 7 · …" as M1 §2 drew it). Ben, 2026-12-05: "yes please have workspace pages also completely written out".
 * A narrow panel cuts the page's name first (the row ends in an ellipsis).
 */
export const pageRowLabel = (number: number, name: string): string => `page ${number} · ${name}`;

/** A page count in words that stays short for a deep design ("33 pages", "1.8e+16 pages"). */
export const pagesWord = (n: number): string => `${n > 1e6 ? n.toExponential(1) : n} page${n === 1 ? "" : "s"}`;

/** The first `limit` pages in hierarchy order, the total, and each sub-cell once with how often it is placed. */
export function pageSummary(project: Pick<Project, "sheets" | "rootFile" | "name">, opts: { limit?: number } = {}): { pages: PageEntry[]; total: number; cells: SubCell[] } {
  const limit = opts.limit ?? 200;
  const t = new PageTree(project);
  if (!project.sheets[project.rootFile]) return { pages: [], total: 0, cells: [] };
  const root = t.root();
  const pages: PageEntry[] = [];
  // Depth first, stopping at the limit.
  const walk = (n: Node) => {
    if (pages.length >= limit) return;
    pages.push(strip(n));
    for (const c of t.children(n)) {
      if (pages.length >= limit) return;
      walk(c);
    }
  };
  walk(root);
  // Each cell file once: counts multiply down the file graph; the first instance (and its number) from a walk that
  // goes into each cell only the first time it meets it.
  const cells = new Map<string, SubCell>();
  const counts = new Map<string, number>([[root.cell, 1]]);
  const edges: { from: string; to: string }[] = [];
  const seen = new Set<string>([root.cell]);
  const first = (n: Node) => {
    for (const c of t.children(n)) {
      if (c.extra) {
        first(c);
        continue;
      }
      edges.push({ from: n.cell, to: c.cell });
      if (seen.has(c.cell)) continue;
      seen.add(c.cell);
      cells.set(c.cell, { file: c.cell, name: c.name, count: 0, path: c.path, number: c.number, in: [], pages: cellPages(project, c.cell).length });
      first(c);
    }
  };
  first(root);
  // Topological order of the cell files (parents before children), then counts.
  const order: string[] = [];
  const out = new Map<string, string[]>();
  for (const e of edges) out.set(e.from, [...(out.get(e.from) ?? []), e.to]);
  const done = new Set<string>();
  const visit = (f: string, stack: Set<string>) => {
    if (done.has(f) || stack.has(f)) return;
    stack.add(f);
    for (const g of out.get(f) ?? []) visit(g, stack);
    stack.delete(f);
    done.add(f);
    order.unshift(f);
  };
  visit(root.cell, new Set());
  const nameOf = (f: string) => (f === root.cell ? project.name : cells.get(f)?.name ?? stem(f));
  for (const f of order) for (const g of out.get(f) ?? []) {
    counts.set(g, (counts.get(g) ?? 0) + (counts.get(f) ?? 0));
    const c = cells.get(g);
    if (c && !c.in.includes(nameOf(f))) c.in.push(nameOf(f));
  }
  for (const c of cells.values()) c.count = counts.get(c.file) ?? 0;
  return { pages, total: root.size ?? 1, cells: [...cells.values()] };
}

/** The pages directly under an instance (the Workspace tree's rows, a few at a time), or undefined when `path` isn't one. */
export function pageChildren(project: Pick<Project, "sheets" | "rootFile" | "name">, path: string): PageEntry[] | undefined {
  const t = new PageTree(project);
  const n = t.at(path);
  return n ? t.children(n).map(strip) : undefined;
}

const norm = (s: string) => s.toLowerCase().normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/**
 * The instances a typed path names ("top/bitcell 3/bitcell 5", "/power/regulators"): each segment is the start of a
 * child's name or designator, level by level from the top page (whose own name may be the first segment). At most
 * `limit` results, plus whether more matched.
 */
export function pagesAtPath(project: Pick<Project, "sheets" | "rootFile" | "name">, segments: string[], limit = 20): { pages: PageEntry[]; more: boolean } {
  const t = new PageTree(project);
  if (!project.sheets[project.rootFile]) return { pages: [], more: false };
  const root = t.root();
  const segs = segments.map(norm).filter(Boolean);
  if (segs.length && norm(root.name).startsWith(segs[0]!) && segs.length > 1) segs.shift();
  let level: Node[] = [root];
  let more = false;
  for (const s of segs) {
    const next: Node[] = [];
    for (const n of level) {
      const kids = t.children(n);
      // An exact name (or designator) wins over names that only start with it ("level1_3" over "level1_30").
      const exact = kids.filter((c) => norm(c.name) === s || (c.ref && norm(c.ref) === s));
      for (const c of exact.length ? exact : kids) {
        if (!(norm(c.name).startsWith(s) || (c.ref && norm(c.ref) === s) || norm(c.name).split(" ").some((w) => w.startsWith(s)))) continue;
        if (next.length >= limit) {
          more = true;
          break;
        }
        next.push(c);
      }
      if (next.length >= limit) break;
    }
    level = next;
  }
  return { pages: level.map(strip), more };
}

/** Every page, in order (small designs; `limit` keeps a deep one from listing them all). */
export function pageList(project: Project, limit = 5000): PageEntry[] {
  return pageSummary(project, { limit }).pages;
}

/**
 * Designators for a cell's sheet boxes that have none (batch 27 e22, Zhinü D0469 / D0452: "A1, A2 for boards and
 * other assemblies"; Ben, 2026-12-05: "yes"): A1, A2, … in page order, the number each box's first page has (KiCad's
 * own page numbers for an imported design, as its export writes them), skipping every designator the cell already uses
 * (its parts' and its other boxes': one namespace, batch 26 review). A box placed several times (a shared sheet file)
 * gets one designator, at its first page. Boxes the walk doesn't reach (past PAGE_WALK_LIMIT, a cell inside itself)
 * follow in file order. KiCad has no sheet designator: export leaves them out, so round trips stay byte-for-byte.
 * Changes `project.sheets` in place; returns "A1 Power"… for a report.
 */
export function numberSheetBoxes(project: Pick<Project, "sheets" | "rootFile" | "name">): string[] {
  const boxes = new Map<string, SheetRef>();
  const used = new Set<string>();
  for (const doc of Object.values(project.sheets)) {
    for (const b of doc.sheets) {
      if (!boxes.has(b.uuid)) boxes.set(b.uuid, b);
      if (b.ref) used.add(b.ref);
    }
    for (const s of doc.symbols) for (const a of s.annotations) used.add(a.reference);
  }
  const missing = [...boxes.values()].filter((b) => !b.ref);
  if (!missing.length) return [];
  const order: { box: SheetRef; number: number }[] = [];
  const seen = new Set<string>();
  if (project.sheets[project.rootFile]) {
    const t = new PageTree(project);
    const stack = [t.root()];
    let walked = 0;
    while (stack.length && walked++ < PAGE_WALK_LIMIT && seen.size < missing.length) {
      const n = stack.pop()!;
      const seg = n.path.slice(n.path.lastIndexOf("/") + 1);
      const box = !n.extra && !n.viaSymbol ? boxes.get(seg) : undefined;
      if (box && !box.ref && !seen.has(box.uuid)) (seen.add(box.uuid), order.push({ box, number: n.number }));
      stack.push(...t.children(n).reverse());
    }
  }
  order.sort((a, b) => a.number - b.number);
  const rest = missing.filter((b) => !seen.has(b.uuid));
  const out: string[] = [];
  let n = 1;
  for (const box of [...order.map((x) => x.box), ...rest]) {
    while (used.has(`A${n}`)) n++;
    box.ref = `A${n}`;
    used.add(box.ref);
    out.push(`${box.ref} ${box.name}`);
  }
  return out;
}
