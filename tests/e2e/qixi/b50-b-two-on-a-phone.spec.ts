/**
 * Batch 50: two people on one example, one of them on a phone 390 px wide. "2 here" leaves room in the top bar for Draw
 * and Files, whole and unscrolled; and Add a cell, Example says that the one that is there is everybody's (Q0092), not
 * that it is copied. Its own Qixi with sign-in on (port QIXI_E2E_PORT + 1). Touch is emulated; no real phone.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5404 npx playwright test -c qixi/playwright.config.ts b50-b-two-on-a-phone --workers=1
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { type Browser, type BrowserContextOptions, expect, type Page, test } from "@playwright/test";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1, BASE = `http://localhost:${PORT}`;
const REPO = join(import.meta.dirname, "../../.."), SHOTS = process.env.B50_SHOTS;
let server: ChildProcess | undefined, link = "";

test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("two-on-a-phone-"), ws = join(tmp, "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server!.stdout!.on("data", (d) => {
      const m = /\/sign-in#([\w-]{43})/.exec((said += d));
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server!.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(() => endServer(server));

async function signIn(browser: Browser, url: string, options: BrowserContextOptions): Promise<Page> {
  const page = await (await browser.newContext(options)).newPage();
  await page.goto(url);
  await page.getByRole("button", { name: /^Sign in/ }).click();
  await expect(page.locator(".conn-live")).toBeAttached({ timeout: 60_000 });
  return page;
}
/** Add a cell…, Example, Blink: what the form says beside its button, and the button pressed. */
async function blink(page: Page, note: string, button: string) {
  await page.getByText("start from an example").click();
  const form = page.getByRole("dialog", { name: "Add a cell" });
  await form.getByText("Blink", { exact: true }).click();
  await expect(form.getByText(note, { exact: true })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/form-${button.split(" ")[0]}.png` });
  await form.getByRole("button", { name: button, exact: true }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-design", "blink", { timeout: 30_000 });
}
/** What a finger at both ends and the middle of a button hits is that button, with nothing scrolled. */
const inReach = (page: Page, name: string | RegExp) => page.locator(".phone-tools").getByRole("button", { name }).evaluate((e) => {
  const r = e.getBoundingClientRect(), y = r.top + r.height / 2;
  return e.parentElement!.scrollLeft === 0 && [r.left + 4, r.left + r.width / 2, r.right - 4].every((x) => e.contains(document.elementFromPoint(x, y)));
});

test("two on one example, one on a phone: Draw and Files stay in reach, and the form says it is everybody's", async ({ browser }) => {
  test.setTimeout(240_000);
  const ben = await signIn(browser, link, { viewport: { width: 1360, height: 820 } });
  await ben.getByRole("button", { name: "Settings", exact: true }).click();
  await ben.getByRole("tab", { name: "Server", exact: true }).click();
  await ben.getByRole("button", { name: "Invite someone…" }).click();
  await ben.getByLabel("Their name").fill("Mei");
  await ben.getByRole("group", { name: "Invite someone" }).getByLabel("Permissions").selectOption({ label: "Editor" });
  await ben.getByRole("button", { name: "Make a link" }).click();
  const invite = await ben.getByLabel("Their link").inputValue();
  await ben.goto(BASE);
  await blink(ben, "Copied into your knowledge base, and opened", "Add and open");

  const mei = await signIn(browser, invite, { viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true });
  await blink(mei, "Already here: opens the one everybody works on", "Open");
  // Who is here and Files were in the bar at the top; a phone has them in the menu of windows (Q0126), and Draw in its row.
  await expect.poll(() => inReach(mei, "Draw")).toBe(true);
  await mei.getByRole("button", { name: /^Windows:/ }).tap();
  await expect(mei.getByRole("button", { name: "Workspace and files" })).toBeInViewport();
  const here = mei.locator(".people-here").getByRole("button", { name: "2 here" });
  await expect(here).toBeVisible({ timeout: 30_000 });
  await expect(here.locator(".person-dot").filter({ visible: true })).toHaveCount(1);
  if (SHOTS) await mei.screenshot({ path: `${SHOTS}/two-on-a-phone.png` });
  // Who is here: still a tap away, inside the phone.
  await here.tap();
  const who = mei.getByRole("group", { name: "Who is here" });
  await expect(who).toContainText("Mei");
  await expect(who).toContainText("Ben");
  const box = (await who.boundingBox())!;
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
  // A wider screen says it in words.
  await expect(ben.locator(".people-here").getByRole("button")).toHaveText("2 here");
  await expect(ben.locator(".people-here .people-word")).toBeVisible();
});
