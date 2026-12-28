/**
 * Ink on a part a joint has turned, in the one Qixi page's 3D window (batch 52, Niulang 0269): shown with the part, and
 * another colour, a drag, an erase and Undo keep it where it is on the part.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5407 npx playwright test -c qixi/playwright.config.ts --workers=1 b52-ink-moved-part.spec
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { type Call, editsWhileTurned, inkTools, wheelOnPlate } from "../ink-moved-part.ts";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";

test.use({ viewport: { width: 1700, height: 1000 } });

test("the one page: ink on a turned part is shown on it, and changes keep it there", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  const call: Call = (m, p) => c.call(m as never, p as never) as never;
  const ids = { plate: "e2e-c52-plate", wheel: "e2e-c52-wheel", both: "e2e-c52-turntable" };
  const wheel = await wheelOnPlate(call, ids);
  await call("cell.create", { name: "e2e-c52-page", project: "ecc83-pp", open: false });
  const win = page.getByTestId("view-window").first();
  const t = inkTools(page, call, ids.both, wheel, win);
  try {
    await page.goto("/?design=e2e-c52-page");
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
    await page.evaluate((cell) => void window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: { cell } })), ids.both);
    await expect(win.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest)).toBe(true);
    await editsWhileTurned(page, t);
  } finally {
    await t.clear();
    c.close();
  }
});
