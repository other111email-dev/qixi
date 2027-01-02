/**
 * The chat knows where the person is (batch 24 item 6, Zhinü D0447). Ben, 2026-12-02: he opened a chat on one design,
 * switched to another and kept typing, assuming the chat now worked on the new design. The chat stays and the model's next
 * message says where the person is. Since batch 25 L7 (D0456) the chat belongs to no cell: its bar names none and there
 * is no visible "Now on: …" line (Ben: "Yes, drop it"); the model is told, with what is open. Against a scripted
 * stand-in for a local model (OpenAI-compatible, no real model).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { expectDesign, pickDesign } from "./design-picker.ts";
import { removeNewChats } from "./chat-clean.ts";
import { ask as toAi, holds } from "./ask.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

type Msg = { role: string; content: string | { type: string; text?: string }[] | null };
const seen: Msg[][] = [];
let model: Server, modelUrl = "";
const textOf = (m: Msg) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join(""));

test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: Msg[] };
      seen.push(b.messages);
      const text = textOf(b.messages.at(-1)!);
      res.setHeader("content-type", "application/json");
      // "slowly": answered after a while, so the design can change while the answer runs.
      setTimeout(() => res.end(JSON.stringify({ choices: [{ message: { content: `Answer to: ${text.split("\n").at(-1)}` } }] })), /slowly/.test(text) ? 8000 : 0);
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

async function ask(page: Page, text: string) {
  const box = page.getByLabel("Message");
  await box.fill(toAi(text));
  await box.press("Enter");
  await expect(page.locator(".chat .msg-ai").last()).toContainText(`Answer to: ${text}`);
}

/** The newest message the model got from the person. */
const newest = () => textOf(seen.at(-1)!.filter((m) => m.role === "user").at(-1)!);

test("switching the cell mid-chat: no Now on line, the bar names no cell, the model is told what is open", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  const stamp = Date.now().toString(36);
  const a = (await c.call("cell.create", { name: `focus-clock-${stamp}` })).designId;
  const b = (await c.call("cell.create", { name: `focus-deep-${stamp}` })).designId;
  c.close();

  await page.goto(`/?design=${encodeURIComponent(a)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".dv-tab .chat-tab")).not.toContainText(`focus-clock-${stamp}`);
  await ask(page, "What does this design do?");
  // The first message says where the person is: the app, the cell, and the windows open.
  expect(newest()).toMatch(/^(\[From Qixi, not written by the person: [\s\S]*?\n\[End of Qixi's note\]\n\n)?\[Where the person is now: Zhinü; design /);
  expect(newest()).toContain(a);
  expect(newest()).toContain("windows open: schematic:");

  // Switch the cell with the chat open: the chat stays, no line, the bar still names no cell.
  await pickDesign(page, b);
  await expectDesign(page, b);
  await expect(page.locator(".chat .msg-user").first()).toContainText("What does this design do?");
  await expect(page.locator(".chat .chat-divider:not(.chat-day)")).toHaveCount(0);
  await expect(page.locator(".dv-tab .chat-tab")).not.toContainText(`focus-deep-${stamp}`);

  // The next message: the model hears that the person moved, and which cell is in front now.
  await ask(page, "And this one?");
  expect(newest()).toContain(b);
  expect(newest()).toMatch(/Now on "[^"]+": they switched from "[^"]+"/);

  // A reload on the new cell: the same chat, still no line.
  await page.goto(`/?design=${encodeURIComponent(b)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(".chat .msg-user .said-words")).toHaveText([holds("What does this design do?"), holds("And this one?")]);
  await expect(page.locator(".chat .chat-divider:not(.chat-day)")).toHaveCount(0);
});

/** New designs and the model, for one test. */
async function designs(n: number, tag: string): Promise<string[]> {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  const stamp = Date.now().toString(36);
  const ids: string[] = [];
  for (let i = 0; i < n; i++) ids.push((await c.call("cell.create", { name: `${tag}-${i}-${stamp}` })).designId);
  c.close();
  return ids;
}

test("switching while an answer runs: no line, the answer still lands", async ({ page }) => {
  const [a, b] = await designs(2, "focus-run");
  await page.goto(`/?design=${encodeURIComponent(a!)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const box = page.getByLabel("Message");
  await box.fill(toAi("Tell me slowly"));
  await box.press("Enter");
  await expect(page.locator(".chat-thinking")).toBeVisible();
  await pickDesign(page, b!);
  await expect(page.locator(".chat .chat-divider:not(.chat-day)")).toHaveCount(0);
  await expect(page.locator(".chat .msg-ai").last()).toContainText("Answer to: Tell me slowly", { timeout: 20_000 });
  await expect(page.locator(".chat .chat-divider:not(.chat-day)")).toHaveCount(0);
});
