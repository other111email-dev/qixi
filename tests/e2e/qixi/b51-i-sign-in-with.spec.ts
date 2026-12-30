/**
 * Signing in with Google or GitHub (Q0106) in a real browser, behind a proxy over https: whether the cookies come along
 * when another site sends the browser back is the browser's to say. The services are made up and on this computer.
 * Ports: QIXI_E2E_PORT + 12 and + 13. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { GITHUB_APP, GOOGLE_APP, type StandIn, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 12, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, there: StandIn | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  there = await standInServices();
  q = await serverBehindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts");
});
test.afterAll(async () => {
  await q?.stop();
  there?.close();
});

const someone = async () => (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
const inside = (p: Page) => expect(p.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}
const settings = async (p: Page) => {
  await p.goto(`${q!.base}/`);
  await inside(p);
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.getByRole("tab", { name: /^Server$/ }).click();
};

const account = async (p: Page) => {
  await p.goto(`${q!.base}/`);
  await inside(p);
  // Coming back from a service, the window is there again.
  if (await p.locator(".account-head").isVisible().catch(() => false)) return;
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.getByRole("tab", { name: "Your account" }).click();
  await p.getByRole("button", { name: "Open your account" }).click();
};

test("off: nothing of it on the page; set up in the terminal, it is there at once", async () => {
  const p = await someone();
  await p.goto(q!.base);
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  await expect(p.getByRole("button", { name: /Google|GitHub/ })).toHaveCount(0);
  expect(q!.people(["sign-in-with"])).toContain(`Google: off. Its return address: ${q!.base}/sign-in/google`);
  for (const [s, app] of [["google", GOOGLE_APP], ["github", GITHUB_APP]] as const) {
    const said = q!.people(["sign-in-with", s], `${app.id}\n${app.secret}\n`);
    expect(said).toContain("is on, from now");
    expect(said).not.toContain(app.secret);
  }
  await p.reload();
  await expect(p.getByRole("button", { name: "Sign in with Google" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Sign in with GitHub" })).toBeVisible();
  await shot(p, "sign-in");
  await p.context().close();
});

test("an invitation with Google, another browser without a link, and nobody else", async () => {
  test.setTimeout(240_000);
  const mei = await someone();
  await mei.goto(q!.invite("Mei", "editor"));
  await expect(mei.getByRole("button", { name: "Sign in as Mei" })).toBeVisible();
  await shot(mei, "invitation");
  await mei.getByRole("button", { name: "Sign in with Google" }).click();
  await inside(mei);
  expect(new URL(mei.url()).origin).toBe(q!.base);
  // Neither the code nor the state stays in the address or behind Back.
  expect(mei.url()).not.toMatch(/code=|state=/);

  const phone = await someone();
  await phone.goto(`${q!.base}/niulang/`);
  await phone.getByRole("button", { name: "Sign in with Google" }).click();
  await inside(phone);
  // Where it wanted to go.
  expect(phone.url()).toContain("/niulang/");
  expect((await phone.context().cookies(q!.base)).filter((c) => /qixi/.test(c.name)).map((c) => [c.sameSite, c.httpOnly, c.secure])).toEqual([["Strict", true, true]]);

  there!.is = { ...there!.is, sub: "9999", email: "stranger@example.com" };
  const stranger = await someone();
  await stranger.goto(q!.base);
  await stranger.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(stranger.getByRole("heading", { name: "Only for people who were invited" })).toBeVisible();
  await expect(stranger.locator("body")).toContainText("stranger@example.com");
  await shot(stranger, "stranger");
  await stranger.getByRole("button", { name: "Back to Qixi" }).click();
  await expect(stranger.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  there!.reset();

  await account(mei);
  // This page is "inside" until it leaves: a mark on it tells the way back from never having gone.
  await mei.evaluate(() => void Object.assign(window, { before: true }));
  await mei.getByRole("button", { name: "Link GitHub…" }).click();
  await mei.waitForFunction(() => !("before" in window), undefined, { timeout: 60_000 });
  await inside(mei);
  await account(mei);
  await expect(mei.getByRole("region", { name: "Signing in" })).toContainText("GitHub mei-hub");
  // Its picture, which this server fetched (Q0300).
  await expect(mei.locator(".account-head img.face")).toHaveJSProperty("naturalWidth", 1);
  await shot(mei, "settings-person");
  await mei.context().close();
  await phone.context().close();
  await stranger.context().close();
});

test("the owner sees Mei's accounts and ends one; signing her out everywhere ends the rest", async () => {
  test.setTimeout(240_000);
  const ben = await someone();
  await ben.goto(q!.invite("Ben", "owner"));
  await ben.getByRole("button", { name: "Sign in as Ben" }).click();
  await inside(ben);
  await settings(ben);
  await ben.getByRole("button", { name: "What Mei can use" }).click();
  const list = ben.getByRole("list", { name: "Where Mei is signed in" });
  await expect(list).toContainText("Signs in with Google (mei@example.com)");
  await shot(ben, "settings-owner");
  await list.getByRole("button", { name: "End Mei's Google (mei@example.com)" }).click();
  await expect(list).not.toContainText("Google");
  await expect(list).toContainText("GitHub (mei-hub)");
  await ben.getByRole("button", { name: "Sign out Mei" }).click();
  await ben.getByRole("button", { name: "Sign out everywhere" }).click();
  await expect(list).not.toContainText("GitHub");
  for (const s of ["Google", "GitHub"]) {
    const p = await someone();
    await p.goto(q!.base);
    await p.getByRole("button", { name: `Sign in with ${s}` }).click();
    await expect(p.getByRole("heading", { name: "Only for people who were invited" })).toBeVisible();
    await p.context().close();
  }
  await ben.context().close();
  expect(there!.leaked(q!.log())).toEqual([]);
});
