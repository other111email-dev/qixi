/**
 * Batch 36 q2 (D0520), in the browser: the dock layout survives a reload. View only on the schematic window and Layers
 * off on a layout window, reload: both come back, the layout window where it sat, from the person's prefs (not the cell).
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
let me: SessionClient | undefined;
let cell: string | undefined;
// What the spec changed goes back: this cell's saved layout leaves the person's prefs.
test.afterEach(async () => {
  if (me && cell) await me.call("prefs.set", { prefs: { dockLayouts: { zhinu: { [cell]: null } } } }).catch(() => undefined);
  me?.close();
  me = undefined;
  cell = undefined;
});

async function open(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 30_000 });
}

test("q2: View only and Layers come back after a reload, the layout window where it sat", async ({ page }) => {
  test.setTimeout(180_000);
  // Under a test driver the dock memory is off unless asked (other specs share these prefs).
  await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  const { designId } = await me.call("cell.create", { name: "q2 dock" });
  cell = designId;
  await me.call("cell.open", { id: designId });
  await me.call("layout.start", { from: "blank", size: { w: 30, h: 20 } });
  await open(page, designId);

  // View only on the schematic window.
  const sch = page.locator(`.schematic[data-cell="${designId}"]`);
  await expect(sch.locator(".win-bar")).toBeVisible({ timeout: 30_000 });
  await sch.locator(".win-bar").getByRole("button", { name: "View only" }).click();
  await expect(page.locator(".dv-tab", { hasText: "Schematic (view only)" })).toHaveCount(1);

  // A layout window (top bar's Layout, this cell), Layers off.
  await page.locator('button.icon[aria-label="Layout"]').click();
  const search = page.getByRole("combobox", { name: "Open a cell's layout in this window" });
  await expect(search).toBeFocused();
  await search.pressSequentially("q2 dock");
  await expect(page.locator(`[role="listbox"] [data-value="${designId}"]`).first()).toBeVisible();
  await page.keyboard.press("Enter");
  const win = page.locator(".board-panel", { has: page.locator(`.layout-row[data-cell="${designId}"]`) });
  await expect(win.locator(".layout-editor")).toBeVisible({ timeout: 30_000 });
  await win.locator(".layout-row").getByRole("button", { name: "Layers", exact: true }).click();
  await expect(win.locator(".layout-side")).toHaveCount(0);
  const before = (await win.boundingBox())!;
  const schBefore = (await sch.boundingBox())!;

  // Saved in the person's prefs, per cell (a moment after the change).
  await expect.poll(async () => {
    const l = (await me!.call("prefs.get", {})).dockLayouts?.zhinu?.[designId]?.layout as { panels?: Record<string, { params?: Record<string, unknown> }> } | undefined;
    const params = Object.values(l?.panels ?? {}).map((p) => p.params ?? {});
    return params.some((p) => p["viewOnly"] === true && p["cell"] === designId) && params.some((p) => p["layersHidden"] === true && p["cell"] === designId);
  }, { timeout: 15_000 }).toBe(true);

  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 30_000 });
  // Both windows are back with their choices.
  await expect(page.locator(".dv-tab", { hasText: "Schematic (view only)" })).toHaveCount(1, { timeout: 30_000 });
  await expect(win.locator(".layout-editor")).toBeVisible({ timeout: 30_000 });
  await expect(win).toHaveCount(1);
  await expect(win.locator(".layout-row").getByRole("button", { name: "Layers", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(win.locator(".layout-side")).toHaveCount(0);
  // Where they sat: same side of each other, about the same place and size.
  const after = (await win.boundingBox())!;
  const schAfter = (await sch.boundingBox())!;
  expect(Math.sign(after.x - schAfter.x)).toBe(Math.sign(before.x - schBefore.x));
  expect(Math.abs(after.x - before.x)).toBeLessThan(40);
  expect(Math.abs(after.width - before.width)).toBeLessThan(40);
});
