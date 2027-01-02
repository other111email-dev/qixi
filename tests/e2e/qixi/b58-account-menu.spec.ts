/**
 * The round button at the top right and its menu (Q0291), in both apps on a server: with the keyboard, for the server admin
 * and for somebody else, and signing out. Ports: QIXI_E2E_PORT + 14 and + 15.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { accountButton } from "../account-menu.ts";
import { windowsMenu } from "../phone-menus.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 14, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");

let q: ServerBehindProxy | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await serverBehindProxy(PORT);
});
test.afterAll(async () => q?.stop());

const inside = (p: Page) => expect(accountButton(p)).toBeVisible({ timeout: 60_000 });
async function come(name: string, level: string, phone = false) {
  const p = await (await q!.browser.newContext({ ...(phone ? { viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true } : { viewport: { width: 1360, height: 820 } }), ignoreHTTPSErrors: true })).newPage();
  await p.goto(q!.invite(name, level));
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
  if (!phone) await inside(p);
  return p;
}
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}

test("the account's menu: keyboard, where its rows lead, and Sign out", async () => {
  test.setTimeout(240_000);
  const mei = await come("Mei", "editor"), menu = mei.getByRole("menu", { name: "Your account" }), row = (p: Page, name: RegExp) => p.getByRole("menuitem", { name });
  await expect(accountButton(mei)).toHaveAccessibleName("Mei, your account");
  await expect(accountButton(mei)).toHaveText("M");
  await accountButton(mei).focus();
  await mei.keyboard.press("Enter");
  await expect(row(mei, /^Your account…/)).toBeFocused();
  // All of it is seen: the shared menu's own place would put it below the window.
  for (const r of [/^Your account…/, /^Sign out/]) await expect(row(mei, r)).toBeInViewport({ ratio: 1 });
  await mei.keyboard.press("ArrowUp");
  await expect(row(mei, /^Sign out/)).toBeFocused();
  // Her only way back is a new link, and what leaves the server is its admin's to see.
  await expect(row(mei, /^Sign out/)).toContainText("a new link from the server admin");
  await expect(row(mei, /^What leaves/)).toHaveCount(0);
  await shot(mei, "menu-editor");
  await mei.keyboard.press("Escape");
  await expect(menu).toHaveCount(0);
  await expect(accountButton(mei)).toBeFocused();

  await accountButton(mei).click();
  await row(mei, /^Your account…/).click();
  await expect(menu).toHaveCount(0);
  await expect(mei.locator(".account").getByRole("button", { name: "Sign out here" })).toBeVisible();

  // The same in Niulang; a click elsewhere closes it. Then out, and the address is no way back in.
  await mei.goto(`${q!.base}/niulang/`);
  await inside(mei);
  await accountButton(mei).click();
  await expect(menu).toBeVisible();
  await mei.mouse.click(400, 500);
  await expect(menu).toHaveCount(0);
  await accountButton(mei).click();
  await row(mei, /^Sign out/).click();
  await expect(mei.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 30_000 });
  await mei.goto(q!.base);
  await expect(mei.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();

  const ben = await come("Ben", "owner");
  await accountButton(ben).click();
  // It is a server's page: "this computer" would be the wrong one.
  await expect(row(ben, /^What leaves this server…/)).toBeVisible();
  await shot(ben, "menu-owner");
  await row(ben, /^What leaves this server…/).click();
  await expect(ben.locator(".session-map")).toBeVisible();
  await accountButton(ben).click();
  await row(ben, /^Your AIs…/).click();
  await expect(ben.locator(".account").getByRole("region", { name: "Your AIs" })).toBeInViewport();
});

test("a phone has no round button: the menu of windows has Your account, which signs out", async () => {
  test.setTimeout(120_000);
  const p = await come("Ada", "owner", true), windows = p.getByRole("button", { name: /^Windows:/ });
  await expect(windows).toBeVisible({ timeout: 60_000 });
  await expect(accountButton(p)).toHaveCount(0);
  const menu = await windowsMenu(p);
  // Whose and where it is stands in Your account; the menu says only that something is wrong with the connection (Q0280).
  await expect(menu.getByRole("button", { name: /^Ada/ })).toHaveCount(0);
  await shot(p, "phone");
  await menu.getByRole("button", { name: /^Your account/ }).click();
  await expect(p.locator(".account").getByRole("button", { name: "Sign out here" })).toBeVisible();
});
