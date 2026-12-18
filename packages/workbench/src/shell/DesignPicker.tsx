/**
 * The design dropdown both tools put in the top bar (Zhinü D0294; one layout in both since batch 16 item 12, Zhinü
 * D0361, Niulang D0106). Top to bottom: a filter box (always), then sections: **This project** (the open thing
 * and what belongs with it), **Recent** (the person's last few, "5 min ago"), **All** (everything, grouped; a few
 * rows per group, then "+ N more: type to filter"), then the actions below a line. Typing filters every section
 * (no row limit while filtering); Enter opens the first match. One look (Zhinü D0222): a pill with the open
 * thing's name, the shared menu style (`.ctx-menu`), section headers with a note on the right. Keys: ↑ ↓ Home End
 * to move, Enter to open, Esc to close.
 *
 * Accessible as a button that opens a listbox (`aria-label` names it, e.g. "Design"); each entry is an `option`
 * with `data-value` (the id: the same entry can be in several sections) and `data-section`, so tests and agents
 * driving the page find entries by id.
 *
 * The open list is rendered on the document's body (a portal), `position: fixed`, placed under the pill from its
 * bounding rect (batch 23 item 3): the bar's left side scrolls sideways (`overflow-x: auto`), which clips any
 * absolutely placed child to the bar's height, so a list inside it showed only its filter box. It is re-placed on
 * resize and on any scroll outside the list itself, and kept inside the window (`placePop`).
 */
import { type CSSProperties, type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface PickerItem {
  id: string;
  label: string;
  /** Group header inside a section ("Assemblies", "Parts", …); entries keep the order given. */
  group?: string;
  /** Small muted words on the right ("part", "assembly · Niulang", "5 min ago"). */
  hint?: string;
  disabled?: boolean;
}

export interface PickerSection {
  id: string;
  /** "This project", "Recent", "All". */
  title: string;
  /** Muted words on the header's right ("ECC83 preamp", "42"). */
  note?: string;
  items: PickerItem[];
  /** Rows per group before "+ N more: type to filter" (none: all). Filtering shows every match. */
  limit?: number;
}

export interface DesignPickerProps {
  /** What the dropdown is, for screen readers and tests ("Design", "Item"). */
  label: string;
  /** The open entry's id (shown on the pill); none or unknown: `placeholder`. */
  value?: string;
  placeholder: string;
  /** The sections, top to bottom. */
  sections?: PickerSection[];
  /** One unnamed section (the old, flat list); ignored when `sections` is given. */
  items?: PickerItem[];
  /** After the entries, below a line: "New design…", "Import from another tool…". */
  actions?: PickerItem[];
  onPick(id: string): void;
  onAction?(id: string): void;
  title?: string;
}

/** One line of the open menu. */
export type PickerRow =
  | { kind: "section"; key: string; title: string; note?: string }
  | { kind: "group"; key: string; title: string }
  | { kind: "more"; key: string; n: number }
  | { kind: "line"; key: string }
  | { kind: "option"; key: string; item: PickerItem; section: string; action: boolean };

/** Gap between pill and list, and the margin kept from the window's edges (px). */
const GAP = 4;
const EDGE = 8;

/**
 * Where the open list goes (exported for the unit tests): under the pill, left-aligned with it, at least 280 px
 * wide (or the pill's width), never wider than 90% of the window; moved left if it would run off the right edge;
 * as tall as fits below the pill (at most 70% of the window or 520 px), or above the pill when there's more room there.
 */
export function placePop(pill: { left: number; right: number; top: number; bottom: number; width: number }, win: { width: number; height: number }): { left: number; top?: number; bottom?: number; width: number; maxHeight: number } {
  const width = Math.min(Math.max(pill.width, 280), win.width * 0.9, win.width - 2 * EDGE);
  const left = Math.max(EDGE, Math.min(pill.left, win.width - EDGE - width));
  const cap = Math.min(win.height * 0.7, 520);
  const below = win.height - pill.bottom - GAP - EDGE;
  const above = pill.top - GAP - EDGE;
  if (below >= Math.min(cap, 200) || below >= above) return { left, top: pill.bottom + GAP, width, maxHeight: Math.max(0, Math.min(cap, below)) };
  return { left, bottom: win.height - pill.top + GAP, width, maxHeight: Math.max(0, Math.min(cap, above)) };
}

const matches = (words: string[], i: PickerItem) => words.every((w) => `${i.label} ${i.hint ?? ""} ${i.group ?? ""} ${i.id}`.toLowerCase().includes(w));

/** The menu's lines for filter `q` (exported for the unit tests). */
export function pickerRows(sections: readonly PickerSection[], actions: readonly PickerItem[], q: string): PickerRow[] {
  const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const out: PickerRow[] = [];
  for (const sec of sections) {
    const hits = sec.items.filter((i) => matches(words, i));
    if (!hits.length) continue;
    if (sections.length > 1 || sec.title) out.push({ kind: "section", key: `s:${sec.id}`, title: sec.title, ...(sec.note ? { note: sec.note } : {}) });
    let group: string | undefined;
    let inGroup = 0;
    let hidden = 0;
    const flush = () => { if (hidden) out.push({ kind: "more", key: `m:${sec.id}:${group ?? ""}`, n: hidden }); hidden = 0; };
    for (const i of hits) {
      if (i.group !== group) { flush(); group = i.group; inGroup = 0; if (group) out.push({ kind: "group", key: `g:${sec.id}:${group}`, title: group }); }
      if (!words.length && sec.limit !== undefined && inGroup >= sec.limit) { hidden++; continue; }
      inGroup++;
      out.push({ kind: "option", key: `i:${sec.id}:${i.id}`, item: i, section: sec.id, action: false });
    }
    flush();
  }
  const acts = actions.filter((a) => !words.length || matches(words, a));
  if (acts.length && out.length) out.push({ kind: "line", key: "—" });
  for (const a of acts) out.push({ kind: "option", key: `a:${a.id}`, item: a, section: "actions", action: true });
  return out;
}

export function DesignPicker(p: DesignPickerProps) {
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLUListElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const pill = useRef<HTMLButtonElement>(null);
  const [place, setPlace] = useState<CSSProperties>();
  const sections = useMemo<PickerSection[]>(() => p.sections ?? [{ id: "items", title: "", items: p.items ?? [] }], [p.sections, p.items]);
  const current = useMemo(() => sections.flatMap((s) => s.items).find((i) => i.id === p.value), [sections, p.value]);

  const rows = useMemo(() => pickerRows(sections, p.actions ?? [], q), [sections, p.actions, q]);
  const pickable = rows.filter((r): r is Extract<PickerRow, { kind: "option" }> => r.kind === "option" && !r.item.disabled);

  useEffect(() => {
    if (!open) return;
    setActive(Math.max(0, pickable.findIndex((x) => !x.action && x.item.id === p.value)));
    requestAnimationFrame(() => box.current?.focus());
    const away = (e: MouseEvent) => { const t = e.target as Node; if (!root.current?.contains(t) && !pop.current?.contains(t)) { setOpen(false); setQ(""); } };
    const doc = root.current?.ownerDocument ?? document;
    doc.addEventListener("mousedown", away);
    return () => doc.removeEventListener("mousedown", away);
  }, [open]);
  // Placed from the pill (a pop-out window has its own document and size); again when the window or the bar moves.
  useLayoutEffect(() => {
    if (!open) { setPlace(undefined); return; }
    const win = root.current?.ownerDocument.defaultView ?? window;
    const re = (e?: Event) => {
      if (e?.target instanceof Node && pop.current?.contains(e.target)) return; // scrolling the list itself
      const r = pill.current?.getBoundingClientRect();
      if (r) setPlace({ position: "fixed", ...placePop(r, { width: win.innerWidth, height: win.innerHeight }) });
    };
    re();
    win.addEventListener("resize", re);
    win.addEventListener("scroll", re, true);
    return () => { win.removeEventListener("resize", re); win.removeEventListener("scroll", re, true); };
  }, [open]);
  useEffect(() => setActive(0), [q]);
  useEffect(() => {
    list.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView?.({ block: "nearest" });
  }, [active]);

  const choose = (x: { item: PickerItem; action: boolean }) => {
    if (x.item.disabled) return;
    setOpen(false);
    setQ("");
    if (x.action) p.onAction?.(x.item.id);
    else if (x.item.id !== p.value) p.onPick(x.item.id);
  };
  const keys = (e: KeyboardEvent) => {
    const n = pickable.length;
    if (e.key === "Escape") { e.preventDefault(); setOpen(false); setQ(""); return; }
    if (!n) return;
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => (a + 1) % n); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => (a - 1 + n) % n); }
    else if (e.key === "Enter") { e.preventDefault(); choose(pickable[active]!); }
    else if (e.target !== box.current && (e.key === "Home" || e.key === "End")) { e.preventDefault(); setActive(e.key === "Home" ? 0 : n - 1); }
  };
  const optionId = (r: Extract<PickerRow, { kind: "option" }>) => `picker-${r.section}-${r.item.id}`.replace(/[^\w-]/g, "_");

  return (
    <div className="picker" ref={root}>
      <button
        ref={pill}
        type="button"
        className={`picker-pill${open ? " on" : ""}`}
        aria-label={p.label}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={p.title ?? `${p.label}: ${current?.label ?? p.placeholder}`}
        onClick={() => { setOpen((o) => !o); setQ(""); }}
        // Open, but the filter box not focused yet (it is, a frame later): Esc and the arrows still work from the pill.
        onKeyDown={(e) => { if (open) { if (e.key === "Escape" || e.key === "ArrowDown" || e.key === "ArrowUp") keys(e); return; } if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); setOpen(true); } }}
      >
        <span className="picker-value">{current ? current.label : p.placeholder}</span>
        <span className="muted" aria-hidden="true">▾</span>
      </button>
      {open && createPortal(
        <div ref={pop} className="ctx-menu picker-pop" style={place ?? { visibility: "hidden" }} onKeyDown={keys}>
          <input ref={box} type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Find ${p.label.toLowerCase()}…`} aria-label={`Find ${p.label.toLowerCase()}`} />
          <ul ref={list} role="listbox" aria-label={p.label} tabIndex={-1} aria-activedescendant={pickable[active] ? optionId(pickable[active]!) : undefined}>
            {rows.map((r) => {
              if (r.kind === "section") return <li key={r.key} role="presentation" className="picker-section"><span>{r.title}</span>{r.note && <span className="muted picker-hint">{r.note}</span>}</li>;
              if (r.kind === "group") return <li key={r.key} role="presentation" className="menu-label">{r.title}</li>;
              if (r.kind === "line") return <li key={r.key} role="separator"><hr /></li>;
              if (r.kind === "more") return <li key={r.key} role="presentation" className="menu-label picker-more" onClick={() => box.current?.focus()}>+ {r.n} more: type to filter</li>;
              const i = pickable.indexOf(r);
              const on = !r.action && r.item.id === p.value;
              return (
                <li
                  key={r.key}
                  id={optionId(r)}
                  role="option"
                  data-value={r.item.id}
                  data-section={r.section}
                  data-index={i}
                  aria-selected={on}
                  aria-disabled={r.item.disabled || undefined}
                  className={`picker-option${i === active && i >= 0 ? " active" : ""}${on ? " on" : ""}${r.item.disabled ? " disabled" : ""}`}
                  onMouseEnter={() => i >= 0 && setActive(i)}
                  onClick={() => choose(r)}
                >
                  <span>{r.item.label}</span>
                  {r.item.hint && <span className="muted picker-hint">{r.item.hint}</span>}
                </li>
              );
            })}
            {!rows.some((r) => r.kind === "option") && <li role="presentation" className="menu-label">Nothing matches “{q}”</li>}
          </ul>
        </div>,
        root.current?.ownerDocument.body ?? document.body,
      )}
    </div>
  );
}
