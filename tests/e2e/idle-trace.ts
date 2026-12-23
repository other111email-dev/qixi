/**
 * A page at rest (batch 41 p1, F19): what it does in a few seconds of nobody touching it, from Chrome's own
 * timeline trace. Counts, not times, so the gate holds on a busy machine: timer callbacks, animation frames,
 * frames drawn, style recalcs. Chromium only (the trace is a DevTools feature).
 */
import type { Browser, Page } from "@playwright/test";

export interface Rest {
  /** setTimeout / setInterval callbacks run. */
  timers: number;
  /** requestAnimationFrame callbacks run. */
  rAF: number;
  /** Frames the compositor drew. */
  frames: number;
  /** Style recalcs. */
  styles: number;
  /** Where the timers' callbacks were (function @ file:line), most first: what to look at when the gate fails. */
  calls: string[];
}

export async function atRest(browser: Browser, page: Page, ms = 5000): Promise<Rest> {
  await browser.startTracing(page, { categories: ["devtools.timeline", "disabled-by-default-devtools.timeline.frame"] });
  await page.waitForTimeout(ms);
  const buf = await browser.stopTracing();
  const ev = (JSON.parse(buf.toString("utf8")) as { traceEvents: { name: string; ph: string; args?: { data?: { functionName?: string; url?: string; lineNumber?: number } } }[] }).traceEvents;
  const n = (name: string) => ev.filter((e) => e.name === name && e.ph !== "E").length;
  const calls = new Map<string, number>();
  for (const e of ev)
    if (e.name === "FunctionCall" && e.args?.data) {
      const d = e.args.data, k = `${d.functionName || "(anonymous)"} @ ${(d.url ?? "").replace(/^.*\//, "").replace(/\?.*$/, "")}:${d.lineNumber ?? ""}`;
      calls.set(k, (calls.get(k) ?? 0) + 1);
    }
  return { timers: n("TimerFire"), rAF: n("FireAnimationFrame"), frames: n("DrawFrame"), styles: n("UpdateLayoutTree"), calls: [...calls].sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${v}× ${k}`) };
}

/**
 * The gate's bounds, for a page with reduced motion (nothing of hers animates): measured on batch 41's merge
 * (p1's report) Zhinü 6–8 timers, 0–1 frames, 1–3 style recalcs in 5 s; Niulang 18–19 timers (its 3D window's
 * 400 ms look for a popped-out window), 0–1 frames. Before p1: 138–151 timers and 110–127 frames, so these
 * bounds catch a frame loop coming back while leaving room for a poll or a one-off redraw.
 */
export const AT_REST = { timers: 40, frames: 10, styles: 15 };
