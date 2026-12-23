/**
 * Qixi as a server (batch 43 s2, Q0059) the way people reach one: a browser, HTTPS and a proxy in front
 * (behind-proxy.ts), and the server knowing only its public name. Ports: Qixi on QIXI_E2E_PORT + 2, the proxy on + 3
 * (+ 1 is the sign-in spec's). Server mode serves built pages only, so it needs them:
 * pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 2, FRONT = PORT + 1;
const NAME = "qixi.test", BASE = `https://${NAME}:${FRONT}`;
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-43-s2";
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");

let q: ServerBehindProxy | undefined;

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await serverBehindProxy(PORT, { QIXI_LIMIT_CONNECTIONS: "3" });
});
test.afterAll(() => q?.stop());

const someone = async () => (await q!.browser.newContext({ viewport: { width: 1360, height: 820 }, ignoreHTTPSErrors: true })).newPage();
async function signIn(page: Page, name: string, level: string) {
  const link = q!.invite(name, level);
  expect(link.startsWith(`${BASE}/sign-in#`)).toBe(true);
  await page.goto(link);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
}
async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}

test("nothing before sign-in, and no link in the server's log", async () => {
  expect(q!.log()).not.toMatch(/sign-in#/);
  const p = await someone();
  await p.goto(BASE);
  await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  for (const path of ["/assets/", "/api/designs", "/kb-file/README.md", "/niulang/"]) expect(await p.evaluate((at) => fetch(at).then((r) => r.status), path), path).toBeGreaterThanOrEqual(401);
  await p.context().close();
});

test("through the proxy: both apps connect; the cookie is the host's; one connection a page", async () => {
  const p = await someone();
  const open: string[] = [];
  p.on("websocket", (w) => {
    if (new URL(w.url()).pathname === "/rpc") open.push(w.url());
  });
  await signIn(p, "Ben", "owner");
  expect((await p.context().cookies()).map((c) => ({ name: c.name, secure: c.secure, httpOnly: c.httpOnly, sameSite: c.sameSite }))).toEqual([{ name: `__Host-qixi_device_${FRONT}`, secure: true, httpOnly: true, sameSite: "Strict" }]);
  await p.waitForTimeout(1500);
  // The number behind QIXI_LIMIT_CONNECTIONS's default.
  expect(open).toEqual([`wss://${NAME}:${FRONT}/rpc`]);
  const n = await p.context().newPage();
  await n.goto(`${BASE}/niulang/`);
  await expect(n.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await p.context().close();
});

test("one page over the limit of connections says why, and connects after another is closed", async () => {
  const p = await someone();
  await signIn(p, "Mei", "editor");
  const more = [p];
  for (let i = 0; i < 2; i++) {
    const q = await p.context().newPage();
    await q.goto(BASE);
    await expect(q.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
    more.push(q);
  }
  const over = await p.context().newPage();
  await over.goto(BASE);
  await expect(over.getByText(/3 windows connected already/).first()).toBeVisible({ timeout: 30_000 });
  await expect(over.getByText(/isn't signed in/)).toHaveCount(0);
  await both(over, "1-too-many-windows");
  await more[1]!.close();
  await over.reload(); // as the message says
  await expect(over.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await p.context().close();
});
