/**
 * The Items tree (Zhinü D0298): a short list of what a typical person opens, in plain words, with
 * badges, folding rows and a breadcrumb back (a die opened from its package). Data only, no fetching:
 * the app gives the rows and what clicking and right-clicking do. Shared so Niulang's Items can use the
 * same look (D0222); Niulang still has its own list for now.
 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface TreeRow {
  /** Stable key among its siblings. */
  key: string;
  label: string;
  icon?: string;
  badge?: string;
  tone?: "warn" | "bad" | "good" | "design";
  note?: string;
  /**
   * What the row is (Zhinü D0452 §3): the kind, where it comes from and the full path, shown on hover anywhere on the
   * row (the browser's own tooltip delay) and given as its accessible description. Without it the tooltip is the row's words.
   */
  hint?: string;
  /** Bold, the cell at the top. */
  top?: boolean;
  /** Muted small header row ("Other designs"). */
  header?: boolean;
  /** A purple link row ("Add a cell…", batch 26 d9 / d14, like Files' "Add a folder…"): a click calls onOpen with its path. */
  link?: boolean;
  /**
   * A link row's choices (batch 34 w1, Q0029: Add a view… lists the views this app can start): a click shows them as a
   * menu under the link instead of calling onOpen.
   */
  choices?: TreeMenuItem[];
  children?: TreeRow[];
  /** Folded at first (rows with children). */
  folded?: boolean;
  /**
   * Has rows under it that aren't read yet (batch 30 e4, D0500: a closed cell's tree in Zhinü's Workspace): shown with
   * ▸, folded; unfolding it calls the tree's `onExpand` and shows "Loading…" until `children` arrive.
   */
  lazy?: boolean;
  /** A × shown on hover that takes the row off the list (Zhinü's Workspace: "Remove from Workspace", batch 26 d4). */
  remove?: { label: string; run(): void };
}

export interface TreeMenuItem {
  label: string;
  run(): void;
  disabled?: boolean;
}

interface Props {
  rows: TreeRow[];
  /** "hub_package › usb_phy": earlier steps are links back. */
  crumbs?: { label: string; go(): void }[];
  onOpen(path: string[]): void;
  menu?(path: string[]): TreeMenuItem[];
  /** The row marked as open (a path of keys). */
  active?: string[];
  /** A `lazy` row was unfolded: read its children (they come back in `rows`). */
  onExpand?(path: string[]): void;
  label?: string;
}

/**
 * The row's hover text: its hint (or its words), and always the whole badge (batch 27 e4: a narrow panel cuts the badge,
 * so the tooltip is where "ERC 43 · DRC n" is read in full).
 */
export function rowTitle(r: Pick<TreeRow, "label" | "badge" | "note" | "hint">): string {
  if (!r.hint) return [r.label, r.badge, r.note].filter(Boolean).join(" · ");
  return r.badge && !r.hint.includes(r.badge) ? `${r.hint} · ${r.badge}` : r.hint;
}

/** Below this width a cut badge shows only its ellipsis, so it drops out (e4). */
const BADGE_MIN = 28;

/**
 * A row's badge (batch 27 e4, Q0003 §2): it gives way before the row's name, cut with an ellipsis ("ERC 43 · D…"), and
 * drops out when only its ellipsis would fit. Ben, 2026-12-05: "have those black texts like "Checks" prioritize showing
 * and cut the badge instead". The shrinking is CSS (style.css `.items-badge`); dropping out needs a measure: shown again
 * whenever the row changes width, measured before paint, hidden if too narrow.
 */
function Badge({ text, tone, name }: { text: string; tone?: TreeRow["tone"]; name: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [cut, setCut] = useState(false);
  const [w, setW] = useState(0);
  useEffect(() => {
    const row = ref.current?.parentElement;
    if (!row || typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(() => setW(row.clientWidth));
    ro.observe(row);
    return () => ro.disconnect();
  }, []);
  useLayoutEffect(() => setCut(false), [w, text, name]); // a new name (a rename) may leave room again
  useLayoutEffect(() => {
    const el = ref.current;
    if (!cut && el && el.scrollWidth > el.clientWidth && el.offsetWidth < BADGE_MIN) setCut(true);
  });
  return <span ref={ref} className={`items-badge${tone ? ` ${tone}` : ""}${cut ? " cut" : ""}`}>{text}</span>;
}

const same = (a: string[] | undefined, b: string[]) => !!a && a.length === b.length && a.every((x, i) => x === b[i]);

export function ItemsTree({ rows, crumbs, onOpen, menu, active, onExpand, label = "Workspace" }: Props) {
  const [folded, setFolded] = useState<Record<string, boolean>>({});
  const [open, setOpen] = useState<{ x: number; y: number; items: TreeMenuItem[] }>();
  useEffect(() => {
    if (!open) return;
    const close = () => setOpen(undefined);
    window.addEventListener("click", close);
    window.addEventListener("keydown", close);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", close);
    };
  }, [open]);

  const render = (r: TreeRow, path: string[], depth: number): React.ReactNode => {
    const id = path.join("/");
    if (r.header) return <div key={id} className="items-hdr" role="presentation">{r.label}</div>;
    if (r.link) return (
      <button key={id} type="button" className="link tree-add-link" style={depth ? { paddingLeft: 6 + depth * 16 + 14 } : undefined} data-testid={`tree-link-${r.key}`} {...(r.hint ? { title: r.hint } : {})}
        {...(r.choices ? { "aria-haspopup": "menu" as const } : {})}
        onClick={(e) => {
          if (!r.choices?.length) return onOpen(path);
          e.stopPropagation();
          const b = e.currentTarget.getBoundingClientRect();
          setOpen({ x: b.left + (depth ? 6 + depth * 16 + 14 : 0), y: b.bottom, items: r.choices });
        }}>{r.label}</button>
    );
    const kids = r.children ?? [];
    const waiting = !!r.lazy && !kids.length;
    const can = kids.length > 0 || waiting;
    const isFolded = can && (folded[id] ?? (r.folded ?? waiting));
    const toggle = () => {
      if (isFolded && r.lazy) onExpand?.(path);
      setFolded((f) => ({ ...f, [id]: !isFolded }));
    };
    return (
      <div key={id} role="none">
        <div
          className={`items-row${r.top ? " top" : ""}${same(active, path) ? " on" : ""}`}
          style={{ paddingLeft: 6 + depth * 16 }}
          role="treeitem"
          aria-level={depth + 1}
          {...(can ? { "aria-expanded": !isFolded } : {})}
          aria-label={[r.label, r.badge, r.note].filter(Boolean).join(", ")}
          title={rowTitle(r)}
          {...(r.hint ? { "aria-description": r.hint } : {})}
          tabIndex={0}
          onClick={() => onOpen(path)}
          onKeyDown={(e) => {
            if (e.key === "Enter") onOpen(path);
            else if ((e.key === "ArrowRight" && isFolded) || (e.key === "ArrowLeft" && can && !isFolded)) toggle();
          }}
          onContextMenu={(e) => {
            const items = menu?.(path) ?? [];
            if (!items.length) return;
            e.preventDefault();
            setOpen({ x: e.clientX, y: e.clientY, items });
          }}
        >
          <button
            type="button"
            className="items-tw"
            tabIndex={-1}
            aria-label={can ? (isFolded ? `Unfold ${r.label}` : `Fold ${r.label}`) : undefined}
            aria-hidden={!can}
            onClick={(e) => {
              e.stopPropagation();
              if (can) toggle();
            }}
          >
            {can ? (isFolded ? "▸" : "▾") : ""}
          </button>
          {r.icon && <span className="items-ic" aria-hidden>{r.icon}</span>}
          <span className="items-name">{r.label}</span>
          {r.badge && <Badge text={r.badge} tone={r.tone} name={r.label} />}
          {r.note && <span className="items-note">{r.note}</span>}
          {r.remove && (
            // Its own keys stay on it: Enter on the × removes the cell, it doesn't also open it (the row's Enter).
            <button type="button" className="mini items-x" aria-label={r.remove.label} title={r.remove.label} onKeyDown={(e) => e.stopPropagation()} onClick={(e) => (e.stopPropagation(), r.remove!.run())}>×</button>
          )}
        </div>
        {!isFolded && kids.map((k) => render(k, [...path, k.key], depth + 1))}
        {!isFolded && waiting && <div className="items-row muted" role="treeitem" aria-level={depth + 2} style={{ paddingLeft: 6 + (depth + 1) * 16 }}><span className="items-tw" aria-hidden /><span className="items-name">Loading…</span></div>}
      </div>
    );
  };

  return (
    <div className="items" role="tree" aria-label={label}>
      {crumbs && crumbs.length > 1 && (
        <nav className="items-crumb" aria-label="Back to">
          {crumbs.map((c, i) => (
            <span key={i}>
              {i > 0 && " › "}
              {i < crumbs.length - 1 ? <a href="#" onClick={(e) => { e.preventDefault(); c.go(); }}>{c.label}</a> : <b>{c.label}</b>}
            </span>
          ))}
        </nav>
      )}
      {rows.map((r) => render(r, [r.key], 0))}
      {open && createPortal(
        <div className="ctx-menu" role="menu" style={{ left: open.x, top: open.y }} onClick={(e) => e.stopPropagation()}>
          {open.items.map((m) => (
            <button key={m.label} type="button" role="menuitem" disabled={m.disabled} onClick={() => { setOpen(undefined); m.run(); }}>{m.label}</button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}
