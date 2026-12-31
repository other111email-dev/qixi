/**
 * 🎤 on a server that writes no speech down (batch 58, Q0240; Ben, 2026-12-29, on an Android phone: "From browser mic doesn't
 * work"): the cursor is in the message box within the tap, and one line by it says how this device writes what one says. Its
 * own Qixi with sign-in. Pictures with ZHINU_SHOTS=<folder>.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-mic
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Locator, type Page, test } from "@playwright/test";
import { connectSession, type SessionClient } from "@zhinu/core";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 11, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
const TAP = "Tap the microphone on your keyboard and speak.", WHERE = "To turn speech on in Qixi: Settings, Chat and models, Voice.";
const WINDOWS = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36";
let server: ChildProcess | undefined, link = "", second = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("mic-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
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
test.afterAll(() => endServer(server));

const signIn = async (page: Page, url: string) => {
  page.setDefaultTimeout(20_000);
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  // It goes on by itself. A phone's keyboard has a microphone, so 🎤 is there only when the person wants it.
  const mic = page.locator(".chat-input .mic").filter({ visible: true });
  await expect(page.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toBeVisible({ timeout: 60_000 });
  if (page.viewportSize()!.width < 600) {
    const rpc = await sessionOf(page);
    await page.waitForTimeout(1500);
    await expect(mic).toHaveCount(0);
    await rpc.call("prefs.set", { prefs: { phoneMic: true } });
    rpc.close();
  }
  await expect(mic).toBeVisible({ timeout: 60_000 });
};
const sessionOf = async (page: Page): Promise<SessionClient> => {
  const cookie = (await page.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  return connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
};
const phoneFor = async (browser: Browser) => (await browser.newContext({ viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true })).newPage();
const shot = async (p: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(250);
    await p.screenshot({ path: `${SHOTS}/mic-${name}-${colorScheme}.png` });
  }
};
const parts = (p: Page) => ({
  mic: p.locator(".chat-input .mic").filter({ visible: true }),
  box: p.getByRole("textbox", { name: "Message" }).filter({ visible: true }),
  line: p.locator(".mic-note"),
});
/** The line stands whole on the page, over the box. */
const over = async (line: Locator, box: Locator) => {
  const [l, b, w] = [(await line.boundingBox())!, (await box.boundingBox())!, await line.evaluate((e) => ({ cut: e.scrollWidth - e.clientWidth, page: innerWidth }))];
  expect(l.y).toBeGreaterThanOrEqual(0);
  expect(l.y + l.height).toBeLessThanOrEqual(b.y + 1);
  expect(l.x).toBeGreaterThanOrEqual(0);
  expect(l.x + l.width).toBeLessThanOrEqual(w.page);
  expect(w.cut).toBeLessThanOrEqual(0);
};

test("on a phone 🎤 opens the keyboard and says to tap its microphone, in both apps, with the talk folded away or open", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await phoneFor(browser);
  await signIn(ben, link);
  const own = parts(ben);
  await expect(own.mic).toBeVisible({ timeout: 60_000 });
  await own.mic.tap();
  await expect(own.line).toHaveText(`${TAP} ${WHERE}`); // the admin, whom nothing stops from turning it on
  await over(own.line, own.box);
  await shot(ben, "phone-admin");
  const rpc = await sessionOf(ben), { path } = await rpc.call("access.invite", { person: "Mei", level: "editor" });
  second = `${BASE}${(await rpc.call("access.invite", { person: "Ada", level: "owner" })).path}`;
  rpc.close();
  await ben.context().close();

  const p = await phoneFor(browser);
  await signIn(p, `${BASE}${path}`);
  for (const app of ["/", "/niulang/"]) {
    await p.goto(`${BASE}${app}`);
    const { mic, box, line } = parts(p);
    await expect(mic).toBeVisible({ timeout: 60_000 });
    await expect(mic).toHaveAccessibleName("Speak with your keyboard's microphone");
    expect((await box.boundingBox())!.width).toBeGreaterThanOrEqual(120);
    // Focused before the tap's own handler is over: later, a phone shows no keyboard.
    expect(await mic.evaluate((b: HTMLElement) => (b.click(), document.activeElement?.getAttribute("aria-label")))).toBe("Message");
    await box.blur();
    await mic.tap();
    await expect(box).toBeFocused();
    await expect(line).toHaveText(TAP);
    expect(await line.evaluate((e) => e.parentElement!.getAttribute("role"))).toBe("status");
    await over(line, box);
    await shot(p, app === "/" ? "phone" : "phone-niulang");
    await expect(p.locator(".msg-info", { hasText: "🎤" })).toHaveCount(0);
    await p.keyboard.type("a box");
    await expect(line).toHaveCount(0);
    await expect(box).toHaveValue("a box");
    await box.fill("");
    // The Chat window.
    await goTo(p, "Chat");
    await mic.tap();
    await expect(line).toHaveText(TAP);
    await over(line, box);
    await shot(p, app === "/" ? "phone-whole-chat" : "phone-niulang-whole-chat");
  }
  await p.context().close();
});

test("on a computer it names that computer's own dictation, and so does the talk key; a real error is still told", async ({ browser }) => {
  test.setTimeout(240_000);
  // The first owner's link was used up on the phone: another admin's, from there (a server started anew has its own).
  const page = await (await browser.newContext({ viewport: { width: 1360, height: 900 }, userAgent: WINDOWS })).newPage();
  await signIn(page, second || link);
  const { mic, box, line } = parts(page);
  const words = `Speech isn't set up on this Qixi. Your computer's own dictation works in this box: press Windows key + H. ${WHERE}`;
  for (const app of ["/", "/niulang/"]) {
    await page.goto(`${BASE}${app}`);
    await expect(mic).toBeVisible({ timeout: 60_000 });
    await expect(mic).toHaveAccessibleName("Speak with your computer's dictation");
    await mic.click();
    await expect(box).toBeFocused();
    await expect(line).toHaveText(words);
    await over(line, box);
    await shot(page, app === "/" ? "computer" : "computer-niulang");
    await page.keyboard.type("x");
    await expect(line).toHaveCount(0);
    await box.fill("");
    // The talk key: a short press or one with the mouse is something else; held, the same as 🎤, with no space written.
    await box.blur();
    await page.keyboard.press("Space");
    await page.keyboard.down("Space");
    await page.locator(".chat-list").filter({ visible: true }).hover();
    await page.mouse.down();
    await page.waitForTimeout(700);
    await page.mouse.up();
    await page.keyboard.up("Space");
    await expect(line).toHaveCount(0);
    await expect(box).not.toBeFocused();
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    await page.keyboard.down("Space");
    await expect(line).toHaveText(words);
    await page.keyboard.down("Space"); // it repeats while held
    await page.keyboard.up("Space");
    await expect(box).toBeFocused();
    await expect(box).toHaveValue("");
    await expect(line).toHaveText(words);
  }
  // An engine that was chosen and lacks its key: that is said, in the chat, as before.
  const rpc = await sessionOf(page);
  await rpc.call("voice.configure", { settings: { engine: "cloud", cloud: { provider: "openai", model: "" } } });
  rpc.close();
  await page.goto(BASE);
  await expect(mic).toHaveAccessibleName("Dictate", { timeout: 60_000 });
  await mic.click();
  await expect(page.locator(".chat")).toContainText("No API key for openai yet.");
  await expect(line).toHaveCount(0);
  await page.context().close();
});
