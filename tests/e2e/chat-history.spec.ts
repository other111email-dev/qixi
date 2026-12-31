/**
 * Past chats in the chat window (Zhinü D0315, batch 14 item 7: "a hamburger or side tab within chat window for users
 * to select chats, kind of like how we have in claude desktop"), against a scripted stand-in for a local model
 * (OpenAI-compatible, no real model): ask, reload (the chat window closed and reopened) → the same chat; New chat →
 * the old one is in ☰; click it → its history, and asking continues it (the model gets its recap); rename; delete
 * (to the trash, after a confirmation); search; the side tab on a wide window, remembered after a reload. Since Qixi
 * Q0019 the list is every chat (none is filed under a cell): this spec uses its "This cell" filter to see only its own.
 * Written in the daytime of batch 14 and run at night by the coordinator (docs/batch-14.md run plan).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ask as toAi, holds } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

type Msg = { role: string; content: string | { type: string; text?: string }[] | null };
const seen: Msg[][] = [];
let model: Server, modelUrl = "";

test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: Msg[] };
      seen.push(b.messages);
      const last = b.messages.at(-1)!;
      const text = typeof last.content === "string" ? last.content : (last.content ?? []).map((p) => p.text ?? "").join("");
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `Answer to: ${text.split("\n").at(-1)}` } }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
// Other specs expect no chat model: put it back.
test.afterAll(async () => {
  model.close();
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

// Every chat is in one list (Q0019): delete the chats each test made, so later specs' lists are as they were.
let chatsBefore = new Set<string>();
const myChats = async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    return (await c.call("chat.list", { chatIndex: 4 })).chats.map((x) => x.id);
  } finally {
    c.close();
  }
};
test.beforeEach(async () => {
  chatsBefore = new Set(await myChats());
});
test.afterEach(async ({ page }) => {
  await page.close().catch(() => undefined);
  const c = await connectSession(RPC, ben, WebSocket as never);
  for (const id of (await c.call("chat.list", { chatIndex: 4 })).chats.map((x) => x.id)) if (!chatsBefore.has(id)) await c.call("chat.delete", { id }).catch(() => undefined);
  c.close();
});

async function setup(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  const { designId } = await c.call("cell.create", { name: `chat-history-${Date.now().toString(36)}` });
  c.close();
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  return designId;
}

async function ask(page: Page, text: string) {
  const box = page.getByLabel("Message");
  await box.fill(toAi(text));
  await box.press("Enter");
  await expect(page.locator(".chat .msg-ai").last()).toContainText(`Answer to: ${text}`);
}

const chats = (page: Page) => page.getByRole("complementary", { name: "Chats" });
/** The chat bar's ☰ (the Files tree may also show the design's chat/chats folder, D0315). */
const chatsButton = (page: Page) => page.getByRole("button", { name: "Chats", exact: true });
/**
 * ☰ when the list isn't open. A narrow chat now grows its window for the list, which then stays beside the transcript
 * like a wide chat's (batch 24 item 1, D0446); an overlay closes by itself after New chat or picking a chat.
 */
const openChats = async (page: Page) => {
  if (!(await chats(page).count())) await chatsButton(page).click();
  await expect(chats(page)).toBeVisible();
};
/** The list's "This cell" filter on (off by default, Q0019): only the chats that touched this spec's cell. */
async function thisCell(list: Locator) {
  const chip = list.getByRole("button", { name: "This cell" });
  if ((await chip.getAttribute("aria-pressed")) !== "true") await chip.click();
  await expect(chip).toHaveAttribute("aria-pressed", "true");
}
/** A row's ⋯ shows on hover (or on the open chat's row), as a person reaches it. */
async function more(list: Locator, title: string) {
  await list.locator(".chat-chats-row", { has: list.page().locator(".chat-chats-title", { hasText: title }) }).hover();
  await list.getByRole("button", { name: `More for ${title}` }).click();
}

test("☰ lists past chats: reopen and continue, rename, delete, search; reopening the window brings back the last chat", async ({ page }) => {
  const designId = await setup(page);
  await ask(page, "What is the LED current?");
  await ask(page, "And the resistor power?");
  // Each message says when it was written, the day once; the same after a reload.
  const times = () => page.locator(".chat .msg-when").evaluateAll((l) => l.map((t) => (t as HTMLElement).dataset["when"]));
  await expect.poll(async () => (await times()).length).toBe(4);
  for (const t of await times()) expect(t).toMatch(/\d{1,2}.\d{2}/);
  await expect(page.locator(".chat .chat-day")).toHaveText(["Today"]);
  // With the clock of this device: 24 hours, then as before (Auto).
  await page.evaluate(() => localStorage.setItem("qixi.clock", "24"));
  await page.reload();
  await expect.poll(async () => (await times()).length).toBe(4);
  for (const t of await times()) expect(t).toMatch(/^([01]\d|2[0-3]):\d{2}$/);
  await page.evaluate(() => localStorage.removeItem("qixi.clock"));

  // The chat window closed and reopened (a reload): the same chat, not a new one.
  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".chat .msg-user .said-words")).toHaveText([holds("What is the LED current?"), holds("And the resistor power?")]);
  expect(await times()).toHaveLength(4);
  await expect(page.locator(".chat .chat-day")).toHaveText(["Today"]);
  await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/chat-times.png` });

  // New chat: empty; the old one waits in ☰.
  await chatsButton(page).click();
  await chats(page).getByRole("button", { name: "New chat" }).click();
  // Over the chat (a narrow window) the list closes by itself; beside it, ☰ hides it (batch 22 N).
  if (await chats(page).count()) await chatsButton(page).click();
  await expect(chats(page)).toHaveCount(0);
  await expect(page.locator(".chat .msg-user")).toHaveCount(0);
  await ask(page, "Unrelated: which footprint for C1?");
  await openChats(page);
  const list = chats(page);
  await expect(list).toBeVisible();
  // One list, no "This cell" heading (Q0019); each row names the cell it touched, small and muted.
  await expect(list.locator(".chat-chats-group")).toHaveCount(0);
  await expect(list.locator(".chat-chats-row.on .chat-chats-cells")).toHaveText(/chat-history-/);
  await thisCell(list);
  await expect(list.locator(".chat-chats-title")).toHaveText(["Unrelated: which footprint for C1?", holds("What is the LED current?")]);
  await expect(list.locator(".chat-chats-row.on .chat-chats-title")).toHaveText("Unrelated: which footprint for C1?");
  await expect(list.locator(".chat-chats-meta").first()).toContainText("fake-text");

  // Reopen the first chat: its history, and asking continues it (the model is given its recap, not the other's).
  await list.getByRole("button", { name: /What is the LED current\?/ }).click();
  // An overlay closes; beside the transcript (a grown chat) the list stays, as on a wide one.
  await expect(page.locator(".chat-chats:not(.pinned)")).toHaveCount(0);
  await expect(page.locator(".chat .msg-user .said-words")).toHaveText([holds("What is the LED current?"), holds("And the resistor power?")]);
  const before = seen.length;
  await ask(page, "So is 20 mA fine?");
  // Nothing of the other chat came in meanwhile, though its answer is only a moment old (Q0250).
  await expect(page.locator(".chat .msg-user .said-words")).toHaveText([holds("What is the LED current?"), holds("And the resistor power?"), holds("So is 20 mA fine?")]);
  const user = seen[before]!.find((m) => m.role === "user")!;
  const sent = typeof user.content === "string" ? user.content : (user.content ?? []).map((p) => p.text ?? "").join("");
  expect(sent).toContain("And the resistor power?");
  expect(sent).not.toContain("which footprint");

  // Rename from the row's menu.
  await openChats(page);
  await thisCell(list);
  await more(list, "What is the LED current?");
  await list.getByRole("menuitem", { name: "Rename" }).click();
  await list.getByLabel("Chat title").fill("LED current");
  await list.getByLabel("Chat title").press("Enter");
  await expect(list.locator(".chat-chats-title").first()).toHaveText("LED current");

  // Search by what was said.
  await list.getByLabel("Search chats").fill("footprint");
  await expect(list.locator(".chat-chats-title")).toHaveText(["Unrelated: which footprint for C1?"]);
  await list.getByLabel("Search chats").fill("");

  // Delete: asks first; Cancel keeps it, Delete moves it to the trash.
  await more(list, "Unrelated: which footprint for C1?");
  await list.getByRole("menuitem", { name: "Delete…" }).click();
  await expect(list.getByRole("alertdialog", { name: "Delete this chat?" })).toContainText("trash");
  await list.getByRole("button", { name: "Cancel" }).click();
  await expect(list.locator(".chat-chats-title")).toHaveCount(2);
  await more(list, "Unrelated: which footprint for C1?");
  await list.getByRole("menuitem", { name: "Delete…" }).click();
  await list.getByRole("button", { name: "Delete", exact: true }).click();
  await expect(list.locator(".chat-chats-title")).toHaveText(["LED current"]);

  // The same through the command API: one chat of this cell left, naming it.
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: designId });
  const l = await c.call("chat.list", { chatIndex: 4 });
  expect(l.here).toMatchObject({ id: designId });
  expect(l.chats.filter((x) => x.cells?.some((y) => y.id === designId)).map((x) => x.title)).toEqual(["LED current"]);
  c.close();
});

test("☰ is the only control: on a wide chat window the list opens beside the chat, and ☰ again hides it", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  await setup(page);
  await ask(page, "Side tab question");
  // Make the chat wide enough (its window is resizable; widen its dock group if needed).
  const wide = await page.locator(".chat-frame").evaluate((el) => el.clientWidth >= 600); // 200 px list + 400 px chat (D0443)
  test.skip(!wide, "the chat window opens narrower than a side tab needs in this layout");
  await expect(chats(page).getByRole("button", { name: "Side tab" })).toHaveCount(0);
  await chatsButton(page).click();
  await expect(page.locator(".chat-frame.with-side .chat-chats.pinned")).toBeVisible();
  await expect(chats(page).locator(".chat-chats-title").first()).toHaveText("Side tab question");
  await chatsButton(page).click();
  await expect(page.locator(".chat-frame.with-side")).toHaveCount(0);
});
