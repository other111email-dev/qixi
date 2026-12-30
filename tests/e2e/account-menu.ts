import { expect, type Locator, type Page } from "@playwright/test";

/** The round button at the top right of both apps (Qixi Q0291). */
export const accountButton = (page: Page): Locator => page.locator("header.bar").getByRole("button", { name: /, your account$/ });

/** Opens its menu and gives the row that opens the session map in Settings. It is there with the session-map add-on on. */
export async function leavesRow(page: Page): Promise<Locator> {
  await accountButton(page).click();
  await expect(page.getByRole("menu", { name: "Your account" })).toBeVisible();
  return page.getByRole("menuitem", { name: /^What leaves this (computer|server)…/ });
}
