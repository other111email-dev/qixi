/**
 * One dialog for keys and commands (batch 17 item 11, Zhinü D0373, Niulang D0120): Shift+? opens the hotkey index
 * with "Type what you want:" at the top; typing filters, ↑↓ choose, Enter runs (here: "fillet" starts the Fillet
 * tool), clicking a row runs it, clicking a key still rebinds. No `/` and no Ctrl+K any more; the strip's last entry
 * is `?`. The sketcher's `?` lists its constraints first (sketch.spec.ts applies them).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5327 npx playwright test -c niulang/playwright.config.ts --workers=1 hotkey-commands.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test.afterEach(async () => {
  const c = await session({ kind: "human", id: "Ben" });
  try { await c.call("prefs.set", { prefs: { keymaps: { niulang: {} } } }); } finally { c.close(); }
});

test("Niulang: ? finds and runs commands (type, ↑↓, Enter, click), keys still rebind; no / or Ctrl+K", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-index-cube", itemTitle: "Index cube", feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  ben.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-index-cube");
  await loaded(page);
  const strip = page.getByTestId("key-strip");
  await expect(strip).toContainText("Keys and commands");
  await expect(strip).not.toContainText("Find a command");

  // `/` and Ctrl+K do nothing now: no dialog, the chat's box isn't focused.
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await expect(index).toHaveCount(0);
  await expect(page.getByRole("textbox", { name: "Message" })).not.toBeFocused();

  // ? with the 3D view focused: the words box has the focus; "fillet", ↓ ↑ move the choice, Enter runs it.
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Shift+?");
  await expect(index).toBeVisible();
  const box = index.getByLabel("Type what you want");
  await expect(box).toBeFocused();
  // ↓ ↑ move the choice ("faces": several rows).
  await page.keyboard.type("faces");
  const sel = index.locator('[role="option"][aria-selected="true"]');
  await expect(index.locator('[role="option"][data-index="0"]')).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowDown");
  await expect(index.locator('[role="option"][data-index="1"]')).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("ArrowUp");
  await expect(index.locator('[role="option"][data-index="0"]')).toHaveAttribute("aria-selected", "true");
  // The pointer rests on a row far down, then "fillet" and Enter faster than the list draws its choice again (batch 46
  // item 1): it is the first match that runs, not the row's old number (which ran another command, or nothing).
  await box.fill("");
  await index.locator('[role="option"][data-index="4"]').hover();
  await expect(index.locator('[role="option"][data-index="4"]')).toHaveAttribute("aria-selected", "true");
  const quick = await box.evaluate(async (el: HTMLInputElement) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(el, "fillet");
    el.dispatchEvent(new InputEvent("input", { bubbles: true }));
    for (let i = 0; i < 5; i++) await Promise.resolve(); // the rows are there, no other task has run yet
    const chosen = document.querySelector('[role="option"][aria-selected="true"]')?.getAttribute("data-index") ?? "none";
    el.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
    return chosen;
  });
  expect(quick).toBe("0");
  await expect(index).toHaveCount(0);
  await expect(strip.getByRole("button", { name: /^Fillet/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");
  await page.getByTestId("viewer").click({ position: { x: 8, y: 8 } });
  await page.keyboard.press("Shift+?");
  await expect(box).toBeFocused();
  // "fillet", Enter: the first match runs.
  await box.fill("fillet");
  await expect(sel).toContainText("Fillet");
  await page.keyboard.press("Enter");
  await expect(index).toHaveCount(0);
  await expect(strip.getByRole("button", { name: /^Fillet/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("Escape");

  // Arrows work even when the box has lost the focus (Ben: "↑↓ Enter doesn't work for me").
  await page.keyboard.press("Shift+?");
  await expect(index).toBeVisible();
  await index.locator(".help-head strong").click(); // focus off the box, inside the dialog
  await page.keyboard.press("ArrowDown");
  await expect(index.locator('[role="option"][data-index="1"]')).toHaveAttribute("aria-selected", "true");

  // A click on a row runs it: "see through" toggles See through.
  await box.fill("see through");
  const chip = strip.getByRole("button", { name: /^See through/ });
  const was = await chip.getAttribute("aria-pressed");
  await index.locator('[role="option"]', { hasText: "See through" }).first().click();
  await expect(index).toHaveCount(0);
  await expect(chip).not.toHaveAttribute("aria-pressed", was ?? "");

  // Rebinding is as before: click the key, press the new one.
  await page.keyboard.press("Shift+?");
  await index.getByLabel("Type what you want").fill("see through");
  await index.locator('[data-action="seeThrough"] .key-btn').click();
  await page.keyboard.press("x");
  await expect(index.locator('[data-action="seeThrough"]')).toContainText("X");
  await page.keyboard.press("Escape");
  await expect(index).toHaveCount(0);
});
