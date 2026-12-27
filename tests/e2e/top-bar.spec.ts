/**
 * The top bar (batch 22 item O, Zhinü D0437–D0439): the work on the left (Files, the name, the design picker, Draw,
 * the windows), Settings, Chat, theme and connection on the right; no Session map button and no "Live: <design>"
 * text; the "what leaves this computer" marker is plain with no cloud model, warns with one, and opens the session
 * map in Settings; the old `zhinu-session-map` event does the same.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { removeNewChats } from "./chat-clean.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("the bar groups the work on the left and the rest on the right; no Live: text", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const bar = page.locator("header.bar");
  const right = bar.locator(".bar-right");
  for (const name of ["Settings", "Chat"]) await expect(right.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(right.getByRole("combobox", { name: "Theme" })).toBeVisible();
  await expect(right.locator(".conn-live")).toBeVisible();
  for (const name of ["Show files", "Draw"]) {
    await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
    await expect(right.getByRole("button", { name, exact: true })).toHaveCount(0);
  }
  // Left of the right group, in x.
  const x = async (l: ReturnType<typeof bar.locator>) => (await l.boundingBox())!.x;
  expect(await x(bar.getByRole("button", { name: "Draw", exact: true }))).toBeLessThan(await x(right));
  await expect(bar.getByRole("button", { name: "Session map", exact: true })).toHaveCount(0);
  // The design picker says which design is open; the far-right status no longer repeats it.
  await expect(bar).not.toContainText("Live:");
  await expect(bar.locator(".status")).toHaveCount(0);
});

test.describe("the session map in Settings", () => {
  test.skip(!addonsOn("session-map"), offReason("session-map"));

  test("the marker is plain with no cloud model, warns with one, and opens the map in Settings", async ({ page }) => {
    const c = await connectSession(RPC, ben, WebSocket as never);
    const was = (await c.call("chat.status", {})).config;
    try {
      await c.call("chat.configure", { config: { provider: "openai-compatible", model: "qwen3-coder", baseUrl: "http://localhost:11434/v1" } });
      await page.goto("/?design=fixture/rc_filter");
      // One pill for the connection and what leaves (batch 26 d5a): "local" plain, "online" warns; words, no emoji.
      const marker = page.locator("header.bar .conn-pill");
      await expect(marker).toBeVisible({ timeout: 15_000 });
      await expect(marker).toHaveClass(/conn-live/);
      await expect(marker).not.toHaveClass(/out/);
      await expect(marker.locator(".conn-where")).toHaveText("local");
      await expect(marker).toContainText("Ben");
      await expect(page.getByRole("button", { name: "Ben, local. What leaves this computer: open the session map in Settings", exact: true })).toBeVisible();

      await c.call("chat.configure", { config: { provider: "anthropic", model: "claude-opus-5-5" } });
      await expect(marker).toHaveClass(/out/, { timeout: 20_000 });
      await expect(marker.locator(".conn-where")).toHaveText("online");

      await marker.click();
      const settings = page.getByRole("tabpanel", { name: "Session map" });
      await expect(settings).toBeVisible();
      await expect(settings.locator(".session-map")).toBeVisible();
      await expect(settings).toContainText("What leaves this computer");

      // The old event (the command that opened the map window) opens it in Settings from another section.
      await page.getByRole("tab", { name: "Display", exact: true }).click();
      await expect(page.getByRole("tabpanel", { name: "Display" })).toBeVisible();
      await page.evaluate(() => window.dispatchEvent(new Event("zhinu-session-map")));
      await expect(page.getByRole("tabpanel", { name: "Session map" })).toBeVisible();

      // Review b22: Shift+? (the hotkey index / find a command) has a Session map entry that opens it in Settings.
      await page.getByRole("tab", { name: "Display", exact: true }).click();
      await page.locator("header.bar").click({ position: { x: 2, y: 2 } });
      await page.keyboard.press("Escape");
      await page.keyboard.press("Shift+?");
      const index = page.getByRole("dialog", { name: "Hotkeys" });
      await expect(index).toBeVisible();
      await page.keyboard.type("session map");
      await expect(index.locator('[role="option"][aria-selected="true"]')).toContainText("Session map");
      await page.keyboard.press("Enter");
      await expect(page.getByRole("tabpanel", { name: "Session map" })).toBeVisible();
    } finally {
      await c.call("chat.configure", { config: was });
      c.close();
    }
  });
});

// Batch 22 bar polish: one row at every width; the left group scrolls instead of pushing the right group down.
for (const width of [1024, 1280, 1600]) {
  test(`the bar is one row at ${width} px`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    await page.goto("/?design=fixture/rc_filter");
    await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
    const bar = page.locator("header.bar");
    const right = bar.locator(".bar-right");
    const files = bar.getByRole("button", { name: "Show files", exact: true });
    const [rb, fb, bb] = [await right.boundingBox(), await files.boundingBox(), await bar.boundingBox()];
    expect(Math.abs(rb!.y - fb!.y)).toBeLessThan(20);
    expect(bb!.height).toBeLessThan(70);
    expect(rb!.x + rb!.width).toBeLessThanOrEqual(width + 1);
    if (process.env["BAR_SHOTS"]) await page.screenshot({ path: `${process.env["BAR_SHOTS"]}/zhinu-${width}.png` });
  });
}
