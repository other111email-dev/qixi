import { useEffect, type RefObject } from "react";

/** A talk read at its end stays there when its box gets lower (a keyboard comes, the window gets smaller): a browser keeps the top line instead, and hides the newest. `key`: another element, or another window, to watch. */
export function useStaysAtEnd(list: RefObject<HTMLElement | null>, key: unknown): void {
  useEffect(() => {
    const el = list.current, RO = (el?.ownerDocument.defaultView as (Window & typeof globalThis) | null)?.ResizeObserver;
    if (!el || !RO) return;
    const near = () => el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    let end = near();
    const scrolled = () => void (end = near());
    // (Hidden, it has no height: what it was read at stays.)
    const ro = new RO(() => { if (end && el.clientHeight) el.scrollTop = el.scrollHeight; });
    el.addEventListener("scroll", scrolled);
    ro.observe(el);
    return () => (el.removeEventListener("scroll", scrolled), ro.disconnect());
  }, [list, key]);
}
