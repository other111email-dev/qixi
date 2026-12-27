/**
 * Batch 14 items 11, 15, 23 and 26 (D0336–D0338), in a real browser:
 * - the board opens as its own window beside the main views, never as a tab in Items / Files' window (also when
 *   only side windows are open), and an agent's open of the board does the same;
 * - the Workspace shows the board's view row with its technology, Add a view… › Layout when none (batch 35 z1 rewrite,
 *   Q0029); the layout window's Checks show DRC;
 * - the board's 3D Top / Bottom look straight down / up;
 * - the schematic window's Netlist opens the nets table (n1: Outputs ▾ went).
 * Written in the daytime batch; the coordinator runs it with the full e2e at night.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ITEMS_DESIGNS, makeItemsDesigns } from "../../packages/server/src/items-fixture.ts";
import { addonsOn } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function openDesign(page: Page, id: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id });
  c.close();
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
}
const itemsTab = (page: Page) => page.locator('[data-files-tab="workspace"]');
const row = (page: Page, name: RegExp) => page.getByRole("treeitem", { name }).first();
/** The window (dockview group) holding a tab. */
const groupOf = (page: Page, tab: string | RegExp) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: tab }) });

test("the board opens beside the schematic, not in Items / Files' window, even with Items in front", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await makeItemsDesigns(c);
  c.close();
  await openDesign(page, ITEMS_DESIGNS.pkg);
  await itemsTab(page).click();
  await row(page, /^Package layout/).click();
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  // Its own window: the Files window keeps just its one tab (Workspace and Files inside it, D0462).
  await expect(groupOf(page, "Files").locator(".dv-tab")).toHaveCount(1);
  await expect(page.locator(".dv-groupview", { has: page.locator(".board-panel") }).locator(".files-tab")).toHaveCount(0);

  // Close every main view (Ben's case: only Items / Files and Chat left): the board opens between the side windows.
  const mains = page.locator(".dv-groupview").filter({ hasNot: page.locator(".dv-tab", { hasText: /^(Workspace|Files|Chat)$/ }) }).filter({ hasNot: page.locator(".files-tab") });
  for (let k = 0; k < 8 && (await mains.count()); k++) await mains.first().getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".board-panel")).toHaveCount(0);
  await itemsTab(page).click();
  await row(page, /^Package layout/).click();
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await expect(groupOf(page, "Files").locator(".dv-tab")).toHaveCount(1);
});

// Rewritten in batch 35 z1: since batch 34 w1 (Qixi Q0029) the Workspace lists a cell's views only; the checks and the
// outputs are in the layout and schematic windows' rows (view-bar.tsx). Batch 35 n1 turned the schematic's Outputs ▾ into
// Netlist + Export… (D0516); the coordinator updated this test at the merge.
test("Workspace: a board's view row shows its technology; the layout window's Checks show DRC; the schematic's Netlist opens the nets", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await makeItemsDesigns(c);
  await c.call("cell.open", { id: ITEMS_DESIGNS.pkg });
  await c.call("cell.export", {});
  c.close();
  await openDesign(page, ITEMS_DESIGNS.pkg);
  await itemsTab(page).click();
  // The layout's view row: its word for a package and the technology as its note; no Checks or Outputs rows.
  await expect(row(page, /^Package layout, .*4-layer substrate/)).toBeVisible();
  await expect(row(page, /^(Checks|Outputs)(,|$)/)).toHaveCount(0);
  await row(page, /^Package layout/).click();
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  // The layout window's Checks: the DRC + LVS card over the board. The card is the layout add-on's (D0127); with it
  // off (the core-only pass) the window has no Checks chip at all (batch 35 fix K).
  const layoutChecks = page.locator(".win-bar.layout-row").first().getByTestId("view-bar-checks");
  if (addonsOn("layout")) {
    await layoutChecks.click();
    await expect(page.locator(".check-pane.layout-checks")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(".check-pane.layout-checks").getByRole("button", { name: /^(Check|Check again|Checking…)/ })).toBeVisible();
  } else {
    await expect(page.locator(".win-bar.layout-row").first()).toBeVisible();
    await expect(layoutChecks).toHaveCount(0);
  }

  // The schematic window's Netlist (n1, D0516: Outputs ▾ went; the BOM is BOM & configs' own) → the nets table.
  const bar = page.locator(`.win-bar${byCell("data-cell", ITEMS_DESIGNS.pkg)}[data-kind="schematic"]`).first();
  await expect(bar.getByTestId("view-bar-outputs")).toHaveCount(0);
  await bar.getByTestId("view-bar-netlist").click();
  await expect(page.locator('.table-viewer[data-table="nets"]')).toBeVisible({ timeout: 10_000 });
  // "Show the file" (bom.csv as raw text) left with the tree's Outputs row: the CSV is in Files (Show in Files).
});

// Rewritten in batch 35 z1: Start a layout… is Add a view… › Layout since batch 34 w1 (Q0029). Only the menu is looked
// at: picking it would start a board in the shared fixture.
test("a cell without a layout offers Add a view… › Layout", async ({ page }) => {
  test.skip(!addonsOn("layout"), "the layout add-on is off");
  await openDesign(page, "fixture/rc_filter");
  await itemsTab(page).click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  const cell = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="rc_filter"])').first();
  await expect(cell.getByRole("treeitem", { name: /^Schematic/ })).toBeVisible({ timeout: 20_000 });
  await expect(cell.getByRole("treeitem", { name: /^(Layout|Start a layout…)(,|$)/ })).toHaveCount(0);
  await cell.getByTestId("tree-link-add-view").click();
  await expect(page.locator(".ctx-menu").getByRole("menuitem", { name: "Layout" })).toBeVisible();
  await page.keyboard.press("Escape");
});

test("3D Top looks straight down, Bottom straight up", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await makeItemsDesigns(c);
  c.close();
  await openDesign(page, ITEMS_DESIGNS.pkg);
  await itemsTab(page).click();
  await row(page, /^Package layout/).click();
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await page.locator(".board-panel").getByRole("button", { name: "3D" }).click();
  const overlay = page.locator(".board-overlay");
  await expect(overlay).toHaveAttribute("data-camera", /tx/, { timeout: 20_000 });
  const cam = async () => JSON.parse((await overlay.getAttribute("data-camera"))!) as Record<string, number>;
  const straight = (c: Record<string, number>, up: boolean) => {
    const dz = c["z"]! - c["tz"]!, off = Math.hypot(c["x"]! - c["tx"]!, c["y"]! - c["ty"]!);
    expect(up ? dz : -dz).toBeGreaterThan(0);
    expect(off / Math.abs(dz)).toBeLessThan(0.001); // under 0.06°
  };
  straight(await cam(), true);
  await page.getByRole("button", { name: "Flip board" }).click();
  await expect.poll(async () => (await cam())["z"]! < 0).toBe(true);
  straight(await cam(), false);
});
