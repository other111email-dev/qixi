/**
 * Somebody new on a Qixi with sign-in (Q0540; Ben, 2026-12-31: "Need something to set up users with ai asap, then tour"): one window,
 * once, asks which AI they use, then offers the tour; without an AI there is an example. A computer and a phone.
 * Pictures with ZHINU_SHOTS=<folder>. Run: cd tests/e2e && QIXI_E2E_OWN=1 npx playwright test -c qixi/playwright.config.ts --workers=1 b58-welcome
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { connectSession, type SessionClient } from "@zhinu/core";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type Stub, STUB_KEY, stubAi } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 16, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
let server: ChildProcess | undefined, stub: Stub | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  stub = await stubAi();
  const tmp = e2eTmp("welcome-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_WELCOME: "1", ANTHROPIC_BASE_URL: stub.anthropic, ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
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
const invited = async (browser: Browser, names: string[]) => {
  const own = await signIn(browser, link, false);
  await expect(own.getByRole("dialog", { name: /^Welcome to Qixi/ })).toBeVisible({ timeout: 60_000 }); // the first owner is new here too
  const cookie = (await own.context().cookies()).map((c) => `${c.name}=${c.value}`).join("; ");
  const Socket = class extends WebSocket { constructor(url: string) { super(url, { headers: { cookie, origin: BASE } } as never); } };
  const rpc: SessionClient = await connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "x" }, Socket as never, 20_000);
  const urls: string[] = [];
  for (const person of names) urls.push(BASE + (await rpc.call("access.invite", { person, level: "editor" })).path);
  rpc.close();
  await own.context().close();
  return urls;
};
const hello = (p: Page) => p.getByRole("dialog", { name: /^Welcome to Qixi/ }), add = (p: Page) => p.getByRole("dialog", { name: "Add an AI" });

test("new on a computer: which AI, or an example first; not asked again", async ({ browser }) => {
  test.setTimeout(100_000);
  const [mei, li, zoe] = await invited(browser, ["Mei", "Li", "Zoe"]);
  phone = li!;
  sharing = zoe!;
  const p = await signIn(browser, mei!, false);
  await expect(hello(p)).toHaveAccessibleName("Welcome to Qixi, Mei", { timeout: 60_000 });
  for (const n of ["Gemini", "ChatGPT", "Claude", "GitHub Copilot"]) await expect(hello(p).getByRole("button", { name: new RegExp(`^${n}`) })).toBeVisible();
  await shot(p, "welcome-pc");
  await hello(p).getByRole("button", { name: /^Gemini/ }).click();
  await add(p).getByRole("button", { name: "Back" }).click();
  await hello(p).getByRole("button", { name: "Look at an example first" }).click();
  await expect(p.getByRole("dialog", { name: "Walkthrough" })).toContainText("First project: Blink", { timeout: 30_000 });
  await shot(p, "welcome-pc-example");
  await p.reload();
  await expect(p.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  await p.waitForTimeout(2500); // it would have come by now
  await expect(hello(p)).toHaveCount(0);
  await p.context().close();
});

let phone = "", sharing = "";
test("new on a phone: later, then asked for again; a key, and the tour starts in the chat", async ({ browser }) => {
  test.setTimeout(100_000);
  const p = await signIn(browser, phone, true);
  await expect(hello(p)).toBeVisible({ timeout: 60_000 });
  expect(await hello(p).evaluate((e) => [e, ...e.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > innerWidth + 0.5).length)).toBe(0);
  await shot(p, "welcome-phone");
  await hello(p).getByRole("button", { name: "Later" }).tap();
  await expect(hello(p)).toHaveCount(0);
  await p.getByRole("button", { name: "Show me round" }).filter({ visible: true }).tap();
  await hello(p).getByRole("button", { name: /^Claude/ }).tap();
  await add(p).getByRole("button", { name: /key/i }).first().tap();
  await add(p).getByLabel("Your key", { exact: true }).fill(STUB_KEY);
  await add(p).getByRole("button", { name: "Use it" }).tap();
  await expect(add(p).getByRole("button", { name: "Start chatting" })).toBeVisible();
  await shot(p, "welcome-phone-ready");
  await add(p).getByRole("button", { name: "Show me round" }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("Start the Qixi tour", { timeout: 30_000 });
  await shot(p, "welcome-phone-tour");
  await p.context().close();
});

test("new, and a picture was shared from another app: first where to put it, then the welcome", async ({ browser }) => {
  test.setTimeout(100_000);
  const p = await signIn(browser, sharing, true);
  await expect(hello(p)).toBeVisible({ timeout: 60_000 });
  await p.goto(`${BASE}/?share=app&n=1&kind=image`);
  const asks = p.getByTestId("shared-in");
  await expect(asks).toContainText("one picture", { timeout: 60_000 });
  await p.waitForTimeout(2500); // the welcome would have come by now
  await expect(hello(p)).toHaveCount(0);
  const [chooser] = await Promise.all([p.waitForEvent("filechooser"), asks.getByRole("button", { name: "In the chat message" }).tap()]);
  await chooser.setFiles({ name: "photo.png", mimeType: "image/png", buffer: Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64") });
  await expect(p.locator(".chat-frame img, .phone-foot img").first()).toBeAttached();
  await expect(hello(p)).toBeVisible();
  await p.context().close();
});
