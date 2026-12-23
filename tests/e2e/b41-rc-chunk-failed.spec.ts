/**
 * A window whose code doesn't load (batch 41 rc, the review of p2): since p2 most windows load their code when they
 * first open. When that chunk doesn't come (Qixi updated while the page was open, so its chunks have new names; the
 * server stopped; the network dropped), React's `lazy` threw and, with no error boundary above, the whole page went
 * blank. Now the window says what happened, with Try again and Reload page, and the rest of the page keeps working.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5975 npx playwright test b41-rc-chunk-failed.spec.ts
 */
import { expect, test } from "@playwright/test";

test.afterEach(async ({ page }) => {
  await page.unrouteAll({ behavior: "ignoreErrors" });
});

test("the Library's chunk doesn't load: the window says so, the schematic stays; Try again loads it", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  const sheet = page.locator("canvas.viewer[data-view]").first();
  await expect(sheet).toBeVisible();

  // The dev server serves the Library's code as /src/LibraryView.tsx: refuse it, as a server without it would.
  let refused = 0;
  await page.route(/\/src\/LibraryView\.tsx/, async (r) => {
    refused++;
    await r.abort("connectionrefused");
  });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const failed = page.getByTestId("chunk-failed");
  await expect(failed).toBeVisible({ timeout: 30_000 });
  expect(refused).toBeGreaterThan(0);
  await expect(failed.getByRole("button", { name: "Reload page" })).toBeVisible();
  // The page is still there: the schematic, the bar, the live session.
  await expect(sheet).toBeVisible();
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.getByRole("button", { name: "Settings", exact: true })).toBeVisible();

  // The server answers again: Try again loads the Library.
  await page.unroute(/\/src\/LibraryView\.tsx/);
  await failed.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByLabel("Library view")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByTestId("chunk-failed")).toHaveCount(0);
});

test.describe("built pages", () => {
  // The service worker would answer from its cache; this is about the page asking the server.
  test.use({ serviceWorkers: "block" });

  test("built page: after the first screen, no more code comes (server updated / gone); a window says so, the page stays", async ({ page }) => {
    const errors: string[] = [];
    page.on("pageerror", (e) => errors.push(e.message));
    await page.goto(`http://localhost:${Number(process.env["ZHINU_E2E_PORT"] ?? 5190) + 1}/`);
    await expect(page.locator(".conn-offline")).toBeVisible({ timeout: 15_000 });
    // Every chunk not loaded yet is gone, as after an update renames them.
    await page.route(/\/assets\/[^/]+\.js(\?|$)/, (r) => r.fulfill({ status: 404, body: "not found" }));
    await page.getByRole("button", { name: "Library", exact: true }).click();
    await expect(page.getByTestId("chunk-failed")).toBeVisible({ timeout: 15_000 });
    // The page didn't go blank: its bar and status are still drawn.
    await expect(page.locator(".conn-offline")).toBeVisible();
    await expect(page.getByRole("button", { name: "Simulate", exact: true })).toBeVisible();
    expect(errors.filter((e) => /Minified React error|Cannot read|is not a function/.test(e))).toEqual([]);
  });
});
