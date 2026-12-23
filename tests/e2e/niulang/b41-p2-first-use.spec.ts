/**
 * Niulang's first screen loads only what it draws (batch 41 p2, F20): opening an item fetches neither the Library's
 * nor the Knowledge window's code, nor KaTeX or ZXing; the Library opens as before and its code comes then. The dev
 * server serves modules by path (dependencies from .vite/deps), so a request for the file is its chunk loading.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5972 npx playwright test -c niulang/playwright.config.ts --workers=1 b41-p2-first-use.spec.ts
 */
import { expect, test } from "@playwright/test";

const FIRST_USE = /\/src\/(library-panel\.tsx|knowledge-panel\.tsx)|\/workbench\/src\/chat\/zxing\.ts|\/\.vite\/deps\/(katex|@zxing)/;

test("Niulang: an item opens without the Library's, Knowledge's, KaTeX's or ZXing's code; Library loads its own", async ({ page }) => {
  const seen: string[] = [];
  page.on("request", (r) => {
    if (FIRST_USE.test(r.url())) seen.push(new URL(r.url()).pathname);
  });
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // Give late imports a moment: nothing on the first screen asks for them.
  await page.waitForTimeout(1000);
  expect(seen).toEqual([]);

  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  await expect(page.getByLabel("Library view")).toBeVisible({ timeout: 30_000 });
  expect(seen.some((p) => p.endsWith("/library-panel.tsx"))).toBe(true);
});
