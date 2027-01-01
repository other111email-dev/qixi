/**
 * Niulang's chat has the same ☰ list of past chats as Zhinü's (Zhinü D0315, item 7): since Qixi Q0019 one list for
 * every window of both apps, each row naming the cells its chat touched (none is filed under a cell). A scripted
 * stand-in for a local model (no real AI). Written in the daytime of batch 14, run at night (docs/batch-14.md).
 */
import { createServer, type Server } from "node:http";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { pageSettled } from "./settled.ts";
import { ask as toAi, holds } from "../ask.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const ITEM = "ecc83-in-enclosure";

let model: Server, modelUrl = "";
test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url?.endsWith("/models")) return void res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: { content: unknown }[] };
      const last = String(b.messages.at(-1)?.content ?? "").split("\n").at(-1);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { role: "assistant", content: `Answer to: ${last}` }, finish_reason: "stop" }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as { port: number }).port}/v1`;
});
test.afterAll(async () => {
  model.closeAllConnections();
  model.close();
  // Leave no model and no chat on the item for the other specs (workbench.spec.ts wants "no model").
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000, { app: "niulang" });
  await c.call("niulang.view.set" as never, { item: ITEM, selection: [] } as never);
  for (const ch of (await c.call("chat.list", { chatIndex: 4 })).chats) if (ch.cells?.some((x) => x.id === ITEM)) await c.call("chat.delete", { id: ch.id });
  await c.call("chat.configure", { config: { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } });
  c.close();
});

async function ask(page: Page, text: string) {
  const box = page.getByRole("textbox", { name: "Message" });
  await box.fill(toAi(text));
  await box.press("Enter");
  await expect(page.locator(".nl-chat .msg-ai").last()).toContainText(`Answer to: ${text}`, { timeout: 30_000 });
}

test("Niulang's chat comes back after a reload, and is in ☰ naming the item it touched", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never, 30_000);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  await page.goto(`/?item=${ITEM}`);
  const chat = page.locator(".nl-chat");
  await expect(chat.locator(".chat-model")).toHaveText("fake-text"); // the model sits under the box (D0444)
  // The page has said which item it shows (niulang.view.set) before the question goes.
  await expect.poll(async () => (await c.call("chat.windows", {})).some((w) => w.app === "niulang" && (w.open ?? "").includes(ITEM)), { timeout: 15_000 }).toBe(true);
  await ask(page, "Does the board fit at P5?");

  await page.reload();
  // chat.history waits for the assembly's 3D view to be drawn (batch 41 v1); under load that was over 5 s (fx6).
  await pageSettled(page);
  await expect(chat.locator(".msg-user .said-words")).toHaveText([holds("Does the board fit at P5?")]);
  await page.getByRole("button", { name: "Chats", exact: true }).click();
  const list = page.getByRole("complementary", { name: "Chats" });
  await expect(list.locator(".chat-chats-group")).toHaveCount(0);
  await expect(list.locator(".chat-chats-title").first()).toHaveText("Does the board fit at P5?");
  await expect(list.locator(".chat-chats-cells").first()).toContainText(/ECC83|ecc83/i);
  // "This cell" is only a filter, off by default.
  await expect(list.getByRole("button", { name: "This cell" })).toHaveAttribute("aria-pressed", "false");
  await list.getByRole("button", { name: "This cell" }).click();

  // New chat in the list; the first stays in ☰ and reopens.
  await list.getByRole("button", { name: "New chat" }).click(); // the one New chat, in the list
  await expect(chat.locator(".msg-user")).toHaveCount(0);
  await ask(page, "What is the lid's thickness?");
  // A narrow chat grows its window for the list, which then stays beside the transcript (Zhinü D0446); an overlay closes.
  if (!(await list.count())) await page.getByRole("button", { name: "Chats", exact: true }).click();
  const thisCell = list.getByRole("button", { name: "This cell" });
  if ((await thisCell.getAttribute("aria-pressed")) !== "true") await thisCell.click();
  await expect(list.locator(".chat-chats-title")).toHaveText(["What is the lid's thickness?", holds("Does the board fit at P5?")]);
  await list.getByRole("button", { name: /Does the board fit at P5\?/ }).click();
  await expect(chat.locator(".msg-user .said-words")).toHaveText([holds("Does the board fit at P5?")]);

  // The same list as a Zhinü window's (Q0019), each chat naming the item it touched.
  const z = (await c.call("chat.list", { chatIndex: 4 })).chats;
  expect(z.find((x) => x.title === "Does the board fit at P5?")?.cells?.map((x) => x.id)).toEqual([ITEM]);
  c.close();
});
