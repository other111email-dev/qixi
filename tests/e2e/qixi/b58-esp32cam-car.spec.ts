/**
 * The ESP32-CAM car built elsewhere (scripts/esp32cam-part/car-file.ts) on a server without a compiler, on a phone's page
 * (Q0160): taken in, run, driven over Serial; what can't be done there is said before the sketch is changed.
 * QIXI_CAR_FILE=<the .qixi>; without it this skips: making it needs Espressif's compiler, which GitHub hasn't.
 * Ports: QIXI_E2E_PORT + 72 and + 73.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { PAGES_BUILT, serverBehindProxy, type ServerBehindProxy } from "./behind-proxy.ts";

const PORT = Number(process.env.QIXI_E2E_PORT ?? 5208) + 72, FILE = process.env.QIXI_CAR_FILE ?? "", SHOTS = process.env.QIXI_SHOTS;
test.skip(!PAGES_BUILT, "server mode needs the built pages: pnpm --filter @qixi/server-app build:pages");
test.skip(!FILE, "no file of the car given (QIXI_CAR_FILE)");
let q: ServerBehindProxy | undefined, page: Page;
const shot = async (name: string) => void (SHOTS && (await page.screenshot({ path: `${SHOTS}/${name}.png` })));

test.beforeAll(async () => {
  test.setTimeout(180_000);
  const none = mkdtempSync(join(tmpdir(), "no-arduino-"));
  q = await serverBehindProxy(PORT, { ARDUINO_PACKAGES: join(none, "packages"), HOME: none });
  page = await (await q.browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, ignoreHTTPSErrors: true })).newPage();
  await page.goto(q.invite("Ada", "owner"));
  await page.getByRole("button", { name: "Sign in as Ada" }).click();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 90_000 });
  page.setDefaultTimeout(30_000);
});
test.afterAll(async () => q?.stop());

test("the car comes in, runs, is driven and says what it can't do here", async () => {
  test.setTimeout(600_000);
  await shot("0-first");
  await page.getByRole("button", { name: /^Windows:/ }).tap();
  await page.getByRole("button", { name: "Workspace and files" }).tap();
  await page.getByRole("region", { name: "Workspace and files" }).getByRole("button", { name: "Add a cell…" }).first().tap();
  await page.getByRole("form", { name: "Add a cell" }).getByRole("radio", { name: "From another Qixi" }).tap();
  await shot("1-add");
  await page.getByLabel("Project file from another Qixi").setInputFiles(FILE);
  await expect(page.getByRole("button", { name: "Take in", exact: true })).toBeEnabled({ timeout: 60_000 });
  await shot("2-look");
  await page.getByRole("button", { name: "Take in", exact: true }).tap();
  await shot("3-taken");
  await page.getByRole("dialog").getByRole("button", { name: "Open", exact: true }).first().tap({ timeout: 60_000 });
  await expect(page.locator(".app")).toHaveAttribute("data-design", "esp32-cam-car", { timeout: 60_000 });
  await shot("3-opened");
  await page.getByRole("button", { name: /^Windows:/ }).tap();
  await page.getByRole("button", { name: "Workspace and files" }).tap();
  const tree = page.getByRole("tree", { name: "Workspace" }), code = tree.getByRole("treeitem", { name: /^Code/ }).first();
  await tree.getByRole("treeitem", { name: /ESP32-CAM car|esp32-cam-car/ }).first().waitFor();
  await shot("3-workspace");
  if (!(await code.isVisible())) await tree.getByRole("treeitem", { name: /ESP32-CAM car|esp32-cam-car/ }).first().getByRole("button").first().tap();
  await code.tap();
  const w = page.getByTestId("code-window");
  await expect(w.locator(".code-target")).toContainText("Runs on A1", { timeout: 60_000 });
  await expect(w).toContainText("Wi-Fi isn't simulated: this program will find no network.");
  await expect(w).toContainText("test picture, colour bars with the word TEST");
  await expect(w).toContainText("This program is built already, so it runs. A change to its sketch can't be built here");
  await shot("4-summary");
  await w.getByRole("button", { name: "Source", exact: true }).tap();
  await expect(w.getByTestId("cant-build")).toContainText("Run would go on playing it without the change");
  await shot("5-source");
  await w.getByRole("group", { name: "Run" }).getByRole("button", { name: /^Play/ }).tap();
  await expect(w.getByTestId("code-clock")).toContainText("playing", { timeout: 60_000 });
  await shot("6-playing");
  await page.getByRole("button", { name: /^Tools:/ }).tap();
  await page.getByRole("toolbar", { name: "Code" }).getByRole("button", { name: "Plot" }).tap();
  await page.getByRole("region", { name: "Plot" }).getByRole("button", { name: "Serial", exact: true }).tap();
  const text = page.getByLabel("Text for the program").first();
  await expect(page.getByText(/^camera: [1-9]\d+ bytes$/).first()).toBeVisible({ timeout: 180_000 });
  await expect(page.getByText("ready", { exact: true }).first()).toBeVisible({ timeout: 60_000 });
  await shot("7-ready");
  for (const k of ["f", "l"]) {
    await text.fill(k);
    await page.getByRole("button", { name: "Send", exact: true }).first().tap();
    await expect(page.getByText(`drive ${k}`, { exact: true }).first()).toBeVisible({ timeout: 60_000 });
    await shot(`8-drive-${k}`);
  }
  await expect(page.getByText("stopped by itself").first()).toBeVisible({ timeout: 60_000 });
  await shot("9-stopped");
  // Nothing on the page is wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});
