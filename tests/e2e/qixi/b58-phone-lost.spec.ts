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
import { saysOk } from "../../../packages/server/src/safety/says-ok.fixture.ts";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo, pick, sheet, who, yourAis } from "../phone-menus.ts";
import { ask, EMPTY, holds } from "../ask.ts";
import { pageWidth } from "../page-width.ts";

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
/** Says yes in their name to the AIs that are asked for, and to the rules unless `rules` is false (Q0420). */
const sessionOf = async (page: Page, rules = true) => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return saysOk(await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000), { rules });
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
const head = (p: Page) => p.locator(".phone-chat-head");
const whole = async (p: Page) => {
  await goTo(p, "Chat");
  await expect(head(p)).toBeVisible();
};
const times = (took: number[]) => {
  test.info().annotations.push({ type: "ms from looking at the page again to a box that sends", description: took.join(", ") });
  console.log(`back after ${took.join(", ")} ms`);
};
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/${name}.png` })));

let rpc: SessionClient, thread = "", mei = "", kai = "", lin = "", ann = "", joy = "", fay = "";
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
  mei = await invite("Mei"), kai = await invite("Kai"), lin = await invite("Lin"), ann = await invite("Ann"), joy = await invite("Joy"), fay = await invite("Fay");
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

  // Ben, 2026-12-29 07:14: the chosen AI can't answer, "Test" sent and not sent, the whole chat open, another app, and back.
  await whole(p);
  // Picked, not only offered: whoever never used one is told that there is none.
  const hers = await sessionOf(p, false); // she is asked about the rules herself, below
  await hers.call("ai.choose", { choice: `server:${(await hers.call("ai.mine", {})).server[0]!.id}` });
  hers.close();
  await rpc.call("ai.off", { off: true });
  await expect(p.locator(".chat-call")).toContainText("Sonnet 5.6 can't answer now: it isn't open to you now.");
  await box(p).fill(ask("Test"));
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-error")).toContainText("Not sent.");
  const took = [await otherApp()];
  await expect(box(p)).toHaveValue(ask("Test"));
  await expect(p.locator(".chat .msg-error")).toContainText("Not sent.");
  await expect(head(p)).toBeVisible();
  await expect(p.locator('.app[data-design="knob-dimmer"]')).toBeVisible();
  await shot(p, "back");
  expect(await said(p)).toBeNull();
  // It can again, and the words go once.
  await rpc.call("ai.off", { off: false });
  await expect(p.locator(".chat-call")).toHaveCount(0);
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("Test", { timeout: 30_000 });
  await expect(box(p)).toHaveValue(EMPTY);

  // Again soon after, as people do: not slower, and what was sent isn't in the box; the talk is there.
  took.push(await otherApp());
  await expect(box(p)).toHaveValue(EMPTY);
  await expect(p.locator(".chat .msg-user", { hasText: "Test" })).toHaveCount(1);
  await expect(p.locator(".chat .msg-error")).toHaveCount(0);
  expect(await said(p)).toBeNull();
  await goTo(p, "Schematic");

  // A thread, with words and a file waiting, and another window in front.
  await p.getByRole("button", { name: /^Windows:/ }).tap();
  await p.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Library", exact: true }).tap();
  await expect(p.getByRole("button", { name: /^Windows: Library/ })).toBeVisible();
  await pick(p, "Which chat", "Knob arm");
  await box(p).fill("M3, as in the file");
  await p.getByTestId("room").getByLabel("Attach files").setInputFiles({ name: "screw.txt", mimeType: "text/plain", buffer: Buffer.from("M3x8") });
  await expect(p.getByRole("button", { name: "Take screw.txt out" })).toBeVisible();
  took.push(await otherApp());
  await expect(box(p)).toHaveValue("M3, as in the file");
  await expect(p.getByRole("button", { name: "Take screw.txt out" })).toBeVisible();
  await expect(who(p)).toHaveAccessibleName(/Chat: Knob arm/);
  await expect(p.getByRole("button", { name: /^Windows: Library/ })).toBeVisible();
  await expect(head(p)).toHaveCount(0);
  expect(await said(p)).toBeNull();
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  // The rules, once (Q0420): the question stands by the box with another window in front too, and the words and the file stay.
  await expect(p.getByTestId("ask-card")).toBeInViewport();
  await expect(box(p)).toHaveValue("M3, as in the file");
  await shot(p, "rules-over-another-window");
  await p.getByTestId("ask-card").getByRole("button", { name: "OK" }).tap();
  await expect(box(p)).toHaveValue("");
  await expect.poll(async () => (await rpc.call("rooms.read", { room: thread })).messages.map((m) => [m.text, m.files?.length ?? 0])).toEqual([["M3, as in the file", 1]]);

  // No connection, in sight: choosing an AI says so where it was chosen.
  const ais = await yourAis(p), answers = ais.getByRole("combobox", { name: "Default AI" }), chosen = await answers.inputValue();
  net(false);
  await cut();
  await answers.selectOption({ label: "Server AI: Sonnet 5.6" });
  await expect(ais.getByRole("alert")).toContainText("There is no connection to Qixi");
  await expect(answers).toHaveValue(chosen);
  await shot(p, "no-connection-menu");
  await goTo(p, "Chat");
  // The Chat window lies over the page's notice, so it has its own.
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
  await expect(box(p)).toHaveValue(holds("for Niulang"));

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
  await expect(box(p)).toHaveValue(EMPTY);
  await expect(p.getByText("Kai's secret")).toHaveCount(0);
  await p.context().clearCookies();
  await p.context().addCookies(cookies);
  await p.reload();
  await expect(box(p)).toHaveValue(holds("Kai's secret"), { timeout: 60_000 });

  await p.context().close();
});

/** A signed-in phone with the cell and the whole chat open; and what waits to go with the next message. */
const inChat = async (browser: Browser, url: string) => {
  const x = await phone(browser), { p } = x;
  await signIn(p, url);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await p.goto(`${BASE}/?design=knob-dimmer`);
  await expect(p.locator('.app[data-design="knob-dimmer"]')).toBeVisible({ timeout: 60_000 });
  await whole(p);
  return { ...x, waits: p.getByLabel("Attached to your next message").locator("figure") };
};
test("the line goes with the camera open inside the page: it stays until its photo is taken, and the photo comes over the reload", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p, cut, waits } = await inChat(browser, ann);
  // A camera that is always there, in any browser.
  await p.evaluate(() => {
    const c = Object.assign(document.createElement("canvas"), { width: 320, height: 240 }), x = c.getContext("2d")!;
    setInterval(() => ((x.fillStyle = `hsl(${Date.now() / 20 % 360} 60% 50%)`), x.fillRect(0, 0, 320, 240)), 100);
    navigator.mediaDevices.getUserMedia = async () => c.captureStream(10);
  });
  await p.getByRole("button", { name: "Add", exact: true }).tap();
  await p.getByRole("menuitem", { name: "Camera" }).tap();
  const cam = p.getByRole("dialog", { name: "Camera" });
  await cam.getByRole("button", { name: "Take photo" }).tap();
  await expect(cam.getByRole("button", { name: "Use 1 photo" })).toBeEnabled();
  await cut();
  await p.waitForTimeout(8000);
  expect(await p.evaluate(() => (window as { before?: boolean }).before)).toBe(true);
  await cam.getByRole("button", { name: "Use 1 photo" }).tap();
  await fresh(p);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await expect(waits).toHaveCount(1);
  await p.context().close();
});

test("the app asks whether pictures may go to a company: the message stands in the box meanwhile; signed out, nothing of the chat stays", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p, cut, waits } = await inChat(browser, joy);
  await p.getByLabel("Attach images or PDFs").setInputFiles({ name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsItkBCMa2RKCn8H+S0+9iFgsFovFYrFYLBaLxWKxWHxnAe1QQFstVmEfAAAAAElFTkSuQmCC", "base64") });
  await expect(waits).toHaveCount(1);
  // Asked whether pictures may go to that company: the message stands in the box still, and the line goes.
  await box(p).fill(ask("which screw is this"));
  const sure = p.getByRole("alertdialog", { name: "Send off this computer?" });
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(sure).toBeVisible();
  await expect(box(p)).toHaveValue(ask("which screw is this"));
  await cut();
  await fresh(p);
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  await expect(box(p)).toHaveValue(ask("which screw is this"));
  await expect(waits).toHaveCount(1);
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await sure.getByRole("button", { name: "Not now" }).tap();
  await expect(box(p)).toHaveValue(ask("which screw is this"));
  // Yes: it goes once, with its photo, and the box is empty.
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await sure.getByRole("button", { name: /^Allow / }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("which screw is this", { timeout: 30_000 });
  await expect(p.locator(".chat .msg-user", { hasText: "which screw is this" })).toHaveCount(1);
  await expect(box(p)).toHaveValue(EMPTY);
  await expect(waits).toHaveCount(0);

  await box(p).fill("Joy's secret");
  await goTo(p, "Schematic");
  await p.getByRole("button", { name: /^Windows:/ }).tap();
  await p.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Settings" }).tap();
  await p.getByRole("tab", { name: "Your account" }).tap();
  await p.getByRole("button", { name: "Open your account" }).tap();
  await p.getByRole("button", { name: "Sign out here" }).tap();
  await p.getByRole("alertdialog", { name: "Sign out here?" }).getByRole("button", { name: "Sign out" }).tap();
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 60_000 });
  expect(await p.evaluate(() => Object.keys(sessionStorage).filter((k) => k.startsWith("qixi.chat")))).toEqual([]);
  await p.context().close();
});

test("whatever stands over the box in the Chat window, a finger at Send hits Send, on small phones and on their side", async ({ browser }) => {
  test.setTimeout(240_000);
  const { p, waits } = await inChat(browser, fay);
  const KINDS = ["chat-attach", "chat-queued", "chat-refs", "mic-note", "chat-consent", "chat-camera", "room-error", "room-about", "room-note"];
  /** Rows of these kinds over the box, as the page's own stand there: before the form. */
  const put = (kinds: string[]) => p.evaluate((all) => {
    for (const e of document.querySelectorAll(".test-row")) e.remove();
    const form = [...document.querySelectorAll<HTMLElement>(".phone-foot .chat-input")].find((e) => e.offsetWidth)!;
    for (const k of all) {
      const e = document.createElement("div");
      e.className = `test-row ${k}`;
      e.textContent = "Something that is said over the box, as long as such things are. ".repeat(3);
      form.before(e);
    }
  }, kinds);
  /** Send, the box and × are hit where they are; each row ends above the tools and the box, which are on the page. */
  const free = async (what: string, out = true, sizes: readonly (readonly [number, number])[] = [[360, 640], [390, 780], [780, 360]]) => {
    for (const [width, height] of sizes) {
      await p.setViewportSize({ width, height });
      await expect(async () => {
        const bad = await p.evaluate((takeOut) => {
          const shown = (q: string) => [...document.querySelectorAll<HTMLElement>(`.phone-foot ${q}`)].filter((e) => e.offsetWidth), out: string[] = [];
          const hit = (e: HTMLElement | undefined, name: string) => {
            if (!e) return void out.push(`no ${name}`);
            const r = e.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
            if (r.bottom > innerHeight || r.right > innerWidth || !at || (at !== e && !e.contains(at))) out.push(`${name} is under ${at?.className ?? "the page's edge"}`);
          };
          hit(shown(".chat-send")[0], "Send");
          hit(shown(".chat-input textarea")[0], "the box");
          hit(shown(".phone-windows")[0], "the menu");
          hit(shown(".phone-tools .draw-toggle")[0], "Draw");
          if (takeOut) for (const e of shown(".chat-attach:not(.test-row) button.close")) (e.scrollIntoView({ block: "nearest" }), hit(e, "take out"));
          const top = shown(".phone-tools")[0]!.getBoundingClientRect().top;
          for (const e of shown(":is(.test-row, .chat-attach)")) if (e.getBoundingClientRect().bottom > top + 1) out.push(`${e.className} goes under the tools`);
          return out;
        }, out);
        expect(bad, `${what} at ${width}x${height}`).toEqual([]);
      }).toPass({ timeout: 5000 });
    }
  };
  const each = async (where: string) => {
    for (const k of KINDS) (await put([k]), await free(`${where}: ${k}`));
    await put(["chat-refs", "mic-note"]);
    await free(`${where}: a few`);
    // Nine at once are more than a page 360 px high holds: there each gives way, × too, but never the box and Send.
    await put(KINDS);
    await free(`${where}: all of them`, false);
    if (SHOTS) for (const [width, height] of [[360, 640], [780, 360]] as const) (await p.setViewportSize({ width, height }), await p.waitForTimeout(300), await shot(p, `over-the-box-${where}-${width}`));
    await put([]);
  };
  const long = "Which screw is this, and does it hold the arm? ".repeat(12), png = { name: "a.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAACgAAAAoCAIAAAADnC86AAAAMElEQVR4nO3NQQkAAAgEsItkBCMa2RKCn8H+S0+9iFgsFovFYrFYLBaLxWKxWHxnAe1QQFstVmEfAAAAAElFTkSuQmCC", "base64") };
  await box(p).fill("short");
  await free("own chat");
  await p.getByLabel("Attach images or PDFs").setInputFiles(png);
  await expect(waits).toHaveCount(1);
  await free("own chat, a picture");
  await box(p).fill(long);
  await free("own chat, a picture and a long text");
  if (SHOTS) (await p.setViewportSize({ width: 390, height: 780 }), await shot(p, "photo-and-long-text"));
  await each("own chat");

  // Turned upright again, and the rows gone: everything is where it was, each time.
  // The scale is set to 1 here first: on GitHub the page was now and then left zoomed in after setViewportSize (1.1736, which is 390/360 twice,
  // and 5, Chromium's largest). On the laptop 40 turns gave 1 each time and nothing wider than the phone, so it is taken for the emulation's; a
  // page that is too wide is looked for by itself.
  const cdp = await p.context().newCDPSession(p), zoom = (pageScaleFactor: number) => cdp.send("Emulation.setPageScaleFactor", { pageScaleFactor });
  for (let i = 0; i < 5; i++) {
    await p.setViewportSize({ width: 780, height: 360 });
    await put(KINDS);
    await p.waitForTimeout(i * 60);
    await put([]);
    await p.setViewportSize({ width: 390, height: 780 });
    await expect(async () => {
      await zoom(1);
      const wide = await pageWidth(p), at = await p.evaluate(() => ({ keys: document.documentElement.style.getPropertyValue("--phone-keys"), under: innerHeight - document.querySelector(".phone-foot .chat-box")!.getBoundingClientRect().bottom, page: `${innerWidth}x${innerHeight} at ${visualViewport!.scale}` }));
      expect(at.page, "the page is as wide as the phone").toBe("390x780 at 1");
      expect(wide, "nothing is wider than the phone").toBeLessThanOrEqual(390); // not innerWidth, which grows with it
      expect(at.keys, "no keyboard is there").toBe("0px");
      expect(at.under).toBeLessThan(12);
    }).toPass({ timeout: 3000 });
    await who(p).tap();
    await expect(sheet(p)).toBeVisible();
    await who(p).tap();
    await expect(sheet(p)).toHaveCount(0);
    await free("own chat, turned upright", true, [[390, 780]]);
  }
  // What that looks for is seen: something 500 px wide.
  const out = await p.evaluateHandle(() => {
    const e = document.body.appendChild(document.createElement("div"));
    e.style.cssText = "position: absolute; top: 0; left: 0; width: 500px; height: 10px";
    return e;
  });
  await p.waitForTimeout(300);
  expect(await pageWidth(p)).toBeGreaterThanOrEqual(500);
  expect(await p.evaluate(() => document.documentElement.scrollWidth), "the page itself is held").toBe(390);
  await out.evaluate((e) => e.remove());
  // Zoomed in by two fingers and moved to a button: no keyboard is taken to be there, and a finger hits what it is on (it is noted, not done).
  const TOUCH = ["touchstart", "touchend", "pointerdown", "pointerup", "mousedown", "mouseup", "click"];
  for (const scale of [1.17, 3]) for (const [name, q] of Object.entries({ Send: ".chat-send", "the box": ".chat-input textarea", "the menu": ".phone-windows", Draw: ".phone-tools .draw-toggle", "take out": ".chat-attach button.close" })) {
    await zoom(scale);
    await expect.poll(() => p.evaluate(() => visualViewport!.scale)).toBeCloseTo(scale, 2);
    const where = () => p.evaluate((css) => {
      const e = [...document.querySelectorAll<HTMLElement>(`.phone-foot ${css}`)].find((x) => x.offsetWidth)!, v = visualViewport!, r = e.getBoundingClientRect();
      return { x: r.left + r.width / 2 - v.offsetLeft, y: r.top + r.height / 2 - v.offsetTop, keys: document.documentElement.style.getPropertyValue("--phone-keys") };
    }, q);
    const el = p.locator(`.phone-foot ${q}`).filter({ visible: true }).first();
    await el.scrollIntoViewIfNeeded();
    await p.waitForTimeout(300);
    const at = await where();
    expect(at.keys, `no keyboard at ${scale}`).toBe("0px");
    await p.evaluate(({ css, types }) => {
      const w = window as unknown as { hit?: string; end?: () => void };
      const note = (e: Event) => {
        if (e.type === "touchstart") w.hit = (e.target as Element).closest(css) ? "it" : `${(e.target as Element).className}`;
        e.stopImmediatePropagation();
        if (e.cancelable) e.preventDefault();
      };
      for (const t of types) window.addEventListener(t, note, { capture: true, passive: false });
      w.end = () => (types.forEach((t) => window.removeEventListener(t, note, { capture: true })), delete w.hit);
    }, { css: q, types: TOUCH });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: at.x, y: at.y }] });
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect.poll(() => p.evaluate(() => (window as unknown as { hit?: string }).hit), `${name} at ${scale}`).toBe("it");
    await p.evaluate(() => (window as unknown as { end: () => void }).end());
  }
  await zoom(1);
  await free("own chat, zoomed in and out", true, [[390, 780]]);
  // The visual viewport still has the height from before the turn, and no event comes when it has the new one: not a keyboard for good.
  const lag = await p.evaluate(async () => {
    const v = visualViewport!, keys = () => document.documentElement.style.getPropertyValue("--phone-keys");
    let late = true;
    Object.defineProperty(v, "height", { configurable: true, get: () => (late ? 360 : innerHeight) });
    v.dispatchEvent(new Event("resize"));
    const first = keys();
    late = false;
    await new Promise((ok) => setTimeout(ok, 500));
    const then = keys();
    delete (v as { height?: number }).height;
    return { first, then };
  });
  expect(lag).toMatchObject({ first: "420px", then: "0px" });
  // A room has a box and rows of its own.
  await pick(p, "Which chat", "Knob arm");
  await box(p).fill(long);
  await p.getByTestId("room").getByLabel("Attach files").setInputFiles(png);
  await expect(p.getByRole("button", { name: "Take a.png out" })).toBeVisible();
  await each("a room");
  await p.context().close();
});
