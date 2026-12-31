/**
 * A direct link to a cell with no schematic opens its 3D (batch 51 item 3), as a click in the Workspace does; also after
 * a reload and Back. A cell that isn't there says so.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5412 npx playwright test -c qixi/playwright.config.ts --workers=1 b51-a-link-to-3d
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
type Client = { call(m: string, p: unknown): Promise<any>; close(): void }; // eslint-disable-line @typescript-eslint/no-explicit-any
const RUN = Date.now().toString(36).slice(-4);
const BOX = `e2e-link-box-${RUN}`, CIRCUIT = `e2e-link-circuit-${RUN}`;
const GONE = "This cell isn't in the knowledge base any more";
const square = { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };

test.beforeAll(async () => {
  const c = (await connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never)) as unknown as Client;
  await c.call("niulang.feature.add", { item: BOX, itemTitle: BOX, feature: { feature: "pad", title: "Block", sketch: square, length: 5 } });
  await c.call("cell.create", { name: CIRCUIT, project: "ecc83-pp", open: false });
  c.close();
});

const windows = (page: Page) => page.getByTestId("view-window");
/** One 3D window, on the box, with the box drawn; nowhere that the cell is gone. */
async function boxIn3D(page: Page) {
  await expect(windows(page)).toHaveCount(1, { timeout: 60_000 });
  // On a phone the row with the cell's name is in the menu, not in the window (Q0126).
  await expect(page.getByTestId("cell-pill").first()).toContainText(BOX, { timeout: 30_000 });
  await expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await expect(page.getByText(GONE)).toHaveCount(0);
  expect(new URL(page.url()).searchParams.get("design")).toBe(BOX);
}

test("a link to a mechanical cell opens its 3D, after a reload and Back too", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`/?design=${BOX}`);
  await boxIn3D(page);
  await expect(page.getByText("This cell has no schematic.").first()).toBeAttached();
  await page.waitForTimeout(1500); // the arrangement is saved a moment after a change: the reload brings it back
  await page.reload();
  await boxIn3D(page);
  await page.goto(`/?design=${CIRCUIT}`);
  await expect(page.locator(".app")).toHaveAttribute("data-design", CIRCUIT, { timeout: 60_000 });
  await expect(windows(page)).toHaveCount(0); // a cell with a schematic opens that
  await page.goBack();
  await boxIn3D(page);
});

test("on a phone the link opens the 3D in front", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 390, height: 780 });
  await page.goto(`/?design=${BOX}`);
  // Which part it is is said without opening a menu (one opened before its window is there closes when that comes).
  await expect(page.getByRole("button", { name: `Windows: 3D, ${BOX}` })).toBeVisible({ timeout: 60_000 });
  // The window's row, with the cell's name, is under the tool button on a phone (Q0126).
  await page.getByRole("button", { name: /^Tools:/ }).click({ timeout: 60_000 });
  await boxIn3D(page);
  await expect(windows(page)).toBeVisible();
});

test("a link to a cell that isn't there says so, and opens no 3D", async ({ page }) => {
  await page.goto(`/?design=e2e-link-never-${RUN}`);
  await expect(page.getByText(GONE).first()).toBeVisible({ timeout: 60_000 });
  await expect(windows(page)).toHaveCount(0);
});
