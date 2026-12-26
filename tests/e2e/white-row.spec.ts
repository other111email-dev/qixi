/**
 * Batch 26 group D (Zhinü D0469, D0470): the white row under the purple bar (d7: Find takes a mouse click; the cell
 * pill opens the cell search), one pill for cell and page (d17), the layout window's row (d11), Fit in the bottom
 * toolbar (d16), and the Workspace's cells sorted by last used with × (d4). N4's page rows in the Workspace left with
 * Q0029 (batch 34): pages are in the cell pill's list.
 */
import { byCell, cellIdNow, cellIdRe, expectCell } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expectCell(page, design, 30_000);
  await expect(page.locator(`.schematic${byCell("data-cell", await cellIdNow(design))} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
}
const rowOf = (page: Page, cell: string) => page.locator(`.win-row[data-kind="schematic"]${byCell("data-cell", cell)}`);
const list = (page: Page) => page.locator('[role="listbox"][aria-label="Cells and pages"]');

restoreWorkspaceAfter();

test("d7: the purple bar holds no field; Find takes a mouse click; the cell pill opens the search", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  // The purple bar (the window's title tab) says Schematic and holds no field.
  const tab = page.locator(".dv-tab", { hasText: "Schematic" }).first();
  await expect(tab).toBeVisible();
  await expect(tab.locator("input")).toHaveCount(0);
  const row = rowOf(page, "fixture/rc_filter");
  await expect(row.locator(".win-cell-name")).toHaveText("rc_filter");
  // A mouse click (not Ctrl+F) goes into Find; typing and Enter make a pill.
  const find = row.getByLabel("Find a part, pin or net in this cell");
  await find.click();
  await expect(find).toBeFocused();
  await page.keyboard.type("R1");
  await page.keyboard.press("Enter");
  await expect(row.locator(".win-pill")).toHaveCount(1);
  // The pill is a .chip; a click opens the search with its field at the top of the list, focused.
  await expect(row.locator(".win-cell")).toHaveClass(/\bchip\b/);
  await row.locator(".win-cell").click();
  const field = page.getByRole("combobox", { name: "Open a cell or page in this window" });
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-controls", (await list(page).getAttribute("id"))!); // combobox → listbox (ARIA)
  await expect(list(page).locator('[data-section="workspace"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toHaveCount(1);
  // A click into the list's field keeps it open; Esc closes it.
  await field.click();
  await expect(list(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
});

test("d16: Fit F is in the schematic's bottom toolbar and fits", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const strip = page.getByRole("toolbar", { name: "Keys for Schematic" });
  const fit = strip.getByRole("button", { name: /^Fit/ });
  await expect(fit).toBeVisible();
  await expect(fit.locator("kbd")).toHaveText("F");
  const canvas = page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) canvas.viewer').first();
  await canvas.click({ position: { x: 6, y: 6 } });
  await page.keyboard.press("Home");
  let fitted = "";
  await expect.poll(async () => {
    const v = (await canvas.getAttribute("data-view")) ?? "";
    const same = v === fitted;
    fitted = v;
    return same;
  }).toBe(true);
  await page.mouse.move(300, 300);
  await page.mouse.wheel(0, -400);
  await expect(canvas).not.toHaveAttribute("data-view", fitted);
  await fit.click();
  await expect(canvas).toHaveAttribute("data-view", fitted);
});

test("d17, N4: one pill for cell and page; pages are rows under their cell in its list; the Workspace has no page rows (Q0029)", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  const id = "demo/complex_hierarchy";
  await open(page, id);
  const row = rowOf(page, id);
  // Page 1: "page 1" written out after the cell's name.
  await expect(row.locator(".win-cell-page")).toHaveText(/page 1$/);
  // Ben's examples find a page; the page row sits right under its cell, "page 2" in grey then its name.
  await row.locator(".win-cell").click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  await page.keyboard.type("complex hierarchy p2");
  const rows = list(page).locator('[role="option"]');
  const first = rows.first();
  await expect(first).toHaveAttribute("data-value", id);
  await expect(rows.nth(1)).toHaveAttribute("data-section", "page");
  await expect(rows.nth(1).locator(".bar-drop-sub")).toHaveText("page 2");
  await expect(rows.nth(1)).toHaveAttribute("aria-selected", "true"); // the page is what Enter opens
  await page.keyboard.press("Enter");
  await expect(row.locator(".win-cell-page")).toContainText("page 2");
  // Back to page 1: a word of the cell and "page 1".
  await row.locator(".win-cell").click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  await page.keyboard.type("complex page 1");
  await page.keyboard.press("Enter");
  await expect(row.locator(".win-cell-page")).toHaveText(/page 1$/);
  // Every page is in the pill's list, numbered: "page 1" and "page 2" in grey after the cell.
  await row.locator(".win-cell").click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  const pages = list(page).locator('[role="option"][data-section="page"]');
  await expect(pages.locator(".bar-drop-sub", { hasText: /^page 1$/ })).toHaveCount(1);
  await expect(pages.locator(".bar-drop-sub", { hasText: /^page 2$/ })).toHaveCount(1);
  await page.keyboard.press("Escape");
  // The Workspace (N4's numbered page rows, rewritten in batch 35 fixT): since batch 34 w1 (Qixi Q0029) a cell's rows
  // are its views only, no children, so its Schematic row has no page rows (a page count may be a muted note on it); the pages are the
  // pill's (above).
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await expect(tree.getByRole("treeitem", { name: /^Schematic/ }).first()).toBeVisible();
  await expect(tree.getByRole("treeitem", { name: /^page \d+ · / })).toHaveCount(0);
});

test("d4: the Workspace's cells by last used, with when and a × that takes a cell off", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await open(page, "fixture/label_on_wire");
  await page.getByRole("tab", { name: "Workspace" }).or(page.locator(".dv-tab", { hasText: "Workspace" })).first().click();
  const tops = page.locator(".items .items-row.top");
  // The cell opened last comes first.
  await expect(tops.first()).toContainText("label_on_wire");
  const other = page.locator(".items .items-row.top", { hasText: "rc_filter" });
  if (await other.count()) {
    await expect(other).toHaveAttribute("title", /opened/);
    await other.hover();
    const x = other.getByRole("button", { name: /Remove .* from the Workspace/ });
    await expect(x).toBeVisible();
    await x.click();
    await expect(page.locator(".items .items-row.top", { hasText: "rc_filter" })).toHaveCount(0);
  }
});

test("d11, d16: the layout window's row: cell pill, 2D / 3D, Top side, Find; no New layout view, no Find or Fit buttons; Fit in its bottom toolbar", async ({ page }) => {
  test.skip(!addonsOn("layout"), "layout add-on off");
  test.skip(!existsSync("/usr/share/kicad/demos/ecc83"), "KiCad demos not installed");
  await open(page, "demo/ecc83");
  await openBoardViewer(page);
  const panel = page.locator(".board-panel").first();
  const row = panel.locator(".toolbar");
  await expect(row.locator(".win-cell")).toBeVisible({ timeout: 30_000 });
  await expect(row.locator(".win-cell")).not.toContainText("Layout");
  for (const name of ["2D", "3D"]) await expect(row.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(row.getByRole("button", { name: "Flip board" })).toBeVisible();
  await expect(row.getByLabel("Find a part, pin or net in this cell")).toBeVisible();
  // Open…, JLC files and Remove layout left the row (batch 28 e5, D0489); Export… and View only are in it.
  await expect(row.getByRole("button", { name: "Open…" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Export…" })).toBeVisible();
  await expect(row.getByRole("button", { name: "View only" })).toBeVisible();
  await expect(row.getByRole("button", { name: "New layout view" })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Find", exact: true })).toHaveCount(0);
  await expect(row.getByRole("button", { name: "Fit", exact: true })).toHaveCount(0);
  await expect(panel.locator(".key-strip").getByRole("button", { name: /^Fit/ })).toBeVisible({ timeout: 30_000 });
  // The purple bar says Layout.
  await expect(page.locator(".dv-tab", { hasText: "Layout" }).first()).toBeVisible();
  // Find takes a mouse click here too.
  const find = row.getByLabel("Find a part, pin or net in this cell");
  await find.click();
  await expect(find).toBeFocused();
  // A find pill here is one pill: its text and × borderless inside it, not the toolbar's buttons (review 3).
  await page.keyboard.type("U1");
  await page.keyboard.press("Enter");
  const pill = row.locator(".win-pill").first();
  await expect(pill).toBeVisible();
  for (const half of [pill.locator(".win-pill-text"), pill.locator(".win-pill-x")]) {
    expect(await half.evaluate((el) => getComputedStyle(el).borderTopStyle)).toBe("none");
    expect((await half.boundingBox())!.height).toBeLessThan(30);
  }
  if (process.env["D_SHOTS"]) await panel.locator(".toolbar").screenshot({ path: `${process.env["D_SHOTS"]}/real-3-layout-find-pill.png` });
});

test("review 5, 12: closing the pill's search gives the focus back to the pill; a new window's search closes on a click too", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const row = rowOf(page, "fixture/rc_filter");
  const cellPill = row.locator(".win-cell");
  await cellPill.click();
  await expect(list(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(cellPill).toBeFocused();
  // Picking with Enter: the focus is back on the pill too.
  const field = page.getByRole("combobox", { name: "Open a cell or page in this window" });
  await cellPill.click();
  await expect(field).toBeFocused();
  await page.keyboard.type("rc filt");
  await expect(list(page).locator('[role="option"][aria-selected="true"]')).toHaveAttribute("data-value", cellIdRe("fixture/rc_filter"));
  await page.keyboard.press("Enter");
  await expect(list(page)).toHaveCount(0);
  await expect(row.locator(".win-cell")).toBeFocused();
  // ↓ moves the combobox's active row (ARIA: the field names the row it is on).
  await cellPill.click();
  await expect(field).toBeFocused();
  await expect(field).toHaveAttribute("aria-expanded", "true");
  await page.keyboard.press("ArrowDown");
  const active = await field.getAttribute("aria-activedescendant");
  await expect(list(page).locator(`[role="option"][id="${active}"]`)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Escape");
  // A new, empty window: its search opens by itself, and closes like any menu (batch 31 f6, superseding review 12's
  // "stays open"): a click on its "No cell open" pill closes it, another opens it again.
  await page.locator('button.icon[aria-label="Schematic"]').click();
  const empty = page.locator('.win-row[data-kind="schematic"][data-cell=""] .win-cell');
  await expect(empty).toContainText("No cell open");
  await expect(list(page)).toHaveCount(1);
  await empty.click();
  await expect(list(page)).toHaveCount(0);
  await empty.click();
  await expect(list(page)).toHaveCount(1);
});

test("review 6, 2 (batch 27 e3): Find a cell lists on a click and ignores ↓ Enter once closed; Enter on a Workspace row's × only removes it", async ({ page }) => {
  // Both cells in the Workspace (set through the session: this spec doesn't lean on what others left).
  const c = await connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" } satisfies Actor, WebSocket as never);
  const before = (await c.call("prefs.get", {})).workspace?.cells ?? [];
  await c.call("prefs.set", { prefs: { workspace: { cells: [...new Set([...before, "fixture/rc_filter", "fixture/label_on_wire"])] } } });
  c.close();
  await open(page, "fixture/label_on_wire");
  const rcWindows = await page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"])').count();
  await page.locator('[data-files-tab="workspace"]').click();
  const find = page.getByRole("combobox", { name: "Find a cell" });
  // A click lists the Workspace at once (batch 27 e3, Q0003); Esc closes it, and ↓ Enter then opens nothing.
  await find.click();
  await expect(find).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator('[role="listbox"][aria-label="Find a cell: matches"] :is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.locator('[role="listbox"][aria-label="Find a cell: matches"]')).toHaveCount(0);
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Enter");
  await page.waitForTimeout(800);
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/label_on_wire"));
  await expect(page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"])')).toHaveCount(rcWindows);
  // The ×, reached by keyboard: Enter takes rc_filter off the Workspace and doesn't open it.
  const other = page.locator(".items .items-row.top", { hasText: "rc_filter" });
  await expect(other).toHaveCount(1);
  await other.focus();
  const x = other.getByRole("button", { name: /Remove .* from the Workspace/ });
  await x.focus();
  await expect(x).toBeFocused();
  await page.keyboard.press("Enter");
  await expect(page.locator(".items .items-row.top", { hasText: "rc_filter" })).toHaveCount(0);
  await page.waitForTimeout(800);
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/label_on_wire"));
  await expect(page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"])')).toHaveCount(rcWindows);
});
