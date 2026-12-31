/**
 * Find a part, pin or net and show it (D0082, D0339): a bar over the top of the window that doesn't
 * block it. The schematic and board still pan, zoom and select while it's open; results update as
 * you type (debounced; core's find index is built once per design change, so a keystroke is well
 * under a millisecond on 1000 parts); Enter / Shift+Enter, ↑ / ↓ step through the matches, each shown
 * on the schematic (its sheet opens) and highlighted on the design's board; Esc closes. Ctrl+F (KiCad's
 * Find key) or the Find buttons open it, and again focus it. Pins in any common form (Y1.1, Y1 pin 1,
 * Y1pin1, Y1-1, Y1 OUT): core's find-query.ts, shared with the agent's highlight / show_probe.
 *
 * Before (2026-11-27, Ben: "when ctrl f it freezes the whole thing"): a modal box with a backdrop over
 * the whole window that took every click and key until closed, and it searched the design from
 * scratch on every keystroke. Plain code, no AI.
 */
import { type Anchor, type Project, resolveTarget, type SessionClient } from "@zhinu/core";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { boardViewer } from "./board/api.ts";
import { ensureDesignBoard } from "./board/design-board.ts";
import { boardKeysFor, markPinPick, schematicSelection } from "./board-link.ts";
import { highlightStrings } from "./board/link-viewer.ts";
import { useZhinu } from "./context.tsx";
import { findIndexOf, hitsIn, type Hit } from "./find.ts";
import { goOnSchematic } from "./show.ts";
import { phoneLayout } from "@qixi/workbench";

/**
 * Ctrl+F, the strip's Find: the find field in the bar of the window in front takes it (D0458, WindowBar.tsx); with no
 * such window (none open, or a window without one) the floating find bar opens as before.
 */
export const openFind = () => {
  const taken = !window.dispatchEvent(new CustomEvent("zhinu-find-bar", { cancelable: true }));
  if (!taken) window.dispatchEvent(new CustomEvent("zhinu-find"));
};

/**
 * Where the bar's top goes: under the app's top bar and under the dock windows' tab rows below it, so it never
 * covers a window's tabs or its Maximise / Close (batch 22 e2e fixes: with the top bar one row since D0437, the
 * old fixed 52 px put it over the tab rows). Only tab rows that start right under the top bar and reach the
 * bar's middle stretch count.
 */
function findBarTop(): number {
  const bar = document.querySelector("header.bar") ?? document.querySelector(".bar");
  let y = bar ? bar.getBoundingClientRect().bottom : 0;
  const half = Math.min(280, window.innerWidth / 2 - 16), mid = window.innerWidth / 2;
  for (const t of document.querySelectorAll(".dv-tabs-and-actions-container")) {
    const r = t.getBoundingClientRect();
    if (!r.height || r.right < mid - half || r.left > mid + half) continue;
    if (r.top >= y - 2 && r.top <= y + 24) y = Math.max(y, r.bottom);
  }
  return Math.round(y + 4);
}

/**
 * The design's board for a find (D0082): highlight that part, or that pad for a pin, and zoom to it. Shared as the
 * selection (as a click on the schematic would be), after the schematic's own selection. The board may still be
 * loading: wait for it a little. Timers go into `timers` so a newer find can cancel them. Also the window bar's find
 * (WindowBar.tsx, D0458).
 */
export function showFindOnBoard(project: Project, anchor: Anchor, designId: string, client: SessionClient | undefined, timers: ReturnType<typeof setTimeout>[]): void {
  const later = (f: () => void, ms: number) => timers.push(setTimeout(f, ms));
  // A phone shows one window: the one they searched in stays (Ben, 2026-12-30: "it first brought me to the empty layout window").
  // A layout that is seen beside it marks the part through the shared selection.
  if (phoneLayout()) {
    if (anchor.type === "pin") markPinPick(anchor.id);
    if (client) void schematicSelection(client, project, [anchor]);
    return;
  }
  const toBoard = () => {
    const b = boardViewer.get();
    if (!b.board || b.designId !== designId) return false;
    const board = b.board;
    // An empty layout has nothing to show: it isn't brought to the front.
    if (!board.footprints.length) return true;
    // Open the board first: its link to the schematic connects with its window.
    boardViewer.reveal();
    later(() => {
      const keys = boardKeysFor(project, [anchor]);
      if (!keys.length) return;
      if (anchor.type === "pin") markPinPick(anchor.id);
      if (client) void schematicSelection(client, project, [anchor]);
      else boardViewer.highlight(highlightStrings(board, keys));
      later(() => boardViewer.reveal(undefined, { frameHighlight: true }), 300);
    }, 500);
    return true;
  };
  if (!toBoard()) {
    // Loaded on demand (D0197): ask for it, then go to it when it's there.
    void ensureDesignBoard(client, designId);
    const off = boardViewer.subscribe(() => toBoard() && (off(), clearTimeout(giveUp)));
    const giveUp = setTimeout(off, 10_000);
    timers.push(giveUp);
  }
}

/** How long typing pauses before the list updates (ms). */
const DEBOUNCE = 90;

export function FindDialog({ onClose }: { onClose(): void }) {
  const z = useZhinu();
  const { project, netlist } = z;
  const [q, setQ] = useState("");
  const [typed, setTyped] = useState("");
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState(true);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const [top, setTop] = useState<number>();
  useLayoutEffect(() => {
    const place = () => setTop(findBarTop());
    place();
    window.addEventListener("resize", place);
    return () => window.removeEventListener("resize", place);
  }, []);
  // Debounced: the list follows typing once it pauses.
  useEffect(() => {
    const t = setTimeout(() => setQ(typed), DEBOUNCE);
    return () => clearTimeout(t);
  }, [typed]);
  const idx = useMemo(() => (project ? findIndexOf(project, netlist, z.sheetName) : undefined), [project, netlist]);
  const hits = useMemo(() => (idx ? hitsIn(idx, q, z.sheetName) : []), [idx, q]);
  useEffect(() => setAt(0), [q]);
  // Braces: newer browsers' scrollIntoView returns a Promise, which React would take for a clean-up.
  useEffect(() => {
    list.current?.querySelector(`[data-i="${at}"]`)?.scrollIntoView({ block: "nearest" });
  }, [at, open]);
  // Ctrl+F (or a Find button) again: back to the box, its text selected.
  useEffect(() => {
    const on = () => (input.current?.focus(), input.current?.select(), setOpen(true), (shown.current = -1));
    window.addEventListener("zhinu-find", on);
    return () => (window.removeEventListener("zhinu-find", on), timers.current.forEach(clearTimeout));
  }, []);

  const show = (h: Hit) => {
    if (!project) return;
    let anchor: Anchor;
    try {
      anchor = resolveTarget(project, h.target, (netlist?.nets ?? []).map((n) => n.name)).anchors[0]!;
    } catch (e) {
      setError((e as Error).message);
      return;
    }
    setError(undefined);
    // A newer step replaces what an older one was still about to do on the board.
    timers.current.forEach(clearTimeout);
    timers.current = [];
    // The schematic in front goes there (its sheet opens) and selects it; the board follows the selection (D0067).
    // Find is the person asking to go there: the one show that moves the view (Q0044).
    goOnSchematic(anchor);
    showFindOnBoard(project, anchor, z.src.designId, z.src.client, timers.current);
  };
  /** The match last shown, -1 when none since the query changed (then Enter shows the picked one, not the next). */
  const shown = useRef(-1);
  /** Step to match i (wrapping) and show it. */
  const step = (i: number, hs = hits) => {
    if (!hs.length) return;
    const n = (i + hs.length) % hs.length;
    setAt(n);
    shown.current = n;
    show(hs[n]!);
  };
  /** Enter before the list caught up with typing: answer from what is typed now. */
  const current = () => (typed === q ? hits : idx ? hitsIn(idx, typed, z.sheetName) : []);

  return (
    <div className="find-bar" role="dialog" aria-modal="false" aria-label="Find" style={top !== undefined ? { top } : undefined}>
      <div className="find-row">
        <input
          ref={input}
          autoFocus
          data-kept
          value={typed}
          onChange={(e) => (setTyped(e.target.value), setOpen(true), setError(undefined), (shown.current = -1))}
          onFocus={() => setOpen(true)}
          onKeyDown={(e) => {
            if (e.key === "Escape") return void (e.preventDefault(), onClose());
            // Ctrl+F in the box: select what's typed (not the browser's own find).
            if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "f") return void (e.preventDefault(), input.current?.select());
            if (e.key === "ArrowDown" || e.key === "ArrowUp") {
              e.preventDefault();
              step(at + (e.key === "ArrowDown" ? 1 : -1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              const hs = current();
              if (typed !== q) setQ(typed);
              if (!hs.length) return void (typed.trim() && setError(`Nothing called "${typed.trim()}"`));
              // First Enter shows the one picked; then Enter / Shift+Enter step on.
              step(typed !== q ? 0 : shown.current === -1 ? at : at + (e.shiftKey ? -1 : 1), hs);
              setOpen(false);
            }
          }}
          placeholder="Y1 pin 1, Y1.OUT, GND, 100n, a footprint…"
          aria-label="Find a part, pin or net"
        />
        <span className="muted find-count" aria-live="polite">{q.trim() ? (hits.length ? `${at + 1} / ${hits.length}${hits.length === 40 ? "+" : ""}` : "0") : ""}</span>
        <button className="mini" disabled={!hits.length} onClick={() => step(at - 1)} title="Previous match (Shift+Enter, ↑)" aria-label="Previous match">↑</button>
        <button className="mini" disabled={!hits.length} onClick={() => step(at + 1)} title="Next match (Enter, ↓)" aria-label="Next match">↓</button>
        <button className="mini" onClick={() => setOpen((o) => !o)} disabled={!q.trim()} title={open ? "Hide the list" : "Show the list"} aria-label={open ? "Hide the list" : "Show the list"}>{open ? "▴" : "▾"}</button>
        <button className="mini" onClick={onClose} title="Close (Esc)" aria-label="Close find">×</button>
      </div>
      {open && q.trim() && (
        <div className="find-list" ref={list} role="listbox" aria-label="Matches">
          {hits.map((h, i) => (
            <button key={h.target} data-i={i} role="option" aria-selected={i === at} className={`find-hit${i === at ? " on" : ""}`} onClick={() => step(i)}>
              <span className={`find-kind find-${h.kind}`}>{h.kind}</span>
              <strong>{h.label}</strong>
              <span className="muted">{h.detail}</span>
            </button>
          ))}
          {!hits.length && <p className="muted find-none">No part, pin or net matches. For a description ("the ECB switch"), ask the chat.</p>}
        </div>
      )}
      {error && <p className="find-error" role="alert">{error}</p>}
    </div>
  );
}
