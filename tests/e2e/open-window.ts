/**
 * Opening a design's windows in e2e specs since batch 23 item 4 (Zhinü D0440): Board, BOM, Interconnect and Faults
 * have no top-bar buttons any more. They open from Items (the node), find a command (Shift+?, then words) and their
 * keys. Specs that only need the window open use find a command (it works with or without a board, like the old
 * buttons did); items.spec.ts covers the Items nodes.
 */
import { expect, type Page } from "@playwright/test";

/** Run a command by its title through find a command ("Layout viewer", "BOM & configs", "Interconnect table", "Faults"). */
export async function runCommand(page: Page, title: string) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press("Shift+?");
  const find = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(find).toBeVisible();
  await find.getByLabel("Type what you want").fill(title);
  await find.getByRole("option").filter({ hasText: title }).first().click();
  await expect(find).toHaveCount(0);
}

export const openBoardViewer = (page: Page) => runCommand(page, "Layout viewer");
/** The cell's own BOM table: BOM & configs (Qixi Q0022) at Edit variants, since batch 54 (Q0115) beside What's in it and To buy. */
export async function openBomTable(page: Page) {
  await runCommand(page, "BOM & configs");
  await page.locator('.bc[aria-label="BOM & configs"]').getByRole("button", { name: "Edit variants" }).click();
}
export const openFaults = (page: Page) => runCommand(page, "Faults");
/** The Netlist window (batch 35 n2, Zhinü D0517; the "Interconnect table" command before). */
export const openNetlist = (page: Page) => runCommand(page, "Netlist");
/** The old Interconnect table: the Netlist window grouped by Connector / board, scope The system (D0517). */
export async function openInterconnect(page: Page) {
  await openNetlist(page);
  await page.getByTestId("netlist-group-connector").click();
  await page.getByTestId("netlist-scope-system").click();
}

/**
 * The cell's Whiteboards window from the Workspace (batch 25 c1, Zhinü D0453): its Whiteboards row (the draw bar's
 * Whiteboards button is gone). Like the button, it makes "Whiteboard 1" when the cell has none (D0348).
 */
export async function openWhiteboards(page: Page) {
  // A whiteboard is a view of the cell (Qixi Q0031): its Whiteboard row, or Add a view… › Whiteboard when it has none.
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Schematic/ }).first()).toBeVisible({ timeout: 20_000 });
  const row = tree.getByRole("treeitem", { name: /^Whiteboard(,|$)/ }).first();
  if (await row.count()) await row.click();
  else {
    await tree.getByTestId("tree-link-add-view").first().click();
    await page.locator(".ctx-menu").getByRole("menuitem", { name: "Whiteboard" }).click();
  }
  await expect(page.locator(".whiteboard-panel")).toBeVisible();
}

/**
 * The Checks card (DRC, LVS, the layout review) on the layout editor's board (batch 28 e7, Zhinü D0492): shown when
 * asked for, no longer in the side panel. Waits for the editor, then its command.
 */
export async function openLayoutChecks(page: Page) {
  await expect(page.locator(".layout-editor").first()).toBeVisible({ timeout: 60_000 });
  await runCommand(page, "Show / hide checks");
  await expect(page.locator(".layout-cards .check-pane").first()).toBeVisible({ timeout: 30_000 });
}
