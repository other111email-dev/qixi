/**
 * Niulang's workspace in the e2e specs (batch 25 L9 and c16, Niulang 0218, 0219): the Workspace tab of the Files
 * window, a cell's row, and its right-click menu (New assembly…, Add a part…, Add to <assembly>).
 */
import { expect, type Page } from "@playwright/test";
import { connectSession } from "@zhinu/core";

/**
 * Keep these cells in Ben's Workspace (`prefs.workspace.niulang`, batch 30 e3, Niulang 0228), through the session, for a
 * spec that looks at them in the tree: the Workspace is the person's list, not every cell, and specs share one server.
 */
export async function keepInWorkspace(ids: string[]): Promise<string[]> {
  const port = Number(process.env.NIULANG_E2E_PORT ?? 5203);
  const c = await connectSession(`ws://localhost:${port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  try {
    const p = await c.call("prefs.get", {});
    const now = p.workspace?.niulang ?? [];
    await c.call("prefs.set", { prefs: { workspace: { ...p.workspace, niulang: [...now, ...ids.filter((x) => !now.includes(x))] } } });
    return now;
  } finally {
    c.close();
  }
}

/** Put Niulang's Workspace list back (a spec's afterEach, with what keepInWorkspace returned). */
export async function setWorkspace(ids: string[]) {
  const port = Number(process.env.NIULANG_E2E_PORT ?? 5203);
  const c = await connectSession(`ws://localhost:${port}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  try {
    const p = await c.call("prefs.get", {});
    await c.call("prefs.set", { prefs: { workspace: { ...p.workspace, niulang: ids } } });
  } finally {
    c.close();
  }
}

/** The Files window, opened from the bar unless it is open (open at first since batch 34 d1; a narrow window or a spec may have closed it). */
export async function openFilesWindow(page: Page) {
  const tabs = page.getByRole("tablist", { name: "Workspace and Files" });
  // Connected first: the bar shown while connecting has a Files button that does nothing yet.
  await expect(page.locator("header.bar .conn-live")).toBeVisible({ timeout: 20_000 });
  if (!(await tabs.count())) await page.locator("header.bar").getByRole("button", { name: "Show files", exact: true }).click();
  await expect(tabs).toBeVisible();
}

/** The Files window on its Workspace tab; the workspace's tree. */
export async function showWorkspace(page: Page) {
  await openFilesWindow(page);
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree).toBeVisible();
  return tree;
}

/** A cell's (first) row in the workspace, by its name. */
export const cellRow = (page: Page, title: string) => page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: new RegExp(`^${title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(,|$)`) }).first();

/**
 * The cell's row in the Workspace, adding it through Find a cell… when it isn't listed: the Workspace is the person's
 * list since batch 30 e3 (Niulang 0228), not every cell, and a pick only adds (e6).
 */
export async function ensureInWorkspace(page: Page, title: string) {
  await showWorkspace(page);
  const row = cellRow(page, title);
  if (await row.isVisible()) return row;
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.fill(title);
  await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [role="option"]').filter({ hasText: title }).first().click();
  await expect(row).toBeVisible();
  return row;
}

/** Right-click a cell in the workspace and pick a menu entry. */
export async function cellMenu(page: Page, title: string, entry: string | RegExp) {
  await ensureInWorkspace(page, title);
  await cellRow(page, title).click({ button: "right" });
  await page.getByRole("menuitem", { name: entry }).click();
}
