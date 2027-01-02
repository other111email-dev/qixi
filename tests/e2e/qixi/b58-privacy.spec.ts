/**
 * /privacy and /terms (Q0410, Q0590) in a real browser, over a server behind a proxy: from the sign-in page before anybody signed in, on a phone and a
 * wide window; and from Your account. Ports: QIXI_E2E_PORT + 90 and + 91. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 90, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined;
test.beforeAll(async () => {
  test.setTimeout(120_000);
  q = await serverBehindProxy(PORT, { QIXI_OPERATOR: "Ann Example", QIXI_OPERATOR_CONTACT: "privacy@example.com" });
});
test.afterAll(async () => q?.stop());

const SIZES = [["phone", { width: 360, height: 740 }], ["wide", { width: 1360, height: 900 }]] as const;
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png`, fullPage: true });
  }
}

for (const [name, viewport] of SIZES)
  test(`before signing in, ${name}: from the sign-in page and back`, async () => {
    const p = await (await q!.browser.newContext({ viewport, ignoreHTTPSErrors: true })).newPage(), wrong: string[] = [];
    p.on("console", (m) => /Content.Security.Policy/i.test(m.text()) && wrong.push(m.text()));
    await p.goto(`${q!.base}/sign-in`);
    await p.getByRole("link", { name: "Privacy" }).click();
    await expect(p.getByRole("heading", { name: "Privacy policy", exact: true })).toBeVisible();
    await expect(p.getByText("Ann Example", { exact: true })).toBeVisible();
    // Nothing runs out of the page at the side.
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await shot(p, `privacy-${name}`);
    await p.getByRole("link", { name: "Rules", exact: true }).click();
    await expect(p.getByRole("heading", { name: "Rules", exact: true })).toBeVisible();
    await expect(p.getByText("You must be at least 13.")).toBeVisible();
    expect(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    await shot(p, `terms-${name}`);
    expect(wrong).toEqual([]);
    await p.getByRole("link", { name: "Back to Qixi" }).click();
    await expect(p.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
    await p.context().close();
  });

test("signed in: from Your account", async () => {
  test.setTimeout(120_000);
  const p = await (await q!.browser.newContext({ viewport: SIZES[1][1], ignoreHTTPSErrors: true })).newPage();
  await p.goto(q!.invite("Mei", "editor"));
  await p.getByRole("button", { name: "Sign in as Mei" }).click();
  // The rules first (Q0590): b60-agree.spec.ts.
  await p.getByRole("region", { name: "The rules" }).evaluate((b) => b.scrollTo(0, b.scrollHeight));
  await p.getByRole("button", { name: "Agree" }).click();
  await expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.getByRole("tab", { name: "Your account" }).click();
  await p.getByRole("button", { name: "Open your account" }).click();
  await p.locator(".account").getByRole("link", { name: "Privacy" }).click();
  await expect(p.getByRole("heading", { name: "Privacy policy", exact: true })).toBeVisible();
  await p.context().close();
});
