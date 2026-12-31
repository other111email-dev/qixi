/**
 * Niulang's chat window clean-up (batch 22 item N, Zhinü D0434): "Chat · model" opens the model settings, the mode
 * menu (Auto / Manual), the + menu, ☰ hides and shows the list. The same chat component as Zhinü's.
 */
import { expect, test } from "@playwright/test";

const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

test("Niulang chat: model button, mode menu, + menu, ☰", async ({ page }) => {
  await page.goto("/?item=ecc83-in-enclosure");
  const chat = page.locator(".nl-chat");
  await expect(chat.locator(".chat-model")).toBeVisible({ timeout: 30_000 });
  await expect(chat.locator(".chat-input").getByRole("button", { name: "Model settings", exact: true })).toHaveCount(0);
  await chat.locator(".chat-model").click();
  await expect(page.getByRole("form", { name: "Model settings" })).toBeVisible();
  await chat.locator(".chat-model").click();

  await chat.getByRole("button", { name: "Design changes" }).click();
  const menu = page.getByRole("menu", { name: "Design changes" });
  await expect(menu.getByRole("menuitemradio", { name: /Auto/ })).toContainText("labelled AI and unverified");
  await expect(menu.getByRole("menuitemradio", { name: /Propose/ })).toContainText("The agent proposes, you accept");
  await page.keyboard.press("Escape");

  await chat.getByRole("button", { name: "Add", exact: true }).click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByRole("menuitem", { name: "Add a file or picture…" }).click();
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(page.getByLabel("Attached to your next message")).toContainText("dot.png");

  // ☰ is in the window's purple bar, before the title (batch 24 item 3, Zhinü D0446); no white row under the bar.
  const burger = page.getByRole("button", { name: "Chats", exact: true });
  await expect(page.locator(".dv-tab .chat-tab").getByRole("button", { name: "Chats", exact: true })).toBeVisible();
  await expect(chat.locator(".chat-head")).toHaveCount(0);
  await expect(page.locator(".dv-tab .chat-tab")).toContainText("Chat");
  await burger.click();
  await expect(page.getByRole("complementary", { name: "Chats" })).toBeVisible();
  await burger.click();
  await expect(page.getByRole("complementary", { name: "Chats" })).toHaveCount(0);
});

test("Niulang chat: the same boxed input as Zhinü, the quiet line under it, a narrow ☰ list beside or over the transcript", async ({ page }) => {
  await page.goto("/?item=ecc83-in-enclosure");
  const chat = page.locator(".nl-chat");
  await expect(chat.locator(".chat-model")).toBeVisible({ timeout: 30_000 });
  const box = (await chat.locator(".chat-box").boundingBox())!;
  const inside = (r: { x: number; y: number; width: number; height: number }) => r.x >= box.x - 1 && r.y >= box.y - 1 && r.x + r.width <= box.x + box.width + 1 && r.y + r.height <= box.y + box.height + 1;
  expect(inside((await chat.getByRole("button", { name: "Add", exact: true }).boundingBox())!)).toBe(true);
  expect(inside((await chat.getByRole("button", { name: "Send" }).boundingBox())!)).toBe(true);
  await expect(chat.getByRole("button", { name: "Send" })).toHaveText("↑");
  // The model and the mode menu are under the box, not in the head.
  await expect(chat.locator(".chat-head .chat-model")).toHaveCount(0);
  await expect(chat.locator(".chat-line").getByRole("button", { name: "Design changes" })).toBeVisible();
  expect((await chat.locator(".chat-line").boundingBox())!.y).toBeGreaterThanOrEqual(box.y + box.height - 1);
  // Cards and the features panel still find the box.
  expect(await page.evaluate(() => !!document.querySelector(".chat-input textarea"))).toBe(true);
  // ☰ in a narrow chat: the list never covers the message box.
  await chat.locator(".chat-frame").evaluate((el) => { (el as HTMLElement).style.width = "420px"; (el as HTMLElement).style.maxWidth = "420px"; (el as HTMLElement).style.flex = "none"; });
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  const list = (await page.getByRole("complementary", { name: "Chats" }).boundingBox())!;
  const msg = (await chat.getByLabel("Message").boundingBox())!;
  expect(list.y + list.height).toBeLessThanOrEqual(msg.y + 1);
  expect(Math.round(list.width)).toBeLessThanOrEqual(201);
});
