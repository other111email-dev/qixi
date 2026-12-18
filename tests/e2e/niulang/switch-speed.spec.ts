/**
 * Switching items (batch 19 item 8, Niulang D0142): opening another item inside the app (Back / Forward, as the
 * item picker does) shows it quickly once the server keeps the opened knowledge base. Before the fix each switch
 * cost several full re-indexes of the workspace (Ben: 15–30 s on his). The times are logged for the report; the
 * bound is loose (software WebGL here), the server-side numbers are in docs/research/open-speed-2026-11.md.
 */
import { expect, type Page, test } from "@playwright/test";

const loaded = (page: Page) => page.getByTestId("viewer").getAttribute("data-loaded");
async function switchTo(page: Page, item: string): Promise<number> {
  const before = await loaded(page);
  const t0 = Date.now();
  await page.evaluate((id) => {
    const u = new URL(location.href);
    u.searchParams.set("item", id);
    history.pushState(null, "", u);
    window.dispatchEvent(new PopStateEvent("popstate"));
  }, item);
  await expect.poll(() => loaded(page), { timeout: 30_000 }).not.toBe(before);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0");
  return Date.now() - t0;
}

test("switching enclosure → assembly → enclosure: each shown within 5 s, numbers logged", { tag: "@perf" }, async ({ page }) => {
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const a = await switchTo(page, "ecc83-in-enclosure");
  const b = await switchTo(page, "ecc83-enclosure");
  const c = await switchTo(page, "ecc83-in-enclosure");
  console.log(`switch ms: enclosure → assembly ${a}, → enclosure ${b}, → assembly again ${c}`);
  for (const ms of [a, b, c]) expect(ms).toBeLessThan(5000);
});
