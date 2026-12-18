/**
 * Note cards (overlay text) as HTML over the schematic: drag them out of the
 * way, or minimise them to a small marker. A leader line keeps each card
 * connected to what it points at. Positions and minimised state are a
 * per-viewer preference, kept in this browser (not part of the design).
 * A note that is an overlay can be removed (D0170): × on the card, Remove in
 * its right-click menu, or Delete while the card (or its marker) has focus;
 * Ctrl+Z brings it back.
 */
import type { Point } from "@zhinu/core";
import { useEffect, useRef, useState } from "react";
import type { View } from "./draw.ts";

export interface Note {
  id: string;
  /** Anchor in sheet coordinates. */
  at: Point;
  text: string;
  tag?: string;
  color: string;
  /** Start as a small marker (e.g. ERC results), expanded on click. */
  collapsed?: boolean;
  /** Marker icon when minimised (default 💬). */
  icon?: string;
  /** A word or two instead of an icon when minimised (e.g. "out of date"). */
  pill?: string;
  /** The person may remove it (an overlay, live, with the right to annotate): × and Delete (D0170). */
  removable?: boolean;
  /** Fixes offered on the card, e.g. "Add a wire" on an ERC finding (D0359). */
  actions?: { label: string; title?: string; run(): void }[];
}

interface Layout {
  offsets: Record<string, { dx: number; dy: number }>;
  minimised: string[];
  /** Notes that start collapsed but were opened. */
  expanded?: string[];
}

const load = (key: string): Layout => {
  try {
    return { offsets: {}, minimised: [], ...JSON.parse(localStorage.getItem(key) ?? "{}") };
  } catch {
    return { offsets: {}, minimised: [] };
  }
};
const save = (key: string, l: Layout) => {
  try {
    localStorage.setItem(key, JSON.stringify(l));
  } catch {
    /* storage blocked: layout lasts for this visit */
  }
};

interface Props {
  notes: Note[];
  view: View;
  /** Storage key, e.g. per design. */
  storageKey: string;
  /** Minimise or expand every note (changes on each request). */
  bulk?: { minimise: boolean; key: number };
  /** Right-click on a note or its marker (D0165: Ask about this), at the pointer. */
  onContextMenu?(id: string, at: { x: number; y: number }): void;
  /** Remove a note (× or Delete on a removable one, D0170). */
  onRemove?(id: string): void;
}

export function Notes({ notes, view, storageKey, bulk, onContextMenu, onRemove }: Props) {
  const [layout, setLayout] = useState<Layout>(() => load(storageKey));
  useEffect(() => setLayout(load(storageKey)), [storageKey]);
  const update = (f: (l: Layout) => Layout) =>
    setLayout((l) => {
      const n = f(l);
      save(storageKey, n);
      return n;
    });
  useEffect(() => {
    if (bulk) update((l) => ({ ...l, minimised: bulk.minimise ? notes.map((n) => n.id) : [], expanded: bulk.minimise ? [] : notes.filter((n) => n.collapsed).map((n) => n.id) }));
  }, [bulk?.key]);

  const isMin = (n: Note) => (n.collapsed ? !(layout.expanded ?? []).includes(n.id) : layout.minimised.includes(n.id));
  const drag = useRef<{ id: string; x: number; y: number; dx: number; dy: number } | null>(null);
  const S = (p: Point) => ({ x: p.x * view.scale + view.ox, y: p.y * view.scale + view.oy });

  return (
    <div className="notes">
      <svg className="notes-lines" aria-hidden>
        {notes.map((n) => {
          const a = S(n.at), o = layout.offsets[n.id] ?? { dx: 0, dy: 0 };
          const min = isMin(n);
          return <line key={n.id} x1={a.x} y1={a.y} x2={a.x + 14 + o.dx + (min ? 8 : 10)} y2={a.y - 14 + o.dy} stroke={n.color} strokeWidth={1.5} />;
        })}
      </svg>
      {notes.map((n) => {
        const a = S(n.at), o = layout.offsets[n.id] ?? { dx: 0, dy: 0 };
        const min = isMin(n);
        const style = { left: a.x + 14 + o.dx, top: a.y - 14 + o.dy, borderColor: n.color, ["--note" as string]: n.color };
        const onPointerDown = (e: React.PointerEvent) => {
          if ((e.target as HTMLElement).closest("button")) return;
          (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
          drag.current = { id: n.id, x: e.clientX, y: e.clientY, dx: o.dx, dy: o.dy };
        };
        const onPointerMove = (e: React.PointerEvent) => {
          const d = drag.current;
          if (!d || d.id !== n.id) return;
          const dx = d.dx + e.clientX - d.x, dy = d.dy + e.clientY - d.y;
          setLayout((l) => ({ ...l, offsets: { ...l.offsets, [n.id]: { dx, dy } } }));
        };
        const onPointerUp = () => {
          if (drag.current?.id === n.id) {
            drag.current = null;
            update((l) => l); // persist the final position
          }
        };
        const menu = onContextMenu && ((e: React.MouseEvent) => {
          e.preventDefault();
          onContextMenu(n.id, { x: e.clientX, y: e.clientY });
        });
        const remove = n.removable && onRemove ? () => onRemove(n.id) : undefined;
        // Delete (or Backspace) on a card that has focus removes it; the schematic's own Delete doesn't run.
        const onKeyDown = remove && ((e: React.KeyboardEvent) => {
          if (e.key !== "Delete" && e.key !== "Backspace") return;
          e.preventDefault();
          e.stopPropagation();
          remove();
        });
        const toggle = () =>
          n.collapsed
            ? update((l) => ({ ...l, expanded: min ? [...(l.expanded ?? []), n.id] : (l.expanded ?? []).filter((x) => x !== n.id) }))
            : update((l) => ({ ...l, minimised: min ? l.minimised.filter((x) => x !== n.id) : [...l.minimised, n.id] }));
        if (min) {
          return (
            <button key={n.id} className={`note-min${n.pill ? " note-pill" : ""}`} style={style} onClick={toggle} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onContextMenu={menu} {...(onKeyDown ? { onKeyDown } : {})} title={`${n.tag ? `${n.tag}: ` : ""}${n.text}`} aria-label="Show note">
              {n.pill ?? n.icon ?? "💬"}
            </button>
          );
        }
        return (
          <div key={n.id} className="note" style={style} onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onContextMenu={menu} {...(onKeyDown ? { onKeyDown, tabIndex: 0 } : {})} aria-label={`Note: ${n.text.slice(0, 60)}`}>
            <div className="note-head">
              {n.tag && <span className="note-tag">{n.tag}</span>}
              <button onClick={toggle} aria-label="Minimise note" title="Minimise">–</button>
              {remove && <button className="mini" onClick={remove} aria-label="Remove note" title="Remove this note (Delete; Ctrl+Z brings it back)">×</button>}
            </div>
            <div className="note-text">{n.text}</div>
            {n.actions?.length ? (
              <div className="note-actions">
                {n.actions.map((a) => (
                  <button key={a.label} type="button" className="mini" title={a.title} onPointerDown={(e) => e.stopPropagation()} onClick={a.run}>{a.label}</button>
                ))}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
