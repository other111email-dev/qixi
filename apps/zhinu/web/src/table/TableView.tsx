/**
 * The one table viewer (D0141): whatever the source (BOM, parts, CSV,
 * distributors, interconnect, FMEA, lab readings, datasheet tables, operating
 * point, an agent's table), the viewer does the same things once: sort (click
 * a column), filter, choose columns and drag their widths (remembered per
 * source), select rows (selected rows select their parts and nets on the
 * schematic and board, and the other way round), copy (Ctrl+C or Copy: tab-
 * separated, pastes into a spreadsheet), export CSV, edit cells (double-click;
 * the source turns the edit into its own command), row actions, and virtual
 * scrolling for big tables. The model is in packages/core/src/table.ts and
 * table-sources.ts; sources are in ./sources/.
 */
import { TABLE_SOURCES as TABLE_KIND, anchorsOfRows, type DataTable, filterRows, formatSi, rowsForSelection, shownColumns, sortRows, type TableAction, type TableColumn, type TableRow, tableCsv, tableTsv, visibleWindow } from "@zhinu/core";
import { Fragment, type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { schematicSelection } from "../board-link.ts";
import { useZhinu } from "../context.tsx";
import "../workbench/workbench.css";
import "./table.css";
import { AskMenu, type ChatRef, refLabel } from "../ask-about.tsx";

export const toast = (text: string) => window.dispatchEvent(new CustomEvent("zhinu-toast", { detail: text }));

export type Sort = { key: string; dir: "asc" | "desc" };

export interface TableViewProps {
  table: DataTable;
  /** Remember column choices and widths under this name (per source). */
  prefsKey?: string;
  /** The table's accessible name. */
  label?: string;
  /** Show the table's title as a heading above it. */
  heading?: boolean;
  className?: string;
  /** Inside another panel (the Faults panel, the datasheet beside its PDF): no window of its own. */
  embedded?: boolean;
  /** The person may edit (their role); editable columns then edit on double-click. */
  canEdit?: boolean;
  canEditCell?(row: TableRow, col: TableColumn): boolean;
  onEdit?(row: TableRow, col: TableColumn, value: string): void;
  /** Whether a row's action can run: true, or why not. */
  canAct?(action: TableAction, row: TableRow): true | string;
  onAction?(action: TableAction, row: TableRow): void;
  /** Draw a cell yourself (links, badges); undefined: as text. */
  cell?(row: TableRow, col: TableColumn): ReactNode | undefined;
  /** A row's details, shown under it when opened (▸). */
  detail?(row: TableRow): ReactNode | undefined;
  /** Whether a row has details to open; false: no ▸ on it (default: every row has). */
  hasDetail?(row: TableRow): boolean;
  onOpenDetail?(row: TableRow): void;
  /** Open this row's details from outside (e.g. Ask with no model chosen); a new `key` opens it again. */
  openRow?: { id: string; key: number };
  /** Select this row and scroll to it, from outside (right-click a net › Show in Netlist, n4); a new `key` does it again. */
  focus?: { id: string; key: number };
  /** Selected rows (controlled), and when they change. */
  selected?: string[];
  onSelect?(ids: string[], rows: TableRow[]): void;
  /** Selecting rows selects their design objects (default: on, when rows have any). */
  link?: boolean;
  /** Filtering on the server (big tables): the viewer passes the text and doesn't filter. */
  serverFilter?(text: string): void;
  /** Sorting on the server: return true when the server sorts by this column. */
  serverSort?(sort: Sort | undefined): boolean;
  /** Rows there are in all (when only a page is loaded), and how to load more. */
  total?: number;
  onMore?(): void;
  /** The source's keys (return true when handled). */
  onKeyDown?(e: React.KeyboardEvent, selected: TableRow | undefined): boolean | void;
  /** The source's own controls, after the viewer's. */
  bar?: ReactNode;
  /** Above the viewer's bar (a search box). */
  top?: ReactNode;
  /** Above the table, below the bar (status, messages). */
  above?: ReactNode;
  /** Below the table (a second table, a pin view). */
  below?: ReactNode;
  /** When there are no rows. */
  empty?: ReactNode;
  /** What Export CSV saves as; `onExport` instead does it itself (the server's full CSV). */
  exportName?: string;
  onExport?(): void;
  /** A short read-only reason or edit hint in the bar. */
  note?: ReactNode;
  /** Hide the viewer's filter (the source has its own search). */
  noFilter?: boolean;
}

const ROW_H = 25;
const VIRTUAL_FROM = 300;

interface Prefs {
  hidden?: string[];
  shown?: string[];
  widths?: Record<string, number>;
}
const prefsOf = (key?: string): Prefs => {
  if (!key) return {};
  try {
    return JSON.parse(localStorage.getItem(`zhinu.table.${key}`) ?? "{}") as Prefs;
  } catch {
    return {};
  }
};
const savePrefs = (key: string | undefined, p: Prefs) => {
  if (!key) return;
  try {
    localStorage.setItem(`zhinu.table.${key}`, JSON.stringify(p));
  } catch {
    /* private window: not remembered */
  }
};

/** Save text as a file (CSV by default). */
export function download(name: string, text: string, type = "text/csv") {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([text], { type }));
  a.download = name;
  a.click();
  URL.revokeObjectURL(a.href);
}

export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    // No clipboard API (plain http) or refused: the old way.
    const t = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(t);
    t.select();
    const done = document.execCommand("copy");
    t.remove();
    return done;
  }
}

export function TableView(p: TableViewProps) {
  const z = useZhinu();
  const client = z.src.client;
  const { table } = p;
  const [prefs, setPrefs] = useState<Prefs>(() => prefsOf(p.prefsKey));
  useEffect(() => setPrefs(prefsOf(p.prefsKey)), [p.prefsKey]);
  const setPref = (next: Prefs) => (setPrefs(next), savePrefs(p.prefsKey, next));
  const columns = useMemo(() => shownColumns(table.columns, prefs), [table.columns, prefs]);
  const [filter, setFilter] = useState("");
  const [sort, setSortState] = useState<Sort>();
  const [serverSorted, setServerSorted] = useState(false);
  const [mine, setMine] = useState<string[]>([]);
  /** Right-click a row: Ask about this (D0165), the row's cells as the chip's words. */
  const [rowMenu, setRowMenu] = useState<{ x: number; y: number; ref: ChatRef }>();
  const rowRef = (r: TableRow): ChatRef => {
    const kind = table.kind === "interconnect" ? "interconnect row" : "table row";
    const cells = table.columns.filter((c) => r.cells[c.key]).map((c) => `${c.label}: ${r.cells[c.key]}`);
    const first = columns.map((c) => r.cells[c.key]).filter(Boolean).slice(0, 3).join(" · ") || r.id;
    const anchor = anchorsOfRows([r])[0];
    const by = r.tone === "ai" ? "an AI agent" : r.tone === "human" || r.tone === "verified" ? "a person" : undefined;
    return { id: r.id, kind, label: refLabel(kind, first), text: `${table.title ?? TABLE_KIND[table.kind] ?? table.kind}, row ${r.id}${r.tone ? ` (${r.tone})` : ""}: ${cells.join("; ")}`, ...(anchor ? { anchor } : {}), ...(by ? { by } : {}) };
  };
  const selected = p.selected ?? mine;
  const [editing, setEditing] = useState<{ row: string; col: string; value: string }>();
  const [open, setOpen] = useState<string>();
  useEffect(() => {
    if (p.openRow) setOpen(p.openRow.id);
  }, [p.openRow?.id, p.openRow?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const [chooser, setChooser] = useState(false);
  const [scroll, setScroll] = useState({ top: 0, height: 600 });
  const body = useRef<HTMLDivElement>(null);
  const anchorRow = useRef<string>(undefined);

  const setSort = (s: Sort | undefined) => {
    setSortState(s);
    setServerSorted(!!p.serverSort?.(s));
  };
  useEffect(() => {
    if (!p.serverFilter) return;
    const t = setTimeout(() => p.serverFilter!(filter), 200);
    return () => clearTimeout(t);
  }, [filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const rows = useMemo(() => {
    const shown = p.serverFilter ? table.rows : filterRows(table.rows, filter);
    const col = sort && !serverSorted ? table.columns.find((c) => c.key === sort.key) : undefined;
    return col ? sortRows(shown, col, sort!.dir) : shown;
  }, [table, filter, sort, serverSorted, p.serverFilter]);
  const byId = useMemo(() => new Map(table.rows.map((r) => [r.id, r])), [table.rows]);
  const linkable = p.link ?? table.rows.some((r) => r.anchors?.length || r.parts?.length);

  /**
   * A pick of ours on its way to the session (its selection.set not answered yet), else 0. The session answers in
   * order on the same connection as its events, so a selection heard before that answer is older than the pick and
   * mustn't take it back (batch 41 fx2: R2 picked on a card, the Parts table opened, R3 clicked there before the
   * page's own R2 echo reached it; the card went back to R2, part-views.spec.ts).
   */
  const picking = useRef(0);
  const select = (ids: string[]) => {
    const list = ids.map((id) => byId.get(id)).filter((r): r is TableRow => !!r);
    if (!p.selected) setMine(ids);
    p.onSelect?.(ids, list);
    if (linkable && client && z.project) {
      const n = ++picking.current;
      void schematicSelection(client, z.project, anchorsOfRows(list))
        .catch(() => undefined)
        .finally(() => {
          if (picking.current === n) picking.current = 0;
        });
    }
  };
  // Selected on the schematic or board: those rows are selected here too (unless they already include ours, e.g. our own echo).
  const live = useRef({ selected, byId, onSelect: p.onSelect, controlled: !!p.selected });
  live.current = { selected, byId, onSelect: p.onSelect, controlled: !!p.selected };
  useEffect(() => {
    if (!client || !linkable) return;
    return client.on("selection", (sel) => {
      if (picking.current) return;
      const l = live.current;
      const ids = rowsForSelection(table.rows, sel?.anchors ?? []);
      if (!ids.length || (l.selected.length && l.selected.every((id) => ids.includes(id)))) return;
      if (!l.controlled) setMine(ids);
      l.onSelect?.(ids, ids.map((id) => l.byId.get(id)).filter((r): r is TableRow => !!r));
      body.current?.querySelector(`tr[data-row="${CSS.escape(ids[0]!)}"]`)?.scrollIntoView({ block: "nearest" });
    });
  }, [client, linkable, table.rows]);

  const clickRow = (e: React.MouseEvent, r: TableRow) => {
    if ((e.target as HTMLElement).closest("button, input, a, select")) return;
    if (e.shiftKey && anchorRow.current) {
      const a = rows.findIndex((x) => x.id === anchorRow.current), b = rows.findIndex((x) => x.id === r.id);
      if (a >= 0 && b >= 0) return select(rows.slice(Math.min(a, b), Math.max(a, b) + 1).map((x) => x.id));
    }
    anchorRow.current = r.id;
    if (e.ctrlKey || e.metaKey) return select(selected.includes(r.id) ? selected.filter((x) => x !== r.id) : [...selected, r.id]);
    select([r.id]);
  };

  const copy = async () => {
    const list = selected.length ? rows.filter((r) => selected.includes(r.id)) : rows;
    const ok = await copyText(tableTsv(columns, list, list.length > 1));
    toast(ok ? `Copied ${list.length} row${list.length === 1 ? "" : "s"} (pastes into a spreadsheet)` : "Couldn't copy: the browser refused");
  };
  const exportCsv = () => (p.onExport ? p.onExport() : download(`${(p.exportName ?? table.title ?? table.kind).replace(/[\\/:*?"<>|]+/g, "-")}.csv`, tableCsv(columns, rows)));

  const onKey = (e: React.KeyboardEvent) => {
    if ((e.target as HTMLElement).closest("input, select, textarea")) return;
    const i = rows.findIndex((r) => r.id === selected[selected.length - 1]);
    if (p.onKeyDown?.(e, rows[i])) return (e.preventDefault(), e.stopPropagation());
    const go = (j: number) => rows[j] && select([rows[j]!.id]);
    if ((e.ctrlKey || e.metaKey) && e.key === "c" && !window.getSelection()?.toString()) void copy();
    else if (e.ctrlKey || e.metaKey || e.altKey) return;
    else if (e.key === "j" || e.key === "ArrowDown") go(Math.min(i + 1, rows.length - 1));
    else if (e.key === "k" || e.key === "ArrowUp") go(Math.max(i - 1, 0));
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  const commit = () => {
    if (!editing) return;
    const r = byId.get(editing.row), c = table.columns.find((x) => x.key === editing.col);
    setEditing(undefined);
    if (r && c && (r.cells[c.key] ?? "") !== editing.value) p.onEdit?.(r, c, editing.value);
  };
  const editableCell = (r: TableRow, c: TableColumn) => !!p.canEdit && c.editable && !!p.onEdit && (p.canEditCell?.(r, c) ?? true);

  // Column widths: drag the right edge of a header.
  const drag = (e: React.PointerEvent, c: TableColumn) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.target as HTMLElement).closest("th")!;
    const x0 = e.clientX, w0 = th.getBoundingClientRect().width;
    let w = w0;
    const move = (m: PointerEvent) => {
      w = Math.max(40, Math.round(w0 + m.clientX - x0));
      th.style.width = th.style.minWidth = th.style.maxWidth = `${w}px`;
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setPref({ ...prefs, widths: { ...prefs.widths, [c.key]: w } });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const widthOf = (c: TableColumn) => prefs.widths?.[c.key] ?? c.width;
  const toggleColumn = (c: TableColumn) => {
    const on = columns.includes(c);
    if (on && columns.length === 1) return;
    const hidden = new Set(prefs.hidden), shown = new Set(prefs.shown);
    if (c.hidden) on ? shown.delete(c.key) : shown.add(c.key);
    else on ? hidden.add(c.key) : hidden.delete(c.key);
    setPref({ ...prefs, hidden: [...hidden], shown: [...shown] });
  };

  // Virtual scrolling: only the rows in view (and a few around), when there are many and none is opened.
  const virtual = rows.length > VIRTUAL_FROM && !open;
  // Asked from outside (Show in Netlist): select the row and bring it into view (by its offset when rows are virtual).
  // Once per ask (fix C): `byId` is new on every refresh of the rows, which used to select and scroll back to the asked
  // row after each edit, undoing the person's own pick. It stays a dependency so an ask waits until its row is there.
  const focusDone = useRef<number>(undefined);
  useEffect(() => {
    const id = p.focus?.id;
    const row = id !== undefined ? byId.get(id) : undefined;
    if (!row || focusDone.current === p.focus!.key) return;
    focusDone.current = p.focus!.key;
    if (!p.selected) setMine([row.id]);
    p.onSelect?.([row.id], [row]);
    const i = rows.findIndex((r) => r.id === row.id);
    requestAnimationFrame(() => {
      const tr = body.current?.querySelector(`tr[data-row="${CSS.escape(row.id)}"]`);
      if (tr) tr.scrollIntoView({ block: "center" });
      else if (body.current && i >= 0) body.current.scrollTop = Math.max(0, i * ROW_H - body.current.clientHeight / 2);
    });
  }, [p.focus?.id, p.focus?.key, byId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = body.current;
    if (!el || !virtual) return;
    setScroll({ top: el.scrollTop, height: el.clientHeight });
    const ro = new ResizeObserver(() => setScroll({ top: el.scrollTop, height: el.clientHeight }));
    ro.observe(el);
    return () => ro.disconnect();
  }, [virtual]);
  const win = virtual ? visibleWindow(rows.length, Math.max(0, scroll.top - 30), scroll.height, ROW_H) : { start: 0, end: rows.length };
  const actions = table.actions ?? [];
  const span = columns.length + (p.detail ? 1 : 0) + (actions.length ? 1 : 0);

  const cellOf = (r: TableRow, c: TableColumn) => {
    const v = r.cells[c.key] ?? "";
    if (editing?.row === r.id && editing.col === c.key)
      return <input autoFocus aria-label={`${c.label} of ${r.id}`} value={editing.value} onChange={(e) => setEditing({ ...editing, value: e.target.value })} onBlur={commit} onKeyDown={(e) => { if (e.key === "Enter") commit(); if (e.key === "Escape") setEditing(undefined); e.stopPropagation(); }} />;
    if (c.bool) return <input type="checkbox" checked={v === "true"} disabled={!editableCell(r, c)} onChange={(e) => p.onEdit?.(r, c, e.target.checked ? "true" : "")} aria-label={`${r.id} ${c.label}`} />;
    const own = p.cell?.(r, c);
    if (own !== undefined) return own;
    if (c.si && v !== "" && Number.isFinite(Number(v))) return formatSi(Number(v), c.unit ?? r.cells["Unit"] ?? "");
    return v;
  };

  const cls = `${p.embedded ? "table-embed" : "wb"} table-panel ${p.className ?? ""}`;
  const inner = (
    <>
      {p.top}
      <div className="wb-bar tv-bar">
        {!p.noFilter && <input data-kept className="tv-filter" value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Filter rows" aria-label="Filter rows" />}
        <span className="muted">{p.total !== undefined && p.total > table.rows.length ? `${rows.length} shown of ${p.total} rows` : `${rows.length} of ${table.rows.length} rows`}{selected.length > 1 ? `, ${selected.length} selected` : ""}</span>
        <span className="tv-chooser">
          <button className="mini" aria-expanded={chooser} onClick={() => setChooser(!chooser)} title="Choose the columns shown (remembered for this kind of table)">Columns</button>
          {chooser && (
            <div className="tv-columns" role="group" aria-label="Columns">
              {table.columns.map((c) => <button key={c.key} className={`chip${columns.includes(c) ? " on" : ""}`} aria-pressed={columns.includes(c)} onClick={() => toggleColumn(c)}>{c.label}</button>)}
              {prefs.widths || prefs.hidden?.length || prefs.shown?.length ? <button className="mini" onClick={() => setPref({})}>Reset</button> : null}
            </div>
          )}
        </span>
        <button className="mini" onClick={() => void copy()} disabled={!rows.length} title="Copy the selected rows (or all shown) as tab-separated text: pastes into a spreadsheet (Ctrl+C)">Copy</button>
        <button className="mini" onClick={exportCsv} disabled={!table.rows.length} title="Save the rows shown as a CSV file (opens in a spreadsheet)">Export CSV</button>
        {p.note && <span className="muted">{p.note}</span>}
        {p.bar}
      </div>
      <div className="wb-body table-scroll" ref={body} onScroll={virtual ? (e) => setScroll({ top: e.currentTarget.scrollTop, height: e.currentTarget.clientHeight }) : undefined}>
        {p.above}
        {p.heading && table.title && <h4 className="ic-group">{table.title}</h4>}
        {!table.rows.length && p.empty ? p.empty : (
          <table className="data-table" aria-label={p.label ?? table.title}>
            <thead>
              <tr>
                {p.detail && <th><span className="th-pad" /></th>}
                {columns.map((c) => {
                  const on = sort?.key === c.key;
                  const w = widthOf(c);
                  return (
                    <th key={c.key} aria-sort={on ? (sort!.dir === "asc" ? "ascending" : "descending") : "none"} style={w ? { width: w, minWidth: w, maxWidth: w } : undefined}>
                      <button onClick={() => setSort(on && sort!.dir === "asc" ? { key: c.key, dir: "desc" } : on ? undefined : { key: c.key, dir: "asc" })} title={c.title ? `${c.title} (click to sort)` : `Sort by ${c.label}`}>
                        {c.label}{c.unit && !c.si ? ` (${c.unit})` : ""} {on ? (sort!.dir === "asc" ? "▲" : "▼") : ""}
                      </button>
                      <span className="tv-resize" aria-hidden="true" onPointerDown={(e) => drag(e, c)} title="Drag to change the width" />
                    </th>
                  );
                })}
                {actions.length > 0 && <th><span className="th-pad" /></th>}
              </tr>
            </thead>
            <tbody>
              {virtual && win.start > 0 && <tr aria-hidden="true" style={{ height: win.start * ROW_H }} />}
              {rows.slice(win.start, win.end).map((r) => {
                const isSel = selected.includes(r.id);
                const detail = open === r.id ? p.detail?.(r) : undefined;
                const acts = actions.filter((a) => !r.actions || r.actions.includes(a.id));
                // One keyed fragment per row: an unkeyed [row, details] pair is matched by position, so when the rows
                // above an open row change (a server page replacing the filtered one) its details re-mounted and lost
                // their state (batch 5: the FMEA row's inline ngspice deck vanished, faults.spec flaky).
                return (
                  <Fragment key={r.id}>
                  <tr data-row={r.id} data-key={r.id} className={`${isSel ? "selected" : ""}${open === r.id ? " open" : ""}${r.tone ? ` tone-${r.tone}` : ""}`} aria-selected={isSel} title={r.title} onClick={(e) => clickRow(e, r)} onContextMenu={(e) => (e.preventDefault(), setRowMenu({ x: e.clientX, y: e.clientY, ref: rowRef(r) }))} style={virtual ? { height: ROW_H } : undefined}>
                    {p.detail && (p.hasDetail && !p.hasDetail(r) ? <td className="tv-open" /> : <td className="tv-open"><button className="mini" onClick={() => { setOpen(open === r.id ? undefined : r.id); if (open !== r.id) p.onOpenDetail?.(r); }} aria-expanded={open === r.id} title="Details">{open === r.id ? "▾" : "▸"}</button></td>)}
                    {columns.map((c) => {
                      const can = editableCell(r, c) && !c.bool;
                      const w = widthOf(c);
                      return (
                        <td key={c.key} className={`${c.numeric ? "num" : ""}${can ? " editable" : ""}`} onDoubleClick={() => can && setEditing({ row: r.id, col: c.key, value: r.cells[c.key] ?? "" })} title={can ? "Double-click to edit" : c.si ? r.cells[c.key] : undefined} style={w ? { maxWidth: w } : undefined}>
                          {cellOf(r, c)}
                        </td>
                      );
                    })}
                    {actions.length > 0 && (
                      <td className="tv-actions">
                        {acts.map((a) => {
                          const ok = p.canAct ? p.canAct(a, r) : true;
                          return <button key={a.id} className={a.primary ? "primary" : "mini"} disabled={ok !== true} title={ok === true ? a.title : ok} aria-label={a.label === "×" ? `Remove ${r.id}` : undefined} onClick={() => p.onAction?.(a, r)}>{a.label}</button>;
                        })}
                      </td>
                    )}
                  </tr>
                  {detail !== undefined && <tr className="tv-detail parts-detail"><td colSpan={span}>{detail}</td></tr>}
                  </Fragment>
                );
              })}
              {virtual && win.end < rows.length && <tr aria-hidden="true" style={{ height: (rows.length - win.end) * ROW_H }} />}
            </tbody>
          </table>
        )}
        {rowMenu && <AskMenu x={rowMenu.x} y={rowMenu.y} title={rowMenu.ref.kind} ask={rowMenu.ref} onClose={() => setRowMenu(undefined)} />}
        {p.total !== undefined && p.onMore && p.total > table.rows.length && <button className="mini tv-more" onClick={p.onMore}>Show more ({p.total - table.rows.length})</button>}
        {p.below}
      </div>
    </>
  );
  return p.embedded ? (
    <section className={cls} data-kind={table.kind} data-rows={table.rows.length} {...(p.onKeyDown ? { "data-own-keys": "" } : {})} tabIndex={0} onKeyDown={onKey} aria-label={p.label ?? table.title}>{inner}</section>
  ) : (
    <div className={cls} data-kind={table.kind} data-rows={table.rows.length} {...(p.onKeyDown ? { "data-own-keys": "" } : {})} tabIndex={0} onKeyDown={onKey}>{inner}</div>
  );
}
