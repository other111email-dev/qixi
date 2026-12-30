/**
 * The page has everything it asked the session for (batch 41 fx6): no side call held (an item opening from the address
 * holds the side panels' reads until its 3D view is drawn, batch 41 v1 calls.ts) and no call unanswered
 * (`__niulangCalls.inFlight()`). A page signal, not a sleep: under heavy load (the final batch 41 run, an OCCT build
 * beside it, load ~8) the server answered the first reads after more than the 5 s an `expect` waits, and the sketch
 * rows, the chat's history and the mic (shown once `voice.status` answers) weren't there yet. After this, a test's own
 * `expect` waits only for the page to draw what it has.
 *
 * Seen empty twice in a row: a panel that reads again once an answer lands (React renders, then asks) starts its next
 * call within one render, so one empty reading between two waves isn't taken for the end.
 */
import { expect, type Page } from "@playwright/test";

export async function pageSettled(page: Page, timeout = 90_000): Promise<void> {
  let quiet = 0;
  await expect.poll(async () => {
    const idle = await page.evaluate(() => {
      const w = (window as unknown as { __niulangCalls?: { holding(): boolean; inFlight(): number } }).__niulangCalls;
      return !!w && !w.holding() && w.inFlight() === 0;
    });
    quiet = idle ? quiet + 1 : 0;
    return quiet >= 2;
  }, { timeout, intervals: [100, 250] }).toBe(true);
}

/** Nothing seen through, whatever is open: a part opens see-through, an assembly solid (Qixi Q0099). */
export async function solid(page: Page): Promise<void> {
  const chip = page.getByRole("button", { name: "See through" });
  if ((await chip.getAttribute("aria-pressed")) === "true") await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "false");
}
