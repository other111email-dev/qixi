/**
 * Bringing something that just opened into view inside a scrolling window (batch 11 item 5): the Library
 * view's Add to library form and a picked cell's view render below its columns, which in a small window (the
 * default dock tile beside the schematic, an 800×600 window, phone width) is out of sight, so a click looked
 * like it did nothing.
 *
 * `revealScroll` is the arithmetic (unit-tested in reveal.test.ts): given the scrolling box and the element,
 * both as on-screen rectangles, the scrollTop that shows at least `want` px of the element's top (all of it
 * when it fits), or undefined when enough already shows. Scrolling puts the element's top at the box's top
 * when `want` is the box's height or more, else just far enough that `want` px show.
 */
export interface Box {
  top: number;
  height: number;
}

export function revealScroll(view: Box & { scrollTop: number }, el: Box, want = Infinity, margin = 4): number | undefined {
  const top = el.top - view.top; // the element's top, relative to the box's visible top
  const need = Math.min(want, el.height, view.height - margin);
  if (top >= 0 && view.height - top >= need) return undefined;
  if (top < 0) return Math.max(0, view.scrollTop + top - margin);
  // Below: move up just enough that `need` px of it show (or its top to the box's top, when it needs the whole box).
  const by = Math.min(top - margin, top + need - view.height + margin);
  return Math.max(0, view.scrollTop + by);
}

/** Scroll `el`'s nearest scrolling ancestor (`view`) so `want` px of `el` show; smooth unless reduced motion. */
export function reveal(view: HTMLElement | null, el: HTMLElement | null, want = Infinity) {
  if (!view || !el) return;
  const v = view.getBoundingClientRect();
  const e = el.getBoundingClientRect();
  const to = revealScroll({ top: v.top, height: view.clientHeight, scrollTop: view.scrollTop }, { top: e.top, height: e.height }, want);
  if (to === undefined) return;
  const smooth = !window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
  view.scrollTo({ top: to, behavior: smooth ? "smooth" : "auto" });
}
