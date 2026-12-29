/**
 * Batch 41 review rb (of z1, Zhinü D0521): a cell whose open fails says why, in the window, instead of "Opening…" for
 * good. z1 made the window in front lead the page (no connection of its own) and show "Opening…" until the page has
 * the new cell; when the page's open failed (a cell removed meanwhile, or named by an old address) that "Opening…" hid
 * the error forever.
 * The window layouts these opens save (prefs dockLayouts) are put back in afterEach.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5965 npx playwright test b41-rb-open-error.spec.ts --workers=1
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const CELL = "fixture/rc_filter";
const GONE = "my/b41rb-gone";

let me: SessionClient | undefined;
let saved: Record<string, unknown> = {};
test.beforeEach(async () => {
  me = await connectSession(RPC, ben, WebSocket as never);
  const z = ((await me.call("prefs.get", {})).dockLayouts?.zhinu ?? {}) as Record<string, unknown>;
  saved = { [CELL]: z[CELL] ?? null, [GONE]: z[GONE] ?? null };
});
test.afterEach(async () => {
  await me?.call("prefs.set", { prefs: { dockLayouts: { zhinu: saved } } as never }).catch(() => undefined);
  me?.close();
});

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.schematic${byCell("data-cell", design)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
}

test("rb: the window in front switched to a cell that can't open says the error, not Opening… for good", async ({ page }) => {
  await open(page, CELL);
  // Focus the window, so it is the one in front (it leads the page, z1).
  await page.locator(`.schematic${byCell("data-cell", CELL)} canvas.viewer`).first().click({ position: { x: 5, y: 5 } });
  await page.evaluate((cell) => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell } })), GONE);
  // The window's bar names the new cell; its body (an empty .schematic, no data-cell without a drawing) says the error.
  await expect(page.locator(`.win-bar[data-kind="schematic"]${byCell("data-cell", GONE)}`)).toHaveCount(1, { timeout: 30_000 });
  await expect(page.locator(".schematic .panel-empty")).toContainText("This cell isn't in the knowledge base any more", { timeout: 30_000 });
  // Nothing of the cell it left is drawn under the new name.
  await expect(page.locator(`.schematic${byCell("data-cell", CELL)} canvas.viewer`)).toHaveCount(0);
});

test("rb: an address naming a cell that no longer exists says the error, and the other cells can still be picked", async ({ page }) => {
  await page.goto(`/?design=${encodeURIComponent(GONE)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".schematic .panel-empty")).toContainText("This cell isn't in the knowledge base any more", { timeout: 30_000 });
  // The list of cells came after the failed open (z1 asks for it there): the window's search finds another cell.
  await page.locator('button.icon[aria-label="Schematic"]').click();
  const search = page.getByRole("combobox", { name: "Open a cell or page in this window" });
  await search.pressSequentially("rc filt");
  await expect(page.locator('[role="listbox"][aria-label="Cells and pages"] :is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toBeVisible({ timeout: 30_000 });
});

// Batch 45, found by Ben: the window remembered that it had tried, and kept the error after the cell was back.
test("a cell that couldn't be opened opens by itself once it is in the knowledge base", async ({ page }) => {
  const name = `b45-back-${Date.now()}`, cell = `my/${name}`;
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".schematic .panel-empty")).toContainText("This cell isn't in the knowledge base any more", { timeout: 30_000 });
  const made = await me!.call("cell.create", { name } as never) as { designId?: string; id?: string };
  expect(made.designId ?? made.id).toBe(name); // the link's name is from before Qixi Q0084
  await expect(page.locator(`.schematic${byCell("data-cell", name)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
});
