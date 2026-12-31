/**
 * What can be done with one message (Qixi Q0420): held with a finger, or right-clicked, the message shows it where it was touched (Ben,
 * 2026-12-31: "These more buttons are clutter and confusing. Instead do press and hold on bubble for actions"). No button is seen; Tab still
 * reaches one, for whoever has neither.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

export interface MoreItem { label: string; line?: string; run(): void }
/** A finger that stays this long holds; one that moves this far scrolls. */
const HOLD_MS = 450, MOVED = 10;
/** These have a menu, or a press, of their own; code is marked as ever, to take one line of it. */
const OWN = "a[href], img, video, button, input, textarea, select, summary, pre, code, .chat-permission";

/** Stands inside the message (`.room-msg`) that it is about. */
export function MoreMenu({ items }: { items: MoreItem[] }) {
  const mark = useRef<HTMLSpanElement>(null), [at, setAt] = useState<{ x: number; y: number }>(), has = items.length > 0;
  useEffect(() => {
    const m = mark.current?.closest<HTMLElement>(".room-msg");
    if (!m || !has) return;
    let timer: ReturnType<typeof setTimeout> | undefined, from: { x: number; y: number } | undefined, held = 0;
    const its = (e: Event) => !(e.target as Element).closest?.(OWN) && !!mark.current?.offsetParent;
    const drop = () => (clearTimeout(timer), (from = undefined));
    const down = (e: PointerEvent) => {
      drop();
      if (e.pointerType !== "touch" || !e.isPrimary || !its(e)) return;
      from = { x: e.clientX, y: e.clientY };
      timer = setTimeout(() => from && ((held = Date.now()), setAt(from)), HOLD_MS);
    };
    const move = (e: PointerEvent) => void (from && Math.hypot(e.clientX - from.x, e.clientY - from.y) > MOVED && drop());
    const menu = (e: MouseEvent) => {
      if (!its(e)) return;
      // Words that are marked with the mouse keep the browser's own menu, to copy them.
      const s = m.ownerDocument.getSelection();
      if (!from && Date.now() - held > 1500 && s && !s.isCollapsed && m.contains(s.anchorNode)) return;
      e.preventDefault();
      drop();
      setAt((was) => was ?? { x: e.clientX, y: e.clientY });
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
      <button type="button" className="mini" aria-haspopup="menu" aria-expanded={!!at} aria-label="More about this message" onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setAt({ x: r.left, y: r.bottom }); }}>More</button>
      {at && createPortal(<Menu at={at} items={items} close={() => setAt(undefined)} />, mark.current!.ownerDocument.body)}
    </span>
  );
}

function Menu({ at, items, close }: { at: { x: number; y: number }; items: MoreItem[]; close(): void }) {
  const box = useRef<HTMLDivElement>(null), shut = useRef(close);
  shut.current = close;
  const place = useCallback((el: HTMLDivElement | null) => {
    box.current = el;
    if (!el) return;
    const w = el.ownerDocument.defaultView!, r = el.getBoundingClientRect(), edge = 8;
    el.style.left = `${Math.max(edge, Math.min(at.x, w.innerWidth - r.width - edge))}px`;
    // Under the finger, or over it where there is no room.
    el.style.top = `${at.y + edge + r.height > w.innerHeight - edge ? Math.max(edge, at.y - edge - r.height) : at.y + edge}px`;
    before.current ??= el.ownerDocument.activeElement;
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);
  const before = useRef<Element | null>(null);
  useEffect(() => {
    const doc = box.current!.ownerDocument;
    const out = (e: Event) => { if (!box.current?.contains(e.target as Node)) shut.current(); };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") return (e.stopPropagation(), shut.current(), (before.current as HTMLElement | null)?.focus?.({ preventScroll: true }));
      const step = e.key === "ArrowDown" ? 1 : e.key === "ArrowUp" ? -1 : 0, all = [...box.current!.querySelectorAll("button")];
      if (!step) return;
      e.preventDefault();
      all[(all.indexOf(doc.activeElement as HTMLButtonElement) + step + all.length) % all.length]?.focus();
    };
    // Also when the talk is scrolled away under it.
    doc.addEventListener("pointerdown", out, true);
    doc.addEventListener("wheel", out, { capture: true, passive: true });
    doc.addEventListener("scroll", out, true);
    doc.addEventListener("keydown", key, true);
    return () => {
      doc.removeEventListener("pointerdown", out, true);
      doc.removeEventListener("wheel", out, true);
      doc.removeEventListener("scroll", out, true);
      doc.removeEventListener("keydown", key, true);
    };
  }, []);
  return (
    <div ref={place} className="chat-menu message-menu" role="menu" aria-label="This message" onContextMenu={(e) => e.preventDefault()}>
      {items.map((x) => <button key={x.label} type="button" role="menuitem" onClick={() => { close(); x.run(); }}><span>{x.label}</span>{x.line && <span className="muted">{x.line}</span>}</button>)}
    </div>
  );
}

/** On a phone holding a message no longer marks its words, so the menu copies them. */
export const copyItem = (text: string, failed: (why: string) => void): MoreItem => ({
  label: "Copy text", run: () => void (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error("no clipboard"))).catch(() => failed("This browser doesn't let Qixi copy.")),
});
