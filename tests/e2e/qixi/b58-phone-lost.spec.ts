/**
 * A phone that was in another app for a while (batch 58, D0534, Q0126; Ben, 2026-12-29: "make it seamless"): the server has
 * ended its connection, and the page is there again by itself, with what waited in the chat and where the person was. Its
 * own Qixi with sign-in and a stand-in AI. The connection is cut from outside the page, as a server or a network does it.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-phone-lost
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 9, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("phone-lost-"), ws = join(tmp, "Qixi");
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

const signIn = async (page: Page, url: string) => {
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
};
const sessionOf = async (page: Page) => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
};

/** A phone whose connection and whose being looked at are in the test's hands. */
async function phone(browser: Browser) {
  const p = await (await browser.newContext({ viewport: { width: 412, height: 780 }, hasTouch: true, isMobile: true, colorScheme: "dark" })).newPage();
  p.setDefaultTimeout(20_000);
  let lines: WebSocketRoute[] = [], away = false;
  await p.routeWebSocket(/\/rpc/, (w) => {
    lines.push(w);
    w.connectToServer();
  });
  await p.route("**/api/whoami", (r) => (away ? r.abort() : r.continue()));
  await p.addInitScript(() => {
    const w = window as { away?: boolean };
    Object.defineProperty(document, "visibilityState", { get: () => (w.away ? "hidden" : "visible") });
    // Every notice about the connection that anybody could have read.
    new MutationObserver(() => {
      for (const e of document.querySelectorAll('[data-testid^="connection-note"]')) if (/Qixi|onnect/.test(e.textContent ?? "")) sessionStorage.setItem("said", e.textContent!);
    }).observe(document, { childList: true, subtree: true, characterData: true });
  });
  const seen = (is: boolean) => p.evaluate((hidden) => {
    (window as { away?: boolean }).away = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  }, !is);
  const cut = async () => {
    await p.evaluate(() => (((window as { before?: boolean }).before = true), sessionStorage.removeItem("said")));
    for (const l of lines) await l.close();
    lines = [];
  };
  return {
    p, cut,
    net: (on: boolean) => void (away = !on),
    /** Another app for a while: no network, and the server ends the connection. Then this one again; ms until a message could be sent. */
    async otherApp(live = p.locator(".phone-conn.conn-live")): Promise<number> {
      away = true;
      await seen(false);
      await cut();
      await p.waitForTimeout(6000); // the pauses have grown to 4 s
      away = false;
      const from = Date.now();
      await seen(true);
      await fresh(p);
      await expect(live).toBeAttached({ timeout: 60_000 });
      await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toBeEditable();
      return Date.now() - from;
    },
  };
}
/** The page loaded itself again. */
const fresh = (p: Page) => expect.poll(() => p.evaluate(() => (window as { before?: boolean }).before ?? false).catch(() => true), { timeout: 60_000, intervals: [50] }).toBe(false);
const said = (p: Page) => p.evaluate(() => sessionStorage.getItem("said"));
const box = (p: Page) => p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
const who = (p: Page) => p.getByRole("button", { name: /^Who reads it/ }), sheet = (p: Page) => p.locator(".phone-sheet[role=group]:not([hidden])");
const head = (p: Page) => p.locator(".phone-chat-head");
const whole = async (p: Page) => {
  await p.getByRole("button", { name: /^Windows:/ }).tap();
  await p.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Whole chat" }).tap();
  await expect(head(p)).toBeVisible();
};
const times = (took: number[]) => {
  test.info().annotations.push({ type: "ms from looking at the page again to a box that sends", description: took.join(", ") });
  console.log(`back after ${took.join(", ")} ms`);
};
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/${name}.png` })));

let rpc: SessionClient, thread = "", mei = "", kai = "", lin = "";
/** The owner's part, and away again: two servers and two browsers are near a test run's memory limit. */
test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  const ben = await (await browser.newContext({ viewport: { width: 1360, height: 900 } })).newPage();
  ben.setDefaultTimeout(20_000);
  await signIn(ben, link);
  await expect(ben.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  rpc = await sessionOf(ben);
  await rpc.call("examples.add", { id: "knob-dimmer" });
  thread = (await rpc.call("rooms.start", { title: "Knob arm" })).id;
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
  const invite = async (name: string) => {
    await ben.getByRole("button", { name: "Invite someone…" }).click();
    const f = ben.getByRole("group", { name: "Invite someone" });
    await f.getByLabel("Their name").fill(name);
    await f.getByLabel("Permissions").selectOption({ label: "Editor" });
    await f.getByRole("button", { name: "Sonnet 5.6" }).click();
    await f.getByRole("button", { name: "Make a link" }).click();
    const url = await f.getByLabel("Their link").inputValue();
    await f.getByRole("button", { name: /^(Done|Close)$/ }).click();
    return url;
  };
  mei = await invite("Mei"), kai = await invite("Kai"), lin = await invite("Lin");
  await ben.context().close();
});
test.afterAll(() => rpc?.close());

test("back from another app the page is there by itself, with the words, the file, the room and the window", async ({ browser }) => {
  test.setTimeout(300_000);
  const { p, cut, net, otherApp } = await phone(browser), asked: string[] = [];
  p.on("dialog", (d) => (asked.push(d.type()), void d.accept()));
  await signIn(p, mei);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await p.goto(`${BASE}/?design=knob-dimmer`);
  await expect(p.locator('.app[data-design="knob-dimmer"]')).toBeVisible({ timeout: 60_000 });

  // Ben, 2026-12-29 07:14: one's own agent chosen, "Test" sent and not sent, the whole chat open, another app, and back.
  await whole(p);
  await p.locator(".chat-model:visible").tap();
  await p.getByRole("group", { name: "Which AI answers" }).getByRole("combobox", { name: "AI", exact: true }).selectOption({ label: "My own coding agent (Claude Code, Codex…)" });
  await p.getByRole("button", { name: "Close the list of AIs" }).tap();
  await box(p).fill("Test");
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-error")).toContainText("Not sent.");
  const took = [await otherApp()];
  await expect(box(p)).toHaveValue("Test");
  await expect(p.locator(".chat .msg-error")).toContainText("Not sent.");
  await expect(head(p)).toBeVisible();
  await expect(p.locator('.app[data-design="knob-dimmer"]')).toBeVisible();
  await shot(p, "back");
  expect(await said(p)).toBeNull();
  // Choosing an AI does something, and the words go once.
  await p.getByRole("button", { name: "Send it to Sonnet 5.6" }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("Test", { timeout: 30_000 });
  await expect(box(p)).toHaveValue("");

  // Again soon after, as people do: not slower, and what was sent isn't in the box; the talk is there.
  took.push(await otherApp());
  await expect(box(p)).toHaveValue("");
  await expect(p.locator(".chat .msg-user", { hasText: "Test" })).toHaveCount(1);
  await expect(p.locator(".chat .msg-error")).toHaveCount(0);
  expect(await said(p)).toBeNull();
  await head(p).getByRole("button", { name: "Close" }).tap();

  // A thread, with words and a file waiting, and another window in front.
  await p.getByRole("button", { name: /^Windows:/ }).tap();
  await p.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Library", exact: true }).tap();
  await expect(p.getByRole("button", { name: /^Windows: Library/ })).toBeVisible();
  await who(p).tap();
  await sheet(p).getByRole("button", { name: "Knob arm" }).tap();
  await box(p).fill("M3, as in the file");
  await p.getByTestId("room").getByLabel("Attach files").setInputFiles({ name: "screw.txt", mimeType: "text/plain", buffer: Buffer.from("M3x8") });
  await expect(p.getByRole("button", { name: "Take screw.txt out" })).toBeVisible();
  took.push(await otherApp());
  await expect(box(p)).toHaveValue("M3, as in the file");
  await expect(p.getByRole("button", { name: "Take screw.txt out" })).toBeVisible();
  await expect(who(p)).toHaveAccessibleName("Who reads it: Knob arm");
  await expect(p.getByRole("button", { name: /^Windows: Library/ })).toBeVisible();
  await expect(head(p)).toHaveCount(0);
  expect(await said(p)).toBeNull();
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(box(p)).toHaveValue("");
  await expect.poll(async () => (await rpc.call("rooms.read", { room: thread })).messages.map((m) => [m.text, m.files?.length ?? 0])).toEqual([["M3, as in the file", 1]]);

  // No connection, in sight: choosing an AI says so where it was chosen, in the menu and in the list.
  net(false);
  await cut();
  await who(p).tap();
  await sheet(p).getByRole("button", { name: "Sonnet 5.6" }).tap();
  await expect(sheet(p).getByRole("alert")).toHaveText("Not chosen. There is no connection to Qixi.");
  await shot(p, "no-connection-menu");
  await sheet(p).getByRole("button", { name: /Another…|Sonnet 5.6/ }).last().tap();
  await p.getByRole("combobox", { name: "AI", exact: true }).selectOption({ label: "No AI" });
  await expect(p.getByRole("group", { name: "Which AI answers" }).getByRole("alert")).toHaveText("There is no connection to Qixi.");
  // The whole chat lies over the page's notice, so it has its own.
  const note = p.getByTestId("connection-note-chat");
  await expect(note).toBeInViewport();
  await shot(p, "no-connection-chat");
  net(true);
  await fresh(p);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });

  // A name being changed is typed in a field that keeps nothing: the page stays, and says so in the chat with its button.
  await expect(head(p)).toBeVisible();
  await head(p).getByRole("button", { name: "Chats" }).tap();
  const chats = p.getByRole("complementary", { name: "Chats" });
  await chats.getByRole("button", { name: "Only me" }).tap();
  await chats.getByRole("button", { name: /^More for/ }).first().tap();
  await chats.getByRole("menuitem", { name: "Rename" }).tap();
  await chats.getByLabel("Chat title").fill("Half a na");
  await cut();
  await expect(note).toContainText("Qixi is back. Something was typed on this page", { timeout: 30_000 });
  await expect(chats.getByLabel("Chat title")).toHaveValue("Half a na");
  const reload = note.getByRole("button", { name: "Reload" });
  await expect(reload).toBeInViewport({ ratio: 1 });
  await shot(p, "stays");
  await reload.tap();
  await fresh(p);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  expect(asked).toEqual([]);
  times(took);
  await p.context().close();
});

test("in Niulang too; and whoever signs in next on this browser doesn't get the words, their writer does", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p, cut, otherApp } = await phone(browser);
  await signIn(p, kai);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await p.goto(`${BASE}/niulang/`);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await box(p).fill("for Niulang");
  times([await otherApp()]);
  await expect(box(p)).toHaveValue("for Niulang");

  // Somebody else signs in on this browser, in the same tab.
  await p.goto(`${BASE}/?design=knob-dimmer`);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await box(p).fill("Kai's secret");
  const cookies = await p.context().cookies();
  await p.context().clearCookies();
  await cut();
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 60_000 });
  await signIn(p, lin);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await p.goto(`${BASE}/?design=knob-dimmer`);
  await expect(p.locator('.app[data-design="knob-dimmer"]')).toBeVisible({ timeout: 60_000 });
  await expect(box(p)).toHaveValue("");
  await expect(p.getByText("Kai's secret")).toHaveCount(0);
  await p.context().clearCookies();
  await p.context().addCookies(cookies);
  await p.reload();
  await expect(box(p)).toHaveValue("Kai's secret", { timeout: 60_000 });

  await p.context().close();
});
