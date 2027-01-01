/**
 * Measure, batch 17 items 5 and 9 (Niulang D0121–D0124), on a 20 mm cube made through the commands:
 *  - Snapping you can see and hit (item 5): pointing just outside the cube's corner (off its outline) shows a dot and
 *    "Corner"; clicking it and another corner gives the edge's 20 mm.
 *  - The first pick's card (9.4) and the dimension's card (9.1) in the view's top-right corner: what's picked, then
 *    the value with ΔX / ΔY / ΔZ; clicking a dimension's words opens its card again.
 *  - A three-point angle on A (9.2): three corners, the middle one the vertex → 90.0°.
 *  - Kept measurements are objects (9.3): Keep on the card → a row in Items › Measurements; hide it from the card
 *    (gone from the view, still in the tree), show it again from the tree.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5322 npx playwright test -c niulang/playwright.config.ts --workers=1 measure.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
type V3 = [number, number, number];
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void; snapDot(tone?: string): V3 | undefined };
const hook = (page: Page) => page.evaluateHandle(() => (window as unknown as { niulangTest: Hook }).niulangTest);

async function at(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: Hook }).niulangTest.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}
async function clickAt(page: Page, p: V3) {
  const q = await at(page, p);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
}
async function openCube(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), CAMERA);
}
async function makeCube(item: string) {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item, itemTitle: `Measure cube ${item}`, feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  return ben;
}

test("Niulang Measure: a dot on the snapped corner, found from just outside the part", async ({ page }) => {
  test.setTimeout(180_000);
  await makeCube("e2e-measure-snap");
  await openCube(page, "e2e-measure-snap");
  void hook;
  await page.keyboard.press("m");
  // The top's left-front corner is on the outline from this camera: 9 px further out from the top's centre.
  const corner = await at(page, [-10, -10, 20]);
  const centre = await at(page, [0, 0, 20]);
  const d = Math.hypot(corner.x - centre.x, corner.y - centre.y);
  const out = { x: corner.x + ((corner.x - centre.x) / d) * 9, y: corner.y + ((corner.y - centre.y) / d) * 9 };
  await page.mouse.move(out.x, out.y);
  await expect(page.getByTestId("hover-tip")).toHaveText("Corner");
  const dot = await page.evaluate(() => (window as unknown as { niulangTest: Hook }).niulangTest.snapDot("hover"));
  expect(dot).toBeTruthy();
  expect(dot![0]).toBeCloseTo(-10, 3);
  expect(dot![1]).toBeCloseTo(-10, 3);
  expect(dot![2]).toBeCloseTo(20, 3);
  await page.mouse.click(out.x, out.y);
  // The first pick's card, top right: what's picked and what's next (the row above the strip is gone).
  const card = page.getByTestId("measure-card");
  await expect(card).toContainText("the corner");
  await expect(card).toContainText("Now another corner: the distance.");
  await expect(page.getByTestId("tool-row")).toHaveCount(0);
  // The first pick keeps its dot; the second corner gives the edge's length.
  expect(await page.evaluate(() => (window as unknown as { niulangTest: Hook }).niulangTest.snapDot("picked"))).toBeTruthy();
  await clickAt(page, [10, -10, 20]);
  await expect(page.getByTestId("dim").first()).toHaveText("20.00 mm");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/measure-snap.png` });
  // The second click turned it into the dimension's card: the value, what it's between, ΔX / ΔY / ΔZ.
  await expect(card.getByTestId("card-title")).toHaveText("20.00 mm");
  await expect(card).toContainText("the corner to the corner");
  await expect(card).toContainText("ΔX 20.00 · ΔY 0.00 · ΔZ 0.00 mm");
  await expect(card).toContainText("A third corner gives the angle here.");
  await expect(card.getByRole("button", { name: "Keep" })).toBeVisible();
  // In the corner: its right edge near the view's right edge, its top near the top.
  const vb = (await page.getByTestId("viewer").boundingBox())!, cb = (await card.boundingBox())!;
  expect(vb.x + vb.width - (cb.x + cb.width)).toBeLessThan(20);
  expect(cb.y - vb.y).toBeLessThan(20);
  // Closed, then (Measure left) opened again from the dimension's words.
  await card.getByRole("button", { name: "Close" }).click();
  await expect(card).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("dim").first().click();
  await expect(card).toContainText("ΔX 20.00");

  // A: an angle from three corners, the middle one the vertex.
  await page.keyboard.press("a");
  await expect(page.getByTestId("key-strip")).toContainText("angle from 3 points");
  await clickAt(page, [10, -10, 20]);
  await expect(card).toContainText("Click the vertex next");
  await clickAt(page, [-10, -10, 20]);
  await clickAt(page, [-10, 10, 20]);
  await expect(card.getByTestId("card-title")).toHaveText("90.0°");
  await expect(page.getByTestId("dims")).toHaveAttribute("data-count", "2");
});

test("Niulang Measure: Keep puts it in Items › Measurements; hide from the card, show from the tree", async ({ page }) => {
  test.setTimeout(180_000);
  await makeCube("e2e-measure-kept");
  await openCube(page, "e2e-measure-kept");
  await page.keyboard.press("m");
  await clickAt(page, [-10, -10, 20]);
  await clickAt(page, [10, -10, 20]);
  const card = page.getByTestId("measure-card");
  await expect(card.getByTestId("card-title")).toHaveText("20.00 mm");
  await card.getByRole("button", { name: "Keep" }).click();
  const group = page.getByTestId("measurements-group");
  const row = group.getByTestId("measurement-row");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Measurement 1");
  await expect(row).toContainText("20.00 mm");
  // The card is the kept one's now: hide it there.
  await expect(card).toContainText("kept with the cell");
  await card.getByRole("button", { name: "Shown" }).click();
  await expect(row).toHaveAttribute("data-hidden", "1");
  await expect(page.getByTestId("dims")).toHaveAttribute("data-count", "0");
  // Show it again from the tree.
  await row.getByRole("button", { name: "Show Measurement 1" }).click();
  await expect(row).toHaveAttribute("data-hidden", "0");
  await expect(page.getByTestId("dims")).toHaveAttribute("data-count", "1");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/measure-kept.png` });
});

/** Taps on a phone: an edge, a rim or a side says its own size at once; corners go on from one to the next (Niulang 0271). */
test("Niulang Measure on a phone: one tap gives a size, corners give distance and angle, and the part stays in sight", async ({ browser }) => {
  test.setTimeout(180_000);
  const item = "e2e-measure-tap", ben = await makeCube(item);
  await ben.call("niulang.feature.add", { item, feature: { feature: "hole", title: "Bore", from: "top", at: [0, 0], diameter: 6, depth: "through" } }).catch(() => undefined);
  const ctx = await browser.newContext({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true, baseURL: `http://localhost:${PORT}` });
  const page = await ctx.newPage();
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), { ...CAMERA, position: [63, -96, 80] });
  await page.keyboard.press("m");
  const tap = async (p: V3) => { const q = await at(page, p); await page.touchscreen.tap(q.x, q.y); };
  const card = page.getByTestId("measure-card"), title = card.getByTestId("card-title"), dims = page.getByTestId("dims");
  // An edge, at its middle too.
  await tap([0, -10, 20]);
  await expect(title).toHaveText("20.00 mm");
  // The part stays in sight: the card is small, at the top.
  const vb = (await page.getByTestId("viewer").boundingBox())!, cb = (await card.boundingBox())!;
  expect(cb.height).toBeLessThan(vb.height * 0.4);
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/tap-edge.png` });
  // A side: its width and height, in the place of the edge's.
  await tap([0, -10, 8]);
  await expect(title).toHaveText("20.00 × 20.00 mm");
  await expect(dims).toHaveAttribute("data-count", "1");
  await card.getByRole("button", { name: "Whole part" }).click();
  await expect(card).toContainText("X 20.00 · Y 20.00 · Z 20.00 mm");
  // Corners: a distance, then the next one and the angle between them.
  const before = Number(await dims.getAttribute("data-count"));
  await tap([-10, -10, 20]);
  await expect(card).toContainText("Now another corner: the distance.");
  await tap([10, -10, 20]);
  await expect(title).toHaveText("20.00 mm");
  await tap([10, 10, 20]);
  await expect(title).toHaveText("90.0°");
  await expect(dims).toHaveAttribute("data-count", String(before + 3));
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/tap-angle.png` });
  // From one edge to another.
  await tap([0, -10, 20]);
  await card.getByRole("button", { name: "Distance from here" }).click();
  await expect(card).toContainText("Now the other thing");
  await tap([0, 10, 20]);
  await expect(title).toHaveText("20.00 mm");
  await ctx.close();
});
