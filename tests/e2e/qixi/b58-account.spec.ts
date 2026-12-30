/**
 * "Your account" (Q0300) on a server with several knowledge bases, in a real browser: at desktop width and on a phone. Behind a proxy
 * over https. Ports: QIXI_E2E_PORT + 70 and + 71. Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { goTo } from "../phone-menus.ts";
import { GOOGLE_APP, PICTURE } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 70, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

const DESK = { viewport: { width: 1360, height: 900 } }, PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };
let q: ServerBehindProxy | undefined, mei: Page, phone: Page;
const inside = (p: Page) => expect(p.locator(".conn-live").first()).toBeAttached({ timeout: 90_000 });
const ask = (p: Page, a: object) => p.evaluate(async (body) => (await fetch("/api/kbs", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) })).json() as Promise<Record<string, unknown>>, a);
async function come(name: string, level: string, o: BrowserContextOptions) {
  const p = await (await q!.browser.newContext({ ...o, ignoreHTTPSErrors: true })).newPage();
  await p.goto(q!.invite(name, level));
  await p.getByRole("button", { name: `Sign in as ${name}` }).click();
  await inside(p);
  return p;
}
async function shot(p: Page, name: string) {
  if (!SHOTS) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await p.emulateMedia({ colorScheme });
    await p.waitForTimeout(200);
    await p.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await p.emulateMedia({ colorScheme: "light" });
}
const page = (p: Page) => p.locator(".account");
const part = (p: Page, name: string) => page(p).getByRole("region", { name });
async function open(p: Page) {
  await expect(page(p).or(p.getByRole("button", { name: "Settings", exact: true })).first()).toBeVisible();
  if (!(await page(p).isVisible())) {
    await p.getByRole("button", { name: "Settings", exact: true }).click();
    await p.getByRole("tab", { name: "Your account" }).click();
    await p.getByRole("button", { name: "Open your account" }).click();
  }
  await expect(page(p).getByRole("heading", { name: "Mei" })).toBeVisible();
}

test.beforeAll(async () => {
  test.setTimeout(240_000);
  q = await serverBehindProxy(PORT, { QIXI_SEVERAL_KBS: "1" });
  const ada = await come("Ada", "owner", DESK);
  await ada.context().close();
  mei = await come("Mei", "viewer", DESK);
  phone = await come("Mei", "viewer", PHONE);
  await ask(mei, { do: "own" });
  await ask(mei, { do: "make", name: "Rocket club" });
});
test.afterAll(async () => q?.stop());

test("a new browser is told of no others; once it is known, the page has each part", async () => {
  test.setTimeout(240_000);
  await phone.getByRole("button", { name: /^Windows:/ }).tap();
  await phone.getByRole("group", { name: "Windows" }).getByRole("button", { name: "Settings" }).tap();
  await phone.getByRole("tab", { name: "Your account" }).tap();
  await phone.getByRole("button", { name: "Open your account" }).tap();
  await expect(part(phone, "Where you're signed in")).toContainText("This browser is new");
  await expect(phone.getByRole("list", { name: "Your browsers" }).getByRole("listitem")).toHaveCount(1);

  await open(mei);
  await expect(page(mei).locator("span.face")).toHaveText("M");
  const kbs = mei.getByRole("list", { name: "Your knowledge bases" });
  await expect(kbs.getByRole("listitem").filter({ hasText: "Global" })).toContainText("2 people can see it. 1 person can edit");
  await expect(kbs.getByRole("listitem").filter({ hasText: "Global" })).toContainText("You may look");
  await expect(kbs.getByRole("listitem").filter({ hasText: "Rocket club" })).toContainText("You own it");
  await expect(part(mei, "Your AIs")).toContainText("None yet");
  await part(mei, "Where you're signed in").getByRole("button", { name: "Yes, mine" }).click();
  await expect(part(mei, "Where you're signed in").getByRole("button", { name: "Yes, mine" })).toHaveCount(0);

  await kbs.getByRole("button", { name: "People in Rocket club" }).click();
  await expect(mei.getByRole("dialog")).toContainText("Mei (you)");
  await mei.getByRole("dialog").getByRole("button", { name: "Close" }).click();
});

test("the picture is from this server, for who may see the name", async () => {
  q!.people(["sign-in-with", "google"], `${GOOGLE_APP.id}\n${GOOGLE_APP.secret}\n`);
  // As it is after a sign-in with GitHub, which services.test.ts goes through.
  const people = JSON.parse(readFileSync(join(q!.config, "access.json"), "utf8")) as { people: { name: string; id: string }[]; devices: { id: string; person: string }[] }, id = randomUUID();
  expect(existsSync(join(q!.config, "accounts.json"))).toBe(false);
  mkdirSync(join(q!.config, "account-pictures"), { recursive: true });
  writeFileSync(join(q!.config, "account-pictures", id), PICTURE);
  writeFileSync(join(q!.config, "accounts.json"), JSON.stringify({ schemaVersion: 1, accounts: [{ id, service: "github", sub: "1", name: "mei-hub", person: people.people.find((p) => p.name === "Mei")!.id, at: new Date().toISOString(), devices: [], via: people.devices.find((d) => d.person === "Mei")!.id }] }));
  await mei.reload();
  await inside(mei);
  await open(mei);
  await expect(page(mei).locator("img.face")).toHaveJSProperty("naturalWidth", 1, { timeout: 20_000 });
  await expect(part(mei, "Signing in")).toContainText("mei-hub");
  // A coding agent of one's own is one of the AIs.
  await mei.evaluate(() => fetch("/api/access", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ method: "ai.program.add", params: { name: "Claude Code" }, kb: "shared" }) }));
  await expect(part(mei, "Your AIs").getByRole("listitem").filter({ hasText: "Claude Code" })).toContainText("Not connected yet", { timeout: 15_000 });
  // Beside Settings as a tab: the group's own button fills the page with it.
  const max = mei.locator(".dv-groupview", { has: page(mei) }).getByRole("button", { name: "Maximise" });
  await shot(mei, "account-desktop-in-its-place");
  await max.click();
  await shot(mei, "account-desktop");
  await max.click();
});

test("Add an AI… opens its window; one's own knowledge base has its projects to download", async () => {
  test.setTimeout(120_000);
  await part(mei, "Your AIs").getByRole("button", { name: "Add an AI…" }).click();
  await expect(mei.getByRole("dialog", { name: "Add an AI" })).toBeVisible();
  await mei.keyboard.press("Escape");
  const own = ((await ask(mei, { do: "own" }))["kbs"] as { id: string; kind: string }[]).find((k) => k.kind === "own")!.id;
  await mei.goto(`${q!.base}/k/${own}/`);
  await inside(mei);
  await open(mei);
  await part(mei, "Your data").getByRole("button", { name: "Download my designs…" }).click();
  await expect(part(mei, "Your data")).toContainText(/There are no projects here yet|Download/);
});

test("on a phone nothing is wider than the page; signing out everywhere else ends the other one", async () => {
  test.setTimeout(120_000);
  await phone.reload();
  await inside(phone);
  if (!(await page(phone).isVisible())) await goTo(phone, "Your account");
  const browsers = phone.getByRole("list", { name: "Your browsers" }).getByRole("listitem");
  await expect(browsers).toHaveCount(2);
  expect(await page(phone).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(0);
  await shot(phone, "account-phone");
  await part(phone, "Where you're signed in").getByRole("button", { name: "Sign out everywhere else" }).tap();
  await phone.getByRole("button", { name: "Sign them out" }).tap();
  await expect(browsers).toHaveCount(1);
  await expect(part(phone, "Where you're signed in")).not.toContainText("Is this you?");
  await mei.goto(`${q!.base}/`);
  await expect(mei.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  // GitHub is linked, but this server doesn't offer it: only a new link would let her back, so it is asked first.
  await expect(part(phone, "Signing in").getByRole("listitem").filter({ hasText: "GitHub" })).toContainText("Turned off here");
  const here = part(phone, "Where you're signed in").getByRole("button", { name: "Sign out here" }), sure = phone.getByRole("alertdialog", { name: "Sign out here?" });
  await here.tap();
  await expect(sure).toContainText("To come back you need a new link from the server admin");
  await expect(sure.getByRole("button", { name: "Cancel" })).toBeFocused();
  await phone.keyboard.press("Escape");
  await expect(sure).toHaveCount(0);
  await here.tap();
  await shot(phone, "account-phone-sign-out");
  await sure.getByRole("button", { name: "Sign out" }).tap();
  await expect(phone.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 30_000 });
});
