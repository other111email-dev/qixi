/**
 * Qixi on a home screen (Q0180, step 1), at a phone's size over the server a phone reaches (behind-proxy.ts): the sign-in
 * page can be installed before anybody signed in, and nothing else opened; "Get the app" there and in Settings; signing in
 * inside the app; the server away. The phone is emulated: no real iPhone or Android phone.
 * Ports: QIXI_E2E_PORT + 20 and + 21, + 22 and + 23. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { type BrowserContextOptions, devices, expect, type Page, test } from "@playwright/test";
import { GOOGLE_APP, type StandIn, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 20, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, there: StandIn | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  there = await standInServices();
  q = await serverBehindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts");
  q.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
});
test.afterAll(async () => {
  await q?.stop();
  there?.close();
});

// Chromium with each phone's name and size, not its browser.
const { defaultBrowserType: _i, ...IPHONE } = devices["iPhone 14"]!, { defaultBrowserType: _p, ...PIXEL } = devices["Pixel 7"]!;
async function phone(on: ServerBehindProxy, as: BrowserContextOptions, installed = false): Promise<Page> {
  const context = await on.browser.newContext({ ...as, ignoreHTTPSErrors: true });
  // What Safari says inside an app from the home screen.
  if (installed) await context.addInitScript(() => Object.defineProperty(navigator, "standalone", { value: true }));
  return context.newPage();
}
const inside = (p: Page) => expect(p.locator(".phone-foot")).toBeVisible({ timeout: 60_000 });
const themeColor = (p: Page) => p.evaluate(() => [...document.querySelectorAll<HTMLMetaElement>('meta[name="theme-color"]')].find((m) => !m.media || matchMedia(m.media).matches)?.content);
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}
/** Chromium's event, which it sends only to a browser with a profile of its own: made up here. */
const offer = (p: Page) => p.evaluate(() => {
  const e = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), { prompt: () => ((window as { asked?: boolean }).asked = true, Promise.resolve({ outcome: "accepted" })) });
  window.dispatchEvent(e);
});

test("the sign-in page can be installed before anybody signed in, and nothing else is open", async () => {
  const p = await phone(q!, PIXEL);
  await p.goto(q!.base);
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  // As Chromium reads it: the manifest without an error, and every icon there.
  const cdp = await p.context().newCDPSession(p), read = await cdp.send("Page.getAppManifest");
  expect(read.errors).toEqual([]);
  const manifest = JSON.parse(read.data!) as { display: string; start_url: string; icons: { src: string; type: string; purpose?: string }[] };
  expect([manifest.display, manifest.start_url]).toEqual(["standalone", "/"]);
  expect(manifest.icons.map((i) => i.purpose)).toContain("maskable");
  const get = (path: string) => p.evaluate(async (u) => { const r = await fetch(u); return [r.status, r.headers.get("content-type")]; }, path);
  for (const i of manifest.icons) expect(await get(`/${i.src}`), i.src).toEqual([200, i.type]);
  expect(await get("/icon-apple.png")).toEqual([200, "image/png"]);
  for (const path of ["/sw.js", "/registerSW.js", "/popout.html", "/index.html", "/niulang/manifest.webmanifest", "/niulang/icon.svg", "/assets/", "/kb-file/README.md", "/api/designs"]) expect((await get(path))[0], path).toBeGreaterThanOrEqual(401);

  await expect(p.locator("#app")).toContainText("Get the app: Open the browser's menu, then Install app or Add to Home screen.");
  await shot(p, "sign-in-android");
  await offer(p);
  await shot(p, "sign-in-android-button");
  await p.getByRole("button", { name: "Install Qixi" }).click();
  expect(await p.evaluate(() => (window as { asked?: boolean }).asked)).toBe(true);
  await expect(p.locator("#app")).toBeHidden();
  await p.context().close();
});

test("an iPhone: the two taps in words; in the app the link is pasted, and Get the app is gone", async () => {
  test.setTimeout(150_000);
  const safari = await phone(q!, IPHONE);
  await safari.goto(q!.base);
  await expect(safari.locator("#app")).toContainText("Tap Share");
  await expect(safari.locator("#app")).toContainText("Add to Home Screen. Sign in here first");
  // The pages before sign-in are a night, whatever the phone's theme (Q0599).
  expect(await themeColor(safari)).toBe("#141036");
  await safari.emulateMedia({ colorScheme: "dark" });
  expect(await themeColor(safari)).toBe("#141036");
  await shot(safari, "sign-in-iphone");
  await safari.goto(q!.invite("Mei", "editor"));
  await safari.getByRole("button", { name: "Sign in as Mei" }).click();
  await inside(safari);
  await safari.getByRole("button", { name: /^Windows?:/ }).first().click();
  // The status bar follows a theme chosen here, whatever the phone's is.
  await safari.getByRole("button", { name: "Theme: Dark" }).click();
  await expect.poll(() => safari.evaluate(() => { const [a, ...b] = [...document.querySelectorAll('meta[name="theme-color"]')].map((m) => m.getAttribute("content")); return b.every((x) => x === a) && a === getComputedStyle(document.body).backgroundColor && a; })).toBe("rgb(22, 20, 42)");
  await safari.getByRole("button", { name: "Settings", exact: true }).click();
  // In Settings under Display, no longer in the menu itself (Ben, 2026-12-30).
  await safari.getByRole("tab", { name: /^Display/ }).click();
  await safari.getByRole("button", { name: "Get the app" }).click();
  await expect(safari.getByText(/Do it while you are signed in here/)).toBeVisible();
  await shot(safari, "menu-iphone");
  await safari.getByRole("tab", { name: "About" }).click();
  await expect(safari.getByRole("group", { name: "Get the app" })).toContainText("Tap Share");
  await shot(safari, "about-iphone");
  await safari.context().close();

  const app = await phone(q!, IPHONE, true);
  await app.goto(q!.base);
  await expect(app.locator("#say")).toHaveText("You need a link from the server admin: copy it and paste it here. Or choose an account below.");
  await expect(app.locator("#app")).toBeHidden();
  await shot(app, "sign-in-in-the-app");
  await app.getByLabel("Sign-in link").fill(q!.invite("Mei", "editor"));
  await app.getByRole("button", { name: "Continue" }).click();
  await app.getByRole("button", { name: "Sign in as Mei" }).click();
  await inside(app);
  await app.getByRole("button", { name: /^Windows?:/ }).first().click();
  await expect(app.getByRole("button", { name: "Theme: Dark" })).toBeVisible();
  await app.getByRole("button", { name: "Settings", exact: true }).click();
  await app.getByRole("tab", { name: /^Display/ }).click();
  await expect(app.getByRole("button", { name: "Computer layout" })).toBeVisible();
  await expect(app.getByRole("button", { name: "Get the app" })).toHaveCount(0);
  await app.context().close();
});

test("in the Android app, Settings offers its icon and another server; an app from before knows nothing of the icon", async () => {
  for (const [version, icon] of [[1, 0], [2, 1], [10, 1]] as const) {
    const app = await phone(q!, { ...PIXEL, userAgent: `${PIXEL.userAgent} QixiApp/${version}` });
    await app.goto(q!.invite("Mei", "editor"));
    await app.getByRole("button", { name: "Sign in as Mei" }).click();
    await inside(app);
    await app.getByRole("button", { name: /^Windows?:/ }).first().click();
    await app.getByRole("button", { name: "Settings", exact: true }).click();
    await app.getByRole("tab", { name: "About" }).click();
    await expect(app.getByRole("link", { name: "Change server" })).toHaveAttribute("href", "app.qixi.mobile://server");
    await expect(app.getByRole("link", { name: "Icon on home screen" })).toHaveCount(icon);
    if (icon) await expect(app.getByRole("link", { name: "Icon on home screen" })).toHaveAttribute("href", "app.qixi.mobile://icon");
    if (version === 2) await shot(app, "about-android-app");
    await app.context().close();
  }
});

test("in the app with Google: back in the same page, or, where Google's page lay over the app, as soon as the app is seen again", async () => {
  test.setTimeout(150_000);
  const one = await phone(q!, IPHONE, true);
  await one.goto(q!.invite("Lin", "editor"));
  await one.getByRole("button", { name: "Sign in with Google" }).click();
  await inside(one);
  await one.context().close();

  const app = await phone(q!, IPHONE, true);
  await app.goto(q!.base);
  // Google's page in a window of its own, sharing the app's cookies: the app's page stays where it is. So "aborted": any
  // other failure puts Chromium's own error page in its place.
  let to = "";
  await app.route("**/google/authorize**", (r) => ((to = r.request().url()), r.abort("aborted")));
  await app.getByRole("button", { name: "Sign in with Google" }).click();
  await expect.poll(() => to).not.toBe("");
  await app.unroute("**/google/authorize**");
  const over = await app.context().newPage();
  await over.goto(to);
  await inside(over);
  expect(new URL(app.url()).origin).toBe(q!.base);
  await over.close();
  await app.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await inside(app);

  // It came back to a page that doesn't know who began: said plainly, with a way back.
  const lost = await phone(q!, IPHONE, true);
  await lost.goto(`${q!.base}/sign-in/google?code=x&state=y`);
  await expect(lost.getByRole("heading", { name: "That didn't work" })).toBeVisible();
  await expect(lost.locator("body")).toContainText("sign in to Qixi in Safari, then add it to the Home Screen again");
  await shot(lost, "google-lost");
  await lost.getByRole("button", { name: "Back to Qixi" }).click();
  await expect(lost.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  for (const path of ["/connect", "/connect.md"]) {
    await lost.goto(q!.base + path);
    await expect(lost.getByRole("link", { name: "Back to Qixi" })).toBeVisible();
  }
  await shot(lost, "connect-md");
  await lost.context().close();
  await app.context().close();
});

test("several knowledge bases: with the server away the app says so, and Try again brings it back", async () => {
  test.setTimeout(240_000);
  const many = await serverBehindProxy(PORT + 2, { QIXI_SEVERAL_KBS: "1" }, undefined, true);
  try {
    const p = await phone(many, PIXEL, true);
    await p.goto(many.invite("Ben", "owner"));
    await p.getByRole("button", { name: "Sign in as Ben" }).click();
    await inside(p);
    await expect.poll(() => p.evaluate(() => !!navigator.serviceWorker.controller), { timeout: 30_000 }).toBe(true);
    // Nothing of Qixi is kept: only who is signed in, for a file that somebody shares (Q0260).
    expect(await p.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => new URL(r.url).pathname)))).flat().filter((x) => x !== "/share/who"))).toEqual([]);
    await p.context().setOffline(true);
    await p.goto(many.base);
    await expect(p.getByRole("status")).toContainText("Qixi can't be reached just now");
    await shot(p, "away");
    await p.getByRole("button", { name: "Try again" }).click();
    await expect(p.getByRole("status")).toContainText("Qixi can't be reached just now");
    await p.context().setOffline(false);
    await inside(p);
    // The browser's word that it is online again can come before the page listens: it asks by itself too.
    await p.context().setOffline(true);
    await p.goto(many.base);
    await expect(p.getByRole("status")).toContainText("Qixi can't be reached just now");
    await p.evaluate(() => addEventListener("online", (e) => e.stopImmediatePropagation(), true));
    await p.context().setOffline(false);
    await inside(p);
    await p.context().close();
  } finally {
    await many.stop();
  }
});
