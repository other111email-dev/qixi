/**
 * Ctrl+Enter queues a message while an answer runs (batch 23 item 2, D0444; Claude desktop's input): the box stays
 * open, ■ stops, the queued message shows above the box with × and goes when the answer ends. Against a scripted,
 * slow stand-in for a local model (OpenAI-compatible, no real model). Zhinü; Niulang uses the same component.
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { removeNewChats } from "./chat-clean.ts";
import { ask } from "./ask.ts";

// This spec sends to a model: its chats go after each test, so the next spec on the worker opens no leftover chat (s3).
removeNewChats();

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
let model: Server, modelUrl = "";
const asked: string[] = [];

test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-slow" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: { content: string | { text?: string }[] | null }[] };
      const last = b.messages.at(-1)!.content;
      const text = (typeof last === "string" ? last : (last ?? []).map((p) => p.text ?? "").join("")).split("\n").at(-1)!;
      asked.push(text);
      setTimeout(() => {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ choices: [{ message: { content: `Answer to: ${text}` } }] }));
      }, 2500);
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
test.afterAll(async () => {
  model.close();
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

test("Ctrl+Enter queues while an answer runs; × unqueues; the queue goes when the answer ends", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-slow" } });
  const { designId } = await c.call("cell.create", { name: `chat-queue-${Date.now().toString(36)}` });
  c.close();
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const chat = page.locator(".chat");
  const box = chat.getByLabel("Message");
  await box.fill(ask("first question"));
  await box.press("Enter");
  // Running: ■ stops, the ring spins, the box stays open and says how to queue.
  await expect(chat.getByRole("button", { name: "Stop" })).toHaveText("■");
  await expect(chat.locator(".chat-ring.running")).toBeVisible();
  await expect(box).toHaveAttribute("placeholder", /Ctrl\+Enter to queue/);
  await box.fill(ask("second question"));
  await box.press("Control+Enter");
  await box.fill(ask("dropped question"));
  await box.press("Control+Enter");
  const queued = chat.getByLabel("Waiting to send");
  await expect(queued.locator(".chip")).toHaveCount(2);
  await queued.getByRole("button", { name: "Unqueue “dropped question”" }).click();
  await expect(queued.locator(".chip")).toHaveCount(1);
  // Enter alone while running doesn't send or lose the text.
  await box.fill(ask("kept text"));
  await box.press("Enter");
  await expect(box).toHaveValue(ask("kept text"));
  await box.fill("");
  await expect(chat.locator(".msg-ai").last()).toContainText("Answer to: first question", { timeout: 20_000 });
  await expect(chat.locator(".msg-ai").last()).toContainText("Answer to: second question", { timeout: 20_000 });
  await expect(queued).toHaveCount(0);
  expect(asked.filter((a) => a.includes("dropped question"))).toHaveLength(0);
});
