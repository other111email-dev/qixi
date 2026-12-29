/**
 * Phone layout (Qixi Q0126, which changed D0050): a touch screen the size of an Android phone gets the schematic alone, its
 * edit tools under the tool button, and the chat's line at the bottom; the Chat is a window like the others (Q0280).
 */
import { expect, test } from "@playwright/test";
import { goTo } from "./phone-menus.ts";

test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

test("phone: schematic alone, its tools under a button; the Chat window; Check works by tap", async ({ page }) => {
  await page.goto("/?design=fixture%2Frc_filter");
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await expect(page.locator(".dv-tab").filter({ visible: true })).toHaveCount(0);
  await expect(page.locator("header.bar")).toHaveCount(0);

  await goTo(page, "Chat");
  await expect(page.getByText("Edit with the tools under Select")).toBeVisible();
  await goTo(page, "Schematic");
  await expect(page.getByText("Edit with the tools under Select")).toBeHidden();

  // Check runs the electrical rules check.
  await page.getByRole("button", { name: /^Tools:/ }).tap();
  await expect(page.getByRole("toolbar", { name: "Edit" })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export to KiCad" })).toBeVisible();
  await page.getByRole("button", { name: "Check", exact: true }).tap();
  await expect(page.locator(".toast")).toContainText("Electrical check");
});
