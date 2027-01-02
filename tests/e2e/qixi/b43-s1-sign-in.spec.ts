/**
 * Signing in to Qixi (batch 43 s1, Q0058): a Qixi with sign-in on, of its own (port QIXI_E2E_PORT + 1, a throwaway copy
 * of the knowledge base and its own config folder). The first owner's link from the server's terminal, a link for a
 * viewer made in Settings, what the viewer gets, and signing their device out.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { cpSync } from "node:fs";
import { join } from "node:path";
import { type Browser, expect, type Page, test } from "@playwright/test";
import { qrSvg } from "@zhinu/core";
import { endServer } from "../end-server.ts";
import { e2eTmp } from "../run-tmp.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 1;
const BASE = `http://localhost:${PORT}`;
/** A server's public name, for a link another device can open. */
const FAR = "https://qixi.example.ts.net";
const REPO = join(import.meta.dirname, "../../..");
/** Where the report's screenshots go when asked for (QIXI_SHOTS), else the ignored folder. */
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-43-s1";
let server: ChildProcess, link = "";

test.describe.configure({ mode: "serial" });
test.beforeAll(async () => {
  test.setTimeout(120_000);
  const tmp = e2eTmp("sign-in-"), ws = join(tmp, "Qixi Designs");
  cpSync(join(REPO, "fixtures/niulang/ecc83-kb"), ws, { recursive: true });
  server = spawn(process.execPath, ["apps/qixi/src/main.ts"], { cwd: REPO, env: { ...process.env, ZHINU_KB: ws, ZHINU_CONFIG_DIR: join(tmp, "config"), ZHINU_FEATURES: "all", QIXI_PORT: String(PORT), QIXI_SIGN_IN: "1" }, stdio: ["ignore", "pipe", "inherit"] });
  link = await new Promise<string>((ok, no) => {
    let said = "";
    server.stdout!.on("data", (d) => {
      said += d;
      const m = /\/sign-in#([\w-]{43})/.exec(said);
      if (m) ok(`${BASE}/sign-in#${m[1]}`);
    });
    server.on("exit", (c) => no(new Error(`the server ended (${c}): ${said}`)));
  });
});
test.afterAll(() => endServer(server));

async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
const someone = async (browser: Browser) => (await browser.newContext({ viewport: { width: 1360, height: 820 } })).newPage();

test("sign in by link, invite a viewer, what they get, sign them out", async ({ browser }) => {
  test.setTimeout(180_000);
  const stranger = await someone(browser);
  const asked: string[] = [];
  stranger.on("response", (r) => asked.push(`${r.status()} ${new URL(r.url()).pathname}`));
  await stranger.goto(BASE);
  await expect(stranger.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible();
  // The page and its night sky (Q0599), which everybody gets: no bundle, no source files.
  expect(asked.filter((a) => a.startsWith("200") && !/^200 \/night\/[a-z-]+\.(js|png)$/.test(a))).toEqual([]);
  expect((await stranger.request.get(`${BASE}/src/main.tsx`)).status()).toBe(401);
  await both(stranger, "1-not-signed-in");

  const owner = await someone(browser);
  // From `far` on, the server's answers give links the public name a server has (this one knows only localhost).
  let far = false;
  await owner.routeWebSocket(/.*/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => ws.send(far && typeof m === "string" ? m.replace(/"path":"(\/sign-in#[\w-]+)","urls":\[\]/, `"path":"$1","urls":["${FAR}$1"]`) : m));
  });
  await owner.goto(link);
  await owner.getByRole("button", { name: /^Sign in/ }).click();
  await expect(owner.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  expect(owner.url()).not.toContain("#");
  await owner.getByRole("button", { name: "Settings", exact: true }).click();
  await owner.getByRole("tab", { name: "Server", exact: true }).click();
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  await owner.getByLabel("Their name").fill("Mei");
  await owner.getByRole("group", { name: "Invite someone" }).getByLabel("Permissions").selectOption({ label: "Viewer" });
  await owner.getByRole("button", { name: "Make a link" }).click();
  const url = await owner.getByLabel("Their link").inputValue();
  expect(url).toMatch(new RegExp(`^${BASE}/sign-in#[\\w-]{43}$`));
  // A phone would look for this address on itself.
  await expect(owner.getByText("This link opens only on this computer, so there is no code to scan.")).toBeVisible();
  await both(owner, "2-people-and-devices");

  // Mei opens it: who it is for and what they may do, then in.
  await stranger.goto(url);
  await expect(stranger.getByRole("status")).toContainText("Mei");
  await both(stranger, "3-mei-link");
  await stranger.getByRole("button", { name: /^Sign in/ }).click();
  await expect(stranger.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  // Settings has their own choices only, and says who they are here.
  await stranger.getByRole("button", { name: "Settings", exact: true }).click();
  await stranger.getByRole("tab", { name: "Your account" }).click();
  await expect(stranger.getByText("You're signed in as Mei, with the permission Viewer")).toBeVisible();
  await expect(stranger.getByText("Chat and models")).toHaveCount(0);
  await both(stranger, "4-viewer-settings");
  // The same cookie opens Niulang.
  const n = await stranger.context().newPage();
  await n.goto(`${BASE}/niulang/`);
  await expect(n.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await both(n, "5-viewer-niulang");
  await n.close();

  // The link is used up, for anyone.
  const late = await someone(browser);
  await late.goto(url);
  await expect(late.getByRole("status")).toContainText("This link doesn't work any more");

  // The owner signs Mei's device out: their page loses the session and goes to the sign-in page by itself (D0534).
  await owner.getByRole("button", { name: "Done" }).click();
  await owner.getByRole("button", { name: "What Mei can use" }).click();
  await owner.getByRole("button", { name: /^Sign out Mei's/ }).click();
  await expect(owner.getByRole("button", { name: /^Sign out Mei's/ })).toHaveCount(0);
  await expect(stranger).toHaveURL(/\/sign-in$/, { timeout: 30_000 });
  await expect(stranger.getByRole("heading", { name: "Sign in to Qixi" })).toBeVisible({ timeout: 30_000 });

  // A link that other devices can open has its QR code beside it (batch 50 item 10), until it is used.
  far = true;
  const invite = owner.getByRole("group", { name: "Invite someone" });
  const code = invite.getByRole("img", { name: "QR code of the sign-in link for Ann" });
  await owner.getByRole("button", { name: "Invite someone…" }).click();
  await owner.getByLabel("Their name").fill("Ann");
  await owner.getByRole("button", { name: "Make a link" }).click();
  await expect(code).toBeVisible();
  const ann = await invite.getByLabel("Their link").inputValue();
  expect(ann.startsWith(`${FAR}/sign-in#`)).toBe(true);
  // Exactly this link, large enough to scan, on white in dark mode too.
  const shown = await code.locator("svg").evaluate((el) => ({ d: el.querySelector("path")!.getAttribute("d")!, px: el.getBoundingClientRect().width / Number(el.getAttribute("viewBox")!.split(" ")[2]) }));
  expect(shown.d).toBe(/<path d="([^"]+)"/.exec(qrSvg(ann))![1]);
  expect(shown.px).toBeGreaterThanOrEqual(4);
  await owner.emulateMedia({ colorScheme: "dark" });
  await expect(code).toHaveCSS("background-color", "rgb(255, 255, 255)");
  await both(owner, "6-link-with-its-code");
  // Ann's device signs in: the code goes by itself.
  const phone = await someone(browser);
  await phone.goto(ann.replace(FAR, BASE));
  await phone.getByRole("button", { name: /^Sign in/ }).click();
  await expect(phone.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(invite.getByText("This link was used or has ended.")).toBeVisible({ timeout: 15_000 });
  await expect(code).toHaveCount(0);
});
