/**
 * One way of clicking (batch 17 item 10, Niulang D0127) and cards in the corner (item 8, D0126):
 *  - In an assembly, a click on a named face selects it and opens its card in the view's top-right corner, with
 *    what's on its other side across an interface (Look's one job): Standoff 2 of the bad enclosure carries P5.
 *  - In an assembly of two cubes, click a face, Shift+click another, E pushes both (the part grows on two sides).
 *  - No Look / Pick faces in the strip or in the hotkey index.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5324 npx playwright test -c niulang/playwright.config.ts --workers=1 cards-click.spec.ts
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { solid } from "./settled.ts";
// The clicks on the 3D view were placed for a 3D window about 1000 px wide (its width at 1360 px before batch 34 d1
// opened the Files window at start); 1600 px gives it that room again, with Files open (batch 35 z1).
test.use({ viewport: { width: 1600, height: 820 } });

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type V3 = [number, number, number];
const setCamera = (page: Page, c: { position: V3; target: V3; up: V3; fov: number }) => page.evaluate((x) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(x), c);

async function at(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}
async function clickAt(page: Page, p: V3, shift = false) {
  const q = await at(page, p);
  await page.mouse.move(q.x, q.y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(q.x, q.y);
  if (shift) await page.keyboard.up("Shift");
  return q;
}
/** The card sits in the view's top-right corner and doesn't cover the point that was clicked. */
async function inCorner(page: Page, card: Locator, clicked: { x: number; y: number }) {
  const view = (await page.getByTestId("viewer").boundingBox())!, cb = (await card.boundingBox())!;
  expect(Math.abs(view.x + view.width - 8 - (cb.x + cb.width))).toBeLessThan(2);
  expect(Math.abs(view.y + 8 - cb.y)).toBeLessThan(2);
  expect(clicked.x >= cb.x && clicked.x <= cb.x + cb.width && clicked.y >= cb.y && clicked.y <= cb.y + cb.height).toBe(false);
}

test("Niulang: in an assembly a click selects a named face and its card shows the other side; no Look / Pick faces", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-in-bad-enclosure");
  await loaded(page);
  const strip = page.getByTestId("key-strip");
  for (const w of ["Look", "Pick faces"]) await expect(strip).not.toContainText(w);
  // Solid, the lid hidden: Standoff 2 (a cylinder r 3 at x 5.86, y 44.545, z 0–6) seen from inside the box, under the board.
  await solid(page);
  await page.locator(".nl-tools button", { hasText: /lid$/ }).first().click();
  const s2: V3 = [5.86, 44.545, 3];
  await setCamera(page, { position: [s2[0] + 16, s2[1] - 16, 4], target: s2, up: [0, 0, 1], fov: 50 });
  const side: V3 = [s2[0] + 3 * Math.SQRT1_2, s2[1] - 3 * Math.SQRT1_2, 3]; // the side facing the camera
  // Where a point is on screen is right at once, not only after the next frame (batch 47: on a slow machine the pointer went to where it had been).
  const early = await page.evaluate(async ([p, cam]) => {
    const t = (window as unknown as { niulangTest: { setCamera(c: unknown): void; project(p: unknown): { x: number; y: number } } }).niulangTest;
    t.setCamera({ ...(cam as object), position: [80, -90, 120], target: [40, 30, 0] });
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    t.setCamera(cam);
    const now = t.project(p);
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const then = t.project(p);
    return Math.hypot(now.x - then.x, now.y - then.y);
  }, [side, { position: [s2[0] + 16, s2[1] - 16, 4], target: s2, up: [0, 0, 1], fov: 50 }] as const);
  expect(early).toBeLessThan(0.5);
  // And while the model is turned by hand: the labels are placed during the move, not a frame later.
  await page.evaluate((p) => {
    const w = window as unknown as { niulangTest: { project(p: unknown): { x: number; y: number } }; __during?: { x: number; y: number } };
    window.addEventListener("pointermove", () => (w.__during = w.niulangTest.project(p)));
  }, side);
  const mid = (await page.getByTestId("viewer").boundingBox())!, cx = mid.x + mid.width / 2, cy = mid.y + mid.height / 2, from = await at(page, side);
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy + 10, { steps: 2 });
  const lag = await page.evaluate(async (p) => {
    const w = window as unknown as { niulangTest: { project(p: unknown): { x: number; y: number } }; __during: { x: number; y: number } }, during = w.__during;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const then = w.niulangTest.project(p);
    return Math.hypot(during.x - then.x, during.y - then.y);
  }, side);
  await page.mouse.up();
  const turned = await at(page, side);
  expect(Math.hypot(turned.x - from.x, turned.y - from.y)).toBeGreaterThan(3); // it did turn
  expect(lag).toBeLessThan(0.5);
  await setCamera(page, { position: [s2[0] + 16, s2[1] - 16, 4], target: s2, up: [0, 0, 1], fov: 50 });
  const q = await at(page, side);
  await page.mouse.move(q.x, q.y);
  await expect(page.getByTestId("hover-tip")).toHaveText("ECC83 enclosure (bad) · Standoff 2"); // its part, then the face (Qixi Q0099)
  await clickAt(page, side);
  const card = page.getByTestId("face-card");
  await expect(card.getByTestId("card-title")).toContainText("Standoff 2");
  await expect(card.getByTestId("across")).toContainText("Standoff 2 of ECC83 enclosure (bad) carries P5", { timeout: 30_000 });
  await expect(strip).toContainText("1 face picked"); // selected: the face tools are in the strip
  for (const w of ["Push/pull", "Move faces", "Delete face"]) await expect(strip).toContainText(w);
  await inCorner(page, card, q);
  // The hotkey index has no Look or Pick faces either (and no L or P key).
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(index).toContainText(/see through on\/off/i); // the ? dialog shows command titles (Zhinü D0373)
  for (const w of ["Look (click", "Pick faces"]) await expect(index).not.toContainText(w);
  await page.keyboard.press("Escape");
});

test("Niulang: in an assembly, click a face, Shift+click another, E pushes both", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "b", type: "line", from: [-10, -10], to: [10, -10] }, { id: "r", type: "line", from: [10, -10], to: [10, 10] },
    { id: "t", type: "line", from: [10, 10], to: [-10, 10] }, { id: "l", type: "line", from: [-10, 10], to: [-10, -10] },
  ] };
  await ben.call("niulang.pad", { item: "e2e-cc-a", itemTitle: "Click cube A", sketch: square, length: 20 });
  await ben.call("niulang.pad", { item: "e2e-cc-b", itemTitle: "Click cube B", sketch: square, length: 20 });
  await ben.call("niulang.assembly.create", { id: "e2e-cc-pair", title: "Click pair", parts: [{ item: "e2e-cc-a" }, { item: "e2e-cc-b" }] });
  const asm = (await ben.call("niulang.assembly.get", { item: "e2e-cc-pair" })) as { item: { id: string }; instances: { id: string; transform: { translate: number[] } }[] };
  const t = asm.instances.find((i) => i.id === "e2e-cc-a")!.transform.translate as V3;
  const w = (p: V3): V3 => [p[0] + t[0], p[1] + t[1], p[2] + t[2]];

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${asm.item.id}`);
  await loaded(page);
  await solid(page);
  await setCamera(page, { position: w([42, -64, 56]), target: w([0, 0, 8]), up: [0, 0, 1], fov: 40 });
  const strip = page.getByTestId("key-strip");
  // Click the top: selected, its card in the corner.
  const top = await clickAt(page, w([-3, -3, 20]));
  const card = page.getByTestId("face-card");
  await expect(card).toContainText("Plane, facing +Z");
  await inCorner(page, card, top);
  await expect(strip).toContainText("1 face picked");
  // Shift+click the front (−Y): two faces.
  await clickAt(page, w([0, -10, 10]), true);
  await expect(strip).toContainText("2 faces picked");
  // E, 2, Enter: both pushed out 2 mm, so A is 20 × 22 × 22 (the top up, the front out). Push/pull moves one face,
  // so it is one push/pull per face (D0127).
  await page.keyboard.press("e");
  const dist = page.getByTestId("tool-row").getByLabel("Distance (mm)");
  await expect(dist).toBeFocused();
  await dist.fill("2");
  await dist.press("Enter");
  await expect(strip).not.toContainText("faces picked", { timeout: 60_000 });
  const body = ((await ben.call("niulang.item.get", { item: "e2e-cc-a" })) as { bodies: { body: { id: string } }[] }).bodies[0]!.body.id;
  await expect.poll(async () => JSON.stringify(await ben.call("niulang.measure", { item: "e2e-cc-a", a: { body } })), { timeout: 60_000 }).toContain("20.00 × 22.00 × 22.00 mm");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/cards-click.png` });
  ben.close();
});
