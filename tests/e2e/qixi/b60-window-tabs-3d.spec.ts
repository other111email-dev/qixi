/**
 * The 3D window as a tab of the schematic's (Zhinü D0595), with a real mouse: in and out again with its camera kept, and
 * nothing drawn while it is behind the other tab.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5407 npx playwright test -c qixi/playwright.config.ts --workers=1 b60-window-tabs-3d
 */
import { expect, type Locator, type Page, test } from "@playwright/test";

type Camera = { position: number[]; target: number[]; up: number[]; fov: number };
type Hook = { setCamera(c: Camera): void; camera(): Camera };
const SHOTS = process.env["ZHINU_TABS_SHOTS"];
const win = (page: Page) => page.getByTestId("view-window");
const windowOfTab = (page: Page, tab: Locator) => page.locator(".dv-groupview", { has: tab });
const box = async (l: Locator) => (await l.boundingBox())!;

async function drag(page: Page, what: Locator, to: { x: number; y: number }, over?: () => Promise<unknown>) {
  const b = await box(what), from = { x: b.x + Math.min(30, b.width / 2), y: b.y + b.height / 2 };
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 12, from.y + 4, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.move(to.x + 1, to.y, { steps: 2 });
  await page.waitForTimeout(200);
  await over?.();
  await page.mouse.up();
}

test("the 3D window into the schematic's bar and out again: the camera stays, and behind a tab it draws nothing", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?design=ecc83-enclosure");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => void window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: {} })));
  await expect(win(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  // A click in its bar: the window in front, whose test hook the page has.
  const tab3d = page.locator(".dv-groupview", { has: win(page) }).locator(".dv-tab"), id = await tab3d.getAttribute("data-tab-panel-id");
  const tab = page.locator(`.dv-tab[data-tab-panel-id="${id}"]`), schematic = page.locator('.dv-tab[data-tab-panel-id="schematic-1"]');
  await tab.click();
  const at: Camera = { position: [210, -160, 130], target: [12, 6, 9], up: [0, 0, 1], fov: 50 };
  await page.waitForFunction(() => !!(window as unknown as { niulangTest?: Hook }).niulangTest);
  // The first look at the model may still be gliding.
  await page.waitForTimeout(1200);
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), at);
  const camera = () => page.evaluate(() => (window as unknown as { niulangTest: Hook }).niulangTest.camera());
  const same = async (now: Camera, was: Camera) => { for (const k of ["position", "target", "up"] as const) for (const i of [0, 1, 2]) expect(now[k][i]!, `${k} ${i}`).toBeCloseTo(was[k][i]!, 2); };
  const was = await camera();
  const windows = page.locator(".dv-groupview"), before = await windows.count();

  const title = await box(schematic);
  await drag(page, tab, { x: title.x + title.width * 0.8, y: title.y + title.height / 2 }, SHOTS ? () => page.screenshot({ path: `${SHOTS}/3d-1-over-the-bar.png` }) : undefined);
  await expect(windows).toHaveCount(before - 1);
  await expect(windowOfTab(page, tab).locator(".dv-tab")).toHaveCount(2);
  await expect(page.getByTestId("viewer")).toBeVisible();
  await same(await camera(), was);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3d-2-a-tab-there.png` });

  // Behind the schematic: no drawing, whatever happens; in front again, the same look.
  await page.evaluate(() => {
    const w = window as unknown as { draws: number }, P = WebGL2RenderingContext.prototype;
    w.draws = 0;
    for (const k of ["drawElements", "drawArrays", "drawElementsInstanced", "drawArraysInstanced"] as const) {
      const f = P[k] as (...a: unknown[]) => void;
      (P as unknown as Record<string, unknown>)[k] = function (this: unknown, ...a: unknown[]) { w.draws++; return f.apply(this, a); };
    }
  });
  const draws = () => page.evaluate(() => (window as unknown as { draws: number }).draws);
  await schematic.click();
  await expect(win(page)).toHaveCount(0);
  await page.waitForTimeout(500);
  const quiet = await draws();
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), at);
  await page.setViewportSize({ width: 1300, height: 800 });
  await page.waitForTimeout(700);
  expect(await draws()).toBe(quiet);
  await tab.click();
  await expect(page.getByTestId("viewer")).toBeVisible();
  await expect.poll(draws).toBeGreaterThan(quiet);
  await same(await camera(), was);

  // Out to the right edge.
  const all = await box(windowOfTab(page, tab));
  await drag(page, tab, { x: all.x + all.width - 12, y: all.y + all.height / 2 });
  await expect(windows).toHaveCount(before);
  await expect(windowOfTab(page, tab).locator(".dv-tab")).toHaveCount(1);
  await expect(page.getByTestId("viewer")).toBeVisible();
  await same(await camera(), was);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3d-3-out-again.png` });
});
