/**
 * One dialog for keys and commands in Zhinü (batch 17 item 11, D0373): Shift+? opens the hotkey index with
 * "Type what you want:" at the top; typing "wire" and Enter starts a wire; ↑↓ choose; a click on a row runs it;
 * clicking a key still rebinds; `/` and Ctrl+K open nothing; the schematic's strip ends with `?`.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5327 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test --workers=1 hotkey-commands.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.ZHINU_E2E_PORT ?? 5190);

test.afterEach(async () => {
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never);
  try { await c.call("prefs.set", { prefs: { keymap: {} } } as never); } finally { c.close(); }
});

test("Zhinü: ? finds and runs commands (type, ↑↓, Enter, click), keys still rebind; no / or Ctrl+K", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
  const strip = page.getByRole("toolbar", { name: "Keys for Schematic" });
  await expect(strip).toContainText("Keys and commands");
  await expect(strip).not.toContainText("Find a command");
  const index = page.getByRole("dialog", { name: "Hotkeys" });

  // `/` and Ctrl+K: nothing opens.
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("/");
  await page.keyboard.press("Control+k");
  await expect(index).toHaveCount(0);

  // ?: the words box has the focus; "wire", ↓ ↑ choose, Enter runs the chosen row: a wire starts.
  await page.keyboard.press("Shift+?");
  await expect(index).toBeVisible();
  await expect(index.getByLabel("Type what you want")).toBeFocused();
  await expect(index.locator(".help-foot")).toContainText("Click a row, or Enter for the first");
  await page.keyboard.type("wire");
  const sel = index.locator('[role="option"][aria-selected="true"]');
  await expect(sel).toContainText("Draw a wire");
  await page.keyboard.press("ArrowDown");
  await expect(sel).not.toContainText("Draw a wire");
  await page.keyboard.press("ArrowUp");
  await expect(sel).toContainText("Draw a wire");
  await page.keyboard.press("Enter");
  await expect(index).toHaveCount(0);
  const wire = page.locator(".hint", { hasText: "Wire: click to start" });
  await expect(wire).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(wire).toHaveCount(0);

  // A click on a row runs it too.
  await page.keyboard.press("Shift+?");
  await index.getByLabel("Type what you want").fill("draw a wire");
  await index.locator('[role="option"]', { hasText: "Draw a wire" }).first().click();
  await expect(index).toHaveCount(0);
  await expect(wire).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(wire).toHaveCount(0);

  // Rebinding is as before: click the key, press the new one; the note says so.
  await page.keyboard.press("Shift+?");
  await index.getByLabel("Type what you want").fill("wire");
  await index.locator('[data-action="wire"] .key-btn').first().click();
  await page.keyboard.press("x");
  await expect(index.locator('[data-action="wire"]').first()).toContainText("X");
  await expect(index.getByTestId("help-note")).toContainText("Draw a wire");
  await page.keyboard.press("Escape");
  await expect(index).toHaveCount(0);
});

// Batch 35 k6: the flake at line 51 ("Esc after Enter leaves the wire on") was a key that came between the paint
// that showed the wire's hint and the effect that gave the view's keys the new editor: Esc went to the editor
// before the wire. Here that moment is made on purpose: Esc the instant the hint is in the page.
test("Esc the moment a wire starts drops it (keys see the newest editor)", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
  await canvas.click({ position: { x: 5, y: 5 } });
  const wire = page.locator(".hint", { hasText: "Wire: click to start" });
  for (let i = 0; i < 5; i++) {
    const seen = await page.evaluate(() => new Promise<boolean>((done) => {
      const ob = new MutationObserver(() => {
        if (![...document.querySelectorAll(".hint")].some((h) => h.textContent?.startsWith("Wire: click to start"))) return;
        ob.disconnect();
        document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true }));
        done(true);
      });
      ob.observe(document.body, { childList: true, subtree: true });
      setTimeout(() => window.dispatchEvent(new CustomEvent("zhinu-action", { detail: "wire" })), 0);
      setTimeout(() => (ob.disconnect(), done(false)), 5000);
    }));
    expect(seen).toBe(true);
    await expect(wire).toHaveCount(0);
  }
});
