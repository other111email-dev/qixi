/**
 * Batch 36 M (Q0034): minimum widths and folding to a tab, Niulang. Five windows (Files, two 3D windows, Chat,
 * Settings): at 1280 px none is narrower than its minimum and the extra one is folded into its neighbour as a tab that
 * comes to the front on a click; at 1920 px nothing folds. Nothing is stored beyond the viewport, put back after each.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5840 npx playwright test -c niulang/playwright.config.ts --workers=1 b36-m-window-fit.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { expectFit, foldedTab } from "../window-fit.ts";

async function fiveWindows(page: Page, width: number) {
  await page.setViewportSize({ width, height: 820 });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // Files and Chat are open at start; a second 3D window and Settings make five.
  await expect(page.locator(".dv-tab")).toHaveCount(3);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("niulang-new-view", { detail: "ecc83-enclosure" })));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "settings" })));
  await expect(page.locator(".dv-tab")).toHaveCount(5);
}

test.afterEach(async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 820 });
});

test("at 1280 px five windows keep their minimums and the extra folds to a tab that opens on click", async ({ page }) => {
  await fiveWindows(page, 1280);
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expectFit(page);
  const tab = await foldedTab(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/niulang-1280-folded.png" });
  await tab.click();
  await expect(tab).toHaveClass(/dv-active-tab/);
  await expectFit(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/niulang-1280-tab-opened.png" });
});

test("at 1920 px five windows all fit: nothing folds", async ({ page }) => {
  await fiveWindows(page, 1920);
  await page.waitForTimeout(300);
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  for (const g of await page.locator(".dv-groupview").all()) await expect(g.locator(".dv-tab")).toHaveCount(1);
  await expectFit(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/niulang-1920.png" });
});
