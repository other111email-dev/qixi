/**
 * Choosing the AI on a phone (batch 58, Q0126; Ben, 2026-12-28: "I was expecting it to show when click agent in the slimmed
 * down interface"): behind the button beside the chat's line, without the whole chat. An empty Qixi with sign-in and a
 * stand-in AI, as a tester meets it. Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo, pick, rows, yourAis } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 7, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("phone-ai-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", ANTHROPIC_BASE_URL: stub.anthropic, ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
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
  await endServer(server);
  stub?.close();
});

const signIn = async (browser: Browser, url: string, phone: boolean): Promise<Page> => {
  const page = await (await browser.newContext(phone ? { viewport: { width: 412, height: 780 }, hasTouch: true, isMobile: true, colorScheme: "dark" } : { viewport: { width: 1360, height: 900 } })).newPage();
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  return page;
};
const shot = async (p: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
};
/** At both widths, light and dark. */
const wide = async (p: Page, name: string, chats?: () => Promise<void>) => {
  const was = p.viewportSize()!;
  for (const width of [360, 412]) {
    await p.setViewportSize({ width, height: 780 });
    await p.waitForTimeout(250);
    await chats?.(); // the list of chats closes when the page changes its size
    await shot(p, `${name}-${width}`);
  }
  await p.setViewportSize(was);
  await p.waitForTimeout(250);
  await chats?.();
};
/** What the button beside the box says is whole, and the box is wide enough to write in, on a narrow phone. */
const beside = async (p: Page, words: string, whole = true) => {
  const was = p.viewportSize()!, button = p.locator(".phone-to");
  await p.setViewportSize({ width: 360, height: 780 });
  await expect(button.locator(".phone-name")).toHaveText(words);
  // A room's own box comes a moment after its name.
  await expect(p.locator(".phone-foot .chat-input textarea").filter({ visible: true })).toBeVisible();
  const px = await p.evaluate(() => {
    const n = document.querySelector<HTMLElement>(".phone-to .phone-name")!, t = [...document.querySelectorAll<HTMLElement>(".phone-foot .chat-input textarea")].find((e) => e.offsetWidth)!;
    return { cut: n.scrollWidth - n.clientWidth, box: t.clientWidth };
  });
  console.log(`beside "${words}" at 360 px: the box is ${px.box} px wide`);
  expect(px.box).toBeGreaterThanOrEqual(120);
  if (whole) expect(px.cut).toBeLessThanOrEqual(0);
  else expect(px.cut).toBeGreaterThan(0);
  await p.setViewportSize(was);
};

test("a tester picks the AI beside the box, is shown round, and isn't sent to a program a phone doesn't have", async ({ browser }) => {
  test.setTimeout(180_000);
  const ben = await signIn(browser, link, false);
  await expect(ben.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: /^Server/ }).click();
  await ben.getByRole("button", { name: "Add a model…" }).click();
  const form = ben.getByRole("group", { name: "Add a model" });
  await form.getByLabel("The key", { exact: true }).fill(STUB_KEY);
  await form.getByLabel("A name for the key").fill("Key");
  await form.getByRole("button", { name: "Check and save" }).click();
  await form.getByLabel("Model", { exact: true }).selectOption({ label: "Sonnet 5.6" });
  await form.getByLabel("Price in").fill("2");
  await form.getByLabel("Price out").fill("10");
  await form.getByRole("button", { name: "Add", exact: true }).click();
  const models = ben.getByRole("list", { name: "Server AI" });
  await models.getByLabel("Sonnet 5.6, Day").fill("10");
  await models.getByLabel("Sonnet 5.6, Day").press("Enter");
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  const invite = ben.getByRole("group", { name: "Invite someone" });
  await invite.getByLabel("Their name").fill("Mei");
  await invite.getByLabel("Permissions").selectOption({ label: "Editor" });
  await invite.getByRole("button", { name: "Sonnet 5.6" }).click();
  await invite.getByRole("button", { name: "Make a link" }).click();
  const url = await invite.getByLabel("Their link").inputValue();

  const p = await signIn(browser, url, true);
  const who = p.getByRole("button", { name: /^Which AI, which chat/ }), sheet = p.getByRole("group", { name: "Which AI, and which chat" });
  await expect(who).toBeVisible({ timeout: 60_000 });
  // The Chat window, its list of AIs, one's own agent: where to set that up, and nothing cut off.
  await beside(p, "AI");
  await expect(who).toHaveAccessibleName("Which AI, which chat: Sonnet 5.6, only me");
  await wide(p, "slim");
  await who.tap();
  // Two drop-downs and nothing else (Ben, 2026-12-29: "just have two dropdowns").
  expect(await sheet.getByRole("heading").allTextContents()).toEqual(["Which AI answers", "Which chat"]);
  await expect(sheet.getByRole("button")).toHaveCount(0);
  await expect(sheet.getByRole("combobox", { name: "Which AI answers" })).toContainText("Sonnet 5.6");
  await expect(sheet.getByRole("combobox", { name: "Which chat" })).toContainText("Only me");
  await wide(p, "slim-menu");
  await shot(p, "agent-menu");
  const chatRows = await rows(p, "Which chat");
  expect(await chatRows.allTextContents()).toEqual(["Only me", "General", "New thread…"]);
  await expect(chatRows.first()).toHaveAttribute("aria-selected", "true");
  await expect(chatRows.first()).toBeFocused();
  await shot(p, "chat-rows");
  // With keys too: down, and Escape closes the list alone.
  await p.keyboard.press("ArrowDown");
  await expect(chatRows.nth(1)).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(chatRows).toHaveCount(0);
  await expect(sheet).toBeVisible();
  const aiRows = await rows(p, "Which AI answers");
  expect(await aiRows.allTextContents()).toEqual(["Sonnet 5.6", "No AI", "Set up AIs…"]);
  for (const r of await aiRows.all()) expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(43.5);
  await shot(p, "ai-rows");
  // Its last row leads to Your account, where they are set up (Q0370), and one's own agent says where to do that.
  await (await yourAis(p)).getByRole("button", { name: "Add an AI…" }).tap();
  const add = p.getByRole("dialog", { name: "Add an AI" });
  await add.getByRole("button", { name: /^GitHub Copilot/ }).tap();
  await expect(add).toContainText("Open localhost");
  await expect(add.getByRole("button", { name: "Copy the message" })).toHaveCount(0);
  await shot(p, "own-agent");
  await add.getByRole("button", { name: "Show the setup here anyway" }).tap();
  await expect(add.getByRole("button", { name: "Copy the message" })).toBeVisible();
  await shot(p, "own-agent-setup");
  await add.getByRole("button", { name: "Close" }).tap();
  await goTo(p, "Chat");
  await pick(p, "Which AI answers", "No AI");
  const list = p.getByRole("group", { name: "Which AI answers" });
  await expect(list).toBeVisible();
  // What the box says without an AI for it fits a phone (Ben, 2026-12-29: it was cut off at "You chat in your own coding").
  await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveAttribute("placeholder", "Choose an AI to chat");
  // What stands in the list stays when a room is opened; with another window seen nothing of it lies over the drawing.
  const close = p.getByRole("button", { name: "Back to the chat" });
  // The button beside the box is there in the Chat window too, and which AI isn't said a second time under the box.
  await expect(who).toBeVisible();
  await expect(p.locator(".phone-chat .chat-model").filter({ visible: true })).toHaveCount(0);
  const chats = p.getByRole("complementary", { name: "Chats" }), ofChats = p.locator(".phone-chat-head").getByRole("button", { name: "Chats" });
  await ofChats.tap();
  await chats.getByRole("button", { name: "Shared" }).tap();
  await expect(chats.getByRole("button", { name: "New thread" })).toBeVisible();
  await chats.getByRole("button", { name: /^General/ }).tap();
  await expect(p.getByTestId("room")).toBeVisible();
  await expect(close).toHaveCount(0);
  const listed = async () => { if (!await chats.isVisible()) await ofChats.tap(); await expect(chats).toBeVisible(); };
  await wide(p, "whole-chat-list-rooms", listed);
  await chats.getByRole("button", { name: "Only me" }).tap();
  await chats.getByRole("button", { name: "Close the list of chats" }).tap();
  await expect(list).toBeVisible();
  await goTo(p, "Schematic");
  await expect(close).toBeHidden();
  await shot(p, "closed-while-choosing");
  await beside(p, "Choose AI");
  await goTo(p, "Chat");
  // The list lies over the conversation: Close, said in words, puts it away.
  await close.tap();
  await expect(list).toHaveCount(0);
  // Nobody answers now: what was written goes to the server's AI with one tap, and nothing lies over the answer.
  const box = p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await box.fill("what is this?");
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-error")).toContainText("Not sent.");
  await shot(p, "not-sent");
  await p.getByRole("button", { name: "Send it to Sonnet 5.6" }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("what is this?", { timeout: 30_000 });
  await expect(box).toHaveValue("");
  await expect(list).toHaveCount(0);
  await shot(p, "sent-to-server-ai");
  const head = p.locator(".phone-chat-head");
  await head.getByRole("button", { name: "Chats" }).tap();
  await expect(p.getByRole("complementary", { name: "Chats" })).toBeVisible();
  await p.getByRole("button", { name: "New chat" }).tap(); // the welcome is an empty chat's
  await wide(p, "whole-chat-list", listed);
  await head.getByRole("button", { name: "Chats" }).tap();
  await goTo(p, "Schematic");

  // Back to the server's AI: the menu shows what is chosen, and it answers in the box at the bottom.
  await pick(p, "Which AI answers", "Sonnet 5.6", { stay: true });
  await expect(sheet.getByRole("combobox", { name: "Which AI answers" })).toContainText("Sonnet 5.6");
  await who.tap();
  await expect(sheet).toHaveCount(0);
  await beside(p, "AI");
  // In a room it says which; a long name is cut, never the box.
  await pick(p, "Which chat", "General", { stay: true });
  await expect(sheet).toContainText("In General no AI answers by itself. Sonnet 5.6 answers in Only me.");
  await shot(p, "in-general");
  await who.tap();
  await beside(p, "General");
  await pick(p, "Which chat", "New thread…");
  await p.getByTestId("room").getByRole("textbox", { name: "Message" }).fill("Where does the long cable of the left servo go through the case?");
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await p.getByTestId("ask-card").getByRole("button", { name: "OK" }).tap(); // the rules, once (Q0420)
  await expect(who).toHaveAccessibleName(/^Which AI, which chat: Where does/);
  await beside(p, (await who.locator(".phone-name").textContent())!, false);
  await pick(p, "Which chat", "Only me");
  await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveAttribute("placeholder", /^Ask about/);
  await goTo(p, "Chat");
  // Whoever leaves the list of AIs open sees the welcome under it.
  const round = p.getByRole("button", { name: "Show me round" });
  await round.scrollIntoViewIfNeeded();
  await wide(p, "whole-chat");
  await round.tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("Start the Qixi tour", { timeout: 30_000 });
  await shot(p, "answered");
});
