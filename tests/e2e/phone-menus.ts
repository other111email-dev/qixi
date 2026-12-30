/** A phone's two menus (Qixi Q0280), for the specs: a window chosen from the one list, and the two drop-downs beside the message box. */
import { expect, type Page } from "@playwright/test";

/** The button left of the message box: its name says which AI and which chat. */
export const who = (p: Page) => p.getByRole("button", { name: /^Which AI, which chat:/ });
export const sheet = (p: Page) => p.getByRole("group", { name: "Which AI, and which chat" });
/** The menu of windows, open. */
export async function windowsMenu(p: Page) {
  const m = p.getByRole("group", { name: "Windows", exact: true });
  if (!(await m.isVisible())) await p.getByRole("button", { name: /^Windows:/ }).click();
  await expect(m).toBeVisible();
  return m;
}
/** Shows a window: "Chat", "Workspace and files", "Schematic", … */
export async function goTo(p: Page, name: string) {
  await (await windowsMenu(p)).getByRole("button", { name, exact: name !== "Workspace and files" }).click();
  await expect(p.getByRole("button", { name: new RegExp(`^Windows: ${name}`) })).toBeVisible();
}
/** One of the two drop-downs, open: its rows. */
export async function rows(p: Page, which: "Which AI answers" | "Which chat") {
  if (!(await sheet(p).isVisible())) await who(p).click();
  const field = sheet(p).getByRole("combobox", { name: which });
  if (await field.getAttribute("aria-expanded") !== "true") await field.click();
  return sheet(p).getByRole("listbox", { name: which }).getByRole("option");
}
/** Chooses a row; the menu shows it and stays until it is closed here. */
export async function pick(p: Page, which: "Which AI answers" | "Which chat", name: string | RegExp, o: { stay?: boolean } = {}) {
  await (await rows(p, which)).filter({ hasText: name }).first().click();
  await expect(sheet(p).getByRole("listbox")).toHaveCount(0);
  if (!o.stay && await sheet(p).isVisible()) await who(p).click();
}
/** "Your AIs" in Your account, from the chat's list of AIs (Q0370), on a phone and on a computer. */
export async function yourAis(p: Page, chat = p.locator("body")) {
  const part = p.getByRole("region", { name: "Your AIs" });
  if (await part.isVisible()) return part;
  if (await who(p).isVisible()) await pick(p, "Which AI answers", "Set up AIs…");
  else {
    const button = chat.getByRole("button", { name: "Set up AIs…" });
    if (!(await button.isVisible())) await chat.locator(".chat-model").first().click();
    await button.click();
  }
  await expect(part).toBeVisible();
  return part;
}
export const addAi = async (p: Page) => (await yourAis(p)).getByRole("button", { name: "Add an AI…" }).click();
