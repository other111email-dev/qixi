/**
 * Niulang: Shift+? shows the hotkey index, like Zhinü (batch 11 item 9, Niulang D0025, Zhinü D0256): the
 * shell's index with Niulang's keys; Esc closes it; `?` typed in the chat still types; a key changed there is
 * the person's pref on the session (and Home fits the view). Written in the daytime of batch 11, run at night.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test.afterEach(async () => {
  // Back to Niulang's own keys for the next spec.
  const c = await connectSession(RPC, ben, WebSocket as never);
  try { await c.call("prefs.set", { prefs: { keymaps: { niulang: {} } } }); } finally { c.close(); }
});

test("Shift+? opens Niulang's hotkey index, Esc closes it; ? in the chat still types", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await page.locator("body").click({ position: { x: 5, y: 300 } }); // focus off any box
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(index).toBeVisible();
  // Niulang's keys, not Zhinü's schematic ones.
  await expect(index.locator('[data-action="fit"]')).toContainText("Home");
  await expect(index.locator('[data-action="help"]')).toContainText("?");
  await expect(index.locator('[data-action="ink"]')).toContainText("D");
  await expect(index.locator('[data-action="wire"]')).toHaveCount(0);
  await expect(index.getByRole("button", { name: "Reset to the defaults" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(index).toBeHidden();
  // Typing ? in the chat types it.
  const box = page.getByRole("textbox", { name: "Message" });
  await box.click();
  await page.keyboard.type("does it fit?");
  await expect(box).toHaveValue("does it fit?");
  await expect(index).toBeHidden();
});

test("a key changed in the index is kept for the person on the session, and works", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await page.locator("body").click({ position: { x: 5, y: 300 } });
  await page.keyboard.press("Shift+?");
  const index = page.getByRole("dialog", { name: "Hotkeys" });
  await index.locator('[data-action="seeThrough"] .key-btn').click();
  await page.keyboard.press("x");
  await expect(index.locator('[data-action="seeThrough"]')).toContainText("X");
  await expect(index).toContainText("3D view: see through on/off: X");
  await page.keyboard.press("Escape");
  // Kept on the session for Ben, apart from Zhinü's keys.
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await expect.poll(async () => (await c.call("prefs.get", {})).keymaps?.niulang?.seeThrough).toEqual(["x"]);
  } finally { c.close(); }
  // And it works: X toggles See through (the chip in the 3D view's tools).
  const chip = page.getByRole("button", { name: "See through" });
  const was = (await chip.getAttribute("class"))?.includes(" on");
  await page.keyboard.press("x");
  await expect.poll(async () => (await chip.getAttribute("class"))?.includes(" on")).toBe(!was);
});
