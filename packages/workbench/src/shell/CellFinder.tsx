/**
 * Find a cell… (batch 26 d9 / d14, Niulang 0221): the old top-bar cell dropdown as a field, shared by both apps. The
 * Workspace has one at its top; a window's cell pill opens one in place. Focusing the field (a click, Tab, the pill)
 * shows the list at once (batch 27 e3, Q0003): with nothing typed the Workspace's cells (in the app's order), then
 * **Recent** and **All** (batch 30 e5, D0500; Ben, 2026-12-08: "the "Recent" and "All" categories are gone"), then the
 * actions without Create "…" (Ben, 2026-12-05: "can you make it so that simply clicking into search bar pops it up?").
 * As you type, the same groups, filtered: **Workspace** matches, **Recent**,
 * then **All** (every cell in the knowledge base, capped by the deep-hierarchy guard: "N more, keep typing"), then
 * **Actions** (the app's: Create "<typed>"…, Add a cell…). Enter or a click opens the highlighted row; ↑ ↓ move; Esc
 * closes. One engine (`cell-search.ts`), one look (`.bar-drop`, @qixi/ui style.css).
 *
 * Ben, 2026-12-04: "i don't find "Filter cells..." that useful, might as well rename it "Find a cell" or "Open a cell"
 * and have it do that original dropdown function". Built by group C (Niulang) first; group F reuses it for Zhinü.
 *
 * The list is portalled to the field's own document body (a pop-out has its own), placed under the field like the
 * design dropdown (`placePop`), so a scrolling bar or a narrow window never clips it.
 */
import { useKbHere } from "../kbs/kbs.ts";
import { type KeyboardEvent, type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { capGroups, emptyGroups, searchCells, type SearchItem } from "./cell-search.ts";
import { placePop } from "./DesignPicker.tsx";
import { paletteAt } from "./window-palette.ts";

/** A row of the list: the engine's item, with short muted words on its right (its folder, "×4 in ecc83-pp"). */
export type FinderItem = SearchItem & { note?: string };

export interface FinderAction {
  id: string;
  label: string;
  title?: string;
  /** Listed under "Examples" (Q0062), after the actions; give them last. */
  example?: boolean;
  /** These are still being read: "Loading…" stands in their place, and nothing says yet that no cell matches. */
  waiting?: boolean;
  run(): void;
}

/** The row that stands for examples still being read. */
export const LOADING_EXAMPLES: FinderAction = { id: "__examples__", label: "Loading…", example: true, waiting: true, run: () => undefined };

export interface CellFinderProps {
  /** Every cell (and page) to search, each in its group: the Workspace's, or All. */
  items: FinderItem[];
  onPick(item: FinderItem): void;
  /** The Actions under the matches, for what's typed (Create "<typed>"…, Add a cell…). */
  actions?(typed: string): FinderAction[];
  placeholder?: string;
  /** What the field is, for screen readers and tests. */
  label: string;
  /** Focus at once (a window's pill opens it; a new, empty window). */
  autoFocus?: boolean;
  /** Called on Esc, after a pick, and when the field loses the focus (a window's pill goes back to its name). */
  /** How it closed (batch 31 f6): Esc, a pick, or the focus leaving it (a click elsewhere). */
  onClose?(how: "escape" | "pick" | "blur"): void;
  /**
   * With nothing typed: the Workspace's cells (in the order given), Recent and All (batch 30 e5, D0500) and the actions,
   * the default everywhere since batch 27 e3 (Q0003, amending D0471 §2's "nothing shows until you type"); "nothing"
   * keeps the old way for a field that wants it.
   */
  whenEmpty?: "nothing" | "workspace";
  /** Rows per group before "N more, keep typing" (the deep-hierarchy guard). */
  perGroup?: number;
  /** The input's class: the Workspace's `field-input`, a window's pill `.win-search`. */
  inputClass?: string;
  /** The wrapper's class. */
  className?: string;
}

type Row = { kind: "item"; item: FinderItem } | { kind: "action"; action: FinderAction };

const GROUP_TITLE: Record<SearchItem["group"], string> = { workspace: "Workspace", recent: "Recent", all: "All" };

export function CellFinder(p: CellFinderProps) {
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  // A row picked with ↑ ↓ since the last keystroke: with nothing typed, Enter opens only that (Q0003).
  const [moved, setMoved] = useState(false);
  const [focused, setFocused] = useState(!!p.autoFocus);
  const input = useRef<HTMLInputElement | null>(null);
  const [inputEl, setInputEl] = useState<HTMLInputElement | null>(null);
  const per = p.perGroup ?? 8;
  const whenEmpty = p.whenEmpty ?? "workspace";
  const typed = q.trim();
  const { rows: hits, more } = useMemo(() => {
    if (typed) return capGroups(searchCells(p.items, typed, 400) as FinderItem[], per);
    if (whenEmpty === "workspace") return emptyGroups(p.items, per);
    return { rows: [] as FinderItem[], more: {} as Record<string, number> };
  }, [p.items, typed, per, whenEmpty]);
  const offered = useMemo(() => (typed || whenEmpty === "workspace" ? (p.actions?.(typed) ?? []) : []), [typed, p.actions, whenEmpty]);
  const actions = offered.filter((a) => !a.waiting), waiting = offered.find((a) => a.waiting);
  const rows: Row[] = [...hits.map((item) => ({ kind: "item" as const, item })), ...actions.map((action) => ({ kind: "action" as const, action }))];
  useEffect(() => (setAt(0), setMoved(false)), [q]);
  const on = typed || moved ? at : -1; // the row shown picked
  useEffect(() => {
    if (!p.autoFocus) return;
    // Again until it holds: a new window's dock focuses itself a moment after the panel mounts.
    const ts = [0, 60, 200, 500].map((ms) => setTimeout(() => {
      const el = input.current;
      if (el && el.ownerDocument.activeElement !== el) el.focus();
    }, ms));
    return () => ts.forEach(clearTimeout);
  }, [p.autoFocus]);

  const kb = useKbHere();
  const close = (how: "escape" | "pick" | "blur") => {
    setQ("");
    p.onClose?.(how);
  };
  const choose = (r: Row | undefined) => {
    if (!r) return;
    if (r.kind === "item") p.onPick(r.item);
    else r.action.run();
    input.current?.blur();
    close("pick");
  };
  const key = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Escape") {
      e.preventDefault();
      input.current?.blur();
      return close("escape");
    }
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (rows.length) {
        // With nothing typed none is picked yet, so the first ↓ picks the first row (↑ the last).
        const fresh = !typed && !moved;
        setAt((a) => (fresh ? (e.key === "ArrowDown" ? 0 : rows.length - 1) : (a + (e.key === "ArrowDown" ? 1 : -1) + rows.length) % rows.length));
        setMoved(true);
      }
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (!typed && !moved) return; // nothing typed, nothing picked: nothing to open
      choose(rows[Math.min(at, rows.length - 1)]);
    }
  };
  const open = focused && (rows.length > 0 || !!typed);
  let group = "";
  return (
    <div className={`cell-finder${p.className ? ` ${p.className}` : ""}`}>
      <input
        ref={(el) => ((input.current = el), setInputEl(el))}
        className={p.inputClass ?? "field-input"}
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={key}
        onFocus={() => setFocused(true)}
        onBlur={() => setTimeout(() => {
          if (input.current && input.current.ownerDocument.activeElement === input.current) return;
          setFocused(false);
          if (p.onClose) close("blur");
        }, 150)}
        placeholder={p.placeholder ?? (kb ? `Find a cell in ${kb.name}…` : "Find a cell…")}
        aria-label={p.label}
        aria-expanded={open}
        aria-autocomplete="list"
        role="combobox"
        draggable={false}
      />
      {open && (
        <FinderList anchor={inputEl} label={`${p.label}: matches`}>
          {/* M1 §2: the Workspace group stays, saying so, when only All has matches. */}
          {typed && hits.length > 0 && !hits.some((h) => h.group === "workspace") && [<div key="g-ws" className="bar-drop-group">Workspace</div>, <p key="ws-none" className="muted bar-drop-none">nothing matches</p>]}
          {hits.map((h, i) => {
            const head = h.group !== group ? ((group = h.group), <div key={`g-${h.group}`} className="bar-drop-group">{GROUP_TITLE[h.group]}</div>) : null;
            const tail = more[h.group] && (hits[i + 1]?.group !== h.group) ? <p key={`m-${h.group}`} className="muted bar-drop-none" data-testid="finder-more">{more[h.group]} more, keep typing</p> : null;
            return [
              head,
              <button key={h.key} type="button" role="option" aria-selected={i === on} className={`bar-drop-row${i === on ? " on" : ""}`} title={h.hint} data-value={h.kind === "cell" ? h.cell : h.key} data-section={h.kind === "page" ? "page" : h.group} onClick={() => choose({ kind: "item", item: h })}>
                <span className="finder-label">{h.label}</span>
                {h.note && <span className="muted finder-note">{h.note}</span>}
              </button>,
              tail,
            ];
          })}
          {!hits.length && typed && !waiting && !actions.some((a) => a.example) && <p className="muted bar-drop-none">No cell matches “{typed}”.</p>}
          {actions.map((a, i) => [
            (i === 0 || !!actions[i - 1]!.example !== !!a.example) && <div key={`g-${a.id}`} className="bar-drop-group">{a.example ? "Examples" : "Actions"}</div>,
            <button key={a.id} type="button" title={a.title} role="option" aria-selected={hits.length + i === on} className={`bar-drop-row${hits.length + i === on ? " on" : ""}`} data-value={a.id} data-section="actions" onClick={() => choose({ kind: "action", action: a })}>{a.label}</button>,
          ])}
          {waiting && [<div key="g-wait" className="bar-drop-group">Examples</div>, <p key="wait" className="muted bar-drop-none" role="status">{waiting.label}</p>]}
        </FinderList>
      )}
    </div>
  );
}

/** The list under the field, on the field's document body, kept in the window. */
function FinderList({ anchor, children, label }: { anchor: HTMLElement | null; children: ReactNode; label: string }) {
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
  const win = doc.defaultView;
  const pos = placePop({ left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom, width: Math.max(300, rect.width) }, { width: win?.innerWidth ?? 1000, height: win?.innerHeight ?? 800 });
  return createPortal(
    <div className="bar-drop" data-palette={paletteAt(anchor)} role="listbox" aria-label={label} style={{ left: pos.left, width: pos.width, maxHeight: pos.maxHeight, ...(pos.top !== undefined ? { top: pos.top } : { bottom: pos.bottom }) }} onPointerDown={(e) => e.preventDefault()}>
      {children}
    </div>,
    doc.body,
  );
}
