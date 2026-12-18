/**
 * Phone layout (D0050): a touch screen the size of an Android phone gets the
 * schematic alone with the edit toolbar; Chat opens as a full-width tab.
 */
import { expect, test } from "@playwright/test";

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

test("phone: schematic alone with a touch toolbar; chat opens as a tab; Check works by tap", async ({ page }) => {
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  // No keyboard: the toolbar is on, the side panels are not.
  await expect(page.getByRole("toolbar", { name: "Edit" })).toBeVisible();
  await expect(page.locator(".dv-tab", { hasText: "Chat" })).toHaveCount(0);
  await expect(page.locator(".dv-tab", { hasText: "Files" })).toHaveCount(0);

  // 💬 opens Chat as a tab next to the schematic, full width, with the touch welcome.
  await page.getByTitle("Chat with an AI agent").tap();
  await expect(page.locator(".dv-tab", { hasText: "Chat" })).toBeVisible();
  await expect(page.getByText("Edit with the toolbar above the schematic")).toBeVisible();
  const chat = (await page.locator(".dv-tab", { hasText: "Chat" }).boundingBox())!;
  // The schematic's tab says Schematic (its cell and find are in the window's white row since batch 26 d7, D0470).
  const schTab = page.getByRole("tab").filter({ hasText: "Schematic" });
  const sch = (await schTab.boundingBox())!;
  expect(Math.abs(chat.y - sch.y)).toBeLessThan(2); // same tab strip

  // Back to the schematic: ⚠ Check runs the electrical rules check.
  await schTab.tap();
  await page.getByRole("button", { name: "Check", exact: true }).tap();
  await expect(page.locator(".toast")).toContainText("Electrical check");
  await expect(page.getByRole("button", { name: "Export to KiCad" })).toBeVisible();
});
