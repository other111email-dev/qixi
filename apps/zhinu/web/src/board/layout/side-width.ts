/**
 * The layer list's width on a phone (D0553): a finger that drags the list, or its left edge, sideways sets it; up and down
 * still scrolls. Dragged too narrow to use, the list closes. The width is kept on the device.
 */
import { type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, useCallback, useLayoutEffect, useRef, useState } from "react";

/** The narrowest it stays: two buttons, the colour and about six letters of the name. What it opens at first. */
export const SLIM = 136;
/** Let go narrower than this (the two buttons and no name), the list closes. */
export const CLOSE = 90;
/** From here on a row is as on a computer: the heads, wide buttons, keys. */
export const FULL = 240;
/** The board keeps at least this much beside the list. */
export const BOARD = 56;
const KEY = "zhinu.layer-list-width";

function keptWidth(): number {
  try {
    const w = Number(localStorage.getItem(KEY));
    return Number.isFinite(w) && w >= SLIM ? w : SLIM;
  } catch {
    return SLIM;
  }
}

export function useSideWidth(on: boolean, close: () => void) {
  const aside = useRef<HTMLElement | null>(null);
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [width, setWidth] = useState(keptWidth);
  const [slim, setSlim] = useState(true);
  const ref = useCallback((n: HTMLElement | null) => ((aside.current = n), setEl(n)), []);
  const from = useRef<{ id: number; x: number; y: number; w: number; drags: boolean } | undefined>(undefined);
  const dragged = useRef(false);

  // The form follows the width it really has: a smaller window or a turned phone narrows it too (the style's max-width).
  useLayoutEffect(() => {
    if (!on || !el) return;
    const look = () => setSlim(el.offsetWidth < FULL);
    look();
    const ro = new ResizeObserver(look);
    ro.observe(el);
    return () => ro.disconnect();
  }, [on, el]);

  // While the finger sets the width, its moves are no scroll to the browser either: after a quick one it saw the page still gliding,
  // and the next tap (on Tools, say) only stopped that and pressed nothing. React's own touch listeners can't refuse a move.
  useLayoutEffect(() => {
    if (!on || !el) return;
    const mine = (e: TouchEvent) => void (from.current?.drags && e.cancelable && e.preventDefault());
    el.addEventListener("touchmove", mine, { passive: false });
    return () => el.removeEventListener("touchmove", mine);
  }, [on, el]);

  const end = (e: ReactPointerEvent<HTMLElement>, keep: boolean) => {
    const f = from.current, a = aside.current;
    if (f?.id !== e.pointerId) return;
    from.current = undefined;
    if (!f.drags || !a) return;
    setTimeout(() => (dragged.current = false), 400); // the click of this finger comes at once, or not at all
    const now = a.offsetWidth;
    if (keep && now < CLOSE) return close(); // the kept width stays: it opens as it was before this drag
    const w = keep ? Math.max(SLIM, now) : f.w;
    a.style.width = `${w}px`;
    setWidth(w);
    if (!keep) return;
    try {
      localStorage.setItem(KEY, String(w));
    } catch {
      /* for this page only */
    }
  };
  const handlers = {
    onPointerDown(e: ReactPointerEvent<HTMLElement>) {
      if (!e.isPrimary) return;
      dragged.current = false;
      if (e.pointerType !== "touch" || !aside.current) return;
      from.current = { id: e.pointerId, x: e.clientX, y: e.clientY, w: aside.current.offsetWidth, drags: false };
    },
    onPointerMove(e: ReactPointerEvent<HTMLElement>) {
      const f = from.current, a = aside.current;
      if (f?.id !== e.pointerId || !a) return;
      const dx = e.clientX - f.x;
      if (!f.drags) {
        if (Math.abs(dx) < 8 || Math.abs(dx) <= Math.abs(e.clientY - f.y)) return;
        f.drags = dragged.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
      }
      // Straight to the element: the board and the rows aren't drawn again for each step of the finger.
      a.style.width = `${Math.max(0, f.w - dx)}px`;
    },
    onPointerUp: (e: ReactPointerEvent<HTMLElement>) => end(e, true),
    onPointerCancel: (e: ReactPointerEvent<HTMLElement>) => end(e, false),
    /** A drag never also taps the button it began on. */
    onClickCapture(e: ReactMouseEvent<HTMLElement>) {
      if (!dragged.current) return;
      dragged.current = false;
      e.preventDefault();
      e.stopPropagation();
    },
  };
  return {
    slim: on && slim,
    grip: handlers,
    side: { ...handlers, ref, style: { width, maxWidth: `calc(100% - ${BOARD}px)` } },
  };
}
