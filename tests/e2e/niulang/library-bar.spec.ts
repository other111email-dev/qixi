/**
 * The Library button is back in Niulang's top bar (batch 18 item 1, Niulang D0134): at 1280 px (Zhinü's e2e
 * width, narrower than Niulang's 1360) the bar is one line with Library in it, clicking it opens the library
 * window, and the busy text sits in the spacer, so a recompute neither pushes the buttons nor wraps the bar.
 * Written in the daytime of batch 18, run at the merge.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 library-bar.spec.ts
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 1280, height: 800 } });

test("Niulang: the bar is one line at 1280 px with Library in it; Library opens the window", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const bar = page.locator("header.bar");
  const library = bar.getByRole("button", { name: "Library", exact: true });
  await expect(library).toBeVisible();
  // One line: the bar is as tall as one row of buttons (46 px at batch 17; two lines were 68).
  const h = (await bar.boundingBox())!.height;
  expect(h).toBeLessThan(56);
  // Every button sits on the same row, and none is cut off past the window's edge.
  const boxes = await bar.locator(":scope > button, :scope > select, :scope .picker-pill").evaluateAll((els) => els.map((e) => e.getBoundingClientRect()).map((r) => ({ top: r.top, right: r.right })));
  for (const b of boxes) { expect(Math.abs(b.top - boxes[0]!.top)).toBeLessThan(8); expect(b.right).toBeLessThanOrEqual(1280); }
  // The busy text can't push the bar around: a long one keeps the height and the buttons where they were.
  const before = (await library.boundingBox())!;
  await page.evaluate(() => { const s = document.querySelector('[data-testid="busy"]') as HTMLElement; s.textContent = "Recomputing a very long item name that would once have wrapped the bar onto a second line…"; });
  expect((await bar.boundingBox())!.height).toBe(h);
  expect((await library.boundingBox())!.x).toBe(before.x);
  await library.click();
  await expect(library).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByLabel("Library view")).toBeVisible();
});
