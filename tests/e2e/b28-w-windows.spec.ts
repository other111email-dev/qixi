/**
 * Batch 28 group W (D0488, D0489), in the browser:
 * - e3: a layout window on a cell follows it (the layout removed and started again from another connection, as the agent
 *   does it) and no second window opens; two windows on one cell both follow an edit; View only takes the editing tools
 *   off one window's strip and keys while the other still edits, and an edit from elsewhere still shows in it; a board
 *   file shows in the editor's look, view only, and a click still picks; the schematic's View only.
 * - e5: the layout row (Export…, Layers, View only; no Open…, JLC files, Remove layout); Layers hides the side panel and
 *   survives a reload; Remove layout / Remove schematic from the Workspace tree.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

/** A new cell of its own, with a blank layout. */
async function cellWithLayout(name: string): Promise<string> {
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  const { designId } = await me.call("cell.create", { name });
  await me.call("cell.open", { id: designId });
  await me.call("layout.start", { from: "blank", size: { w: 30, h: 20 } });
  return designId;
}

async function open(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 30_000 });
}

/** A layout window from the top bar's Layout button, on this cell (typed in its search). */
async function layoutWindow(page: Page, name: string, cell: string) {
  const ids = () => page.locator(".layout-row[data-panel]").evaluateAll((els) => els.map((e) => e.getAttribute("data-panel")));
  const had = new Set(await ids());
  const before = await page.locator(".board-panel").count();
  await page.locator('button.icon[aria-label="Layout"]').click();
  const search = page.getByRole("combobox", { name: "Open a cell's layout in this window" });
  await expect(search).toBeFocused();
  await search.pressSequentially(name);
  await expect(page.locator(`[role="listbox"] [data-value="${cell}"]`).first()).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(page.locator(".board-panel")).toHaveCount(before + 1);
  // Fixed to this window (a lazy .last() would move to a later window on the same cell).
  await expect(page.locator(`.layout-row${byCell("data-cell", cell)}`)).toHaveCount(had.size + 1, { timeout: 15_000 });
  const id = (await ids()).find((x) => !had.has(x));
  const win = page.locator(".board-panel", { has: page.locator(`.layout-row[data-panel="${id}"]`) });
  await expect(win.locator(".layout-editor")).toBeVisible({ timeout: 30_000 });
  return win;
}

const shot = (page: Page, name: string) => page.screenshot({ path: `shots/batch-28/W-shots/${name}.png` });

test("e3: the layout window follows its cell; no second window; two windows follow an edit; View only", async ({ page }) => {
  test.setTimeout(180_000);
  const cell = await cellWithLayout("w28 follow");
  await open(page, cell);
  const win = await layoutWindow(page, "w28 follow", cell);
  await expect(win.getByRole("region", { name: "Layers" })).toBeVisible();

  // "Delete the layout and redo it", from another connection (as the agent's tools do it): this window follows, and no
  // other layout window opens.
  await me!.call("layout.remove", { confirm: true, why: "redo it" });
  await expect(win.locator(".layout-editor")).toHaveCount(0, { timeout: 15_000 });
  await me!.call("layout.start", { from: "blank", size: { w: 50, h: 40 } });
  await expect(win.locator(".layout-editor")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".board-panel")).toHaveCount(1);

  // A second window on the same cell: an edit from elsewhere shows in both.
  const second = await layoutWindow(page, "w28 follow", cell);
  await me!.call("layout.setTechnology", { layers: 4, why: "e2e" });
  for (const w of [win, second]) await expect(w.getByRole("region", { name: "Layers" }).locator('[data-layer="In1.Cu"]')).toBeVisible({ timeout: 15_000 });

  // View only on the first: the bar says so, its strip loses the drawing tools, their keys say "View only".
  await win.locator(".layout-editor canvas.board-2d").click({ position: { x: 10, y: 10 } });
  await win.getByRole("button", { name: "View only" }).click();
  await expect(win.getByRole("button", { name: "View only" })).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".dv-tab", { hasText: "Layout (view only)" })).toHaveCount(1);
  const strip = win.locator(".key-strip");
  await expect(strip).toContainText("Fit");
  await expect(strip).not.toContainText("Path");
  await win.locator(".layout-editor canvas.board-2d").click({ position: { x: 12, y: 12 } });
  await page.keyboard.press("w");
  await expect(page.locator(".toast").last()).toContainText("View only");
  await shot(page, "e3-layout-view-only");
  // The other window still edits.
  await second.locator(".layout-editor canvas.board-2d").click({ position: { x: 10, y: 10 } });
  await expect(second.locator(".key-strip")).toContainText("Path");
  // An edit from elsewhere still shows in the view-only window.
  await me!.call("layout.setTechnology", { layers: 6, why: "e2e" });
  await expect(win.getByRole("region", { name: "Layers" }).locator('[data-layer="In4.Cu"]')).toBeVisible({ timeout: 15_000 });
});

test("e5: the layout row; Layers hides the side panel and stays off through a board reload and 3D; Remove layout from the tree", async ({ page }) => {
  test.setTimeout(180_000);
  const cell = await cellWithLayout("w28 row");
  await open(page, cell);
  const win = await layoutWindow(page, "w28 row", cell);
  const row = win.locator(".layout-row");
  for (const name of ["Export…", "Layers", "View only"]) await expect(row.getByRole("button", { name, exact: true })).toBeVisible();
  for (const name of ["Open…", "JLC files", "Remove layout"]) await expect(row.getByRole("button", { name, exact: true })).toHaveCount(0);
  await shot(page, "e5-layout-row");

  // Export… opens the form on "To make it", its first line points at the chat.
  await row.getByRole("button", { name: "Export…" }).click();
  const form = page.getByRole("dialog", { name: "Export" });
  await expect(form).toContainText('Or ask the chat, e.g. "export for PCBWay"');
  await expect(form.locator('details[data-section="make"]')).toHaveAttribute("open", "");
  await expect(form.locator('[data-export="fab"]')).toContainText("exports/fab/");
  await shot(page, "e5-export-form");
  await form.getByRole("button", { name: "Close" }).click();

  // Layers: the side panel goes and comes back; its state is the window's (its dock parameters), kept while the board
  // reloads (a new layout from elsewhere) and through 3D and back.
  await row.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(win.locator(".layout-side")).toHaveCount(0);
  await me!.call("layout.setTechnology", { layers: 4, why: "e2e" });
  await expect(win.locator(".layout-editor")).toBeVisible();
  await row.getByRole("button", { name: "3D", exact: true }).click();
  await row.getByRole("button", { name: "2D", exact: true }).click();
  const again = win;
  await expect(again.locator(".layout-editor")).toBeVisible({ timeout: 30_000 });
  await expect(again.locator(".layout-side")).toHaveCount(0);
  await expect(again.getByRole("button", { name: "Layers", exact: true })).toHaveAttribute("aria-pressed", "false");
  await again.getByRole("button", { name: "Layers", exact: true }).click();
  await expect(again.locator(".layout-side")).toBeVisible();

  // Remove layout from the Workspace tree's Layout row (the confirm is accepted).
  page.on("dialog", (d) => void d.accept());
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await tree.getByRole("treeitem", { name: /^Layout(,|$)/ }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Remove layout" }).click();
  await expect.poll(async () => (await me!.call("layout.get", {})).layout).toBeNull();
  await expect(again.locator(".layout-editor")).toHaveCount(0, { timeout: 15_000 });
});

test("e3: a board file shows in the editor's look, view only; a click still picks", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  await panel.getByRole("button", { name: "show the example board" }).click();
  await expect(panel.getByRole("region", { name: "Layers" })).toBeVisible({ timeout: 15_000 });
  const vo = panel.getByRole("button", { name: "View only" });
  await expect(vo).toHaveAttribute("aria-pressed", "true");
  await expect(vo).toBeDisabled();
  await expect(panel.locator(".key-strip")).not.toContainText("Path");
  await expect(panel.locator(".key-strip")).not.toContainText("Polygon");
  await shot(page, "e3-board-file-view-only");
  const p = await page.evaluate(() => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf({ pad: "TP1.1" }));
  expect(p).toBeTruthy();
  await page.mouse.click(p!.x, p!.y);
  await expect(panel).toHaveAttribute("data-highlight", "TP1.1");
});

test("e3: the schematic's View only takes the editing tools off its strip and keys", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const sch = page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"])');
  await expect(sch.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  const strip = sch.locator(".key-strip");
  await expect(strip).toContainText("Wire");
  await sch.locator(".win-bar").getByRole("button", { name: "View only" }).click();
  await expect(page.locator(".dv-tab", { hasText: "Schematic (view only)" })).toHaveCount(1);
  for (const t of ["Part", "Wire", "Label", "Rotate"]) await expect(strip).not.toContainText(t);
  for (const t of ["Find", "Draw", "Fit"]) await expect(strip).toContainText(t);
  await sch.locator("canvas.viewer").first().click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("w");
  await expect(page.locator(".toast").last()).toContainText("View only");
  await shot(page, "e3-schematic-view-only");
  // Off again: one click.
  await sch.locator(".win-bar").getByRole("button", { name: "View only" }).click();
  await expect(strip).toContainText("Wire");
});
