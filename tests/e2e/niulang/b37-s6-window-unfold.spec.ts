/**
 * Batch 37 s6 (Q0034 amended), Niulang: five windows (Files, two 3D windows, Chat, Settings) at 1280 px, one folds;
 * close one and the folded window comes back where it was. Nothing is stored beyond the viewport, put back after each.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5840 npx playwright test -c niulang/playwright.config.ts --workers=1 b37-s6-window-unfold.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { expectFit, foldedTab } from "../window-fit.ts";

async function fiveWindows(page: Page, width: number) {
  await page.setViewportSize({ width, height: 820 });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect(page.locator(".dv-tab")).toHaveCount(3);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("niulang-new-view", { detail: "ecc83-enclosure" })));
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "settings" })));
  await expect(page.locator(".dv-tab")).toHaveCount(5);
}

/** Each window's tab titles, left to right (top to bottom within a column). */
const windows = (page: Page) =>
  page.locator(".dv-groupview").evaluateAll((els) =>
    els
      .map((e) => ({ r: e.getBoundingClientRect(), tabs: [...e.querySelectorAll(".dv-tab")].map((t) => (t.textContent ?? "").trim()).join("+") }))
      .sort((a, b) => a.r.left - b.r.left || a.r.top - b.r.top)
      .map((x) => x.tabs),
  );

test.afterEach(async ({ page }) => {
  await page.setViewportSize({ width: 1360, height: 820 });
});

test("at 1280 px one of five folds; close one and it comes back where it was", async ({ page }) => {
  await fiveWindows(page, 1920);
  await page.waitForTimeout(300);
  const wide = await windows(page);
  expect(wide).toHaveLength(5);
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expectFit(page);
  const title = ((await (await foldedTab(page)).textContent()) ?? "").trim();
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(1);
  await page.screenshot({ path: "shots/batch-37/s6-shots/niulang-1280-folded.png" });
  const closing = /Settings/.test(title) ? /Chat|chat/ : /Settings/;
  await page.locator(".dv-groupview").filter({ has: page.locator(".dv-tab", { hasText: closing }) }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".dv-tab")).toHaveCount(4);
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
  const gone = wide.find((t) => closing.test(t))!;
  expect(await windows(page)).toEqual(wide.filter((t) => t !== gone));
  await expectFit(page);
  await page.screenshot({ path: "shots/batch-37/s6-shots/niulang-1280-closed-one-unfolded.png" });
});
