/**
 * "Gemini, free with your Google account" (Q0210; Ben, 2026-12-29: "Anything that a non technical user can use. Make setup as
 * easy as possible"), on a phone in Zhinü and on a computer in Niulang, by somebody new without an AI. Google is a stand-in.
 * Pictures with ZHINU_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { type GeminiStub, REFUSALS, stubGemini } from "../../../packages/server/src/ai/gemini-stub.ts";
import { STUB_KEY } from "../../../packages/server/src/ai/stub.ts";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";
import { goTo, pick, rows } from "../phone-menus.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 24, BASE = `http://localhost:${PORT}`, SHOTS = process.env.ZHINU_SHOTS;
const ADD = "Add an AI…";
/** From the first question to the two steps (Q0320). */
const toSteps = async (p: Page) => {
  const d = p.getByRole("dialog", { name: "Add an AI" });
  await d.getByRole("button", { name: /^Gemini/ }).click();
  await d.getByRole("button", { name: /free Google key/ }).click();
};
let server: ChildProcess | undefined, google: GeminiStub | undefined, owner: Page | undefined, link = "";

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  google = await stubGemini();
  const tmp = e2eTmp("gemini-"), ws = join(tmp, "Qixi");
  mkdirSync(ws);
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1", QIXI_GEMINI_URL: google.url, ANTHROPIC_API_KEY: "" }, stdio: ["ignore", "pipe", "inherit"] });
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
  google?.close();
});

const signIn = async (browser: Browser, url: string, phone: boolean, clipboard: boolean): Promise<Page> => {
  const context = await browser.newContext(phone ? { viewport: { width: 360, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 900 } });
  if (clipboard) await context.grantPermissions(["clipboard-read", "clipboard-write"], { origin: BASE });
  const page = await context.newPage();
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
const invited = async (browser: Browser, name: string) => {
  if (!owner) {
    owner = await signIn(browser, link, false, false);
    await expect(owner.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
    await owner.getByRole("button", { name: "Settings", exact: true }).click();
    await owner.getByRole("tab", { name: /^Server/ }).click();
  }
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  const invite = owner.getByRole("group", { name: "Invite someone" });
  await invite.getByLabel("Their name").fill(name);
  await invite.getByLabel("Permissions").selectOption({ label: "Editor" });
  await invite.getByRole("button", { name: "Make a link" }).click();
  const url = await invite.getByLabel("Their link").inputValue();
  await invite.getByRole("button", { name: "Done" }).click();
  return url;
};
/** Nothing is wider than the page of a narrow phone. */
const fits = (p: Page, at = p.getByRole("dialog", { name: "Add an AI" })) => at.evaluate((e) => [e, ...e.querySelectorAll("*")].filter((x) => x.getBoundingClientRect().right > innerWidth || x.scrollWidth > x.clientWidth + 1 && getComputedStyle(x).display !== "inline").map((x) => `${x.tagName} ${x.textContent?.slice(0, 40)}`));

test("on a phone: chosen beside the box, two steps, back from Google's page, and the first answer", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await signIn(browser, await invited(browser, "Mei"), true, true);
  const who = p.getByRole("button", { name: /^Which AI, which chat/ }), page = p.getByRole("dialog", { name: "Add an AI" }), kept = p.getByRole("group", { name: "Gemini", exact: true });
  await expect(who).toBeVisible({ timeout: 60_000 });
  await rows(p, "Which AI answers");
  await shot(p, "phone-1-menu");
  await pick(p, "Which AI answers", ADD);
  await toSteps(p);
  await expect(page).toContainText("1. Get your key");
  await expect(page).toContainText('people of 18 and over, "for professional or business purposes, not for consumer use"');
  await shot(p, "phone-2-page");
  expect(await fits(p)).toEqual([]);
  // Both steps, whose the terms are for and where the key is kept, without scrolling.
  for (const e of [page.getByText("Free, but Google allows only a small amount each day"), page.getByRole("button", { name: "Paste", exact: true }), page.getByText("Your key is kept"), page.getByText("More about the key")]) await expect(e).toBeInViewport({ ratio: 1 });

  // Google's page opens beside Qixi, which stays.
  const out = page.getByRole("link", { name: "Open Google's page" });
  await expect(out).toHaveAttribute("href", "https://aistudio.google.com/apikey");
  await expect(out).toHaveAttribute("target", "_blank");
  await expect(out).toHaveAttribute("rel", /noopener/);
  // A stand-in for it: the real one is never opened.
  await p.context().route("https://aistudio.google.com/**", (r) => r.fulfill({ contentType: "text/html", body: "<h1>Keys</h1>" }));
  const [theirs] = await Promise.all([p.waitForEvent("popup"), out.tap()]);
  await theirs.close();
  // The phone let go of Qixi's page meanwhile: the two steps are there again.
  await p.reload();
  await expect(page.getByRole("button", { name: "Paste", exact: true })).toBeVisible({ timeout: 60_000 });

  // Closed, it stays closed, and is found again where it was chosen.
  await page.getByRole("button", { name: "Close" }).tap();
  await p.reload();
  await expect(who).toBeVisible({ timeout: 60_000 });
  await expect(p.locator(".phone-foot, .phone-to").first()).toBeVisible();
  await expect((await rows(p, "Which AI answers")).filter({ hasText: ADD })).toBeVisible();
  await expect(page).toHaveCount(0);
  await pick(p, "Which AI answers", ADD);
  await toSteps(p);
  await expect(page.getByRole("button", { name: "Paste", exact: true })).toBeVisible();

  // Nothing copied, something else copied, a key that Google doesn't know: said, and Google is asked only about the last.
  const copy = (t: string) => p.evaluate((x) => navigator.clipboard.writeText(x), t);
  await copy("");
  await page.getByRole("button", { name: "Paste", exact: true }).tap();
  await expect(page.getByRole("alert")).toHaveText(/^Nothing is copied yet/);
  await copy("see you at six");
  await page.getByRole("button", { name: "Paste", exact: true }).tap();
  await expect(page.getByRole("alert")).toHaveText(/isn't the key/);
  expect(google!.asked).toEqual([]);
  await copy("half-of-somebodys-key");
  await page.getByRole("button", { name: "Paste", exact: true }).tap();
  await expect(page.getByRole("alert")).toHaveText("Google doesn't know this key. Copy it again with Google's copy button, so that all of it comes along.");
  await page.getByRole("alert").scrollIntoViewIfNeeded();
  await shot(p, "phone-3-wrong-key");

  // The right one, in one tap. It stands nowhere, and has left the clipboard.
  const good = `${STUB_KEY}-as-long-as-a-real-one`;
  google!.ai.keys.add(good);
  await copy(good);
  await page.getByRole("button", { name: "Paste", exact: true }).tap();
  await expect(page).toContainText("Gemini is ready");
  expect(await p.evaluate(() => navigator.clipboard.readText())).toBe("");
  expect(await p.content()).not.toContain(good);
  await page.getByRole("button", { name: "Start chatting" }).tap();
  await expect(page).toHaveCount(0);
  await pick(p, "Which AI answers", "Manage AIs…");
  await expect(kept.getByRole("combobox", { name: "Model" }).locator("option:checked")).toHaveText("Gemini Helium");
  await kept.getByRole("button", { name: "Write it for me" }).scrollIntoViewIfNeeded();
  await shot(p, "phone-4-ready");
  expect(await fits(p, kept)).toEqual([]);
  await kept.getByRole("button", { name: "Write it for me" }).tap();
  await expect(kept).toHaveCount(0);
  const box = p.getByRole("textbox", { name: "Message" }).filter({ visible: true });
  await expect(box).toHaveValue("Draw a small light: an LED with its resistor on 5 volts");
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-ai", { hasText: "heard:" })).toContainText("resistor on 5 volts", { timeout: 30_000 });
  await shot(p, "phone-5-answered");

  // Today's limit, in the chat.
  google!.refuse = [{ ...REFUSALS.day }];
  await box.fill("one more");
  await p.getByRole("button", { name: "Send", exact: true }).tap();
  await expect(p.locator(".chat .msg-error")).toContainText("Google's limit for today is reached");
  await shot(p, "phone-6-limit");
  await goTo(p, "Schematic");
  await expect(p.locator(".phone-to")).toHaveAccessibleName(/^Which AI, which chat: Gemini/);
});

test("on a computer: a browser that doesn't give the clipboard has a box; a new key takes its time; and the key is removed", async ({ browser }) => {
  test.setTimeout(180_000);
  const p = await signIn(browser, await invited(browser, "Ann"), false, false);
  // What the browser says beforehand of reading what was copied; it refuses either way.
  await p.addInitScript(() => {
    const asked = navigator.permissions.query.bind(navigator.permissions);
    navigator.permissions.query = (d) => ((d.name as string) === "clipboard-read" ? Promise.resolve({ state: sessionStorage.getItem("may-read") ?? "denied" } as PermissionStatus) : asked(d));
  });
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await p.goto(`${BASE}/niulang/`);
  const list = p.getByRole("group", { name: "Which AI answers" }), page = p.getByRole("dialog", { name: "Add an AI" }), kept = p.getByRole("group", { name: "Gemini", exact: true });
  await expect(list).toBeVisible({ timeout: 60_000 });
  await shot(p, "computer-1-no-ai");
  await list.getByRole("button", { name: ADD }).click();
  await toSteps(p);
  await shot(p, "computer-2-page");
  // Refused beforehand: no Paste that can't work.
  const box = page.getByLabel("Your Gemini key"), paste = page.getByRole("button", { name: "Paste", exact: true });
  await expect(box).toBeVisible();
  await expect(paste).toHaveCount(0);
  // Refused only when it is tried.
  await p.evaluate(() => sessionStorage.setItem("may-read", "prompt"));
  // Android's app says nothing beforehand; Qixi knows it by its name.
  await p.addInitScript(() => sessionStorage.getItem("app") && Object.defineProperty(navigator, "userAgent", { get: () => "Mozilla/5.0 (Linux; Android 16) QixiApp/2" }));
  await p.evaluate(() => sessionStorage.setItem("app", "1"));
  // Nobody has gone to Google's page, so after a reload the window is opened again by hand.
  const again = async () => {
    await p.reload();
    await list.getByRole("button", { name: ADD }).click({ timeout: 60_000 });
    await toSteps(p);
  };
  await again();
  await expect(box).toBeVisible();
  await expect(paste).toHaveCount(0);
  await p.evaluate(() => sessionStorage.removeItem("app"));
  await again();
  await paste.click();
  await expect(page.getByRole("alert")).toHaveText(/^Qixi can't read what you copied here/);
  await expect(box).toBeFocused();
  await box.fill(STUB_KEY);
  google!.refuse = [{ ...REFUSALS.young, times: 2 }];
  await box.press("Enter");
  await expect(page.getByRole("status")).toHaveText(/^A new key can take a minute/, { timeout: 9_000 }); // said after 6 s; two refusals take 10
  await shot(p, "computer-3-new-key");
  await expect(page).toContainText("Gemini is ready", { timeout: 30_000 });
  await page.getByRole("button", { name: "Start chatting" }).click();
  await expect(page).toHaveCount(0);
  await p.locator(".nl-chat .chat-model").click();
  await expect(kept).toContainText("Gemini is ready.");
  await shot(p, "computer-4-ready");
  await kept.getByRole("button", { name: "Write it for me" }).click();
  await expect(p.getByRole("textbox", { name: "Message" }).filter({ visible: true })).toHaveValue(/^Make a small box/);
  await p.locator(".nl-chat .chat-model").click();
  await kept.getByRole("button", { name: "Remove the key" }).click();
  await expect(kept).toContainText("1. Get your key");
});
