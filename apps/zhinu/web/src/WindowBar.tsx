/**
 * A schematic or layout window's white row (batch 26 d7, d17; Zhinü D0470, superseding D0458's bar part): under the
 * window's purple bar (which keeps only the window's own buttons), one pill for the cell and its page ("vme-wren · page
 * 7 fpga-power ▾") that opens the cell search, then the find field with its pills. A layout window puts its own view
 * controls between the two (BoardPanel's row, d11).
 *
 * Ben, 2026-12-04: "i think we bring the name of the cell viewed and search bar back into that old white bar underneath
 * the purple bar. putting in purple bar seems to cause issues, like right now cant click into the search (only ctrl+f
 * brings me there now)"; "also can you make the name of cell also into a pill, otherwise users would have no idea its
 * clickable?"; (d17) "i think these two buttons can be consolidated to just 1 [...] then in the dropdown, put each page
 * as row directly beneath its associated cell. also please completely write out "page 1" etc to be clear".
 *
 * The search is @qixi/workbench's cell search (one engine with the Workspace's Find a cell…, D0469). Plain code, no AI.
 */
import { ViewBarChips } from "./view-bar.tsx";
import { PROBE_BLACK } from "@zhinu/render";
import { useKbCells, useLibraryCells } from "./library-cells.ts";
import { type Anchor, agoWords, cellNameOf, type PageEntry, PageTree, pageSummary, pagesAtPath, resolveTarget } from "@zhinu/core";
import { type CSSProperties, type KeyboardEvent as ReactKeyboardEvent, type ReactNode, useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { cellName, paletteAt, PhoneRows, useKbHere } from "@qixi/workbench";
import { askInChat } from "./ask-about.tsx";
import { pagesCache, refreshPages } from "./cell-pages.ts";
import { openWindows } from "./cell-scope.tsx";
import { useStepNote } from "./step-windows.ts";
import { threeDFind } from "./three-d-windows.ts";
import { pageItems, parseQuery, type SearchItem, type SearchRow, searchGroups, subCellItems } from "./cell-search.ts";
import { useZhinu } from "./context.tsx";
import { can } from "./role.ts";
import { findIndexOf, hitsIn, type Hit } from "./find.ts";
import { useCellRows } from "./cell-rows.ts";
import { openTab } from "./workbench/tabs.ts";
import { type AgentPill, agentPills, findPills, KIND_OF, PILL_COLORS, PILL_MARKERS, type Pill, type PillColor, stepGroupName, usePills } from "./find-pills.ts";


export interface WindowBarProps {
  panelId: string;
  kind: "schematic" | "layout";
  /** The window's cell ("" = empty: the search is open). */
  cell: string;
  /** The page shown (schematic windows): its sheet path. */
  path?: string;
  /** A search result: open it in this window. */
  onPick(item: SearchItem): void;
  /** Show a find (the schematic selects it; the layout highlights it). */
  onShow?(anchor: Anchor): void;
  /** The search opens by itself (a new, empty window: L7). */
  searchFirst?: boolean;
  /** Bring this window to the front (a click in its row). */
  onActivate?(): void;
  /** What the person gets offered under the cells (New cell…, Import…): the old design menu's actions. */
  actions?: { id: string; label: string; title?: string; /** Listed under "Examples" (Q0062) instead of "Actions". */ example?: boolean; /** The test design it is made from: not listed beside it. */ hides?: string; /** Muted, on its right. */ note?: string; /** Still being read: "Loading…" stands there. */ waiting?: boolean; run(): void }[];
}

/** A list under a control of the row, in the row's own document (a pop-out has its own), clear of the window's clipping. */
function Dropdown({ anchor, children, label, wide, className, role = "listbox", id }: { anchor: HTMLElement | null; children: ReactNode; label: string; wide?: boolean; className?: string; role?: "listbox" | "group"; id?: string }) {
  const [rect, setRect] = useState<DOMRect>();
  useLayoutEffect(() => {
    if (!anchor) return;
    const place = () => setRect(anchor.getBoundingClientRect());
    place();
    const win = anchor.ownerDocument.defaultView;
    win?.addEventListener("resize", place);
    const t = setInterval(place, 400); // the dock may move the window under it
    return () => (win?.removeEventListener("resize", place), clearInterval(t));
  }, [anchor]);
  if (!anchor || !rect) return null;
  const doc = anchor.ownerDocument;
  const width = Math.max(wide ? 360 : 280, rect.width);
  const left = Math.max(8, Math.min(rect.left, (doc.defaultView?.innerWidth ?? 1000) - width - 8));
  // Never past the page's bottom (batch 30 e5: with Recent and All the list is long): the rows scroll inside it.
  const high = doc.defaultView?.innerHeight ?? 800, phone = doc.documentElement.hasAttribute("data-phone");
  // What can be seen: a phone's keyboard lies over the rest of the page.
  const v = phone ? doc.defaultView?.visualViewport : undefined, seen = v ? Math.min(high, v.height + v.offsetTop) : high;
  const below = seen - rect.bottom - 12;
  // A phone has this row at the bottom of the page (Qixi Q0126): the list stands above it where nothing fits under it.
  const up = phone && below < 160 && rect.top - 12 > below;
  const maxHeight = Math.max(160, Math.min(420, seen * 0.6, up ? rect.top - 12 : below));
  return createPortal(
    // A click on a row doesn't take the focus from the field (the field stays where typing goes); the field inside the
    // list takes clicks as any field does.
    <div id={id} className={`bar-drop${className ? ` ${className}` : ""}`} data-palette={paletteAt(anchor)} role={role} aria-label={label} style={{ left, ...(up ? { bottom: high - rect.top + 4 } : { top: rect.bottom + 4 }), width, maxHeight }} onPointerDown={(e) => !(e.target as HTMLElement).closest("input") && e.preventDefault()}>
      {children}
    </div>,
    doc.body,
  );
}

/** The cell's name, and the page when the cell has more than one ("vme-wren · page 7 fpga-power"). */
export function cellPillWords(cellName: string, page?: { number: number; name: string }, pages = 1): { cell: string; page?: string } {
  if (!page || pages <= 1) return { cell: cellName };
  return { cell: cellName, page: `page ${page.number}${page.name && page.name !== cellName ? ` ${page.name}` : ""}` };
}

export function WindowBar(p: WindowBarProps & { children?: ReactNode; className?: string }) {
  const { src } = useZhinu(), cellShown = src.designs.find((d) => d.id === p.cell);
  return (
    <PhoneRows order={1} inPlace={!p.cell} about={cellShown ? cellName(cellShown).name : p.cell || undefined}>
    <div className={`win-bar win-row${p.className ? ` ${p.className}` : ""}`} onPointerDownCapture={() => p.onActivate?.()} data-cell={p.cell} data-kind={p.kind} data-panel={p.panelId}>
      <CellPill {...p} />
      {p.children}
      {/* Checks (batch 34 w1, Q0029), Netlist (n2: the Interconnect chip merged into it, D0517) and Export… (batch 35 n1, D0516). */}
      {p.cell && <ViewBarChips kind={p.kind} cell={p.cell} />}
      {p.cell && <FindField {...p} />}
    </div>
    </PhoneRows>
  );
}

/** The cell (and page) pill: a click opens the cell search, its field at the top of the list (d7, d17). */
export function CellPill(p: WindowBarProps) {
  const z = useZhinu();
  const [open, setOpen] = useState(!!p.searchFirst);
  const [pill, setPill] = useState<HTMLButtonElement | null>(null);
  const pillRef = useRef<HTMLButtonElement | null>(null);
  // A stable ref callback: an inline one is detached (null) and attached again on every render, and its setState then
  // renders again, which looped ("Maximum update depth", items.spec's breadcrumb back, batch 28).
  const pillCb = useCallback((el: HTMLButtonElement | null) => {
    pillRef.current = el;
    setPill(el);
  }, []);
  useEffect(() => setOpen(!!p.searchFirst), [p.searchFirst]);
  // Closing hands the focus back to the pill (Esc, a pick, a second click on it), not to the page; a click elsewhere
  // keeps it where it went. A new, empty window's search opens by itself (L7) but closes like any menu (batch 31 f6;
  // Ben, 2026-12-09: "i cant get the dropdown to close either when clicking outside of the dropdown or
  // clicking the dropdown pill itself"): its pill says "No cell open ▾" and opens it again.
  const close = (refocus = true) => {
    setOpen(false);
    if (refocus) setTimeout(() => pillRef.current?.focus(), 0);
  };
  const own = z.project && z.src.designId === p.cell ? z.project : undefined;
  // The name everywhere, the title on hover (e24): a KiCad demo's pill says "vme-wren", its hover "KiCad demo: vme-wren".
  const listed = z.src.designs.find((d) => d.id === p.cell);
  const named = listed ? cellName(listed) : undefined;
  const cellTitle = named?.title;
  const shownName = (own?.name ?? named?.name ?? p.cell) || "No cell open";
  // The page shown: its number among the cell's pages (counted, not listed: D0469's guard) and its name.
  const page = useMemo(() => {
    if (p.kind !== "schematic" || !own || !p.path) return undefined;
    try {
      const t = new PageTree(own);
      const n = t.at(p.path);
      return n ? { number: n.number, name: n.number === 1 ? "" : n.name, total: t.size(own.rootFile) } : undefined;
    } catch {
      return undefined;
    }
  }, [own?.sheets, p.path, p.kind]);
  const words = cellPillWords(shownName, page, page?.total);
  // A configurable cell (Qixi Q0007): the pill names the row shown ("workstation · WS-A"); its list switches rows.
  const rows = useCellRows(z.src.client, own ? p.cell : "");
  // A step card's step uses this window (batch 28 e9, D0493): what it shows for the step.
  const stepNote = useStepNote(p.panelId);
  const rowShown = own && rows.table ? rows.row : undefined;
  const rowActions = own && rows.table ? rows.table.rows.map((r) => ({ id: `row:${r.row}`, label: `Config ${r.row}${r.partNumber && r.partNumber !== r.row ? ` · ${r.partNumber}` : ""}${r.title ? ` · ${r.title}` : ""}${r.row === rowShown ? " (shown)" : ""}`, run: () => rows.setRow(r.row) })) : [];
  // The list ends with the BOM & configs window (Qixi Q0022): where the configs are made and compared.
  const bomAction = own ? [{ id: "__bom_configs__", label: "BOM & configs…", run: () => openTab({ tab: "table", table: "bom" }) }] : [];
  return (
    <>
      <button
        ref={pillCb}
        type="button"
        className={`chip win-cell win-now${open ? " on" : ""}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={`${cellTitle ?? shownName}${rowShown ? ` · ${rowShown}` : ""}${words.page ? ` · ${words.page}` : ""}: click to open another cell or page in this window${rowShown ? ", or show another of its configs" : ""}`}
        aria-label={`${shownName}${rowShown ? `, config ${rowShown}` : ""}${words.page ? `, ${words.page}` : ""}: open another cell or page here`}
        onClick={() => (open ? close() : setOpen(true))}
      >
        <span className="win-cell-name">{words.cell}</span>
        {rowShown && <span className="win-cell-row" data-row={rowShown}> · {rowShown}</span>}
        {words.page && <span className="win-cell-page"> · {words.page}</span>}
        <span className="caret" aria-hidden>▾</span>
      </button>
      {stepNote && <span className="win-step-note" title="What this window shows for the step card's step being shown">{stepNote}</span>}
      {open && <CellSearch {...p} actions={[...rowActions, ...(p.actions ?? []), ...bomAction]} anchor={pill} close={close} />}
    </>
  );
}

/** What a cell search offers for `q` (one engine, one list: the pill's and the Workspace's Find a cell…, d9 / d17; D0469, D0471). */
interface SearchModelProps {
  kind: "schematic" | "layout";
  /** The window's cell ("" none): its pages are listed, its row says "this window". */
  cell: string;
  path?: string;
  actions?: WindowBarProps["actions"];
  onPick(item: SearchItem): void;
  close(refocus?: boolean): void;
  /** The list is showing: other cells' pages are read again then (and ↑ ↓ Enter act only then). */
  active: boolean;
  /** A window's own pill: a cell made from its Add a cell… / Create "…" opens in it (D0488); the Workspace's only adds (D0500). */
  opensHere?: boolean;
  /** The Workspace's Find a cell… lists library cells too (batch 34 w1, Q0029): they join the Workspace, never a window. */
  libraries?: boolean;
}
function useCellSearch(p: SearchModelProps, q: string) {
  const z = useZhinu();
  const [at, setAt] = useState<number>();
  const mine = z.prefs.workspace?.cells, me = z.src.client?.hello.access?.person;
  const used = useMemo(() => new Map((z.prefs.recent?.zhinu ?? []).map((r) => [r.id, Date.parse(r.at)])), [z.prefs.recent?.zhinu]);
  // The Workspace's cells (the person's, the ones on screen, the page's), and their pages: this window's from its own
  // design, the others' from the session (`cell.pages`, read once per page visit), so "pb1" finds a page of another cell.
  const wsCells = useMemo(() => [...new Set([...(mine ?? []), ...openWindows.get().map((w) => w.cell), z.src.designId].filter(Boolean))], [mine, z.src.designId]);
  const [otherPages, setOtherPages] = useState<Record<string, PageEntry[]>>(() => Object.fromEntries(pagesCache));
  const libCells = useLibraryCells(z.src.client, !!p.libraries && p.active);
  // Cells of a project with no schematic, such as a part in 3D: the Workspace lists them too (Q0084), so it finds them. Read each time the list opens.
  const [kbRev, setKbRev] = useState(0);
  useEffect(() => { if (p.libraries && p.active) setKbRev((n) => n + 1); }, [p.libraries, p.active]);
  const kbCells = useKbCells(p.libraries && kbRev ? z.src.client : undefined, kbRev);
  useEffect(() => {
    const client = z.src.client;
    if (!client || p.kind !== "schematic" || !p.active) return;
    let live = true;
    // A cell with no schematic (a library part, Q0029; a mechanical one, Q0084) has no pages: not asked (batch 35 r1, E #4).
    void refreshPages(wsCells.filter((id) => id !== z.src.designId && z.src.designs.some((d) => d.id === id)), (id) => client.call("cell.pages", { id }).then((r) => r.pages)).then(() => live && setOtherPages(Object.fromEntries(pagesCache)));
    return () => {
      live = false;
    };
  }, [wsCells.join("|"), z.src.client, z.src.designId, z.src.designs, p.kind, p.active]);
  const own = p.kind === "schematic" && z.project ? z.project : undefined;
  // The page's own cell: the first pages and each sub-cell once with its count (the deep-hierarchy guard, D0469).
  const ownSummary = useMemo(() => (own ? pageSummary(own, { limit: 200 }) : undefined), [own?.sheets]);
  const path = parseQuery(q).path;
  const typedPath = useMemo(() => (own && path ? pagesAtPath(own, path, 20).pages : []), [own?.sheets, path?.join("/")]);
  const hides = (p.actions ?? []).flatMap((a) => (a.hides && a.hides !== p.cell ? [a.hides] : [])).join("|");
  const items = useMemo((): SearchItem[] => {
    const designs = z.src.designs;
    const inWs = new Set(wsCells);
    const out: SearchItem[] = [];
    // The name in the list, the title on hover (e24, one label function with Niulang: @qixi/workbench cellName).
    const labelOf = (id: string) => {
      const d = designs.find((x) => x.id === id);
      return d ? cellName(d).name : id;
    };
    // Workspace (the person's cells), Recent (opened lately, not in the Workspace) and All (batch 30 e5, D0500).
    const hidden = new Set(hides.split("|"));
    for (const d of designs) {
      if (hidden.has(d.id)) continue;
      const usedAt = used.get(d.id);
      const group = inWs.has(d.id) ? "workspace" : usedAt ? "recent" : "all";
      const nm = cellName(d);
      // Another person's copy of an example says whose it is (Q0074).
      const whose = d.by && d.by !== me ? `${d.by}'s` : undefined;
      out.push({ key: `cell:${d.id}`, kind: "cell", cell: d.id, label: nm.name, hint: `${whose ? `${whose} · ` : ""}${nm.title ?? "Cell"} · ${d.root ?? d.id}`, words: [d.id.split("/").pop() ?? d.id, d.id, ...(nm.title ? [nm.title] : [])], group, ...(d.id === p.cell ? { note: "this window" } : whose ? { note: whose } : group === "all" ? { note: d.id } : usedAt ? { note: agoWords(new Date(usedAt).toISOString()) } : {}), ...(usedAt ? { at: usedAt } : {}) });
    }
    // Library cells (Q0029), in the Workspace's Find a cell… only: "library · <name>" on the right.
    if (p.libraries) for (const c of libCells) {
      const id = c.id;
      if (designs.some((d) => d.id === id)) continue; // it has a schematic: listed above
      const usedAt = used.get(id);
      out.push({ key: `cell:${id}`, kind: "cell", cell: id, label: c.name, hint: `Library cell · ${c.library} / ${c.name}${c.description ? ` · ${c.description}` : ""}`, words: [c.library, ...(c.description ? [c.description] : [])], group: inWs.has(id) ? "workspace" : usedAt ? "recent" : "all", note: `library · ${c.library}`, ...(usedAt ? { at: usedAt } : {}) });
    }
    if (p.libraries) for (const c of kbCells ?? []) {
      if (!c.dir.startsWith("projects/") || designs.some((d) => d.id === c.id)) continue;
      const usedAt = used.get(c.id);
      out.push({ key: `cell:${c.id}`, kind: "cell", cell: c.id, label: c.title, hint: `Mechanical cell · ${c.title}`, words: [c.id, cellNameOf(c.dir.split("/")[1]!)], group: inWs.has(c.id) ? "workspace" : usedAt ? "recent" : "all", note: "3D", ...(usedAt ? { at: usedAt } : {}) });
    }
    // Pages (schematic windows; a layout window opens cells): the page's cell first, then the Workspace's others.
    if (p.kind === "schematic") {
      const id = z.src.designId;
      // A one-page cell lists no page rows (its row is its page).
      if (own && ownSummary && ownSummary.total > 1) {
        const ws = { id, label: labelOf(id), group: inWs.has(id) ? ("workspace" as const) : used.has(id) ? ("recent" as const) : ("all" as const) };
        const listed = new Set(ownSummary.pages.map((x) => x.path));
        out.push(...pageItems(ws, [...ownSummary.pages, ...typedPath.filter((x) => !listed.has(x.path))]));
        // A deep design: each sub-cell once, with how often it is placed ("bitcell ×64").
        if (ownSummary.total > ownSummary.pages.length) out.push(...subCellItems(ws, ownSummary.cells));
      }
      for (const c of wsCells) if (c !== id && (otherPages[c]?.length ?? 0) > 1) out.push(...pageItems({ id: c, label: labelOf(c), group: "workspace" }, otherPages[c]!));
    }
    return out;
  }, [z.src.designs, ownSummary, typedPath, otherPages, wsCells.join("|"), used, p.cell, p.kind, libCells, kbCells, hides]);
  // With nothing typed: this window's cell shows the page it is on and the pages above it, then the first few.
  const shown = useMemo(() => {
    if (q.trim() || !own || !p.path) return items;
    const trail = new Set<string>();
    for (let cur = p.path; cur.includes("/"); cur = cur.slice(0, cur.lastIndexOf("/"))) trail.add(cur);
    return items.filter((x) => x.kind !== "page" || x.cell !== p.cell || trail.has(x.path ?? "") || (x.number ?? 99) <= 3);
  }, [items, q, p.path, p.cell]);
  const { groups, best } = useMemo(() => searchGroups(shown, q, { pagesOf: p.cell, pagesPerCell: q.trim() ? 3 : 6 }), [shown, q, p.cell]);
  // Find a cell's actions (d9, D0471): Create "<typed>"… (the Add a cell form with the name filled in) before the given ones.
  const typed = q.trim();
  const canCreate = z.src.mode === "live" && can(z.src.client, "edit_design");
  const waiting = (p.actions ?? []).find((a) => a.waiting);
  const given = (p.actions ?? []).filter((a) => !a.waiting).map((a) => (a.id === "__add__" && p.opensHere ? { ...a, run: () => z.askNewDesign({ open: true }) } : a));
  const actions = [...(typed && canCreate ? [{ id: "__create__", label: `Create "${typed}"…`, run: () => z.askNewDesign({ name: typed, way: "new", ...(p.opensHere ? { open: true } : {}) }) }] : []), ...given];
  // The rows Enter and ↑ ↓ move over: the results, then the actions.
  const rows = groups.flatMap((g) => g.rows.filter((r) => r.item));
  const all: ({ row: SearchRow } | { action: (typeof actions)[number] })[] = [...rows.map((row) => ({ row })), ...actions.map((action) => ({ action }))];
  const bestAt = best ? rows.indexOf(best) : -1;
  // With nothing typed no row is picked until ↑ ↓ (or the pointer) picks one, so Enter opens nothing (Q0003).
  const cur = at ?? (typed ? Math.max(0, bestAt) : -1);
  useEffect(() => setAt(undefined), [q]);
  const pick = (r: SearchRow) => {
    if (!r.item) return;
    p.onPick(r.item);
    p.close();
  };
  const run = (i: number) => {
    const x = all[i];
    if (!x) return;
    if ("row" in x) pick(x.row);
    else (x.action.run(), p.close());
  };
  const key = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape" && e.nativeEvent.isComposing) return; // cancels the composition (batch 31 f6 review fix 4)
    if (e.key === "Escape") return void (e.preventDefault(), p.close());
    if (!p.active) return; // nothing listed: ↓ + Enter mustn't open a row nobody sees
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (all.length) setAt(cur < 0 ? (e.key === "ArrowDown" ? 0 : all.length - 1) : (cur + (e.key === "ArrowDown" ? 1 : -1) + all.length) % all.length);
    } else if (e.key === "Enter") {
      e.preventDefault();
      // Nothing typed and no row picked with ↑ ↓: nothing to open (the list on focus is to look at, Q0003).
      if (cur < 0) return;
      run(cur);
    }
  };
  // ARIA (combobox → listbox): the field names the list and the row ↑ ↓ are on.
  const listId = useId();
  const optionId = (i: number) => `${listId}-o${i}`;
  const field = { role: "combobox", "aria-autocomplete": "list", "aria-controls": listId, "aria-expanded": p.active, ...(p.active && all.length && cur >= 0 ? { "aria-activedescendant": optionId(cur) } : {}) } as const;
  return { groups, rows, actions, waiting, cur, setAt, pick, close: p.close, key, typed, listId, optionId, field };
}

/** The list itself: Workspace, Recent, then All, each page indented under its cell, "N more, keep typing", then Actions. */
function CellSearchList({ m, label }: { m: ReturnType<typeof useCellSearch>; label: string }) {
  // ↑↓ keep the chosen row in sight: the rows scroll under the field (batch 30 e5).
  const rows = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (m.cur >= 0) rows.current?.ownerDocument.getElementById(m.optionId(m.cur))?.scrollIntoView({ block: "nearest" });
  }, [m.cur]); // eslint-disable-line react-hooks/exhaustive-deps
  let n = -1;
  return (
    <>
    <div ref={rows} id={m.listId} role="listbox" aria-label={label} className="cell-search-rows">
      {m.groups.map((g) => (
        <div key={g.group} className="cell-search-group" role="group" aria-label={g.title}>
          <div className="bar-drop-group" aria-hidden>{g.title}</div>
          {g.rows.map((r) => {
            if (!r.item) return <p key={r.key} className={`muted bar-drop-more${r.indent ? " indent" : ""}`} role="presentation">{r.label}</p>;
            const i = ++n;
            const it = r.item;
            return (
              <button
                key={r.key}
                type="button"
                id={m.optionId(i)}
                tabIndex={-1}
                role="option"
                aria-selected={i === m.cur}
                className={`bar-drop-row${r.indent ? " indent" : ""}${i === m.cur ? " on" : ""}`}
                title={r.hint}
                aria-description={r.hint}
                data-value={it.kind === "cell" && !it.path ? it.cell : it.key}
                data-section={it.kind === "page" ? "page" : g.group}
                onMouseEnter={() => m.setAt(i)}
                onClick={() => m.pick(r)}
              >
                {r.sub && <span className="muted bar-drop-sub">{r.sub}</span>}
                <span className="bar-drop-label">{r.label}</span>
                {r.note && <span className="muted bar-drop-note">{r.note}</span>}
              </button>
            );
          })}
          {g.more && <p className="muted bar-drop-more" role="presentation">{g.more}</p>}
        </div>
      ))}
      {m.actions.length > 0 && (
        [false, true].map((example) => m.actions.some((a) => !!a.example === example) && <div key={String(example)} className="cell-search-group" role="group" aria-label={example ? "Examples" : "Actions"}>
          <div className="bar-drop-group" aria-hidden>{example ? "Examples" : "Actions"}</div>
          {m.actions.map((a, i) => {
            if (!!a.example !== example) return null;
            const k = m.rows.length + i;
            return <button key={a.id} title={a.title} id={m.optionId(k)} tabIndex={-1} type="button" role="option" aria-selected={k === m.cur} className={`bar-drop-row${k === m.cur ? " on" : ""}`} data-value={a.id} data-section="actions" onMouseEnter={() => m.setAt(k)} onClick={() => (a.run(), m.close())}>{a.note ? <><span className="bar-drop-label">{a.label}</span><span className="muted bar-drop-note">{a.note}</span></> : a.label}</button>;
          })}
        </div>)
      )}
      {m.waiting && <div className="cell-search-group" role="group" aria-label="Examples"><div className="bar-drop-group" aria-hidden>Examples</div><p className="muted bar-drop-more" role="status">{m.waiting.label}</p></div>}
    </div>
      {!m.groups.length && m.typed && !m.waiting && !m.actions.some((a) => a.example && a.label.toLowerCase().includes(m.typed.toLowerCase())) && <p className="muted bar-drop-none" role="status">No cell or page matches “{m.typed}”.</p>}
    </>
  );
}

/** The search under the pill: Workspace first, then Recent, then All (batch 30 e5), each page under its cell (L7, d17). Enter or a click opens the result in this window; Esc closes. */
function CellSearch(p: WindowBarProps & { anchor: HTMLElement | null; close(refocus?: boolean): void }) {
  const [q, setQ] = useState("");
  const input = useRef<HTMLInputElement | null>(null);
  useEffect(() => {
    // Focus once the list is there (a new window's list mounts a moment after the panel, and the dock focuses the new
    // window after that): ask again until it holds, so typing right after the Schematic button lands here.
    const ts = [0, 30, 120, 300, 600].map((ms) => setTimeout(() => {
      const el = input.current;
      if (el && el.ownerDocument.activeElement !== el) el.focus();
    }, ms));
    return () => ts.forEach(clearTimeout);
  }, []);
  // A click outside the pill and the list closes it; so does Escape wherever the focus is, and leaving the page (a
  // click into a frame, another program). Listened for on the window's capture phase, before any part of the page can
  // stop the event, and through a ref, so a close from a later render is the one called (batch 31 f6).
  const closeNow = useRef(p.close);
  closeNow.current = p.close;
  useEffect(() => {
    const win = p.anchor?.ownerDocument.defaultView;
    if (!win) return;
    const away = (e: PointerEvent) => {
      const t = e.target as HTMLElement | null;
      if (t && (p.anchor?.contains(t) || t.closest?.(".bar-drop.cell-search"))) return; // the pill toggles on its own click
      closeNow.current(false); // the click put the focus where it wanted
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing) return; // Esc during IME composition cancels the composition, not the list
      e.preventDefault();
      e.stopPropagation();
      closeNow.current(true);
    };
    const left = () => closeNow.current(false);
    win.addEventListener("pointerdown", away, true);
    win.addEventListener("keydown", esc, true);
    win.addEventListener("blur", left);
    return () => (win.removeEventListener("pointerdown", away, true), win.removeEventListener("keydown", esc, true), win.removeEventListener("blur", left));
  }, [p.anchor]);
  const m = useCellSearch({ ...p, active: true, opensHere: true }, q);
  return (
    <Dropdown anchor={p.anchor} label="Open a cell or page" role="group" wide className="cell-search">
      <div className="cell-search-top">
        <input
          ref={input}
          {...m.field}
          data-kept
          className="field-input cell-search-field"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={m.key}
          placeholder={p.kind === "layout" ? "Open a cell's layout: name or initials" : "Open a cell or page: vme 7, top, p2…"}
          aria-label={p.kind === "layout" ? "Open a cell's layout in this window" : "Open a cell or page in this window"}
        />
      </div>
      <CellSearchList m={m} label="Cells and pages" />
    </Dropdown>
  );
}

/**
 * Find a cell… at the top of the Workspace tab (d9, D0471; was "Filter cells…"): the old top-bar dropdown as a field,
 * the same search and list as a window's cell pill. Focusing it shows the list at once (batch 27 e3, Q0003, amending
 * D0471 §2's "nothing shows until you type"; Ben, 2026-12-05: "can you make it so that simply clicking into search bar
 * pops it up?"): the Workspace's cells by last used, then Recent and All (batch 30 e5, D0500), then the actions
 * (Create "…" only once a name is typed). Enter or a click adds the cell to the Workspace and opens nothing (batch 30
 * e6, D0500, amending D0471's "the pick opens in the window in front"): opening is a click on its row. The tree below
 * isn't filtered.
 */
export function FindACell({ actions, onPick }: { actions: WindowBarProps["actions"]; onPick(item: SearchItem): void }) {
  const kb = useKbHere();
  const z = useZhinu();
  const [q, setQ] = useState("");
  const [focused, setFocused] = useState(false);
  const [input, setInput] = useState<HTMLInputElement | null>(null);
  const close = () => (setQ(""), input?.blur());
  const shown = focused;
  const m = useCellSearch({ kind: "schematic", cell: z.src.designId, actions, onPick, close, active: shown, libraries: true }, q);
  return (
    <div className="cell-finder items-finder">
      <input
        ref={setInput}
        type="search"
        className="field-input"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={m.key}
        onFocus={() => setFocused(true)}
        // Later, and only if the focus didn't come straight back (a window finishing its load refocuses it), as the pill's search does.
        onBlur={(e) => {
          const el = e.currentTarget;
          setTimeout(() => el.ownerDocument.activeElement !== el && setFocused(false), 150);
        }}
        placeholder={kb ? `Find a cell in ${kb.name}…` : "Find a cell…"}
        aria-label="Find a cell"
        {...m.field}
      />
      {shown && (
        <Dropdown anchor={input} label="Find a cell" role="group" wide className="cell-search">
          <CellSearchList m={m} label="Find a cell: matches" />
        </Dropdown>
      )}
    </div>
  );
}

/** Find inside this window's cell, as pills (c12, D0458): Enter adds a pill and shows it; pills belong to the cell. */
export function FindField(p: WindowBarProps) {
  const z = useZhinu();
  const { project, netlist } = z;
  const pills = usePills(p.cell);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [focused, setFocused] = useState(false);
  const [open, setOpen] = useState(false); // narrow windows fold the field to an icon (CSS); this unfolds it
  const [form, setForm] = useState<string>();
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const idx = useMemo(() => (project ? findIndexOf(project, netlist, z.sheetName) : undefined), [project, netlist]);
  const hits = useMemo(() => (idx && q.trim() ? hitsIn(idx, q, z.sheetName) : []), [idx, q]);
  useEffect(() => setAt(0), [q]);
  // Ctrl+F (and the strip's Find): the find of the window in front.
  useEffect(() => {
    const on = (e: Event) => {
      // The window in front; with none yet, the first schematic window (else the first): one field, not all of them.
      const wins = openWindows.get();
      const target = threeDFind.front() ?? openWindows.front() ?? (wins.find((w) => w.kind === "schematic") ?? wins[0])?.id;
      if (target !== p.panelId) return;
      e.preventDefault();
      setOpen(true);
      stop();
      // Again until it holds: another window (the library's search, a list) may take the focus back as it re-renders.
      // Not once the person has gone elsewhere (a click outside the field, Tab, Escape): what they typed into the box
      // they clicked went into Find instead (batch 47, knowledge.spec.ts on GitHub).
      const doc = input.current?.ownerDocument ?? document;
      const ts = [0, 60, 200].map((ms) => setTimeout(() => {
        const el = input.current;
        if (el && el.ownerDocument.activeElement !== el) (el.focus(), el.select());
        if (ms === 200) stop();
      }, ms));
      const click = (e: PointerEvent) => e.target !== input.current && stop();
      const key = (e: KeyboardEvent) => (e.key === "Tab" || e.key === "Escape") && stop();
      doc.addEventListener("pointerdown", click, true);
      doc.addEventListener("keydown", key, true);
      undo = () => {
        ts.forEach(clearTimeout);
        doc.removeEventListener("pointerdown", click, true);
        doc.removeEventListener("keydown", key, true);
      };
    };
    let undo: (() => void) | undefined;
    const stop = () => (undo?.(), (undo = undefined));
    window.addEventListener("zhinu-find-bar", on);
    return () => (stop(), window.removeEventListener("zhinu-find-bar", on));
  }, [p.panelId]);
  const anchorOf = (target: string): Anchor | undefined => {
    if (!project) return undefined;
    try {
      return resolveTarget(project, target, (netlist?.nets ?? []).map((n) => n.name)).anchors[0];
    } catch (e) {
      setError((e as Error).message);
      return undefined;
    }
  };
  // Showing a pin can open the layout beside this window; the dock then moves this one in the page, and the field loses
  // the keyboard without anybody having gone elsewhere. For that moment it takes it back; a key or a press ends it.
  const keep = useRef<(() => void) | undefined>(undefined);
  useEffect(() => () => keep.current?.(), []);
  const keepFocus = () => {
    keep.current?.();
    const el = input.current, doc = el?.ownerDocument;
    if (!el || !doc || doc.activeElement !== el) return; // picked with a press in the list: nothing to keep
    let back: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(back);
      clearTimeout(over);
      el.removeEventListener("blur", lost);
      doc.removeEventListener("pointerdown", end, true);
      doc.removeEventListener("keydown", end, true);
      keep.current = undefined;
    };
    const lost = (e: FocusEvent) => {
      if (e.relatedTarget) return end();
      const again = (left: number) => (back = setTimeout(() => {
        if (doc.activeElement && doc.activeElement !== doc.body) return end();
        if (el.isConnected) el.focus();
        if (doc.activeElement !== el && left > 0) again(left - 1);
      }, 40));
      again(8);
    };
    const over = setTimeout(end, 3000);
    el.addEventListener("blur", lost);
    doc.addEventListener("pointerdown", end, true);
    doc.addEventListener("keydown", end, true);
    keep.current = end;
  };
  const add = (h: Hit) => {
    const a = anchorOf(h.target);
    if (!a) return;
    setError(undefined);
    keepFocus();
    findPills.add(p.cell, { target: h.target, kind: h.kind, text: h.label });
    p.onShow?.(a);
    setQ("");
  };
  const showPill = (pill: Pill) => {
    const a = anchorOf(pill.target);
    if (a) p.onShow?.(a);
  };
  const key = (e: ReactKeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") return void (e.preventDefault(), setQ(""), input.current?.blur());
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") return void (e.preventDefault(), input.current?.select());
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (hits.length) setAt((a) => (a + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length);
    } else if (e.key === "Enter" || (e.key === "Tab" && !e.shiftKey && q.trim() && hits.length > 0 && !e.nativeEvent.isComposing)) {
      // Tab takes the row in front as Enter does; with nothing typed or nothing found it goes on to the next field.
      e.preventDefault();
      const now = idx ? hitsIn(idx, q, z.sheetName) : [];
      if (!now.length) return void (q.trim() && setError(`Nothing called "${q.trim()}" in this cell`));
      add(now[Math.min(at, now.length - 1)]!);
    } else if (e.key === "Backspace" && !q && pills.length) findPills.remove(p.cell, pills.at(-1)!.id);
  };
  // Mark ▸ Note… (D0518): the note is typed in its pill's form, opened in the window in front on this cell.
  useEffect(() => findPills.onForm(() => {
    const take = () => {
      const id = findPills.takeForm(p.cell);
      if (id) (setOpen(true), setForm(id));
    };
    if (openWindows.front() === p.panelId) take();
    else setTimeout(take, 0);
  }), [p.cell, p.panelId]);
  const editing = pills.find((x) => x.id === form);
  // The agent's marks on this cell, as pills marked AI (D0491): the overlays themselves, read from the cell.
  const ai = useMemo(() => (project ? agentPills(project) : []), [project]);
  const aiGroups = useMemo(() => [...new Set(ai.flatMap((x) => (x.group ? [x.group] : [])))], [ai]);
  const aiEditing = ai.find((x) => x.id === form);
  const dispatch = (commands: unknown[], why: string) => void z.src.client?.call("dispatch", { commands: commands as never, why }).catch((e: Error) => setError(e.message));
  const removeAi = (x: AgentPill) => (dispatch([{ type: "overlay.remove", args: { uuid: x.id } }], `closed the agent's ${x.marker} ${x.text}`), form === x.id && setForm(undefined));
  const aiColor = (x: AgentPill) => (x.color === "auto" ? (x.marker === "probe" ? (/ · COM$/.test(x.text) ? PROBE_BLACK : "#dc2626") : z.oc.agent) : z.oc[x.color]);
  const aiPill = (x: AgentPill) => (
    <span key={x.id} className={`win-pill ai${form === x.id ? " on" : ""}`} data-marker={x.marker} data-overlay={x.id} {...blackAttr(aiColor(x) === PROBE_BLACK)} style={{ "--pill": aiColor(x) } as CSSProperties}>
      <button type="button" className="win-pill-text" onClick={() => setForm(form === x.id ? undefined : x.id)} title={`${x.text}: the agent's ${x.marker}. Click to change how it shows`} aria-label={`${x.text} (shown by the agent): change how it shows`}>
        <span className="win-pill-ai">AI</span>{x.text}
      </button>
      <button type="button" className="win-pill-x" onClick={() => removeAi(x)} aria-label={`Remove ${x.text}`} title="Remove (from the schematic and the layout)">×</button>
    </span>
  );
  const count = pills.length + ai.length;
  return (
    <div className={`win-find${open ? " open" : ""}`} ref={setBox}>
      <MarksChip cell={p.cell} pills={pills} colors={z.oc} onShow={showPill} />
      <button type="button" className="win-find-icon" aria-label={`Find${count ? ` (${count} shown)` : ""}`} title="Find a part, pin or net in this cell (Ctrl+F)" onClick={() => (setOpen(true), setTimeout(() => input.current?.focus(), 0))}>
        ⌕{count ? <span className="win-find-count">{count}</span> : null}
      </button>
      <div className="win-find-field" role="search" aria-label="Find in this cell">
        {pills.map((pill) => (
          <span key={pill.id} className={`win-pill${form === pill.id ? " on" : ""}`} data-marker={pill.marker} {...(pill.from === "mark" ? { "data-mark": "" } : {})} {...blackAttr(isBlackProbe(pill))} style={{ "--pill": pillCss(pill, z.oc) } as CSSProperties}>
            <button type="button" className="win-pill-text" onClick={() => (setForm(form === pill.id ? undefined : pill.id), showPill(pill))} title={`${pill.text}: ${pill.marker}. Click to change how it shows`} aria-label={`${pill.text}: change how it shows`}>
              {pill.text}
            </button>
            <button type="button" className="win-pill-x" onClick={() => (findPills.remove(p.cell, pill.id), form === pill.id && setForm(undefined))} aria-label={`Remove ${pill.text}`} title="Remove">×</button>
          </span>
        ))}
        {ai.filter((x) => !x.group).map(aiPill)}
        {aiGroups.map((g) => (
          // A step's marks as one group (e9): "Step 2 ×" closes them all.
          <span key={g} className="win-pill ai win-pill-group" data-group={g} style={{ "--pill": z.oc.agent } as CSSProperties}>
            <span className="win-pill-text" title={ai.filter((x) => x.group === g).map((x) => x.text).join("\n")}><span className="win-pill-ai">AI</span>{stepGroupName(g)}</span>
            {ai.filter((x) => x.group === g).map(aiPill)}
            <button type="button" className="win-pill-x" onClick={() => dispatch([{ type: "overlay.clear", args: { group: g } }], `closed ${stepGroupName(g)}'s marks`)} aria-label={`Remove ${stepGroupName(g)}`} title="Remove this step's marks">×</button>
          </span>
        ))}
        <input
          ref={input}
          data-kept
          value={q}
          onChange={(e) => (setQ(e.target.value), setError(undefined))}
          onKeyDown={key}
          onFocus={() => setFocused(true)}
          // Later, and only if it didn't come straight back (a click in the list, a refocus).
          onBlur={() => setTimeout(() => {
            if (input.current && input.current.ownerDocument.activeElement === input.current) return;
            setFocused(false);
            setOpen(false);
          }, 150)}
          placeholder={count ? "" : "Find C1.1, GND, U5…"}
          aria-label="Find a part, pin or net in this cell"
          draggable={false}
        />
      </div>
      {focused && (q.trim() || error) && (
        <Dropdown anchor={box} label="Matches">
          {hits.map((h, i) => (
            <button key={h.target} type="button" role="option" aria-selected={i === at} className={`bar-drop-row find-hit${i === at ? " on" : ""}`} onClick={() => add(h)}>
              <span className={`find-kind find-${h.kind}`}>{h.kind}</span>
              <strong>{h.label}</strong>
              <span className="muted">{h.detail}</span>
            </button>
          ))}
          {!hits.length && <p className="muted bar-drop-none">{error ?? "No part, pin or net matches. For a description, ask the chat."}</p>}
        </Dropdown>
      )}
      {aiEditing && <AgentPillForm pill={aiEditing} colors={z.oc} anchor={box} close={() => setForm(undefined)} change={(args) => dispatch([{ type: "overlay.update", args: { uuid: aiEditing.id, ...args } }], `restyled the agent's ${aiEditing.marker} ${aiEditing.text}`)} remove={() => removeAi(aiEditing)} onAsk={() => askInChat([{ id: `overlay:${aiEditing.id}`, kind: aiEditing.marker === "probe" ? "probe" : "agent highlight", label: aiEditing.text, text: `${aiEditing.text}, shown by the agent as a ${aiEditing.marker}` } as never])} />}
      {editing && <PillForm pill={editing} cell={p.cell} colors={z.oc} anchor={box} close={() => setForm(undefined)} onAsk={() => askInChat([{ id: `find:${p.cell}:${editing.target}`, kind: editing.kind, label: editing.text, text: `${editing.text}, found in the cell ${z.project?.name ?? p.cell} (shown as a ${editing.marker}${editing.label ? ` "${editing.label}"` : ""})` }])} />}
    </div>
  );
}

/** A pill's colour as CSS: its theme colour; a black probe (Mark ▸ Probe (black), D0518) is black. */
export const pillCss = (pill: Pick<Pill, "marker" | "color" | "polarity">, colors: Record<PillColor, string>): string => (isBlackProbe(pill) ? PROBE_BLACK : colors[pill.color]);
/** A black probe's pill or swatch: `data-black`, so it gets a light rim in dark theme (style.css), where black on near-black vanishes. */
const isBlackProbe = (pill: Pick<Pill, "marker" | "polarity">) => pill.marker === "probe" && pill.polarity === "black";
const blackAttr = (black: boolean) => (black ? { "data-black": "" } : {});

/**
 * The person's marks on this cell (batch 35 n3, D0518): "Marks N", a list of them (each shows on click, × removes it)
 * and Clear all. Only the person's own (Find's pills and Mark ▸'s); the agent's marks have their own pills, closed one
 * by one or by step. Shown only when there are any.
 */
function MarksChip({ cell, pills, colors, onShow }: { cell: string; pills: Pill[]; colors: Record<PillColor, string>; onShow(p: Pill): void }) {
  const [open, setOpen] = useState(false);
  const [box, setBox] = useState<HTMLButtonElement | null>(null);
  useEffect(() => {
    if (!open || !box) return;
    const doc = box.ownerDocument;
    const away = (e: PointerEvent) => {
      const t = e.target as Element;
      if (!box.contains(t) && !t.closest?.(".marks-drop")) setOpen(false);
    };
    const esc = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    doc.addEventListener("pointerdown", away, true);
    doc.addEventListener("keydown", esc);
    return () => (doc.removeEventListener("pointerdown", away, true), doc.removeEventListener("keydown", esc));
  }, [open, box]);
  useEffect(() => void (!pills.length && setOpen(false)), [pills.length]);
  if (!pills.length) return null;
  const words = (p: Pill) => (PILL_MARKERS.find((m) => m.id === p.marker)?.label ?? p.marker) + (p.marker === "probe" ? ` (${p.polarity ?? "red"})` : "");
  return (
    <>
      <button ref={setBox} type="button" className={`chip win-marks${open ? " on" : ""}`} aria-expanded={open} aria-haspopup="true" onClick={() => setOpen(!open)} title="Your marks on this cell: yours only, shown while the cell is open, never saved in it">
        Marks {pills.length}
      </button>
      {open && (
        <Dropdown anchor={box} label="Marks" role="group" className="marks-drop">
          {pills.map((p) => (
            <div key={p.id} className="bar-drop-row marks-row" data-pill={p.id}>
              <span className="marks-swatch" {...blackAttr(isBlackProbe(p))} style={{ "--pill": pillCss(p, colors) } as CSSProperties} aria-hidden />
              <button type="button" className="link" onClick={() => onShow(p)} title="Show it">{p.text}</button>
              <span className="muted">{words(p)}{p.label ? ` · ${p.label}` : ""}</span>
              <button type="button" className="mini" onClick={() => findPills.remove(cell, p.id)} aria-label={`Remove ${p.text}`}>Remove</button>
            </div>
          ))}
          <div className="marks-foot">
            <button type="button" className="mini" onClick={() => (findPills.clear(cell), setOpen(false))}>Clear all</button>
          </div>
        </Dropdown>
      )}
    </>
  );
}

/** A pill's form: marker, colour, label, where it shows, Ask about this, Remove (c12). */
function PillForm({ pill, cell, colors, anchor, close, onAsk }: { pill: Pill; cell: string; colors: Record<PillColor, string>; anchor: HTMLElement | null; close(): void; onAsk(): void }) {
  const set = (patch: Partial<Pill>) => findPills.update(cell, pill.id, patch);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const doc = anchor?.ownerDocument;
    if (!doc) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) close();
    };
    doc.addEventListener("pointerdown", away, true);
    return () => doc.removeEventListener("pointerdown", away, true);
  }, [anchor]);
  if (!anchor) return null;
  const r = anchor.getBoundingClientRect();
  return createPortal(
    <div ref={ref} className="pill-form" data-palette={paletteAt(anchor)} role="dialog" aria-label={`How ${pill.text} shows`} style={{ left: Math.max(8, r.right - 300), top: r.bottom + 4 }}>
      <div className="pill-form-row">
        <span className="pill-form-label">Marker</span>
        {PILL_MARKERS.map((m) => (
          <button key={m.id} type="button" className={`chip${pill.marker === m.id ? " on" : ""}`} aria-pressed={pill.marker === m.id} onClick={() => set({ marker: m.id })}>{m.label}</button>
        ))}
      </div>
      {pill.marker === "probe" && (
        <div className="pill-form-row">
          <span className="pill-form-label">Probe</span>
          {(["red", "black"] as const).map((c) => (
            <button key={c} type="button" className={`chip${(pill.polarity ?? "red") === c ? " on" : ""}`} aria-pressed={(pill.polarity ?? "red") === c} onClick={() => set({ polarity: c })}>{c === "red" ? "Red" : "Black"}</button>
          ))}
        </div>
      )}
      <div className="pill-form-row">
        <span className="pill-form-label">Colour</span>
        {PILL_COLORS.map((c) => (
          <button key={c} type="button" style={{ "--pill": colors[c] } as CSSProperties} className={`chip pill-swatch${pill.color === c ? " on" : ""}`} aria-pressed={pill.color === c} aria-label={c} title={c} onClick={() => set({ color: c })} />
        ))}
      </div>
      <label className="pill-form-row">
        <span className="pill-form-label">Label</span>
        <input autoFocus={pill.marker === "note"} value={pill.label ?? ""} onChange={(e) => set(e.target.value ? { label: e.target.value } : { label: undefined } as never)} placeholder={pill.marker === "note" ? "the note" : "optional note"} />
      </label>
      <div className="pill-form-row">
        <span className="pill-form-label">Show on</span>
        <button type="button" className={`chip${pill.schematic ? " on" : ""}`} aria-pressed={pill.schematic} onClick={() => set({ schematic: !pill.schematic })}>Schematic</button>
        <button type="button" className={`chip${pill.layout ? " on" : ""}`} aria-pressed={pill.layout} onClick={() => set({ layout: !pill.layout })}>Layout</button>
      </div>
      <div className="pill-form-row">
        <button type="button" className="mini" onClick={() => (onAsk(), close())}>Ask about this</button>
        <button type="button" className="mini" onClick={() => (findPills.remove(cell, pill.id), close())}>Remove</button>
      </div>
    </div>,
    anchor.ownerDocument.body,
  );
}

/**
 * The agent's pill's form (D0491): the same choices as the person's (marker, colour, label), changing the overlay itself
 * for everyone who sees the cell. A mark made as an arrow, circle or highlight can't become a probe (it has no reading);
 * where it shows isn't asked: the agent's marks show on the schematic and the layout.
 */
function AgentPillForm({ pill, colors, anchor, close, change, remove, onAsk }: { pill: AgentPill; colors: Record<PillColor, string>; anchor: HTMLElement | null; close(): void; change(args: Record<string, unknown>): void; remove(): void; onAsk(): void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [label, setLabel] = useState(pill.label ?? "");
  useEffect(() => {
    const doc = anchor?.ownerDocument;
    if (!doc) return;
    const away = (e: PointerEvent) => {
      const t = e.target as Node;
      if (!ref.current?.contains(t) && !anchor?.contains(t)) close();
    };
    doc.addEventListener("pointerdown", away, true);
    return () => doc.removeEventListener("pointerdown", away, true);
  }, [anchor]);
  if (!anchor) return null;
  const r = anchor.getBoundingClientRect();
  return createPortal(
    <div ref={ref} className="pill-form" data-palette={paletteAt(anchor)} role="dialog" aria-label={`How ${pill.text} shows`} style={{ left: Math.max(8, r.right - 300), top: r.bottom + 4 }}>
      <p className="muted pill-form-note">Shown by the agent. Changes here change its mark on the schematic and the layout.</p>
      <div className="pill-form-row">
        <span className="pill-form-label">Marker</span>
        {PILL_MARKERS.filter((m) => m.id !== "note").map((m) => (
          <button key={m.id} type="button" disabled={m.id === "probe" && !pill.canProbe} className={`chip${pill.marker === m.id ? " on" : ""}`} aria-pressed={pill.marker === m.id} onClick={() => change({ kind: KIND_OF[m.id] })}>{m.label}</button>
        ))}
      </div>
      <div className="pill-form-row">
        <span className="pill-form-label">Colour</span>
        <button type="button" className={`chip${pill.color === "auto" ? " on" : ""}`} aria-pressed={pill.color === "auto"} onClick={() => change({ color: "auto" })}>Auto</button>
        {PILL_COLORS.map((c) => (
          <button key={c} type="button" style={{ "--pill": colors[c] } as CSSProperties} className={`chip pill-swatch${pill.color === c ? " on" : ""}`} aria-pressed={pill.color === c} aria-label={c} title={c} onClick={() => change({ color: c })} />
        ))}
      </div>
      <label className="pill-form-row">
        <span className="pill-form-label">Label</span>
        <input value={label} onChange={(e) => setLabel(e.target.value)} onBlur={() => label !== (pill.label ?? "") && change({ label })} onKeyDown={(e) => e.key === "Enter" && change({ label })} placeholder="its reading or note" />
      </label>
      <div className="pill-form-row">
        <button type="button" className="mini" onClick={() => (onAsk(), close())}>Ask about this</button>
        <button type="button" className="mini" onClick={() => (remove(), close())}>Remove</button>
      </div>
    </div>,
    anchor.ownerDocument.body,
  );
}

