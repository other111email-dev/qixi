/**
 * Signing out never unlinks Google (Q0290, point 7), as Ben met it on 2026-12-30: old sign-ins of the phone were ended on the laptop, and today's
 * phone and the account went with them, while the laptop's page still said "Linked". With a stand-in for Google, behind a proxy over https.
 * Ports: QIXI_E2E_PORT + 95 and + 96. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { GOOGLE_APP, type StandIn, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 95, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

const DESK = { viewport: { width: 1360, height: 900 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
let q: ServerBehindProxy | undefined, there: StandIn | undefined, laptop: Page, today: Page;
const inside = (p: Page) => expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });
const browser = async (o: BrowserContextOptions) => (await q!.browser.newContext({ ...o, ignoreHTTPSErrors: true })).newPage();
const part = (p: Page, name: string) => p.locator(".account").getByRole("region", { name });
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(150);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}
/** A phone whose cookies were deleted: a new one to Qixi. */
async function phone() {
  const p = await browser(PHONE);
  await p.goto(q!.base);
  await p.getByRole("button", { name: "Sign in with Google" }).tap();
  await inside(p);
  return p;
}
async function account(p: Page) {
  await inside(p);
  if (await p.locator(".account-head").isVisible().catch(() => false)) return;
  await p.getByRole("button", { name: "Settings", exact: true }).click();
  await p.getByRole("tab", { name: "Your account" }).click();
  await p.getByRole("button", { name: "Open your account" }).click();
}
const asks = (p: Page) => part(p, "Where you're signed in").getByLabel("Another browser is signed in as you");

test.beforeAll(async () => {
  test.setTimeout(240_000);
  there = await standInServices();
  q = await serverBehindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints), QIXI_SEVERAL_KBS: "1" }, "tests/e2e/qixi/sign-in-with-server.ts");
  q.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
  q.people(["asking", "on"]);
  laptop = await browser(DESK);
  await laptop.goto(q.invite("Mei", "owner"));
  await laptop.getByRole("button", { name: "Sign in with Google" }).click();
  await inside(laptop);
});
test.afterAll(async () => {
  await q?.stop();
  there?.close();
});

test("an old sign-in of the phone is signed out on the laptop: today's phone and Google stay", async () => {
  test.setTimeout(240_000);
  await phone();
  today = await phone();
  await account(laptop);
  // They came with her own account: said, and nothing has to be answered.
  await expect(asks(laptop)).toHaveCount(2, { timeout: 20_000 });
  await expect(asks(laptop).first()).toContainText("New sign-in with your Google account");
  const where = part(laptop, "Where you're signed in");
  await shot(laptop, "new-sign-ins");
  await where.getByRole("list", { name: "Your browsers" }).getByRole("listitem").nth(2).getByRole("button", { name: /^Sign out/ }).click();
  const sure = laptop.getByRole("alertdialog", { name: /^Sign .* out\?$/ });
  await expect(sure).toContainText("Your linked accounts stay");
  await expect(sure).toContainText("Qixi is open there now. You may be using it");
  await expect(sure.getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(laptop, "sign-one-out");
  await sure.getByRole("button", { name: "Sign it out" }).click();
  await expect(where.getByRole("list", { name: "Your browsers" }).getByRole("listitem")).toHaveCount(2);
  await expect(part(laptop, "Signing in").getByRole("listitem").filter({ hasText: "Google" })).toContainText("Linked");
  await today.reload();
  await inside(today);
});

test("this wasn't me: says first what ends; an open page shows it by itself, and her own account can be linked again", async () => {
  test.setTimeout(240_000);
  await asks(laptop).first().getByRole("button", { name: "This wasn't me…" }).click();
  await expect(asks(laptop).first()).toContainText("It unlinks Google (mei@example.com)");
  await expect(asks(laptop).first().getByRole("button", { name: "Cancel" })).toBeFocused();
  await shot(laptop, "wasnt-me");
  await asks(laptop).first().getByRole("button", { name: "Cancel" }).click();
  await expect(asks(laptop).first()).toContainText("New sign-in");
  await asks(laptop).first().getByRole("button", { name: "This wasn't me…" }).click();
  await asks(laptop).first().getByRole("button", { name: "It wasn't me: end all this" }).click();
  // Nobody reloads the page or comes back to it.
  await expect(part(laptop, "Signing in").getByRole("button", { name: "Link Google…" })).toBeVisible({ timeout: 20_000 });

  // The phone is a stranger now, and is told what to do instead of asking.
  const again = await browser(PHONE);
  await again.goto(q!.base);
  await again.getByRole("button", { name: "Sign in with Google" }).tap();
  await expect(again.locator("body")).toContainText("This Google account was linked here before");
  await shot(again, "linked-before");
  await again.getByRole("button", { name: "Ask to join" }).tap();
  await expect(again.getByRole("heading", { name: "Waiting for the server admin" })).toBeVisible();
  // Open already, behind the account's page.
  await laptop.getByRole("tab", { name: "Settings", exact: true }).click();
  await laptop.getByRole("tab", { name: /^Server/ }).click({ timeout: 20_000 });
  await expect(laptop.getByRole("form", { name: /Asks to join: Google account mei@example.com/ })).toContainText("This was your own account here");
  await shot(laptop, "link-again");
  await laptop.getByRole("button", { name: "It's me: link it again" }).click();
  await expect(laptop.getByRole("form", { name: /Asks to join/ })).toHaveCount(0);
  await phone();
});
