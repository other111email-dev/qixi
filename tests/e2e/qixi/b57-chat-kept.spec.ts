/**
 * The chat when the page changes between the computer's and the phone's layout (Q0126, D0444): its window is closed and
 * drawn anew, and what waits in it stays: queued messages, the room it writes to, and that room's words and files.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5620 npx playwright test -c qixi/playwright.config.ts --workers=1 b57-chat-kept
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { ask } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("kept-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(async () => {
  letGo();
  model?.close();
  await endServer(server);
});

/** A stand-in for a local model whose first answer waits until it is let go. */
let model: Server | undefined, letGo = () => {};
const asked: string[] = [];
async function standIn(): Promise<string> {
  const free = new Promise<void>((ok) => (letGo = ok));
  model = createServer((req, res) => {
    if (req.url === "/v1/models") return void res.end(JSON.stringify({ data: [{ id: "fake" }] }));
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => void (async () => {
      const last = (JSON.parse(body) as { messages: { content: string | { text?: string }[] | null }[] }).messages.at(-1)!.content;
      const text = (typeof last === "string" ? last : (last ?? []).map((p) => p.text ?? "").join("")).split("\n").at(-1)!;
      asked.push(text);
      await free;
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ choices: [{ message: { content: `Answer to: ${text}` } }] }));
    })());
  });
  await new Promise<void>((r) => model!.listen(0, "127.0.0.1", r));
  return `http://127.0.0.1:${(model.address() as AddressInfo).port}/v1`;
}

const signIn = async (page: Page, to: string) => {
  await page.goto(to);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
};
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return saysOk(await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000));
};
const chat = (page: Page) => page.locator(".chat-frame");
const mine = (page: Page) => page.locator(".chat-frame > .chat:not([data-testid=room])");
const room = (page: Page) => page.getByTestId("room");

test("a page made narrow and wide again keeps the queue, the thread, its words and its file", async ({ page }) => {
  test.setTimeout(240_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1280, height: 800 });
  await signIn(page, link);
  const ben = await sessionOf(page);
  await ben.call("chat.configure", { config: { provider: "openai-compatible", baseUrl: await standIn(), model: "fake" } });
  const { id } = await ben.call("rooms.start", { title: "Knob arm" });
  await ben.call("rooms.write", { room: id, text: "Which screw?" });

  const box = mine(page).getByLabel("Message");
  await expect(box).toHaveValue(/^@/); // the open page has heard of the new AI
  await box.fill(ask("first question"));
  await box.press("Enter");
  await expect.poll(() => asked).toEqual(["first question"]);
  for (const t of ["second question", "third question"]) {
    await box.fill(ask(t));
    await box.press("Control+Enter");
  }
  const queued = mine(page).locator(".chat-queued .chip");
  await expect(queued).toHaveCount(2);

  await page.locator(".chat-chats-button").first().click();
  await chat(page).getByRole("button", { name: "Shared", exact: true }).click();
  await chat(page).getByRole("button", { name: /Knob arm/ }).first().click();
  await expect(room(page)).toContainText("Which screw?");
  await room(page).getByRole("textbox", { name: "Message" }).fill("M3, for the thread");
  await room(page).getByLabel("Attach files").setInputFiles({ name: "screw.txt", mimeType: "text/plain", buffer: Buffer.from("M3x8") });
  await expect(room(page).getByRole("button", { name: "Take screw.txt out" })).toBeVisible();

  const allThere = async () => {
    await expect(room(page).getByRole("textbox", { name: "Message" })).toHaveValue("M3, for the thread");
    await expect(room(page).getByRole("button", { name: "Take screw.txt out" })).toBeVisible();
    await expect(queued).toHaveText([/second question/, /third question/]);
    await expect(mine(page).locator(".msg-user")).toHaveText([/first question/]);
    expect(asked).toEqual(["first question"]);
  };
  await page.setViewportSize({ width: 640, height: 800 });
  await expect(page.locator(".phone-windows")).toHaveAccessibleName(/Chat: Knob arm/);
  await allThere();
  // A list asked for after the change says that the thread is still there.
  await ben.call("rooms.write", { room: id, text: "Or a rivet?" });
  await expect(room(page)).toContainText("Or a rivet?");
  await expect(page.locator(".phone-windows")).toHaveAccessibleName(/Chat: Knob arm/);
  await page.setViewportSize({ width: 1280, height: 800 });
  await expect(page.locator(".phone-windows")).toHaveCount(0);
  await expect(page.locator(".chat-tab")).toContainText("Knob arm");
  await allThere();

  // What was written for the thread goes there, with its file.
  await room(page).getByRole("button", { name: "Send" }).click();
  await expect.poll(async () => (await ben.call("rooms.read", { room: id })).messages.map((m) => [m.text, m.files?.length ?? 0])).toEqual([["Which screw?", 0], ["Or a rivet?", 0], ["M3, for the thread", 1]]);
  await expect(room(page).getByRole("textbox", { name: "Message" })).toHaveValue("");
  await expect(room(page).getByLabel("Files for your next message")).toHaveCount(0);

  // The answer ends: each queued message goes once, in order.
  letGo();
  await expect(queued).toHaveCount(0, { timeout: 30_000 });
  await expect(mine(page).locator(".msg-ai").last()).toContainText("Answer to: third question", { timeout: 30_000 });
  await expect(mine(page).locator(".msg-user")).toHaveText([/first question/, /second question/, /third question/]);
  // They went by themselves: the person is still in the thread.
  await expect(room(page)).toBeVisible();
  await expect(page.locator(".chat-tab")).toContainText("Knob arm");
  expect(asked.filter((a) => / question$/.test(a))).toEqual(["first question", "second question", "third question"]);
  expect(errors).toEqual([]);
});
