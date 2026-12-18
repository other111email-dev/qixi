/**
 * Batch 27 e2 (Q0002, Niulang 0224): the 3D window turns a full circle and more on a vertical drag (over the top,
 * underneath and round again, no stop, no jump), the same shared piece as Zhinü's layout 3D; a horizontal drag still
 * turns about z; the view cube's ⌂ stands the camera up again. Frames go to $U1_SHOTS when set.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5350 npx playwright test -c niulang/playwright.config.ts --workers=1 orbit.spec.ts
 */
import { mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.U1_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
type V3 = [number, number, number];
type Cam = { position: V3; target: V3; up: V3 };
const cam = (page: Page) => page.evaluate(() => (window as unknown as { niulangTest: { camera(): Cam } }).niulangTest.camera());
const off = (c: Cam): V3 => [c.position[0] - c.target[0], c.position[1] - c.target[1], c.position[2] - c.target[2]];
const len = (v: V3) => Math.hypot(...v);
const polar = (c: Cam) => Math.acos(off(c)[2] / len(off(c)));
const between = (a: Cam, b: Cam) => {
  const u = off(a), v = off(b);
  return Math.acos(Math.max(-1, Math.min(1, (u[0] * v[0] + u[1] * v[1] + u[2] * v[2]) / (len(u) * len(v)))));
};

test("Niulang: a vertical drag turns the 3D view round and round; horizontal as before; ⌂ stands it up", async ({ page }) => {
  test.setTimeout(150_000);
  await page.goto("/?item=ecc83-in-enclosure");
  const viewer = page.getByTestId("viewer");
  await expect(viewer).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => !!(window as unknown as { niulangTest?: unknown }).niulangTest), { timeout: 30_000 }).toBe(true);
  await page.waitForTimeout(500);
  const b = (await viewer.locator("canvas").first().boundingBox())!;
  // Away from the view cube (a corner) and in the middle of the view.
  const x = b.x + b.width / 2;
  let prev = await cam(page);
  const h = await viewer.evaluate((el) => el.clientHeight);
  let turned = 0, minP = Math.PI, maxP = 0, maxStep = 0, frame = 0;
  const stroke = 200, step = 20;
  const need = Math.ceil((h * 1.15) / stroke);
  for (let s = 0; s < need; s++) {
    const y0 = b.y + b.height / 2 - stroke / 2;
    await page.mouse.move(x, y0);
    await page.mouse.down();
    for (let d = step; d <= stroke; d += step) {
      await page.mouse.move(x, y0 + d);
      const c = await cam(page);
      const a = between(prev, c);
      maxStep = Math.max(maxStep, a);
      turned += a;
      minP = Math.min(minP, polar(c));
      maxP = Math.max(maxP, polar(c));
      prev = c;
      if (SHOTS && frame % 6 === 0) await viewer.screenshot({ path: `${SHOTS}/niulang-orbit-frame-${String(frame / 6).padStart(2, "0")}.png` });
      frame++;
    }
    await page.mouse.up();
  }
  expect(turned).toBeGreaterThan(2 * Math.PI);
  expect(minP).toBeLessThan(0.25);
  expect(maxP).toBeGreaterThan(Math.PI - 0.25);
  expect(maxStep).toBeLessThan(((2 * Math.PI * step) / h) * 1.5);

  // Horizontal: about z, the camera's height kept.
  const before = await cam(page);
  await page.mouse.move(x - 50, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 50, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await cam(page);
  expect(Math.abs(off(after)[2] - off(before)[2])).toBeLessThan(1e-3 * len(off(before)) + 1e-6);
  expect(between(before, after)).toBeGreaterThan(0.1);

  // The view cube's ⌂ (home) eases back to Fit's view, standing up (up = +z).
  await page.getByRole("button", { name: "Home view" }).click();
  await expect.poll(async () => (await cam(page)).up[2], { timeout: 5_000 }).toBeGreaterThan(0.99);
});
