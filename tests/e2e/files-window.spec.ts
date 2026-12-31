/**
 * One Files window with two tabs, Workspace and Files (batch 25 c16, Zhinü D0462). Ben, 2026-12-03: "found issue in
 * zhinu where if i close the files window (along with the items tab in that same window) and click file button
 * again, then i only get file, no longer have items". Now: closed and opened again, both tabs are back, on the tab
 * last used; they are one dock window (can't be dragged apart; the window's buttons act on both); "Show in Files" switches to Files.
 */
import { expect, test } from "@playwright/test";

test("Files: close the window, press Files, both tabs back on the last one; one dock window", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const tabs = page.getByRole("tablist", { name: "Workspace and Files" });
  await expect(tabs.getByRole("tab")).toHaveText(["Workspace", "Files"]);
  // The Workspace in front at first (batch 50; Files until then, D0299).
  await expect(tabs.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
  const win = page.locator(".dv-groupview", { has: tabs });
  await expect(win.locator(".dv-tab")).toHaveCount(1);
  await tabs.getByRole("tab", { name: "Workspace" }).click();
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeVisible();

  // Switching keeps both in the one window (a narrow side window hides Maximise and Pop out, D0255's container rule;
  // they act on the window, so on both tabs).
  await tabs.getByRole("tab", { name: "Files" }).click();
  await expect(win.locator(".explorer")).toBeVisible();
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeHidden();
  await tabs.getByRole("tab", { name: "Workspace" }).click();
  await expect(win.locator(".explorer")).toBeHidden();

  // Close the window, then Files on the bar: both tabs, on Workspace (the tab last used).
  await win.getByRole("button", { name: "Close", exact: true }).click();
  await expect(tabs).toHaveCount(0);
  await page.locator("header.bar").getByRole("button", { name: "Show files", exact: true }).click();
  await expect(tabs.getByRole("tab")).toHaveText(["Workspace", "Files"]);
  await expect(tabs.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeVisible();
  // For the report (WS_SHOTS=<dir>): the workspace window, light and dark, beside Niulang's (niulang/items-views.spec.ts).
  if (process.env["WS_SHOTS"]) {
    for (const theme of ["light", "dark"] as const) {
      await page.locator("header.bar").getByRole("combobox", { name: "Theme" }).selectOption(theme);
      await win.screenshot({ path: `${process.env["WS_SHOTS"]}/zhinu-workspace-${theme}.png` });
    }
    await page.locator("header.bar").getByRole("combobox", { name: "Theme" }).selectOption("system");
  }

  // "Show in Files" switches the window to Files: the schematic window's Export… has it since batch 35 n1 (D0516; the
  // Outputs ▾ of batch 34 w1, Q0029, went).
  await page.keyboard.press("Escape");
  await page.locator('.win-bar[data-kind="schematic"]').first().getByTestId("view-bar-export").click();
  await page.getByRole("dialog", { name: "Export" }).getByTestId("export-earlier").getByRole("button", { name: "Show in Files" }).click();
  await expect(tabs.getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
  await expect(page.locator(".explorer")).toBeVisible();
});
