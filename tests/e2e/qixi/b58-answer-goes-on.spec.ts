/**
 * A question asked on a phone, and then another app (Q0250; Ben, 2026-12-29: "Idk if it got through or stalled when I
 * closed phone or switched apps"): the server has ended the page's connection in the middle of the answer, the answer goes
 * on there, and the page that comes back shows it, once. Its own Qixi with sign-in and a stand-in AI that is held in the middle of a turn.
 * Run: cd tests/e2e && QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-answer-goes-on
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContext, expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { goTo } from "../phone-menus.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { ask as toAi, EMPTY } from "../ask.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 31, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub | undefined, link = "";
let held: (() => void)[] = [], holding = false;
const letGo = () => held.splice(0).forEach((f) => f());
const release = () => ((holding = false), letGo());
let ctx: BrowserContext;

test.beforeAll(async ({ browser }) => {
  test.setTimeout(180_000);
  stub = await stubAi();
  stub.wait = () => (holding ? new Promise((ok) => held.push(ok)) : Promise.resolve());
  const tmp = e2eTmp("goes-on-"), ws = join(tmp, "Qixi");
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
  ctx = await phoneContext(browser);
  const p = await ctx.newPage();
  await p.goto(link);
  await p.getByRole("button", { name: /^Sign in/ }).click();
  await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
  const cookie = (await ctx.cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  const rpc = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
  await rpc.call("examples.add", { id: "knob-dimmer" });
  const { id: key } = await rpc.call("ai.key.save", { name: "Key", where: "anthropic", key: STUB_KEY });
  const { models } = await rpc.call("ai.model.save", { name: "Sonnet 5.6", where: "anthropic", key, model: "claude-sonnet-5-6", price: { in: 2, out: 10 } });
  await rpc.call("ai.choose", { choice: `server:${models[0]!.id}` });
  rpc.close();
  await p.close();
});
test.afterEach(() => release());
test.afterAll(async () => {
  await ctx?.close();
  await endServer(server);
  stub?.close();
});

const phoneContext = (browser: Browser) => browser.newContext({ viewport: { width: 412, height: 780 }, hasTouch: true, isMobile: true, colorScheme: "dark" });
/** A page whose connection and whose being looked at are in the test's hands. */
async function phone() {
  const p = await ctx.newPage();
  p.setDefaultTimeout(20_000);
  let lines: WebSocketRoute[] = [], away = false;
  await p.routeWebSocket(/\/rpc/, (w) => {
    lines.push(w);
    w.connectToServer();
  });
  await p.route("**/api/whoami", (r) => (away ? r.abort() : r.continue()));
  await p.addInitScript(() => Object.defineProperty(document, "visibilityState", { get: () => ((window as { away?: boolean }).away ? "hidden" : "visible") }));
  const seen = (is: boolean) => p.evaluate((hidden) => {
    (window as { away?: boolean }).away = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  }, !is);
  return {
    p,
    async leave() {
      away = true;
      await seen(false);
      await p.evaluate(() => ((window as { before?: boolean }).before = true));
      for (const l of lines) await l.close();
      lines = [];
      await p.waitForTimeout(1500);
    },
    async comeBack() {
      away = false;
      await seen(true);
      await expect.poll(() => p.evaluate(() => (window as { before?: boolean }).before ?? false).catch(() => true), { timeout: 60_000, intervals: [50] }).toBe(false);
      await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toBeEditable({ timeout: 60_000 });
    },
  };
}
const box = (p: Page) => p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
const whole = async (p: Page) => {
  await goTo(p, "Chat");
  await expect(p.locator(".phone-chat-head")).toBeVisible();
};
const ask = async (p: Page, q: string) => {
  await box(p).fill(toAi(q));
  await p.getByRole("button", { name: "Send", exact: true }).tap();
};
const shot = async (p: Page, name: string) => void (SHOTS && (await p.screenshot({ path: `${SHOTS}/${name}.png` })));
const user = (p: Page, q: string) => p.locator(".chat .msg-user", { hasText: q }),
  // What stands under the question `q`.
  after = (p: Page, q: string, what: string, t: string) => user(p, q).locator("xpath=following-sibling::*").filter({ has: p.locator(what) }).filter({ hasText: t }),
  said = (p: Page, q: string, t: string) => after(p, q, ".msg-ai", t);

for (const [app, url, ready] of [["Zhinü", "/?design=knob-dimmer", '.app[data-design="knob-dimmer"]'], ["the 3D page", "/niulang/", ".phone-conn.conn-live"]] as const)
  test(`asked on a phone, another app, and back: the answer is there, once (${app})`, async () => {
    test.setTimeout(240_000);
    const { p, leave, comeBack } = await phone();
    // In words of its own: with nothing open the 3D page goes on in the person's newest chat (Q0019), which is the test's before.
    const box1 = `Make a box in ${app}`, lid = `And a lid in ${app}`, third = `Third thing in ${app}`;
    await p.goto(`${BASE}${url}`);
    await expect(p.locator(ready)).toBeAttached({ timeout: 60_000 });
    await expect(p.locator(".phone-conn.conn-live")).toBeAttached({ timeout: 60_000 });
    await whole(p);

    // Back while it still runs: the question, the tool, "Working…", then the words and nothing twice.
    holding = true;
    await ask(p, `${box1}\ncall get_hotkeys {}`);
    await expect.poll(() => held.length).toBe(1);
    letGo();
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await leave();
    await comeBack();
    await expect(user(p, box1)).toHaveCount(1);
    await expect(p.locator(".chat-thinking")).toBeVisible();
    await expect(p.getByRole("button", { name: "Stop", exact: true })).toBeVisible();
    await expect(box(p)).toHaveValue(EMPTY);
    await shot(p, `goes-on-running-${app === "Zhinü" ? "zhinu" : "3d"}`);
    release();
    await expect(said(p, box1, "The tool said:")).toHaveCount(1, { timeout: 20_000 });
    await expect(p.locator(".chat-thinking")).toHaveCount(0);
    await expect(p.locator(".chat .msg-error")).toHaveCount(0);

    // Over while the phone was away.
    holding = true;
    await ask(p, lid);
    await expect.poll(() => held.length).toBe(1);
    await leave();
    release();
    await comeBack();
    await expect(user(p, lid)).toHaveCount(1);
    await expect(said(p, lid, "heard: ")).toHaveCount(1, { timeout: 20_000 });
    await expect(user(p, box1)).toHaveCount(1);

    // Another tab shows it too, and Stop there stops it; the chat says so, with a way to ask again.
    holding = true;
    await ask(p, third);
    await expect.poll(() => held.length).toBe(1);
    await leave();
    await comeBack();
    await p.getByRole("button", { name: "Stop", exact: true }).tap();
    // The AI is still held: let go at once, it sometimes had answered before the Stop was there.
    await expect(p.locator(".chat-thinking")).toHaveCount(0, { timeout: 20_000 });
    release();
    await p.reload();
    await expect(box(p)).toBeEditable({ timeout: 60_000 });
    await expect(after(p, third, ".msg-info", "You stopped this answer.")).toBeVisible();
    await shot(p, `goes-on-stopped-${app === "Zhinü" ? "zhinu" : "3d"}`);
    await p.getByRole("button", { name: "Ask again" }).last().tap();
    await expect(said(p, third, third)).toHaveCount(1, { timeout: 20_000 });

    // Once a tool has run, the button goes on with it: the whole question again could do it twice.
    const fourth = `Fourth in ${app}`;
    holding = true;
    await ask(p, `${fourth}\ncall get_hotkeys {}`);
    await expect.poll(() => held.length).toBe(1);
    letGo();
    await expect.poll(() => held.length, { timeout: 20_000 }).toBeGreaterThan(0);
    await p.getByRole("button", { name: "Stop", exact: true }).tap();
    await expect(p.locator(".chat-thinking")).toHaveCount(0, { timeout: 20_000 });
    release();
    await p.reload();
    await expect(box(p)).toBeEditable({ timeout: 60_000 });
    await expect(after(p, fourth, ".msg-info", "You stopped this answer.")).toBeVisible();
    await expect(p.getByRole("button", { name: "Ask again" })).toHaveCount(0);
    await p.getByRole("button", { name: "Go on", exact: true }).tap();
    await expect(said(p, `Go on where you stopped: ${fourth}`, "The tool said:")).toHaveCount(1, { timeout: 20_000 });
    await p.close();
  });
