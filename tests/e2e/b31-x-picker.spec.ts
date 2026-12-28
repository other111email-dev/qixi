/**
 * Batch 31 f6 (group X): a window's cell picker closes like any menu, on a click outside, a second click on its pill
 * and Escape, with the focus back on the pill (Esc, the pill); in a schematic window, a layout window, and a new,
 * empty window (whose list opens by itself, L7). Ben, 2026-12-09: "i cant get the dropdown to close either when
 * clicking outside of the dropdown or clicking the dropdown pill itself".
 * Screenshots go to $X_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5750 npx playwright test b31-x-picker.spec.ts
 */
import { byCell } from "./cell-id.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { openBoardViewer } from "./open-window.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

const SHOTS = process.env["X_SHOTS"];
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` }).catch(() => undefined);
};
async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.schematic${byCell("data-cell", design)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
}
const list = (page: Page) => page.locator(".bar-drop.cell-search");

/** The three ways to close, on one pill; `away` is a spot to click clear of the list. */
async function closesThreeWays(page: Page, pill: Locator, away: () => Promise<{ x: number; y: number }>, name: string) {
  // A second click on the pill.
  await pill.click();
  await expect(list(page)).toHaveCount(1);
  await shot(page, `${name}-open`);
  await pill.click();
  await expect(list(page)).toHaveCount(0);
  await expect(pill).toBeFocused();
  await expect(pill).toHaveAttribute("aria-expanded", "false");
  // Escape.
  await pill.click();
  await expect(list(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(pill).toBeFocused();
  // A click outside (the window's canvas, clear of the list).
  await pill.click();
  await expect(list(page)).toHaveCount(1);
  const at = await away();
  await page.mouse.click(at.x, at.y);
  await expect(list(page)).toHaveCount(0);
  await shot(page, `${name}-closed`);
}

restoreWorkspaceAfter();

test.afterEach(async ({ page }) => {
  // Nothing left open for the next spec (the list is the page's; the server keeps nothing of it).
  await page.keyboard.press("Escape").catch(() => undefined);
});

test("f6: the schematic window's cell picker closes on the pill, Escape and a click outside; focus back on the pill", async ({ page }) => {
  test.setTimeout(150_000); // the first spec of a run waits for the dev server's first build
  await open(page, "fixture/rc_filter");
  const pill = page.locator('.win-row[data-kind="schematic"]:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) .win-cell');
  const canvas = page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) canvas.viewer').first();
  await closesThreeWays(page, pill, async () => {
    const c = (await canvas.boundingBox())!;
    return { x: c.x + c.width - 12, y: c.y + c.height - 12 };
  }, "schematic");
  // Review fix 4: Esc while an input method is composing cancels the composition, not the list.
  await pill.click();
  await expect(list(page)).toHaveCount(1);
  await page.evaluate(() => document.activeElement?.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", isComposing: true, bubbles: true })));
  await expect(list(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
});

test("f6: a new, empty window's list opens by itself and closes like any menu; its pill opens it again", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await page.locator('button.icon[aria-label="Schematic"]').click();
  const empty = page.locator('.win-row[data-kind="schematic"][data-cell=""] .win-cell');
  await expect(empty).toContainText("No cell open");
  await expect(list(page)).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list(page)).toHaveCount(0);
  await expect(empty).toBeFocused();
  const canvas = page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) canvas.viewer').first();
  await closesThreeWays(page, empty, async () => {
    const c = (await canvas.boundingBox())!;
    return { x: c.x + c.width - 12, y: c.y + c.height - 12 };
  }, "empty");
});

test("f6: the layout window's cell picker closes the same three ways", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await openBoardViewer(page);
  const pill = page.locator('[data-kind="layout"]:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) .win-cell').first();
  await expect(pill).toBeVisible({ timeout: 30_000 });
  const schematic = page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) canvas.viewer').first();
  await closesThreeWays(page, pill, async () => {
    const c = (await schematic.boundingBox())!;
    return { x: c.x + c.width - 12, y: c.y + c.height - 12 };
  }, "layout");
});
