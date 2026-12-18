/**
 * Parameters (=) and the section view (Shift+S), batch 20 item C (Niulang D0164, D0165, D0168), on a 20 mm cube whose
 * height is bound to a parameter:
 *  - = opens the parameters table under the view; changing `h` there rebuilds the cube; a bad expression is refused
 *    in words; a configuration chip switches the size; Esc closes it. The part card shows its mass.
 *  - Shift+S cuts the view (the strip shows Section), the row's Y chip and typed offset move the cut, a cap is drawn
 *    per body, Esc leaves it.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5323 npx playwright test -c niulang/playwright.config.ts --workers=1 params-section.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type Tree = { tree: { result?: { volume?: number } } };

async function makeCube(item: string) {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item, itemTitle: `Params cube ${item}`, feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  await ben.call("niulang.params.set", { item, set: { h: "20 mm" }, material: "PLA", configuration: { name: "short", values: { h: "5 mm" } } });
  await ben.call("niulang.feature.edit", { feature: `${item}-pad-1`, set: { length: "h" } });
  return ben;
}
async function open(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
}
const volume = async (ben: Call, item: string) => ((await ben.call("niulang.body.get", { item })) as Tree).tree.result?.volume ?? 0;

test("Niulang: = opens the parameters table; a change rebuilds; a configuration switches the size", async ({ page }) => {
  test.setTimeout(240_000);
  const item = "e2e-params";
  const ben = await makeCube(item);
  await open(page, item);
  await expect(page.getByTestId("key-strip")).not.toContainText("Parameters"); // hidden from the strip (Niulang D0189); the key and the hotkey index stay
  await page.keyboard.press("=");
  const table = page.getByTestId("params-table");
  await expect(table).toBeVisible();
  await expect(table.getByTestId("param-row")).toHaveCount(1);
  await expect(table.getByTestId("param-value")).toHaveText("20 mm");

  // h = 30 mm, Enter: the cube is rebuilt 30 mm tall.
  const h = table.getByLabel("h expression");
  await h.fill("30 mm");
  await h.press("Enter");
  await expect(table.getByTestId("param-value")).toHaveText("30 mm");
  await expect.poll(() => volume(ben, item), { timeout: 60_000 }).toBeCloseTo(20 * 20 * 30, 3);

  // A unit mismatch is refused in words; nothing changes.
  await h.fill("30 mm + 2");
  await h.press("Enter");
  await expect(page.getByTestId("params-error")).toContainText("the units don't match");
  expect(await volume(ben, item)).toBeCloseTo(20 * 20 * 30, 3);

  // A new parameter from the add row.
  await table.getByTestId("param-add").fill("wall = 2 mm");
  await table.getByTestId("param-add").press("Enter");
  await expect(table.getByTestId("param-row")).toHaveCount(2);

  // The configuration chip: 5 mm tall; own values: back to 30.
  await table.getByTestId("param-configs").getByRole("button", { name: "short" }).click();
  await expect.poll(() => volume(ben, item), { timeout: 60_000 }).toBeCloseTo(20 * 20 * 5, 3);
  await table.getByTestId("param-configs").getByRole("button", { name: "own values" }).click();
  await expect.poll(() => volume(ben, item), { timeout: 60_000 }).toBeCloseTo(20 * 20 * 30, 3);

  // Esc closes it; the part card shows the mass (PLA, 1.24 g/cm³: 14.88 g).
  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await expect(table).toHaveCount(0);
  await page.getByTestId("item-header").click();
  await expect(page.getByTestId("card-mass")).toContainText("14.88 g (PLA)");
  ben.close();
});

test("Niulang: Shift+S cuts the view with a plane, capped; Y and a typed offset move it; Esc leaves", async ({ page }) => {
  test.setTimeout(240_000);
  const item = "e2e-section";
  const ben = await makeCube(item);
  await open(page, item);
  const viewer = page.getByTestId("viewer");
  await expect(page.getByTestId("key-strip")).toContainText("Section");
  await page.keyboard.press("Shift+S");
  const row = page.getByTestId("section-row");
  await expect(row).toBeVisible();
  // Along Z through the middle of the 20 mm cube.
  await expect.poll(async () => JSON.parse((await viewer.getAttribute("data-section")) || "null")).toEqual({ normal: [0, 0, 1], offset: 10 });
  const caps = () => page.evaluate(() => (window as unknown as { niulangTest?: { section?(): { caps: number } | undefined } }).niulangTest?.section?.()?.caps);
  if (await caps() !== undefined) expect(await caps()).toBe(1);
  await page.screenshot({ path: "test-results/section-z.png" });

  await row.getByRole("button", { name: "Y", exact: true }).click();
  await expect.poll(async () => JSON.parse((await viewer.getAttribute("data-section")) || "null")?.normal).toEqual([0, 1, 0]);
  const box = row.getByLabel("Offset (mm)");
  await box.fill("4");
  await box.press("Enter");
  await expect.poll(async () => JSON.parse((await viewer.getAttribute("data-section")) || "null")?.offset).toBe(4);
  await row.getByRole("button", { name: "Flip" }).click();
  await expect.poll(async () => JSON.parse((await viewer.getAttribute("data-section")) || "null")).toEqual({ normal: [0, -1, 0], offset: -4 });
  await page.screenshot({ path: "test-results/section-y-flipped.png" });

  await page.locator("body").click({ position: { x: 5, y: 5 } }).catch(() => undefined);
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  await expect(viewer).toHaveAttribute("data-section", "");
  ben.close();
});
