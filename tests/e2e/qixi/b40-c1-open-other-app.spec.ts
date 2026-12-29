/**
 * The installed Qixi is the Qixi server (Qixi Q0051, batch 40 c1): "Open 3D on a page of its own" in Zhinü's hotkey index and
 * "Open the main window" in Niulang's open the other app in a new tab (a new window in the desktop app), from the one server.
 * Screenshots light and dark. Changes nothing it must restore (theme by emulated system setting only; the pages it
 * opens are closed).
 * Run: cd tests/e2e && QIXI_E2E_PORT=5910 npx playwright test -c qixi/playwright.config.ts --workers=1 b40-c1-open-other-app.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";

// Report shots go to the ignored tests/e2e/shots/ (Q0050); the report copies the ones it needs.
const SHOTS = "shots/batch-40/c1-shots";

async function index(page: Page) {
  await page.locator("body").click({ position: { x: 2, y: 2 } });
  await page.keyboard.press("Shift+?");
  const dialog = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(dialog).toBeVisible();
  return dialog;
}

for (const [app, path, words, entry, otherPath, otherApp] of [
  ["zhinu", "/", "niulang", "Open 3D on a page of its own", "/niulang/", "niulang"],
  ["niulang", "/niulang/", "zhinu", "Open the main window", "/", "zhinu"],
] as const) {
  test(`${app}: "${entry}" in the hotkey index opens the other app from the same server`, async ({ page, context }) => {
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.goto(path);
      await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
      await expect(page.locator("html")).toHaveAttribute("data-theme", scheme);
      const dialog = await index(page);
      await dialog.getByLabel("Type what you want").fill(words);
      const row = dialog.locator('[role="option"]', { hasText: entry });
      await expect(row).toHaveCount(1);
      await page.screenshot({ path: `${SHOTS}/${app}-open-other-${scheme}.png` });
      const [other] = await Promise.all([context.waitForEvent("page"), row.click()]);
      try {
        await other.waitForLoadState();
        expect(new URL(other.url()).pathname).toBe(otherPath);
        expect(new URL(other.url()).port).toBe(new URL(page.url()).port);
        await expect(other).toHaveTitle("Qixi"); // both pages; which one it is: its colours
        await expect(other.locator("html")).toHaveAttribute("data-palette", otherApp);
        await expect(other.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
      } finally {
        await other.close();
      }
    }
  });
}
