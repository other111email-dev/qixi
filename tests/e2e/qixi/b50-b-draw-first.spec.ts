/**
 * Batch 50 item 14: on a phone Draw is always in sight; one tap starts it, a finger's stroke is kept, and its tools are in
 * reach without scrolling. It was first in the bar at the top and in the key strip; since Q0126 it has its place in the
 * one row at the bottom, which Draw's tools take over. On a wider screen the order is as before. Touch is emulated (Chromium); no real phone. Pictures go to $B14_SHOTS.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5404 npx playwright test -c qixi/playwright.config.ts b50-b-draw-first --workers=1
 */
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = process.env.QIXI_E2E_PORT ?? "5208", SHOTS = process.env.B14_SHOTS;
const ben: Actor = { kind: "human", id: "Ben" };

const phone = async (browser: Browser, width: number) => (await browser.newContext({ baseURL: `http://localhost:${PORT}`, viewport: { width, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true })).newPage();
/** Whole on screen as it is, nothing scrolled, and really what a finger there hits. */
async function inReach(page: Page, b: Locator) {
  await expect(b).toBeVisible();
  const r = await b.evaluate((e) => {
    const x = e.getBoundingClientRect(), hit = document.elementFromPoint(x.left + x.width / 2, x.top + x.height / 2);
    return { left: x.left, right: x.right, top: x.top, bottom: x.bottom, hit: hit === e || e.contains(hit), scrolled: e.parentElement!.scrollLeft };
  });
  expect(r.scrolled).toBe(0);
  expect(r.hit).toBe(true);
  expect(r.left).toBeGreaterThanOrEqual(0);
  expect(r.right).toBeLessThanOrEqual(page.viewportSize()!.width);
  expect(r.top).toBeGreaterThanOrEqual(0);
  expect(r.bottom).toBeLessThanOrEqual(page.viewportSize()!.height);
}
const words = (l: Locator) => l.evaluateAll((els) => els.map((e) => e.textContent!.trim()));

for (const width of [360, 390]) {
  test(`Zhinü at ${width} px: Draw is in the row at the bottom; a tap and a stroke`, async ({ browser }) => {
    test.setTimeout(120_000);
    const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never);
    const { designId } = await c.call("cell.create", { name: `draw first ${width}` });
    const page = await phone(browser, width);
    try {
      await page.goto(`/?design=${encodeURIComponent(designId)}`);
      await expect(page.locator(".schematic canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
      const draw = page.getByRole("toolbar", { name: "Tools", exact: true }).getByRole("button", { name: "Draw", exact: true });
      await inReach(page, draw);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/draw-first-${width}.png` });

      // The tools start at the left, no scrolling; Draw itself ends it (it was Done).
      await draw.tap();
      const tools = page.getByRole("toolbar", { name: "Ink" });
      await expect(tools).toBeVisible();
      for (const name of ["Pen", "Eraser", "Select", "Undo ink", "Colour red"]) await inReach(page, tools.getByRole("button", { name: new RegExp(`^${name}`) }));
      const edge = await tools.evaluate((e) => e.firstElementChild!.getBoundingClientRect().left - e.getBoundingClientRect().left);
      expect(edge).toBeLessThan(16);
      await inReach(page, draw);
      await draw.tap();
      await expect(tools).toHaveCount(0);
      await draw.tap();
      await expect(tools).toBeVisible();

      // A finger's stroke on the sheet is kept with the cell.
      const box = (await page.locator(".schematic canvas.viewer").first().boundingBox())!;
      const finger = await page.context().newCDPSession(page);
      const at = (i: number) => [{ x: box.x + box.width * (0.3 + 0.04 * i), y: box.y + box.height * (0.25 + 0.01 * i), id: 0 }];
      await finger.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
      for (let i = 1; i <= 10; i++) await finger.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i) });
      await finger.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await c.call("cell.open", { id: designId });
      await expect.poll(async () => Object.values((await c.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "ink").length, { timeout: 15_000 }).toBe(1);
      if (SHOTS) await page.screenshot({ path: `${SHOTS}/drawing-${width}.png` });
    } finally {
      await page.context().close();
      c.close();
    }
  });
}

test("Niulang's 3D window at 360 px: Draw is in the row; wider, bar and key strip are in the usual order", async ({ browser, page: wide }) => {
  test.setTimeout(120_000);
  const page = await phone(browser, 360);
  await page.goto("/niulang/?item=ecc83-enclosure");
  const draw = page.getByRole("toolbar", { name: "Tools", exact: true }).getByRole("button", { name: "Draw", exact: true });
  // While Niulang connects there is a bar already, whose Draw waits; the one that works comes with the connection, in its place.
  await expect(draw).toBeEnabled({ timeout: 60_000 });
  await inReach(page, draw);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/draw-first-3d-360.png` });
  await page.context().close();

  await wide.setViewportSize({ width: 1024, height: 768 });
  await wide.goto("/?design=fixture%2Frc_filter");
  await expect(wide.locator(".schematic .key-strip > *").first()).toHaveText("Schematic:", { timeout: 60_000 });
  const bar = await words(wide.locator(".bar-left > button"));
  expect(bar[0]).toMatch(/^Files/);
  expect(bar.indexOf("Draw")).toBe(bar.indexOf("Simulate") - 1);
});
