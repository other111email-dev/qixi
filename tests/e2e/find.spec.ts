/**
 * Find (D0082, D0339; in each window's bar since batch 25 c12, D0458): Ctrl+F focuses the find of the window in
 * front, type a part or "part pin", Enter: a pill, the schematic goes to its page and selects it (a pin: the pin,
 * c17), and the cell's layout opens with that part or pad lit. Nothing covers the window: the views pan and zoom while
 * the field is open.
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const board = (page: Page) => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { highlight: string[] } } }).zhinuBoard.get().highlight);

async function openHierarchy(page: Page) {
  await page.goto("/?design=demo/complex_hierarchy");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="demo/complex_hierarchy"], [data-design="complex_hierarchy"])')).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator(".schematic canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  const field = page.locator('.win-bar[data-kind="schematic"]').first().getByLabel("Find a part, pin or net in this cell");
  await expect(field).toBeFocused();
  return { canvas, field, list: page.locator('[role="listbox"][aria-label="Matches"]') };
}

test("find a pin: a pill, the pin selected on its page, the layout's pad lit, no agent", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  const { field, list } = await openHierarchy(page);
  await field.fill("Q301 pin 1");
  await expect(list.getByRole("option").first()).toContainText("Q301 pin 1");
  await page.keyboard.press("Enter");
  const bar = page.locator('.win-bar[data-kind="schematic"]').first();
  await expect(bar.locator(".win-pill")).toContainText("Q301 pin 1");
  // The schematic: the sub-sheet with Q301 is open (the bar's path ends there) and the pin is selected (its card).
  await expect(bar.locator(".win-now")).toHaveText(/ampli_ht/);
  await expect(page.getByRole("complementary", { name: "Pin Q301.1" })).toBeVisible();
  // The layout: opened, with Q301's pad 1 lit.
  await expect(page.locator(".board-panel")).toBeVisible();
  await expect.poll(() => board(page), { timeout: 15_000 }).toEqual(["Q301.1"]);
  // A description finds nothing and points to the chat.
  await field.fill("the ECB switch transistor");
  await expect(list).toContainText("ask the chat");
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
});

test("Tab takes the match in front as Enter does, and with nothing typed it goes on to the next field (Ben, 2027-01-01)", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  const { field, list } = await openHierarchy(page);
  const pills = page.locator('.win-bar[data-kind="schematic"]').first().locator(".win-pill");
  await field.fill("Q301 pin 1");
  await expect(list.getByRole("option").first()).toContainText("Q301 pin 1");
  await page.keyboard.press("Tab");
  await expect(pills).toContainText("Q301 pin 1");
  // The layout opens beside it for the pin's pad, and the dock moves this window: the field still has the keyboard.
  await expect(page.locator(".board-panel").first()).toBeVisible({ timeout: 20_000 });
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("");
  await page.keyboard.press("Tab");
  await expect(field).not.toBeFocused();
  await expect(pills).toHaveCount(1);
});

test("find doesn't block: every form names the same pin; the schematic zooms and pans meanwhile; ↓ picks (D0339)", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  const { canvas, field, list } = await openHierarchy(page);
  await expect(page.locator(".help-back")).toHaveCount(0);
  for (const q of ["q301pin1", "Q301-1", "Q301:1", "Q301/1", "q301 PIN 1"]) {
    await field.fill(q);
    await expect(list.getByRole("option").first()).toContainText("Q301 pin 1");
  }
  // The schematic under the open list still zooms (wheel) and pans (middle drag).
  const view = async () => JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const v0 = await view();
  const cb = (await canvas.boundingBox())!;
  const at = { x: cb.x + Math.min(120, cb.width / 4), y: cb.y + cb.height - 60 };
  await page.mouse.move(at.x, at.y);
  await page.mouse.wheel(0, -400);
  await expect.poll(async () => (await view()).scale).not.toBe(v0.scale);
  const v1 = await view();
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(at.x + 80, at.y - 40, { steps: 5 });
  await page.mouse.up({ button: "middle" });
  await expect.poll(async () => (await view()).ox).not.toBe(v1.ox);
  // Back in the field: ↓ picks the next match, Enter adds that one.
  await field.click();
  await field.fill("Q301 ");
  await expect(list.getByRole("option")).toHaveCount(3);
  await page.keyboard.press("ArrowDown");
  await expect(list.getByRole("option").nth(1)).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page.locator('.win-bar[data-kind="schematic"]').first().locator(".win-pill")).toHaveCount(1);
});
