/**
 * Aiming at a schematic that has just changed (batch 46 item 1). A page nobody has panned or zoomed stays fitted
 * (Q0044), so each thing added moves the drawing. The session has an edit before the page has drawn it: a test that
 * asks the session, then works out where a part is on screen, can aim at the old place and click beside it (seen on
 * GitHub's machine: a bus not selected, a double click that opened nothing).
 */
import { expect, type Page } from "@playwright/test";

const canvasOf = (page: Page, canvas = "canvas.viewer") => page.locator(canvas).first();

/** Wait until the drawing and its window stay where they are for a few frames. */
export async function viewStill(page: Page, canvas?: string): Promise<void> {
  await expect.poll(() => canvasOf(page, canvas).evaluate(async (el) => {
    const now = () => { const r = el.getBoundingClientRect(); return JSON.stringify([r.x, r.y, r.width, r.height, (el as HTMLElement).dataset["view"]]); };
    const was = now();
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    return was === now();
  }), { timeout: 15_000 }).toBe(true);
}

/** Do `act`, which changes the sheet on screen, and wait until the page has drawn the change and stands still. */
export async function andDrawn<T>(page: Page, act: () => Promise<T>): Promise<T> {
  const drawnAt = () => canvasOf(page).getAttribute("data-confirmed-at");
  const was = await drawnAt();
  const out = await act();
  await expect.poll(drawnAt, { timeout: 15_000 }).not.toBe(was);
  await viewStill(page);
  return out;
}
