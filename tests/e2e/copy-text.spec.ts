/**
 * Ctrl+C on text selected outside the schematic (a chat answer, the info
 * panel) copies that text. The schematic panel stays "in front" after a click
 * elsewhere, and its copy shortcut used to take the key, so the browser never
 * copied the text (Ben, 2026-11-19: "when i tried copy pasting to you i
 * couldn't"). The browser fires `copy` only when nothing prevented the key.
 */
import { expect, test } from "@playwright/test";

test("Ctrl+C copies selected page text even after clicking the schematic", async ({ page }) => {
  await page.goto("/");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await expect(page.locator(".chat-welcome")).toBeVisible();
  // Bring the schematic to the front, as clicking it does.
  await page.locator("canvas.viewer").first().click({ position: { x: 20, y: 20 } });
  await page.evaluate(() => {
    (window as unknown as { __copied: boolean }).__copied = false;
    document.addEventListener("copy", () => ((window as unknown as { __copied: boolean }).__copied = true));
    const el = document.querySelector(".chat-welcome")!;
    const range = document.createRange();
    range.selectNodeContents(el);
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
  });
  await page.keyboard.press("ControlOrMeta+c");
  await expect.poll(() => page.evaluate(() => (window as unknown as { __copied: boolean }).__copied)).toBe(true);
});
