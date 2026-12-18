/**
 * The proposals card (D0162, D0191, D0310): who proposes what, Before / After held to compare (buttons, or the
 * keys `[` / `]` the view listens to), the ▾ list of what it changes (hover lights an object, click shows it),
 * × to hide it without deciding, and the "N pending" chip that brings it back. One component for the sheet and
 * the board's layout editor (one look for the UI, AGENTS.md); each view says what its lines are and what
 * hovering / clicking one does. Styles: `.proposal-*` in packages/ui/src/style.css.
 */
import { type ReactNode, useState } from "react";
import type { Compare } from "./proposal-view.ts";

export interface ProposalCardLine {
  key: string;
  text: ReactNode;
  /** + / ~ / − in the grouped view. */
  mark?: string;
  title?: string;
}
export interface ProposalCardGroup {
  key: string;
  name: string;
  lines: ProposalCardLine[];
}

export interface ProposalCardProps {
  /** How many things are pending (0: nothing shows). */
  count: number;
  /** "Claude (chat) proposes 3 changes: …". */
  title: ReactNode;
  titleTip?: string;
  /** What Before / After show: "the sheet", "the board". */
  what: string;
  compare: Compare;
  setCompare(c: Compare): void;
  /** The keys, as shown ("[", "]"). */
  beforeKeys: string;
  afterKeys: string;
  /** The muted line after the buttons ("· Ctrl+Enter keep · …"). */
  hint?: ReactNode;
  /** Keep / Drop buttons, when the view has them on the card. */
  onKeep?(): void;
  onDrop?(): void;
  /** The buttons' words when not Keep / Drop (a merge's conflict: "Use After" / "Use Before", Qixi Q0011). */
  keepLabel?: string;
  dropLabel?: string;
  /** One line per change (small proposals) or groups by kind (big ones, D0191). */
  lines?: ProposalCardLine[];
  groups?: ProposalCardGroup[];
  hot?: string;
  setHot(key: string | undefined): void;
  /** Clicking a line or group (the board: show it). */
  onPick?(key: string): void;
  hidden: boolean;
  onHide(): void;
  onShow(): void;
  /** What the list's tooltip says hovering does ("see it on the sheet"). */
  listTip?: string;
}

/** Held, not pressed: pointer down shows it, up (or cancel) goes back to both. */
function HoldChip(p: { on: boolean; title: string; start(): void; stop(): void; children: ReactNode }) {
  return (
    <button className={`chip${p.on ? " on" : ""}`} title={p.title} aria-pressed={p.on}
      onPointerDown={(e) => (e.currentTarget.setPointerCapture(e.pointerId), p.start())} onPointerUp={p.stop} onPointerCancel={p.stop}
      onKeyDown={(e) => (e.key === " " || e.key === "Enter") && (e.preventDefault(), p.start())} onKeyUp={p.stop}>
      {p.children}
    </button>
  );
}

export function ProposalCard(p: ProposalCardProps) {
  const [list, setList] = useState(false);
  const [openGroups, setOpenGroups] = useState<Set<string>>(new Set());
  if (p.count <= 0) return null;
  if (p.hidden)
    return (
      <button className="chip proposal-pending" onClick={p.onShow} title="Show the proposals card">
        {p.count} pending
      </button>
    );
  const line = (l: ProposalCardLine, grouped: boolean) => (
    <li key={l.key} className={`${p.hot === l.key ? "on" : ""}${p.onPick ? " pickable" : ""}` || undefined} title={l.title} data-change={l.key}
      onPointerEnter={() => p.setHot(l.key)} onPointerLeave={() => p.setHot(undefined)} onClick={p.onPick ? () => p.onPick!(l.key) : undefined}>
      {grouped && <span className="muted proposal-mark">{l.mark}</span>}
      {grouped ? " " : ""}
      {l.text}
    </li>
  );
  return (
    <div className="proposal-bar reading-surface" role="status" aria-label="Proposals" onPointerLeave={() => p.setHot(undefined)}>
      <b title={p.titleTip}>{p.title}</b>
      <span className="proposal-compare">
        <HoldChip on={p.compare === "before"} title={`Hold to see ${p.what} before these changes (${p.beforeKeys})`} start={() => p.setCompare("before")} stop={() => p.setCompare(undefined)}>Before</HoldChip>
        <HoldChip on={p.compare === "after"} title={`Hold to see ${p.what} with only the new version (${p.afterKeys})`} start={() => p.setCompare("after")} stop={() => p.setCompare(undefined)}>After</HoldChip>
      </span>
      {(p.onKeep || p.onDrop) && (
        <span className="proposal-compare">
          {p.onKeep && <button className="mini primary" onClick={p.onKeep} aria-label={p.keepLabel ?? "Keep the proposal"}>{p.keepLabel ?? "Keep"}</button>}
          {p.onDrop && <button className="mini" onClick={p.onDrop} aria-label={p.dropLabel ?? "Drop the proposal"}>{p.dropLabel ?? "Drop"}</button>}
        </span>
      )}
      <button className={`chip chip-icon${list ? " on" : ""}`} onClick={() => setList(!list)} aria-expanded={list} title={`List the changes; hover one to ${p.listTip ?? `see it on ${p.what}`}`}>{list ? "▴" : "▾"}</button>
      <button className="mini proposal-close" onClick={() => (p.onHide(), p.setCompare(undefined), p.setHot(undefined))} aria-label="Hide the proposals card" title="Hide this card (the changes stay pending; keys still work)">×</button>
      {p.hint && <span className="muted">{p.hint}</span>}
      {list && p.groups && (
        <ul className="proposal-list proposal-groups">
          {p.groups.map((g) => {
            const open = openGroups.has(g.key);
            const shown = open ? g.lines : g.lines.slice(0, 5);
            return (
              <li key={g.key} className="proposal-group">
                <div className={`proposal-group-head${p.hot === g.key ? " on" : ""}${p.onPick ? " pickable" : ""}`} onPointerEnter={() => p.setHot(g.key)} onPointerLeave={() => p.setHot(undefined)} onClick={p.onPick ? () => p.onPick!(g.key) : undefined}>
                  <b>{g.name}</b> <span className="muted">{g.lines.length}</span>
                </div>
                <ul>{shown.map((l) => line(l, true))}</ul>
                {g.lines.length > 5 && (
                  <button className="mini proposal-more" onClick={() => setOpenGroups((s) => { const n = new Set(s); if (open) n.delete(g.key); else n.add(g.key); return n; })}>
                    {open ? "fewer" : `${g.lines.length - 5} more`}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {list && !p.groups && p.lines && <ul className="proposal-list">{p.lines.map((l) => line(l, false))}</ul>}
    </div>
  );
}
