/**
 * Batch 32 g4 (Qixi Q0019): the chat isn't tied to a cell. Ben, 2026-12-10, with the Y harness demo system open while
 * the chat list was headed "This cell: KiCad demo: ecc83…": "the chat window still seems to be linked to the cell
 * ecc83 … make sure chat window is decoupled from cells". Two throwaway cells stand for ecc83 and the Y harness demo;
 * a scripted stand-in for a local model (no real AI). Open the first, ask; switch the schematic to the second: the
 * list and the open chat stay the same (no "This cell" heading), and the next message is about the second cell; the
 * row then names both cells, search finds the chat by either name, and "This cell" is only a filter, off by default.
 * G4_SHOTS=1 writes the report's screenshots to tests/e2e/shots/batch-32/g4-shots/ (never in a full run).
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, type ChatConfig, connectSession, type Prefs } from "@zhinu/core";
import { expectDesign, pickDesign } from "./design-picker.ts";
import { ask as toAi, holds } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["G4_SHOTS"] === "1" ? join(import.meta.dirname, "shots/batch-32/g4-shots") : undefined;

type Msg = { role: string; content: string | { type: string; text?: string }[] | null };
const seen: Msg[][] = [];
const textOf = (m: Msg) => (typeof m.content === "string" ? m.content : (m.content ?? []).map((p) => p.text ?? "").join(""));
const newest = () => textOf(seen.at(-1)!.filter((m) => m.role === "user").at(-1)!);
let model: Server, modelUrl = "";
let configBefore: ChatConfig | undefined;
let chatsBefore = new Set<string>();
/** The cells this run made (their folders), removed after it with the Workspace and Recent as they were (review fix). */
const made: string[] = [];
let prefsBefore: Prefs | undefined;

test.beforeAll(async () => {
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return res.end(JSON.stringify({ data: [{ id: "fake-text" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const b = JSON.parse(body) as { messages: Msg[] };
      seen.push(b.messages);
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `Answer to: ${textOf(b.messages.at(-1)!).split("\n").at(-1)}` } }] }));
    });
  });
  await new Promise<void>((r) => model.listen(0, "127.0.0.1", r));
  modelUrl = `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
});
test.afterAll(() => {
  model.close();
});

test.beforeEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  configBefore = (await c.call("chat.status", {})).config;
  chatsBefore = new Set((await c.call("chat.list", { chatIndex: 4 })).chats.map((x) => x.id));
  prefsBefore = await c.call("prefs.get", {});
  c.close();
});
// Leave the shared e2e server as found: the model as it was, and none of this test's chats in the one list.
test.afterEach(async ({ page }) => {
  await page.close().catch(() => undefined);
  const c = await connectSession(RPC, ben, WebSocket as never);
  for (const ch of (await c.call("chat.list", { chatIndex: 4 })).chats) if (!chatsBefore.has(ch.id)) await c.call("chat.delete", { id: ch.id }).catch(() => undefined);
  await c.call("chat.configure", { config: configBefore ?? { provider: "openai-compatible", model: "", baseUrl: "http://localhost:11434/v1" } }).catch(() => undefined);
  await c.call("cell.open", { id: "fixture/sim_rc" }).catch(() => undefined);
  if (made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b32-g4 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  prefsBefore = undefined;
  c.close();
});

async function ask(page: Page, text: string) {
  const box = page.getByLabel("Message");
  await box.fill(toAi(text));
  await box.press("Enter");
  await expect(page.locator(".chat .msg-ai").last()).toContainText(`Answer to: ${text}`);
}
const list = (page: Page) => page.getByRole("complementary", { name: "Chats" });
const openList = async (page: Page) => {
  if (!(await list(page).count())) await page.getByRole("button", { name: "Chats", exact: true }).click();
  await expect(list(page)).toBeVisible();
};
const shot = async (page: Page, name: string) => {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, name) });
};

test("switching the schematic to another cell leaves the chat list and the open chat alone (Q0019)", async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 900 });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: modelUrl, model: "fake-text" } });
  const stamp = Date.now().toString(36);
  const ecc = (await c.call("cell.create", { name: `ecc83 g4 ${stamp}` })).designId;
  const yh = (await c.call("cell.create", { name: `Y harness demo g4 ${stamp}` })).designId;
  // Their folders, for the cleanup (sim.model.entries names a cell's folder; with the add-on off they stay, as before).
  for (const id of [ecc, yh]) {
    const dir = (await c.call("sim.model.entries", { cell: id }).catch(() => undefined))?.dir;
    if (dir) made.push(dir);
  }
  c.close();

  await page.goto(`/?design=${encodeURIComponent(ecc)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await ask(page, "What is V1's gain?");
  await openList(page);
  const l = list(page);
  // One list: no heading naming a cell; the row names the cell it touched, small and muted.
  await expect(l.locator(".chat-chats-group")).toHaveCount(0);
  await expect(l).not.toContainText("This cell:");
  const row = l.locator(".chat-chats-row.on");
  await expect(row.locator(".chat-chats-title")).toHaveText("What is V1's gain?");
  await expect(row.locator(".chat-chats-cells")).toHaveText(`ecc83 g4 ${stamp}`);
  // "This cell" is only a filter, and off.
  await expect(l.getByRole("button", { name: "This cell" })).toHaveAttribute("aria-pressed", "false");
  const titlesBefore = await l.locator(".chat-chats-title").allTextContents();
  await shot(page, "1-ecc83-open.png");

  // Switch the schematic to the "Y harness" cell: the same list, the same chat open, its transcript unchanged.
  await pickDesign(page, yh);
  await expectDesign(page, yh);
  await openList(page);
  await expect(l.locator(".chat-chats-title")).toHaveText(titlesBefore);
  await expect(l.locator(".chat-chats-row.on .chat-chats-title")).toHaveText("What is V1's gain?");
  await expect(l.locator(".chat-chats-group")).toHaveCount(0);
  await expect(page.locator(".chat .msg-user .said-words")).toHaveText([holds("What is V1's gain?")]);
  await shot(page, "2-switched-to-y-harness.png");

  // The next message is about the Y harness cell (what is open and in front when it is sent).
  await ask(page, "Is W1 wired right?");
  expect(newest()).toContain(yh);
  expect(newest()).toMatch(/Now on "[^"]+": they switched from "[^"]+"/);
  await openList(page);
  await expect(l.locator(".chat-chats-row.on .chat-chats-cells")).toHaveText(`ecc83 g4 ${stamp}, Y harness demo g4 ${stamp}`);

  // Search finds the chat by either cell's name; "This cell" on shows it (it touched this cell), off shows every chat again.
  await l.getByLabel("Search chats").fill(`ecc83 g4 ${stamp}`);
  await expect(l.locator(".chat-chats-title")).toHaveText([holds("What is V1's gain?")]);
  await l.getByLabel("Search chats").fill("");
  await l.getByRole("button", { name: "This cell" }).click();
  await expect(l.getByRole("button", { name: "This cell" })).toHaveAttribute("aria-pressed", "true");
  await expect(l.locator(".chat-chats-title")).toHaveText([holds("What is V1's gain?")]);
  await shot(page, "3-this-cell-filter.png");
  await l.getByRole("button", { name: "This cell" }).click();
  await expect(l.locator(".chat-chats-title").first()).toHaveText("What is V1's gain?");

  // New chat on the Y harness cell is filed under no cell: listed with the others, naming the cell once asked.
  await l.getByRole("button", { name: "New chat" }).click();
  await ask(page, "Cable lengths?");
  await openList(page);
  await expect(l.locator(".chat-chats-title").first()).toHaveText("Cable lengths?");
  await expect(l.locator(".chat-chats-title").nth(1)).toHaveText("What is V1's gain?");
  await expect(l.locator(".chat-chats-row.on .chat-chats-cells")).toHaveText(`Y harness demo g4 ${stamp}`);
  await shot(page, "4-one-list.png");

  // Through the command API: the same list in a window with nothing open, none filed under a cell.
  const w = await connectSession(RPC, ben, WebSocket as never);
  const mine = (await w.call("chat.list", { chatIndex: 4 })).chats.filter((x) => !chatsBefore.has(x.id));
  expect(mine.map((x) => [x.title, x.cells?.map((y) => y.id)])).toEqual([["Cable lengths?", [yh]], ["What is V1's gain?", [ecc, yh]]]);
  w.close();
});
