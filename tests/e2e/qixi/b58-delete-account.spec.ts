/**
 * "Delete my account" on a server with several knowledge bases, in a real browser (Q0400): from Your account and from the plain page that app
 * stores link to, on a computer and at a phone's size; keeping it after all; and the day itself. Ports: QIXI_E2E_PORT + 64 and + 65.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages. ZHINU_SHOTS=<dir> takes pictures.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 64, SHOTS = process.env.ZHINU_SHOTS;
const DESK = { width: 1360, height: 820 }, PHONE = { width: 393, height: 851 };
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");

let q: ServerBehindProxy | undefined;
test.afterAll(async () => q?.stop());

/** The page as it is, at both sizes. A server's page fits its width: nothing to scroll sideways. */
async function shot(p: Page, name: string) {
  for (const [size, viewport] of [["desktop", DESK], ["phone", PHONE]] as const) {
    await p.setViewportSize(viewport);
    await p.waitForTimeout(200);
    expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth), `${name} ${size}`).toBeLessThanOrEqual(0);
    if (SHOTS) await p.screenshot({ path: `${SHOTS}/${name}-${size}.png`, fullPage: true });
  }
  await p.setViewportSize(DESK);
}
const ask = (p: Page, a: object) => p.evaluate(async (body) => (await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>, a);
async function come(name: string, level: string) {
  const p = await (await q!.browser.newContext({ viewport: DESK, ignoreHTTPSErrors: true })).newPage();
  await p.goto(q!.invite(name, level));
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
  await expect(p.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
  return p;
}

test("somebody deletes their account, keeps it after all, deletes it again, and on the day it is gone", async () => {
  test.setTimeout(360_000);
  q = await serverBehindProxy(PORT, { QIXI_SEVERAL_KBS: "1" });
  await come("Ada", "owner");
  const mei = await come("Mei", "editor"), ann = await come("Ann", "editor");
  await ask(mei, { do: "own" });
  const club = (await ask(mei, { do: "make", name: "Rocket club" }))["made"] as string;
  await ask(mei, { do: "invite", id: club, person: "Ann", level: "editor" });
  await ann.goto(`${q.base}/k/${club}/`);
  await expect(ann.locator(".conn-live")).toBeVisible({ timeout: 90_000 });

  // Anybody may read it: a store's link. Signing in leads back to it.
  const nobody = await (await q.browser.newContext({ viewport: DESK, ignoreHTTPSErrors: true })).newPage();
  await nobody.goto(`${q.base}/delete-account`);
  await expect(nobody.getByRole("heading", { name: "Delete your Qixi account" })).toBeVisible();
  await shot(nobody, "1-signed-out");
  await nobody.getByRole("button", { name: "Sign in to delete it" }).click();
  await expect(nobody.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  expect(new URL(nobody.url()).searchParams.get("go")).toBe("/delete-account");

  // From the app: last in Your account.
  await mei.evaluate(() => window.dispatchEvent(new Event("qixi-account")));
  const part = mei.getByRole("region", { name: "Delete your account" });
  await part.scrollIntoViewIfNeeded();
  if (SHOTS) {
    await mei.screenshot({ path: `${SHOTS}/2-your-account-desktop.png` });
    await mei.setViewportSize(PHONE);
    await part.scrollIntoViewIfNeeded();
    await mei.waitForTimeout(500);
    await mei.screenshot({ path: `${SHOTS}/2-your-account-phone.png` });
    await mei.setViewportSize(DESK);
  }
  const second = await mei.context().newPage(); // another tab, that stays open
  await second.goto(`${q.base}/k/shared/`);
  await expect(second.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
  await part.getByRole("button", { name: "Delete my account…" }).click();
  await expect(mei.getByText("You're signed in as Mei.")).toBeVisible();
  await expect(mei.getByText("Mei's own: only yours")).toBeVisible();
  await expect(mei.getByText("Rocket club: Ann owns it then")).toBeVisible();
  const yes = mei.getByRole("button", { name: "Delete my account" }), name = mei.getByLabel(/type your name: Mei/);
  await expect(yes).toBeDisabled();
  await name.fill("Ann");
  await expect(yes).toBeDisabled();
  await name.fill("mei");
  await expect(mei.getByRole("button", { name: "Back to Qixi" })).toBeHidden(); // "Don't delete it" is that
  await shot(mei, "3-what-goes");
  await yes.click();
  await expect(mei.getByRole("heading", { name: /^Your account is deleted on / })).toBeVisible();
  await shot(mei, "4-deleted-on");
  // The other tab ends too, and says where the way back is.
  await expect(second.getByText("Mei's account is being deleted")).toBeVisible({ timeout: 60_000 });
  await shot(second, "5-another-tab");
  await second.getByRole("link", { name: "Keep the account" }).click();
  await second.getByRole("button", { name: "Keep my account" }).click();
  await expect(second.locator(".conn-live")).toBeVisible({ timeout: 90_000 });

  // Again, and this time the day comes: moved into the past in the server's file, and seen at its next look.
  await mei.goto(`${q.base}/delete-account`);
  await mei.getByLabel(/type your name: Mei/).fill("Mei");
  await mei.getByRole("button", { name: "Delete my account" }).click();
  await expect(mei.getByRole("button", { name: "Keep my account" })).toBeVisible();
  const file = join(q.config, "leaving.json"), l = JSON.parse(readFileSync(file, "utf8")) as { leaving: { until: string }[] };
  l.leaving[0]!.until = "2026-01-01T00:00:00.000Z";
  writeFileSync(file, JSON.stringify(l));
  await expect.poll(() => (JSON.parse(readFileSync(file, "utf8")) as { leaving: unknown[] }).leaving.length, { timeout: 120_000, intervals: [1000] }).toBe(0);
  await mei.goto(q.base);
  await expect(mei.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  expect(readFileSync(join(q.config, "access.json"), "utf8")).not.toContain("Mei");
  // Ann works on, and owns it now.
  await ann.reload();
  await expect(ann.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
  expect((await ask(ann, { do: "leaves" }))["kbs"]).toContainEqual(expect.objectContaining({ id: club, keeps: true }));
});
