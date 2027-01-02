/**
 * The rules before anything opens (Q0590), in a real browser over a server behind a proxy: sign in, scroll, agree, sign in again; with the keyboard, on a phone
 * with large text, with the night behind it (Q0599), and for a page that was open when it came. Ports: QIXI_E2E_PORT + 64 and + 65.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 64, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await serverBehindProxy(PORT, { QIXI_OPERATOR: "Ann Example", QIXI_OPERATOR_CONTACT: "privacy@example.com" });
});
test.afterAll(async () => q?.stop());

const shot = async (p: Page, name: string) => {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.screenshot({ path: `${SHOTS}/agree-${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
};
const fresh = async (viewport = { width: 1360, height: 860 }, more: object = {}) => {
  const p = await (await q!.browser.newContext({ viewport, ignoreHTTPSErrors: true, ...more })).newPage(), wrong: string[] = [];
  p.on("console", (m) => /Content.Security.Policy/i.test(m.text()) && wrong.push(m.text()));
  return { p, wrong };
};
const signIn = async (p: Page, name: string, to = q!.invite(name, "editor")) => {
  await p.goto(to);
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
};
const welcome = (p: Page) => p.getByRole("heading", { name: "Welcome to Qixi" }), agree = (p: Page) => p.getByRole("button", { name: "Agree" });
const inside = (p: Page) => expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });

test("sign in, scroll to the end, agree; the next sign-in isn't asked", async () => {
  test.setTimeout(240_000);
  const { p, wrong } = await fresh();
  await signIn(p, "Mei");
  await expect(p.getByText("Good to have you here, Mei.")).toBeVisible();
  // The night is drawn before anybody is let in, and stays out of the way of a screen reader.
  await expect.poll(() => p.evaluate(() => { const c = document.getElementById("sky") as HTMLCanvasElement; return c.width === 480 && c.getContext("2d")!.getImageData(240, 220, 1, 1).data[3]; })).toBe(255);
  await shot(p, "wide");
  // Whoever gets to the button came past every rule.
  await expect(agree(p)).not.toBeInViewport();
  await p.mouse.move(680, 500);
  await p.mouse.wheel(0, 20_000);
  await expect(agree(p)).toBeInViewport();
  await shot(p, "end");
  await agree(p).click();
  await inside(p);
  expect(wrong).toEqual([]);
  const again = (await fresh()).p;
  await signIn(again, "Mei", q!.invite("Mei", "editor"));
  await inside(again);
  for (const x of [p, again]) await x.context().close();
});

test("with the keyboard alone, at the address one came for", async () => {
  test.setTimeout(240_000);
  const { p } = await fresh();
  await signIn(p, "Kim");
  await expect(welcome(p)).toBeVisible(); // or the sign-in's own way to "/" overtakes the next line
  const to = `${q!.base}/?design=${encodeURIComponent("fixture/rc_filter")}`;
  await p.goto(to);
  await expect(welcome(p)).toBeVisible();
  for (let i = 0; i < 12; i++) await p.keyboard.press("PageDown").then(() => p.waitForTimeout(100));
  await expect(agree(p)).toBeInViewport();
  for (let i = 0; i < 12 && !(await agree(p).evaluate((b) => b === document.activeElement)); i++) await p.keyboard.press("Tab");
  await expect(agree(p)).toBeFocused();
  expect(p.url()).toBe(to);
  await p.keyboard.press("Enter");
  await inside(p);
  await expect(p.locator('.app[data-design="fixture/rc_filter"]')).toBeVisible({ timeout: 60_000 });
  await p.context().close();
});

test("a phone, also with large text: nothing runs out at the side, and every button can be reached", async () => {
  test.setTimeout(120_000);
  const { p } = await fresh({ width: 360, height: 740 }, { hasTouch: true, isMobile: true, deviceScaleFactor: 2 });
  await signIn(p, "Lan");
  await expect(welcome(p)).toBeVisible();
  await shot(p, "phone");
  // As Android's text size does it: every text twice as large.
  await p.evaluate(() => { for (const [e, px] of [...document.querySelectorAll<HTMLElement>("body, body *")].map((x) => [x, parseFloat(getComputedStyle(x).fontSize)] as const)) e.style.fontSize = `${px * 2}px`; });
  expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  await shot(p, "phone-large");
  for (const b of [agree(p), p.getByRole("button", { name: "Not now, sign me out" }), p.getByRole("link", { name: "delete your account" })]) {
    await b.scrollIntoViewIfNeeded();
    await expect(b).toBeInViewport();
  }
  // Out again, without having agreed.
  await p.getByRole("button", { name: "Not now, sign me out" }).tap();
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  await p.context().close();
});

test("who asked for less motion gets a still picture, and without the drawing the page works", async () => {
  const still = (await fresh(undefined, { reducedMotion: "reduce" })).p;
  await signIn(still, "Bao");
  const seen = () => still.evaluate(() => (document.getElementById("sky") as HTMLCanvasElement).toDataURL());
  await expect(welcome(still)).toBeVisible();
  await still.waitForTimeout(1000);
  const first = await seen();
  await still.waitForTimeout(1000);
  expect(await seen()).toBe(first);
  await still.context().close();
  const { p } = await fresh();
  await p.route("**/night/**", (r) => r.abort());
  await signIn(p, "Bao", q!.invite("Bao", "editor"));
  await agree(p).click();
  await inside(p);
  await p.context().close();
});

test("the rules change while a page is open: it loads itself again onto them, and a message that wasn't sent is still there", async () => {
  test.setTimeout(240_000);
  const { p } = await fresh();
  await signIn(p, "Joe");
  await agree(p).click();
  await inside(p);
  const input = p.locator(".chat-input:visible textarea").first();
  await input.fill("Half a thought about R1");
  await p.waitForTimeout(1500); // kept as it is typed
  // As if everybody had agreed to older rules: read once the server has ended, so that nothing of its own is lost.
  let older = 0;
  await q!.restart(() => {
    const file = join(q!.config, "safety.json"), all = JSON.parse(readFileSync(file, "utf8")) as { people: Record<string, { rules?: { version: number } }> };
    for (const x of Object.values(all.people)) if (x.rules) (x.rules.version -= 1), older++;
    writeFileSync(file, JSON.stringify(all));
  });
  expect(older).toBeGreaterThan(0);
  await expect(p.getByRole("heading", { name: "A few rules have changed" })).toBeVisible({ timeout: 90_000 });
  await agree(p).click();
  await inside(p);
  await expect(input).toHaveValue("Half a thought about R1", { timeout: 30_000 });
  await p.context().close();
});
