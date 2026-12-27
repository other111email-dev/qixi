/**
 * Batch 44 fx1: schematic keys go to the schematic the person sees. A second schematic opened and maximised, never
 * clicked: A opens the part search in it, not in the first one hidden behind it; back in the first, A opens it there.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=6155 npx playwright test b44-fx1-keys.spec.ts
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

restoreWorkspaceAfter();

const schematicOf = (page: Page, cell: string) => page.locator(`.schematic${byCell("data-cell", cell)}`);
const windowOf = (page: Page, cell: string) => page.locator(".dv-groupview", { has: schematicOf(page, cell) });
const chooser = (page: Page, cell: string) => schematicOf(page, cell).locator(".chooser");

test("a schematic just opened and maximised takes the keys, without a click in it", async ({ page }) => {
  const first = "fixture/rc_filter", second = "fixture/opamp_units";
  const c = await connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("prefs.set", { prefs: { workspace: { cells: [first, second] } } });
  c.close();
  await page.goto(`/?design=${encodeURIComponent(first)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(schematicOf(page, first).locator("canvas.viewer")).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await schematicOf(page, first).locator("canvas.viewer").click({ position: { x: 8, y: 8 } });

  // Its row in the Workspace opens it in a window of its own (what the Guide says to do first).
  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^opamp_units(,|$)/ }).first().click();
  await expect(schematicOf(page, second).locator("canvas.viewer")).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await windowOf(page, second).locator("button.dock-max").click();
  await expect(schematicOf(page, first)).toBeHidden();

  await page.keyboard.press("a");
  await expect(chooser(page, second)).toBeVisible();
  await expect(chooser(page, first)).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(chooser(page, second)).toHaveCount(0);

  // Ctrl+F too: the find of the window in front.
  await page.keyboard.press("Control+f");
  await expect(windowOf(page, second).getByRole("textbox", { name: "Find a part, pin or net in this cell" })).toBeFocused();
  await page.waitForTimeout(300); // Ctrl+F takes the focus again for 200 ms (WindowBar.tsx): not over the click below
  await page.keyboard.press("Escape");

  // Tiled again, the first one clicked: its keys are back.
  await windowOf(page, second).locator("button.dock-max").click();
  await schematicOf(page, first).locator("canvas.viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("a");
  await expect(chooser(page, first)).toBeVisible();
  await expect(chooser(page, second)).toHaveCount(0);
});
