/**
 * Fingers on a plot (Ben, 2026-12-31): one moves it, two zoom it, about where they are and along the way they spread: side by side
 * only x, one above the other only y, else both. A tap does nothing here, so Measure's touches go on as they are.
 */
type Pt = { x: number; y: number };
/** Since the fingers' places changed in number: how much wider the range gets per axis, about `at`, and how far it moved (px). */
export interface TouchMove { f: Pt; at: Pt; by: Pt }

export function touchMove(from: readonly Pt[], to: readonly Pt[]): TouchMove {
  const mid = (p: readonly Pt[]): Pt => ({ x: p.reduce((n, q) => n + q.x, 0) / p.length, y: p.reduce((n, q) => n + q.y, 0) / p.length });
  const at = mid(from), now = mid(to), by = { x: now.x - at.x, y: now.y - at.y };
  if (from.length < 2) return { f: { x: 1, y: 1 }, at, by };
  const spread = (p: readonly Pt[]) => ({ x: Math.abs(p[0]!.x - p[1]!.x), y: Math.abs(p[0]!.y - p[1]!.y) }), a = spread(from), b = spread(to);
  // No more than 20 times in one go, also when the fingers meet.
  const f = (was: number, is: number) => Math.min(20, Math.max(0.05, was / Math.max(is, 1)));
  if (a.x > 2 * a.y) return { f: { x: f(a.x, b.x), y: 1 }, at, by };
  if (a.y > 2 * a.x) return { f: { x: 1, y: f(a.y, b.y) }, at, by };
  const both = f(Math.hypot(a.x, a.y), Math.hypot(b.x, b.y));
  return { f: { x: both, y: both }, at, by };
}

const SLOP = 8;
/** Watches the fingers on `el`. `begin`: another number of them is down, keep the ranges as they are; `move`: since then. Returns how to stop. */
export function touchPlot(el: HTMLElement, on: { begin(): void; move(m: TouchMove): void }): () => void {
  const now = new Map<number, Pt>();
  let from: Pt[] = [], moved = false;
  const begin = () => { from = [...now.values()]; on.begin(); };
  const at = (e: PointerEvent): Pt => { const b = el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
  const down = (e: PointerEvent) => {
    if (e.pointerType !== "touch" || now.size >= 2) return;
    if (!now.size) moved = false;
    now.set(e.pointerId, at(e));
    el.setPointerCapture?.(e.pointerId);
    begin();
  };
  const move = (e: PointerEvent) => {
    if (!now.has(e.pointerId)) return;
    now.set(e.pointerId, at(e));
    const to = [...now.values()];
    if (!moved && !to.some((p, i) => Math.hypot(p.x - from[i]!.x, p.y - from[i]!.y) >= SLOP)) return;
    // From here on, so the plot doesn't jump by the first few px.
    if (!moved) return (moved = true), begin();
    on.move(touchMove(from, to));
  };
  const up = (e: PointerEvent) => void (now.delete(e.pointerId) && now.size && begin());
  el.style.touchAction = "none";
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  return () => {
    el.removeEventListener("pointerdown", down);
    el.removeEventListener("pointermove", move);
    el.removeEventListener("pointerup", up);
    el.removeEventListener("pointercancel", up);
  };
}
