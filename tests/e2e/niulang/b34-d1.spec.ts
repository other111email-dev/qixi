/**
 * Batch 34 d1 (t5, t10): Niulang opens with the Files window showing, as Zhinü does, on the Workspace tab the first
 * time (Ben, 2026-12-12: "can you have the side workspace tab open by default just like in zhinu"); and the 3D
 * window's feature pane has no box repeating the cell's name ("part · N features" is in its filter line; Ben: "the box
 * saying "Cube pyramid (test)" is redundant since already says in that top dropdown").
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5850 npx playwright test -c niulang/playwright.config.ts b34-d1 --workers=1
 * D1_SHOTS=<dir> also saves screenshots for the report.
 */
import { expect, type Page, test } from "@playwright/test";

const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
const shots = process.env["D1_SHOTS"];

test("first start: the Files window is open on the Workspace tab, beside a 3D window that keeps its room", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const tabs = page.getByRole("tablist", { name: "Workspace and Files" });
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeVisible();
  await expect(page.locator("header.bar").getByRole("button", { name: "Show files", exact: true })).toHaveAttribute("aria-pressed", "true");
  // Left of the 3D window, at its side width; the 3D window keeps most of the room.
  const files = (await page.locator(".dv-groupview", { has: tabs }).boundingBox())!;
  const viewer = (await page.getByTestId("viewer").boundingBox())!;
  expect(files.x + files.width).toBeLessThanOrEqual(viewer.x);
  expect(files.width).toBeLessThan(300);
  expect(viewer.width).toBeGreaterThan(400);
  if (shots) await page.screenshot({ path: `${shots}/start-light.png` });
});

test("closed, then reloaded: open again (Zhinü remembers no closed state either); the last-used tab is kept", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const tabs = page.getByRole("tablist", { name: "Workspace and Files" });
  await tabs.getByRole("tab", { name: "Files" }).click();
  await page.locator(".dv-groupview", { has: tabs }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(tabs).toHaveCount(0);
  await page.reload();
  await loaded(page);
  await expect(tabs).toBeVisible();
  await expect(tabs.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
});

test("a narrow window starts without it, as Zhinü (900 px and under)", async ({ page }) => {
  await page.setViewportSize({ width: 880, height: 760 });
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await expect(page.getByRole("tablist", { name: "Workspace and Files" })).toHaveCount(0);
});

test("the feature pane: no box with the cell's name; 'part · N features' in the filter line, a click opens the cell's card", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const view = page.locator(".dv-groupview", { has: page.getByTestId("viewer") });
  const pane = view.getByRole("complementary", { name: "Features" });
  // The name is in the cell pill above, once.
  await expect(view.getByTestId("cell-pill")).toContainText("ECC83 enclosure");
  await expect(pane.getByText("ECC83 enclosure", { exact: true })).toHaveCount(0);
  const kind = pane.getByTestId("item-kind");
  await expect(kind).toHaveText(/^part · \d+ features?$/);
  // On the filter's line.
  const head = pane.locator(".nl-pane-head");
  await expect(head.getByTestId("item-kind")).toBeVisible();
  const [kb, fb] = [(await kind.boundingBox())!, (await head.getByRole("searchbox").boundingBox())!];
  expect(Math.abs(kb.y + kb.height / 2 - (fb.y + fb.height / 2))).toBeLessThan(8);
  // Hide (‹) on the same line too, not wrapped under it.
  const hb = (await head.getByRole("button", { name: "Hide the features" }).boundingBox())!;
  expect(Math.abs(hb.y + hb.height / 2 - (fb.y + fb.height / 2))).toBeLessThan(8);
  if (shots) await pane.screenshot({ path: `${shots}/pane-light.png` });
  // A click opens the cell's card, as the box did.
  await page.getByTestId("item-header").click();
  await expect(page.getByTestId("item-card")).toBeVisible();
  await expect(page.getByTestId("item-header")).toHaveAttribute("aria-pressed", "true");
  if (shots) {
    await page.evaluate(() => localStorage.setItem("niulang.theme", "dark"));
    await page.addInitScript(() => localStorage.setItem("niulang.theme", "dark"));
    await page.reload();
    await loaded(page);
    await page.screenshot({ path: `${shots}/start-dark.png` });
  }
});

test("an assembly: its longer kind takes its own line above the filter, nothing cut off", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-in-enclosure");
  await loaded(page);
  const pane = page.locator(".dv-groupview", { has: page.getByTestId("viewer") }).getByRole("complementary", { name: "Features" });
  const kind = pane.getByTestId("item-kind");
  await expect(kind).toHaveText(/^assembly · \d+ parts · \d+ mates$/);
  const [kb, pb] = [(await kind.boundingBox())!, (await pane.boundingBox())!];
  expect(kb.x + kb.width).toBeLessThanOrEqual(pb.x + pb.width);
  // The filter and Hide (‹) together on the next line.
  const [fb, hb] = [(await pane.getByRole("searchbox").boundingBox())!, (await pane.getByRole("button", { name: "Hide the features" }).boundingBox())!];
  expect(fb.y).toBeGreaterThan(kb.y + kb.height - 2);
  expect(Math.abs(hb.y + hb.height / 2 - (fb.y + fb.height / 2))).toBeLessThan(8);
  if (shots) await pane.screenshot({ path: `${shots}/pane-assembly-light.png` });
});
