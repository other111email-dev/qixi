/** A phone's ☰ (Qixi Q0280, Q0126), for the specs: a window chosen from the one list, and which chat. */
import { expect, type Page } from "@playwright/test";

/** The ☰: its name says which window is seen, and which room is written to. */
export const who = (p: Page) => p.getByRole("button", { name: /^Windows:/ });
export const sheet = (p: Page) => p.getByRole("group", { name: "Windows", exact: true });
/** The message box; before anything is typed it says whose chat it is, or which room it writes to. */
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
/** "Your AIs" in Your account, from a phone's ☰, and from the AI's name under the chat's box on a computer (Q0450). */
export async function yourAis(p: Page, chat = p.locator("body")) {
  const part = p.getByRole("region", { name: "Your AIs" });
  if (await part.isVisible()) return part;
  if (await who(p).isVisible()) await (await windowsMenu(p)).getByRole("button", { name: "Your account" }).click();
  else await chat.locator(".chat-model").first().click();
  await expect(part).toBeVisible();
  return part;
}
export const addAi = async (p: Page) => (await yourAis(p)).getByRole("button", { name: "Add an AI…" }).click();
/** Which AI answers in the chat, chosen on a phone: in Your account, which is seen then. */
export async function pickAi(p: Page, name: string | RegExp) {
  const field = (await yourAis(p)).getByRole("combobox", { name: "Default AI" }), option = field.locator("option").filter({ hasText: name }).first();
  await field.selectOption((await option.getAttribute("value"))!);
  await expect(field.locator("option:checked")).toContainText(name);
}
/** The page as a computer has it: in Settings, Display. */
export async function computerLayout(p: Page) {
  await goTo(p, "Settings");
  await p.getByRole("tab", { name: /^Display/ }).click();
  await p.getByRole("button", { name: "Computer layout" }).click();
}

/** The menu's buttons and Find, line by line; an even menu (D0554, D0555) fails where one is cut off, covered or out of the menu. */
export async function lines(page: Page): Promise<string[]> {
  const r = await page.getByRole("group", { name: /^Tools: / }).evaluate((m) => {
    const s = m.getBoundingClientRect(), bad: string[] = [];
    const all = [...m.querySelectorAll<HTMLElement>("button, .win-find-field, .phone-says")].filter((e) => e.getClientRects().length && !(e.parentElement!.closest(".win-find-field")));
    const items = all.map((e) => ({ e, r: e.getBoundingClientRect(), name: e.matches(".win-find-field") ? "Find" : e.matches(".win-cell") ? "Cell" : e.textContent!.trim() }));
    for (const a of items) {
      if (a.r.left < s.left || a.r.right > s.right || a.r.left < 0 || a.r.right > innerWidth) bad.push(`${a.name} is out of the menu`);
      if (!a.e.matches(".win-cell, .win-find-field") && a.e.scrollWidth > a.e.clientWidth) bad.push(`${a.name} is cut off`);
      if (a.e.closest(".undo-redo") && (a.r.height < 43.5 || a.r.width < 43.5)) bad.push(`${a.name} is ${a.r.width} × ${a.r.height} px`);
      if (a.e.matches("button") && a.r.height < 39.5) bad.push(`${a.name} is ${a.r.height} px high`);
      const g = a.e.closest(".chip-group")?.getBoundingClientRect();
      if (g && (a.r.left < g.left - 1 || a.r.right > g.right + 1)) bad.push(`${a.name} is cut off by its pill`);
      for (const b of items) if (a !== b && a.r.left < b.r.right - 1 && b.r.left < a.r.right - 1 && a.r.top < b.r.bottom - 1 && b.r.top < a.r.bottom - 1) bad.push(`${a.name} is on ${b.name}`);
    }
    const rows = new Map<number, typeof items>();
    for (const i of items) { const y = [...rows.keys()].find((k) => Math.abs(k - (i.r.top + i.r.height / 2)) < 8) ?? i.r.top + i.r.height / 2; rows.set(y, [...(rows.get(y) ?? []), i]); }
    const sorted = [...rows].sort((a, b) => a[0] - b[0]).map(([, l]) => l.sort((a, b) => a.r.left - b.r.left));
    // Each line goes from edge to edge.
    for (const l of sorted) if (l[0]!.r.left - s.left > 12 || s.right - l.at(-1)!.r.right > 12) bad.push(`${l.map((i) => i.name)} doesn't fill its line`);
    return { bad, lines: sorted.map((l) => l.map((i) => i.name).join(" | ")) };
  });
  expect(r.bad).toEqual([]);
  return r.lines;
}
