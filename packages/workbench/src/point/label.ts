/** What stands beside a ring (Qixi Q0127), and where: pure, so it is tested without a page. */
export interface Rect { left: number; top: number; width: number; height: number }

/**
 * Beside a button that may give a permission, delete or send something, an agent's words could talk somebody into pressing it. No list
 * of such buttons stays complete, so it is the other way round: an agent's own words stand only beside those of the bar, which open
 * things (`plain`). Everywhere else only this, without the program's name either: programs name themselves.
 */
export const READ_FIRST = "Your agent points here. Read what it says before you press.";
export function ringText(plain: boolean, program: string, text: string | undefined): string {
  if (!plain) return READ_FIRST;
  const who = program.replace(/\s+/g, " ").replace(/,? model not reported\s*$/, "").trim().slice(0, 40) || "Your agent";
  return text ? `${who}: ${text}` : `${who} points here`;
}

const GAP = 10, EDGE = 6;
const over = (a: Rect, b: Rect) => a.left < b.left + b.width && b.left < a.left + a.width && a.top < b.top + b.height && b.top < a.top + a.height;
/** The nearest place for it that is whole on the screen and covers neither the control nor a dialog; undefined: there is none. */
export function placeLabel(at: Rect, size: { width: number; height: number }, screen: { width: number; height: number }, dialogs: readonly Rect[]): { left: number; top: number } | undefined {
  const within = (x: number, max: number) => Math.max(EDGE, Math.min(x, max - EDGE));
  const far = (p: { left: number; top: number }) => Math.hypot(Math.max(0, p.left - at.left - at.width, at.left - p.left - size.width), Math.max(0, p.top - at.top - at.height, at.top - p.top - size.height));
  let best: { left: number; top: number } | undefined;
  for (const r of [at, ...dialogs]) {
    const left = within(at.left, screen.width - size.width), top = within(at.top, screen.height - size.height);
    for (const p of [{ left, top: r.top + r.height + GAP }, { left, top: r.top - GAP - size.height }, { left: r.left + r.width + GAP, top }, { left: r.left - GAP - size.width, top }]) {
      const box = { ...p, ...size };
      const whole = p.left >= EDGE && p.top >= EDGE && p.left + size.width <= screen.width - EDGE && p.top + size.height <= screen.height - EDGE;
      if (whole && ![at, ...dialogs].some((d) => over(box, d)) && (!best || far(p) < far(best))) best = p;
    }
  }
  return best;
}
