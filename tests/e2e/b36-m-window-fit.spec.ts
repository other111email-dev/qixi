/**
 * Batch 36 M (Q0034): minimum widths and folding to a tab, Zhinü. Five windows (Files, Schematic, Chat, Layout,
 * Settings): at 1280 px none is narrower than its minimum and the extra one is folded into its neighbour as a tab
 * that comes to the front on a click; at 1920 px nothing folds. Nothing is stored, so there is nothing to put back
 * beyond the viewport (each test sets its own).
 */
import { expect, type Page, test } from "@playwright/test";
import { addonsOn, offReason } from "./features.ts";
import { expectFit, foldedTab } from "./window-fit.ts";

test.skip(!addonsOn("faults"), offReason("faults"));

async function fiveWindows(page: Page, width: number) {
  await page.setViewportSize({ width, height: 820 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  for (const detail of ["faults", "settings"]) await page.evaluate((d) => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: d })), detail);
  // Five views: the Files window's Workspace / Files are one dock tab (D0462).
  await expect(page.locator(".dv-tab")).toHaveCount(5);
}

test.afterEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
});

test("at 1280 px five windows keep their minimums and the extra folds to a tab that opens on click", async ({ page }) => {
  await fiveWindows(page, 1280);
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expectFit(page);
  const tab = await foldedTab(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/zhinu-1280-folded.png" });
  await tab.click();
  await expect(tab).toHaveClass(/dv-active-tab/);
  await expectFit(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/zhinu-1280-tab-opened.png" });
});

test("at 1920 px five windows all fit: nothing folds", async ({ page }) => {
  await fiveWindows(page, 1920);
  // Give the fit its turn (it runs a moment after a window opens), then: five windows, one tab each.
  await page.waitForTimeout(300);
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  for (const g of await page.locator(".dv-groupview").all()) await expect(g.locator(".dv-tab")).toHaveCount(1);
  await expectFit(page);
  await page.screenshot({ path: "shots/batch-36/M-shots/zhinu-1920.png" });
});
