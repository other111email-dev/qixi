/**
 * Batch 44 fx1: with a form open under the 3D view, clicking an edge or a face (or turning the part) leaves the typing
 * in the form's box: "click a side, type the radius, Enter" works without clicking the box. Fillet and Chamfer.
 * A click in the view still leaves a box elsewhere (the chat's).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6155 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-fx1-type-after-pick.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { keepInWorkspace, setWorkspace } from "./workspace.ts";

test.use({ viewport: { width: 1600, height: 820 } });
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
type V3 = [number, number, number];
type Tree = { features: { feature: Record<string, unknown> & { feature: string }; status: { status: string } }[] };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Square", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const look = (page: Page) => page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), CAMERA);
async function clickAt(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  await page.mouse.click(box.x + q.x, box.y + q.y);
}

let was: string[];
let ben: Call;
test.beforeEach(async () => { was = await keepInWorkspace([]); ben = await session(); });
test.afterEach(async () => { ben.close(); await setWorkspace(was); });

test("Niulang: click a side, type the number, Enter: no click in the box", async ({ page }) => {
  test.setTimeout(240_000);
  const item = "e2e-fx1-type";
  await ben.call("niulang.feature.add", { item, itemTitle: "Type after pick", feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  const made = async (feature: string) => ((await ben.call("niulang.body.get", { item })) as Tree).features.find((f) => f.feature.feature === feature);
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await look(page);
  const row = page.getByTestId("tool-row"), strip = page.getByTestId("key-strip");

  // Fillet on, then the side (an edge): typed straight away.
  await page.keyboard.press("b");
  await expect(row.getByLabel("Radius (mm)")).toBeFocused();
  await clickAt(page, [10, 3, 20]);
  await expect(row).toContainText("Fillet");
  // Turning the part in between doesn't lose the box either.
  const v = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.move(v.x + v.width - 60, v.y + v.height - 60);
  await page.mouse.down();
  await page.mouse.move(v.x + v.width - 90, v.y + v.height - 70, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.type("2");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await made("fillet"))?.feature.radius, { timeout: 60_000 }).toBe(2);
  await expect(row).toHaveCount(0);

  // Chamfer the other way round: the side picked first, then the tool's button, a second side, the size.
  await look(page);
  await clickAt(page, [-4, -10, 8]);
  await strip.getByRole("button", { name: /^Chamfer/ }).click();
  await expect(row).toContainText("around");
  await expect(row.getByLabel("Size (mm)")).toBeFocused();
  await clickAt(page, [10, 4, 0.01]);
  await page.keyboard.type("0.5");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await made("chamfer"))?.feature.size, { timeout: 60_000 }).toBe(0.5);
  await expect(row).toHaveCount(0);

  // A click in the view still leaves the chat's box: the keys are the view's again.
  await page.locator(".chat-input textarea").click();
  await look(page);
  await clickAt(page, [0, 0, 20]);
  await expect(page.locator(".chat-input textarea")).not.toBeFocused();
});
