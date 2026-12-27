/**
 * App-wide hotkeys work whatever is open (next-batch item 16): one key listener
 * per window (apps/zhinu/web/src/app-keys.ts). With only the chat open, ? lists the
 * hotkeys and D toggles Draw; a schematic key says to open a schematic; with the
 * front schematic popped out, keys pressed in the main window still work and
 * schematic keys reach it.
 */
import { expect, type Page, test } from "@playwright/test";

const windowOf = (page: Page, title: string) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: title }) });
/** The schematic's window (titled by the design's name). */
const schematicWindow = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".schematic") });

async function open(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
}

test("with only the chat open: ? lists hotkeys, D toggles Draw, a schematic key says to open one", async ({ page }) => {
  await open(page);
  // Close every window but the chat.
  for (const w of [schematicWindow(page), windowOf(page, "Files")]) if (await w.count()) await w.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator("canvas.viewer")).toHaveCount(0);
  // Type in the chat's box, then click out of it (on the welcome text).
  const box = page.locator(".chat-input textarea");
  await box.click();
  await page.keyboard.type("?");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toHaveCount(0); // typing wins
  await box.fill("");
  await page.locator(".chat-welcome").click();

  await page.keyboard.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toContainText("Draw a wire");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toHaveCount(0);

  const draw = page.locator("button.draw-toggle");
  await page.keyboard.press("d");
  await expect(draw).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("d");
  await expect(draw).toHaveAttribute("aria-pressed", "false");

  await page.keyboard.press("w");
  await expect(page.locator(".toast")).toContainText("Open a schematic first");
});

test("with the front schematic popped out, keys in the main window still work and reach it", async ({ page }) => {
  await open(page);
  const popup = page.waitForEvent("popup");
  await schematicWindow(page).getByRole("button", { name: "Pop out", exact: true }).click();
  const pop = await popup;
  const canvas = pop.locator("canvas.viewer");
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
  // The schematic is in front (last clicked), in its own window.
  await canvas.click({ position: { x: 5, y: 5 } });

  // Back in the main window, on the chat's text (not its box).
  await page.bringToFront();
  await page.locator(".chat-welcome").click();
  await page.keyboard.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toHaveCount(0);

  // A schematic key pressed here goes to the popped-out schematic: W starts a wire there.
  const wire = pop.locator(".hint", { hasText: "Wire: click to start" });
  await expect(wire).toHaveCount(0);
  await page.keyboard.press("w");
  await expect(wire).toBeVisible();
  await expect(page.locator(".toast")).toHaveCount(0);
  // Keys pressed in the pop-out itself still work too.
  await pop.bringToFront();
  await pop.keyboard.press("Escape");
  await expect(wire).toHaveCount(0);
});

test("after picking a theme, D turns Draw on and leaves the theme alone (batch 3 item 4)", async ({ page }) => {
  await open(page);
  const theme = page.getByRole("combobox", { name: "Theme" });
  const draw = page.locator("button.draw-toggle");
  await page.mouse.move(5, 5);
  await theme.selectOption("light");
  // The picker let go of focus, so the browser's type-to-select doesn't get the D ("Dark theme").
  await expect(theme).not.toBeFocused();
  await page.keyboard.press("d");
  await expect(draw).toHaveAttribute("aria-pressed", "true");
  await expect(theme).toHaveValue("light");
  await page.keyboard.press("d");
  await expect(draw).toHaveAttribute("aria-pressed", "false");
  // Worked with the keyboard, a select keeps focus: there the keys are meant for it.
  await theme.focus();
  await page.keyboard.press("ArrowDown");
  await expect(theme).toBeFocused();
  await theme.selectOption("system");
});
