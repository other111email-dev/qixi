/** A phone's ☰ (Qixi Q0280, Q0126), for the specs: a window chosen from the one list, and which chat. */
import { expect, type Page } from "@playwright/test";

/** The ☰: its name says which window is seen, and which room is written to. */
export const who = (p: Page) => p.getByRole("button", { name: /^Windows:/ });
export const sheet = (p: Page) => p.getByRole("group", { name: "Windows", exact: true });
/** What the message box says before anything is typed: which AI answers, or which room it writes to. */
export const says = (p: Page) => p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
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
/** Its drop-down, open: its rows. */
export async function rows(p: Page, which: "Which chat") {
  if (!(await sheet(p).isVisible())) await who(p).click();
  const field = sheet(p).getByRole("combobox", { name: which });
  if (await field.getAttribute("aria-expanded") !== "true") await field.click();
  return sheet(p).getByRole("listbox", { name: which }).getByRole("option");
}
/** Chooses a row; the menu shows it and stays until it is closed here. */
export async function pick(p: Page, which: "Which chat", name: string | RegExp, o: { stay?: boolean } = {}) {
  await (await rows(p, which)).filter({ hasText: name }).first().click();
  await expect(sheet(p).getByRole("listbox")).toHaveCount(0);
  if (!o.stay && await sheet(p).isVisible()) await who(p).click();
}
/** "Your AIs" in Your account, from a phone's ☰, and from the chat's list of AIs on a computer (Q0370). */
export async function yourAis(p: Page, chat = p.locator("body")) {
  const part = p.getByRole("region", { name: "Your AIs" });
  if (await part.isVisible()) return part;
  if (await who(p).isVisible()) await (await windowsMenu(p)).getByRole("button", { name: "Your account" }).click();
  else {
    const button = chat.getByRole("button", { name: "Set up AIs…" });
    if (!(await button.isVisible())) await chat.locator(".chat-model").first().click();
    await button.click();
  }
  await expect(part).toBeVisible();
  return part;
}
export const addAi = async (p: Page) => (await yourAis(p)).getByRole("button", { name: "Add an AI…" }).click();
/** Which AI answers in the chat, chosen on a phone: in Your account, which is seen then. */
export async function pickAi(p: Page, name: string | RegExp) {
  const field = (await yourAis(p)).getByRole("combobox", { name: "Answers in your chat" }), option = field.locator("option").filter({ hasText: name }).first();
  await field.selectOption((await option.getAttribute("value"))!);
  await expect(field.locator("option:checked")).toContainText(name);
}
/** The page as a computer has it: in Settings, Display. */
export async function computerLayout(p: Page) {
  await goTo(p, "Settings");
  await p.getByRole("tab", { name: /^Display/ }).click();
  await p.getByRole("button", { name: "Computer layout" }).click();
}
