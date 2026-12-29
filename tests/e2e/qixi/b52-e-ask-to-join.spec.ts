/**
 * Asking to join (Q0110) in a real browser, behind a proxy over https: ask, wait, let in, signed in; and a no. The services
 * are made up and on this computer. Ports: QIXI_E2E_PORT + 16 and + 17.
 * Needs the built pages: pnpm --filter @qixi/server-app build:pages
 */
import { expect, type Page, test } from "@playwright/test";
import { GITHUB_APP, GOOGLE_APP, type StandIn, standInServices } from "../../../packages/server/src/access/stand-in-services.ts";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 16, SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.describe.configure({ mode: "serial" });

let q: ServerBehindProxy | undefined, there: StandIn | undefined, ben: Page;
test.beforeAll(async () => {
  test.setTimeout(180_000);
  there = await standInServices();
  q = await serverBehindProxy(PORT, { B51_ENDPOINTS: JSON.stringify(there.endpoints) }, "tests/e2e/qixi/sign-in-with-server.ts");
  for (const [s, app] of [["google", GOOGLE_APP], ["github", GITHUB_APP]] as const) q.people(["sign-in-with", s], `${app.id}\n${app.secret}\n`);
  ben = await someone();
  await ben.goto(q.invite("Ben", "owner"));
  await ben.getByRole("button", { name: "Sign in as Ben" }).click();
  await inside(ben);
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
const signIn = async (p: Page, service: "Google" | "GitHub") => {
  await p.goto(q!.base);
  await p.getByRole("button", { name: `Sign in with ${service}` }).click();
};
/** Asked from a tab of their own browser: Playwright's own requests don't know the made-up host name. */
const whoami = async (p: Page) => {
  const tab = await p.context().newPage(), r = (await tab.goto(`${q!.base}/api/whoami`))!, text = await r.text();
  await tab.close();
  return { status: r.status(), body: r.ok() ? (JSON.parse(text) as object) : undefined };
};
const settingsButton = () => ben.getByRole("button", { name: /^Settings/ });

test("off at first; the owner turns it on; somebody asks, waits, is let in and signs in without a link", async () => {
  test.setTimeout(240_000);
  there!.is = { ...there!.is, id: 4001, login: "lin-hub" };
  const lin = await someone();
  await signIn(lin, "GitHub");
  await expect(lin.getByRole("heading", { name: "Only for people who were invited" })).toBeVisible();
  await expect(lin.getByRole("button", { name: "Ask to join" })).toHaveCount(0);

  await settingsButton().click();
  await ben.getByRole("tab", { name: /^Server/ }).click();
  const on = ben.getByRole("button", { name: "Ask to join" });
  await expect(on).toHaveAttribute("aria-pressed", "false");
  await on.click();
  await expect(on).toHaveAttribute("aria-pressed", "true");

  await signIn(lin, "GitHub");
  await expect(lin.getByRole("heading", { name: "Ask to join this Qixi" })).toBeVisible();
  await expect(lin.locator("body")).toContainText("lin-hub");
  await expect(lin.getByRole("button")).toHaveCount(1);
  await shot(lin, "ask");
  await lin.getByRole("button", { name: "Ask to join" }).click();
  await expect(lin.getByRole("heading", { name: "Waiting for the server admin" })).toBeVisible();
  await expect(lin.locator("body")).toContainText("This page goes on by itself when you're let in");
  await shot(lin, "waiting");
  // Again while waiting, and what else they could try.
  await lin.getByRole("button", { name: "Back to Qixi" }).click();
  await expect(lin.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  await signIn(lin, "GitHub");
  await expect(lin.getByRole("heading", { name: "Waiting for the server admin" })).toBeVisible();
  expect((await whoami(lin)).status).toBe(403);

  // The owner sees it without looking for it.
  await expect(settingsButton()).toContainText("1");
  await expect(ben.getByRole("tab", { name: /^Server/ })).toContainText("1");
  const ask = ben.getByRole("form", { name: "Asks to join: GitHub account lin-hub" });
  await expect(ask).toBeVisible({ timeout: 15_000 });
  await expect(ask.getByRole("combobox").locator("option")).toHaveText(["Viewer", "Editor"]);
  await shot(ben, "owner");
  const name = ask.getByRole("textbox");
  await expect(name).toHaveValue("lin-hub");
  // A name that is somebody's here isn't given away.
  await name.fill("ben");
  await ask.getByRole("button", { name: "Let in" }).click();
  await expect(ben.getByRole("alert").filter({ hasText: "Ben is here already" })).toBeVisible();
  await name.fill("Lin");
  await ask.getByRole("combobox").selectOption("editor");
  await ask.getByRole("button", { name: "Let in" }).click();
  await expect(ask).toHaveCount(0);
  await expect(ben.getByRole("list", { name: "People", exact: true })).toContainText("Lin");
  await expect(settingsButton()).not.toContainText("1");

  // Nobody touches their page: it notices, and signs in with the service.
  await inside(lin);
  expect((await whoami(lin)).body).toMatchObject({ name: "Lin", level: "editor" });
  await lin.context().close();
});

test("a no: a plain page, and no way to ask again", async () => {
  test.setTimeout(180_000);
  there!.is = { ...there!.is, sub: "4002", email: "ben@elsewhere.example" };
  const p = await someone();
  await signIn(p, "Google");
  await p.getByRole("button", { name: "Ask to join" }).click();
  await expect(p.getByRole("heading", { name: "Waiting for the server admin" })).toBeVisible();
  const ask = ben.getByRole("form", { name: "Asks to join: Google account ben@elsewhere.example" });
  await expect(ask).toContainText("That doesn't mean it is Ben", { timeout: 15_000 });
  await expect(ask.getByRole("textbox")).toHaveValue("");
  await shot(ben, "owner-like");
  await ask.getByRole("button", { name: "No", exact: true }).click();
  await expect(ask).toHaveCount(0);
  await expect(p.getByRole("heading", { name: "The server admin said no" })).toBeVisible({ timeout: 30_000 });
  await signIn(p, "Google");
  await expect(p.getByRole("heading", { name: "The server admin said no" })).toBeVisible();
  await expect(p.getByRole("button", { name: "Ask to join" })).toHaveCount(0);
  await shot(p, "no");
  expect(q!.people(["asking"])).toContain("refused: Google account ben@elsewhere.example");
  expect(there!.leaked(q!.log())).toEqual([]);
  await p.context().close();
});

test("a throwaway server: turned on in the terminal, a stranger is in with one press; the owner sees it, removes them and ends it", async () => {
  test.setTimeout(240_000);
  expect(q!.people(["let-anyone-in", "editor", "--at-most", "3"], "yes\n")).toContain("On, until");
  there!.is = { ...there!.is, id: 4003, login: "stranger" };
  const p = await someone();
  await signIn(p, "GitHub");
  await expect(p.getByRole("heading", { name: "Come in?" })).toBeVisible();
  await expect(p.locator("body")).toContainText("Everybody here sees everything in it, what you make too");
  await shot(p, "come-in");
  await p.getByRole("button", { name: "Come in" }).click();
  await inside(p);
  expect((await whoami(p)).body).toMatchObject({ name: "stranger", level: "editor" });

  const line = ben.getByRole("group", { name: "Anyone can come in" });
  await expect(line).toContainText("1 of at most 3 came in", { timeout: 15_000 });
  await shot(ben, "owner-anyone");
  await ben.getByRole("button", { name: "Sign out stranger" }).click();
  await ben.getByRole("button", { name: "Remove stranger" }).click();
  await expect(ben.getByRole("list", { name: "People", exact: true })).not.toContainText("stranger");
  await signIn(p, "GitHub");
  await expect(p.getByRole("heading", { name: "Ask to join this Qixi" })).toBeVisible();
  await line.getByRole("button", { name: "End this" }).click();
  await expect(line).toHaveCount(0);
  there!.is = { ...there!.is, id: 4004, login: "another" };
  await signIn(p, "GitHub");
  await expect(p.getByRole("button", { name: "Ask to join" })).toBeVisible();
  await p.context().close();
});
