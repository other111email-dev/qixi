/**
 * What can be done with one message (Qixi Q0420): held with a finger, or right-clicked, the message shows it where it was touched (Ben,
 * 2026-12-31: "These more buttons are clutter and confusing. Instead do press and hold on bubble for actions"). No button is seen; Tab still
 * reaches one, for whoever has neither. Held with a finger it is as in Signal (Ben, the same day: "I like signal better"): the page goes dark, the
 * message stays lit, and the menu stands under it. In every chat: a room's, one's own (what one wrote too), and the talk over the drawing on a phone.
 */
import { ROOM_REACTIONS } from "@zhinu/core";
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MoreItem { label: string; line?: string; run(): void }
/** A finger that stays this long holds; one that moves this far scrolls. */
const HOLD_MS = 450, MOVED = 10;
/** These have a menu, or a press, of their own; code is marked as ever, to take one line of it. */
const OWN = "a[href], img, video, button, input, textarea, select, summary, .chat-permission", CODE = "pre, code";
/** What a message stands in. */
const MESSAGE = ".room-msg, .chat-said";
interface At { x: number; y: number; /** Held with a finger: this message stays lit. */ lit?: DOMRect }

/** A person's one reaction to it; picked again it goes. */
export interface React { mine?: string | undefined; pick(emoji: string): void }
/** Stands inside the message (`MESSAGE`) that it is about. */
export function MoreMenu({ items, react }: { items: MoreItem[]; react?: React | undefined }) {
  const mark = useRef<HTMLSpanElement>(null), [at, setAt] = useState<At>(), has = items.length > 0;
  useEffect(() => {
    const m = mark.current?.closest<HTMLElement>(MESSAGE);
    if (!m || !has) return;
    let timer: ReturnType<typeof setTimeout> | undefined, from: { x: number; y: number } | undefined, held = 0;
    const its = (e: Event) => !(e.target as Element).closest?.(OWN) && !!mark.current?.offsetParent && m.dataset["picks"] === undefined;
    const lit = (): At => ({ ...from!, lit: seenPart(m) });
    const drop = () => (clearTimeout(timer), (from = undefined));
    const down = (e: PointerEvent) => {
      drop();
      if (e.pointerType !== "touch" || !e.isPrimary || !its(e)) return;
      from = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => from && ((held = Date.now()), m.ownerDocument.defaultView?.navigator.vibrate?.(10), setAt(lit())), HOLD_MS);
    };
    const move = (e: PointerEvent) => void (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED && drop());
    const menu = (e: MouseEvent) => {
      if (!its(e)) return;
      if (!from && Date.now() - held > 1500 && (e.target as Element).closest?.(CODE)) return; // with the mouse one line of it is marked, as ever
      // Words that are marked with the mouse keep the browser's own menu, to copy them.
      const s = m.ownerDocument.getSelection();
      if (!from && Date.now() - held > 1500 && s && !s.isCollapsed && m.contains(s.anchorNode)) return;
      e.preventDefault();
      const next = from ? lit() : { x: e.clientX, y: e.clientY };
      drop();
      setAt((was) => was ?? next);
    };
    m.addEventListener("pointerdown", down);
    m.addEventListener("pointermove", move);
    m.addEventListener("pointerup", drop);
    m.addEventListener("pointercancel", drop);
    m.addEventListener("contextmenu", menu);
    return () => {
      drop();
      m.removeEventListener("pointerdown", down);
      m.removeEventListener("pointermove", move);
      m.removeEventListener("pointerup", drop);
      m.removeEventListener("pointercancel", drop);
      m.removeEventListener("contextmenu", menu);
    };
  }, [has]);
  if (!has) return null;
  return (
    <span className="room-more" ref={mark}>
      <button type="button" className="mini" aria-haspopup="menu" aria-expanded={!!at} aria-label="Copy, take back or report" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom }); }}>More</button>
      {at && createPortal(<Menu at={at} items={at.lit ? [...items, { label: "Select words", run: () => pickWords(mark.current?.closest<HTMLElement>(MESSAGE)) }] : items} react={react} close={() => setAt(undefined)} />, mark.current!.ownerDocument.body)}
    </span>
  );
}

/** What is seen of a message: a long one goes on above and under the talk's place. */
function seenPart(m: HTMLElement): DOMRect {
  const r = m.getBoundingClientRect(), l = m.closest(".chat-list")?.getBoundingClientRect() ?? r, top = Math.max(r.top, l.top), left = Math.max(r.left, l.left);
  // One without an edge of its own gets some room around its words.
  const pad = parseFloat(getComputedStyle(m).paddingLeft) < 4 ? 6 : 0;
  return new DOMRect(left - pad, top - pad, Math.min(r.right, l.right) - left + 2 * pad, Math.max(0, Math.min(r.bottom, l.bottom) - top) + 2 * pad);
}

/** The message's words can be marked, all of them at first, until nothing in it is marked any more. */
function pickWords(m: HTMLElement | null | undefined) {
  const words = m?.querySelector(".msg") ?? m, doc = m?.ownerDocument, s = doc?.getSelection();
  if (!m || !words || !doc || !s) return;
  m.dataset["picks"] = "";
  s.selectAllChildren(words);
  const over = () => {
    if (!s.isCollapsed && m.contains(s.anchorNode)) return;
    delete m.dataset["picks"];
    doc.removeEventListener("selectionchange", over);
  };
  doc.addEventListener("selectionchange", over);
}

function Menu({ at, items, react, close }: { at: At; items: MoreItem[]; react?: React | undefined; close(): void }) {
  const row = useRef<HTMLDivElement>(null), all = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLDivElement>(null), shut = useRef(close);
  shut.current = close;
  const place = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (!el) return;
    const w = el.ownerDocument.defaultView!, r = el.getBoundingClientRect(), edge = 8;
    const lit = at.lit;
    if (lit) {
      // Under the message, or over it, on the side it stands on; a long one is covered at its end.
      const right = lit.left > w.innerWidth - lit.right, x = right ? lit.right - r.width : lit.left, faces = row.current?.getBoundingClientRect(), high = faces ? faces.height + edge : 0, under = lit.bottom + edge, room = lit.top - edge, below = under + r.height <= w.innerHeight - edge;
      el.style.left = `${Math.max(edge, Math.min(x, w.innerWidth - r.width - edge))}px`;
      // The faces next to the message, on its other side where the menu is under it.
      const top = below ? under : room - high - r.height >= edge ? room - high - r.height : w.innerHeight - edge - r.height;
      el.style.top = `${top}px`;
      if (row.current && faces) {
        row.current.style.left = `${Math.max(edge, Math.min(right ? lit.right - faces.width : lit.left, w.innerWidth - faces.width - edge))}px`;
        row.current.style.top = `${below ? Math.max(edge, room - faces.height) : top + r.height <= lit.top ? room - faces.height : Math.max(edge, top - high)}px`;
      }
    } else {
      el.style.left = `${Math.max(edge, Math.min(at.x, w.innerWidth - r.width - edge))}px`;
      // Under the finger, or over it where there is no room.
      el.style.top = `${at.y + edge + r.height > w.innerHeight - edge ? Math.max(edge, at.y - edge - r.height) : at.y + edge}px`;
    }
    before.current ??= el.ownerDocument.activeElement;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);
  const before = useRef<Element | null>(null);
  useEffect(() => {
    const doc = box.current!.ownerDocument;
    const out = (e: Event) => { if (!all.current?.contains(e.target as Node)) shut.current(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return (e.stopPropagation(), shut.current(), (before.current as HTMLElement | null)?.focus?.({ preventScroll: true }));
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, rows = [...box.current!.querySelectorAll("button")];
      if (!step) return;
      e.preventDefault();
      rows[(rows.indexOf(doc.activeElement as HTMLButtonElement) + step + rows.length) % rows.length]?.focus();
    };
    // Not on `scroll`: the talk scrolls by itself, as an answer is written and as the keyboard goes.
    doc.addEventListener("pointerdown", out, true);
    doc.addEventListener("wheel", out, { capture: true, passive: true });
    doc.addEventListener("keydown", key, true);
    return () => {
      doc.removeEventListener("pointerdown", out, true);
      doc.removeEventListener("wheel", out, true);
      doc.removeEventListener("keydown", key, true);
    };
  }, []);
  const faces = react && ROOM_REACTIONS.map((e) => <button key={e} type="button" role="menuitemradio" aria-checked={react.mine === e} className={react.mine === e ? "on" : undefined} aria-label={`React ${e}`} onClick={() => { close(); react.pick(e); }}>{e}</button>);
  return (
    <div ref={all} onContextMenu={(e) => e.preventDefault()}>
      {at.lit && <div className="message-lit" aria-hidden style={{ left: at.lit.left, top: at.lit.top, width: at.lit.width, height: at.lit.height }} />}
      {faces && at.lit && <div ref={row} className="chat-menu message-menu message-faces" role="menu" aria-label="React">{faces}</div>}
      <div ref={place} className="chat-menu message-menu" role="menu" aria-label="This message">
        {faces && !at.lit && <div className="message-faces" role="group" aria-label="React">{faces}</div>}
        {items.map((x) => <button key={x.label} type="button" role="menuitem" onClick={() => { close(); x.run(); }}><span>{x.label}</span>{x.line && <span className="muted">{x.line}</span>}</button>)}
      </div>
    </div>
  );
}

/** On a phone holding a message no longer marks its words, so the menu copies them. */
export const copyItem = (text: string, failed: (why: string) => void): MoreItem => ({
  label: "Copy text", run: () => void (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error("no clipboard"))).catch(() => failed("This browser doesn't let Qixi copy.")),
});
