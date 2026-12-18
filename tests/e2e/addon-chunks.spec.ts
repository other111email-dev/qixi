/**
 * Add-on panels load on demand (D0152 step 1): an add-on's panel code is a
 * separate chunk, fetched the first time its panel opens, and never fetched
 * while the add-on is off. The dev server serves modules by path, so a
 * request for the panel's source file is the chunk being loaded.
 */
import { expect, type Page, test } from "@playwright/test";
import { addonsOn, coreOnly } from "./features.ts";
import { openFaults } from "./open-window.ts";

const ADDON_PANEL_FILE = /\/src\/(bench\/|board\/layout\/|SessionMapPanel\.tsx)/;

function watch(page: Page) {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (ADDON_PANEL_FILE.test(r.url())) seen.push(new URL(r.url()).pathname);
  });
  return seen;
}

test("an add-on's panel code loads only when its panel opens", async ({ page }) => {
  test.skip(!addonsOn("lab", "faults"), "needs the lab and faults add-ons");
  const seen = watch(page);
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lab", exact: true })).toBeVisible();
  expect(seen).toEqual([]);

  await page.getByRole("button", { name: "Lab", exact: true }).click();
  // Simulated devices are in Connect ＋ (M3, batch 26 d12).
  await page.getByRole("toolbar", { name: "Devices" }).getByRole("button", { name: "Connect ＋" }).click();
  await expect(page.getByLabel("Start a simulated instrument")).toBeVisible();
  expect(seen.some((p) => p.endsWith("/bench/LabPanel.tsx"))).toBe(true);
  expect(seen.some((p) => p.endsWith("/bench/FaultsPanel.tsx"))).toBe(false);

  const faults = page.waitForRequest((r) => r.url().includes("/bench/FaultsPanel.tsx"));
  await openFaults(page);
  await faults;
  expect(seen.some((p) => p.endsWith("/bench/FaultsPanel.tsx"))).toBe(true);
});

test("with only the core on, no add-on panel code is fetched", async ({ page }) => {
  test.skip(!coreOnly, "core-only pass (ZHINU_E2E_FEATURES=core)");
  const seen = watch(page);
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.getByRole("button", { name: "Lab", exact: true })).toHaveCount(0);
  // Give late imports a moment: nothing asks for them.
  await page.waitForTimeout(1000);
  expect(seen).toEqual([]);
});
