/**
 * Zhinü at rest uses (almost) no CPU (batch 41 p1, F19): with a cell open and with none, 5 s of nobody touching the
 * page run only a few timers and draw (almost) no frames. Before p1 the companion drew every 40 ms (~126 frames in
 * 5 s). Counts from Chrome's trace (idle-trace.ts), so it holds on a busy machine. Niulang's: niulang/b41-p1-idle.spec.ts.
 */
import { expect, test } from "@playwright/test";
import { AT_REST, atRest } from "./idle-trace.ts";

test.use({ reducedMotion: "reduce" });

for (const [what, url] of [["no cell", "/"], ["a cell open", "/?design=fixture/rc_filter"]] as const)
  test(`Zhinü at rest, ${what}: few timers, (almost) no frames`, async ({ page, browser, browserName }) => {
    test.skip(browserName !== "chromium", "the trace is Chromium's");
    await page.goto(url);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    if (url !== "/") await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
    // Let the opening settle (late replies, first draws, fonts).
    await page.waitForTimeout(4000);
    const r = await atRest(browser, page);
    const why = JSON.stringify(r, null, 1);
    expect(r.timers, why).toBeLessThanOrEqual(AT_REST.timers);
    expect(r.frames, why).toBeLessThanOrEqual(AT_REST.frames);
    expect(r.styles, why).toBeLessThanOrEqual(AT_REST.styles);
  });
