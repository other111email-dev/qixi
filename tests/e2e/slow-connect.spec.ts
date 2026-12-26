/**
 * A slow start (the desktop app opening while the computer is busy): the
 * page's own Qixi server is there but its socket takes seconds to open. The
 * page waits for it and goes live, instead of falling back to offline after 3 s.
 */
import { expect, test } from "@playwright/test";

test("the live session is joined even when the socket takes 5 s to open", async ({ page }) => {
  await page.routeWebSocket(/\/rpc$/, async (ws) => {
    await new Promise((r) => setTimeout(r, 5000));
    const server = ws.connectToServer();
    server.onMessage((m) => ws.send(m));
    ws.onMessage((m) => server.send(m));
  });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 20_000 });
  await expect(page.locator(".conn-offline")).toHaveCount(0);
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
});
