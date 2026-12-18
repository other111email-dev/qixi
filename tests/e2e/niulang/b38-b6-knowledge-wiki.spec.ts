/**
 * Batch 38 b6 (Qixi Q0043): the Knowledge wiki in Niulang, the same window as Zhinü's. Ben, 2026-12-15: "for knowledge
 * wiki, can you make sure same applies to niulang?". The fixture's ecc83-in-enclosure has interfaces (its board's
 * mounting holes on the enclosure's standoffs): 📖 Knowledge under it opens the wiki; Interfaces lists them; an
 * interface's page has its infobox with Show in 3D in its In Qixi row; Show in 3D leaves the camera where it was.
 * Screenshots (light and dark) go to $B6_SHOTS when set. Nothing is written; the Workspace list is put back.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5840 npx playwright test -c niulang/playwright.config.ts --workers=1 b38-b6-knowledge-wiki.spec.ts
 */
import { expect, test } from "@playwright/test";
import { cellRow, keepInWorkspace, setWorkspace, showWorkspace } from "./workspace.ts";

const SHOTS = process.env["B6_SHOTS"];
const ITEM = "ecc83-in-enclosure";
let before: string[] | undefined;
test.afterEach(async () => {
  if (before) await setWorkspace(before);
  before = undefined;
});

test("📖 Knowledge under a cell opens the wiki: Interfaces, an interface's page with Show in 3D", async ({ page }) => {
  test.setTimeout(180_000);
  before = await keepInWorkspace([ITEM]);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${ITEM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const tree = await showWorkspace(page);
  const row = cellRow(page, "ECC83 board in its enclosure");
  await expect(row).toBeVisible({ timeout: 30_000 });
  const under = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 board in its enclosure"])').first();
  const knowledge = under.locator('[role="treeitem"][aria-level="2"][aria-label="Knowledge"]');
  await expect(knowledge).toBeVisible();
  if (SHOTS) await page.locator(".nl-workspace").screenshot({ path: `${SHOTS}/niulang-tree-light.png` });
  await knowledge.click();

  const wiki = page.locator(".wiki");
  await expect(wiki).toBeVisible({ timeout: 15_000 });
  const interfaces = wiki.getByRole("button", { name: /^Interfaces/ });
  await expect(interfaces).toBeVisible();
  await interfaces.click();
  const first = wiki.locator(".wiki-item").first();
  await expect(first).toBeVisible();
  await first.click();
  await expect(wiki.locator(".wiki-infobox")).toContainText("Interface");
  const show = wiki.locator(".wiki-ib-pills").getByRole("button", { name: "Show in 3D" });
  await expect(show).toBeVisible();
  if (SHOTS) await wiki.screenshot({ path: `${SHOTS}/niulang-interface-light.png` });
  const camera = async () => JSON.stringify(await page.evaluate(() => (window as unknown as { niulangTest?: { camera(): unknown } }).niulangTest?.camera()));
  const cam = await camera();
  await show.click();
  await page.waitForTimeout(500);
  expect(await camera()).toBe(cam);
  if (SHOTS) {
    await page.evaluate(() => { localStorage.setItem("niulang.theme", "dark"); document.documentElement.setAttribute("data-theme", "dark"); });
    await wiki.screenshot({ path: `${SHOTS}/niulang-interface-dark.png` });
  }
});
