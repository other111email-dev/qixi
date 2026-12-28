/**
 * Batch 50 item 16: on a phone's narrow screen the 3D view has no view cube, and a tap in that corner is the part's; the
 * command "View cube" in Keys and commands brings it back, kept in this browser for this kind of screen. A wider screen
 * has it, as before. Pictures go to $B16_SHOTS.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5404 npx playwright test -c qixi/playwright.config.ts b50-b-view-cube --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = process.env.QIXI_E2E_PORT ?? "5208", SHOTS = process.env.B16_SHOTS;
const agent: Actor = { kind: "agent", id: "e2e-view-cube", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
type Hook = { setCamera(c: unknown): void; litFaces(tone: string): unknown; pick(x: number, y: number): unknown; cube(): { rect: { x: number; y: number; size: number } } };
const lit = (page: Page) => page.evaluate(() => JSON.stringify((window as unknown as { niulangTest: Hook }).niulangTest.litFaces("picked")));
const loaded = (page: Page) => expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

async function viewCubeCommand(page: Page) {
  // A phone has the key strip under its tool button (Q0126).
  await page.getByRole("button", { name: /^Tools:/ }).click();
  const keys = page.getByTestId("key-strip").first().getByRole("button", { name: /^Keys and commands/ });
  await keys.scrollIntoViewIfNeeded();
  await keys.click();
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await index.getByLabel("Type what you want").fill("view cube");
  await expect(index.locator('[role="option"][aria-selected="true"]')).toContainText("View cube");
  await page.keyboard.press("Enter");
  await expect(index).toHaveCount(0);
}

test("390 px: no view cube, its corner is the part's; the command brings it back and it stays; 1360 px has it", async ({ browser }) => {
  test.setTimeout(150_000);
  const context = await browser.newContext({ baseURL: `http://localhost:${PORT}`, viewport: { width: 390, height: 780 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  const cube = page.getByTestId("view-cube");
  await page.goto("/niulang/?item=ecc83-enclosure");
  await loaded(page);
  await expect(cube).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/view-cube-off-390.png` });

  // Close to the part, so it fills the view: a tap where the cube would be picks its face.
  const front = () => page.evaluate(() => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera({ position: [40, -24, 12], target: [40, 0, 12], up: [0, 0, 1], fov: 50 }));
  await front();
  const none = await lit(page);
  const box = (await page.getByTestId("viewer").first().boundingBox())!;
  const r = await page.evaluate(() => (window as unknown as { niulangTest: Hook }).niulangTest.cube().rect);
  const corner = { x: box.x + r.x + r.size / 2, y: box.y + r.y + r.size / 2 };
  const under = () => page.evaluate(([x, y]) => (window as unknown as { niulangTest: Hook }).niulangTest.pick(x!, y!), [corner.x, corner.y]);
  await expect.poll(under).toBeTruthy(); // the part is there
  await page.touchscreen.tap(corner.x, corner.y);
  await expect.poll(() => lit(page)).not.toBe(none);
  await page.keyboard.press("Escape");

  // Back by the command, for this kind of screen, also after a reload.
  await viewCubeCommand(page);
  await expect(cube).toHaveCount(1);
  await page.reload();
  await loaded(page);
  await expect(cube).toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/view-cube-on-390.png` });

  // The chat's way: an agent switches it off on phones.
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, agent, WebSocket as never);
  await c.call("view.setLocal", { viewCube: { phone: false } });
  await expect(cube).toHaveCount(0);
  // This browser's wide window has its own: on, whatever the phone's is.
  await page.setViewportSize({ width: 1360, height: 820 });
  await expect(cube.getByRole("button", { name: "Home view" })).toBeVisible();
  await c.call("view.setLocal", { viewCube: { computer: false } });
  await expect(cube).toHaveCount(0);
  c.close();
  await context.close();
});
