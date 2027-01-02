/**
 * Batch 52 items 1 and 2, on the example Knob arm. Its 3D shows one picture, the arm with the breadboard, and the camera
 * doesn't jump; a breadboard that is slow or can't be laid out isn't waited for, and a camera the person moved stays.
 * What Qixi says about an older copy is said once on the page, and its button opens the new copy with its arm.
 *
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6640 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b52-c-one-picture.spec.ts
 * Pictures with B52_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test, type WebSocketRoute } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B52_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000, viewport: { width: 1500, height: 950 } });
test.beforeAll(async ({ browser }) => {
  test.setTimeout(240_000);
  dir = mkdtempSync(join(tmpdir(), "b52-c-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
  const c = await session();
  await c.call("examples.add", { id: "knob-arm" });
  c.close();
  // Once through, so that the pages' code and the parts' shapes are made: the tests are about the order of things.
  const page = await browser.newPage();
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await page.waitForFunction(() => !!(window as unknown as W).__niulangWired?.scene.screenOf("RV1"), null, { timeout: 120_000 });
  await expect(page.getByTestId("wired-reading")).toHaveCount(0, { timeout: 60_000 });
  await page.close();
});
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

type Seen = { at: number; camera: number[]; bodies: number; board: boolean };
type W = { __seen: Seen[]; __niulangWired?: { scene: { screenOf(ref: string): unknown }; viewer: { bodyKeys(): string[]; getCamera(): { position: number[]; target: number[] } } } };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const session = async () => (await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000)) as unknown as { call(m: string, p: unknown): Promise<any>; close(): void };
/** Notes what the person sees: each other picture the 3D window shows. */
const watch = (page: Page) => page.addInitScript(() => {
  const w = window as unknown as W;
  w.__seen = [];
  const look = () => {
    const canvas = document.querySelector(".nl-canvas canvas.viewer"), x = w.__niulangWired;
    if (canvas && x && getComputedStyle(canvas).visibility === "visible") {
      const c = x.viewer.getCamera(), now = { camera: [...c.position, ...c.target].map((n) => Math.round(n * 10) / 10), bodies: x.viewer.bodyKeys().length, board: !!x.scene.screenOf("RV1") };
      const { at: _at, ...last } = w.__seen.at(-1) ?? { at: 0 };
      if (JSON.stringify(last) !== JSON.stringify(now)) w.__seen.push({ at: performance.now(), ...now });
    }
    requestAnimationFrame(look);
  };
  look();
});
/** The page's wait for the breadboard, made so long that a busy computer isn't taken for a slow breadboard. */
const patient = (page: Page) => page.addInitScript(() => {
  const real = window.setTimeout;
  window.setTimeout = ((f: () => void, ms?: number, ...rest: unknown[]) => real(f, ms === 3000 ? 60_000 : ms, ...rest)) as typeof window.setTimeout;
});
const seen = (page: Page) => page.evaluate(() => (window as unknown as W).__seen);
const camera = (page: Page) => page.evaluate(() => { const c = (window as unknown as W).__niulangWired!.viewer.getCamera(); return [...c.position, ...c.target]; });
const boardIn = (page: Page) => expect.poll(() => page.evaluate(() => !!(window as unknown as W).__niulangWired?.scene.screenOf("RV1")), { timeout: 60_000 }).toBe(true);
const canvas = (page: Page) => page.locator(".nl-canvas canvas.viewer").first();
/** The answer to the breadboard's question is held until `go`, or is an error. */
async function slowBoard(page: Page, answer: "later" | "fails") {
  const held: (() => void)[] = [];
  let open = false;
  await page.routeWebSocket(/\/rpc/, (ws: WebSocketRoute) => {
    const there = ws.connectToServer();
    ws.onMessage((m) => {
      const q = JSON.parse(String(m)) as { id: number; method?: string };
      if (q.method !== "wiring.get" || open) return there.send(m);
      if (answer === "fails") return ws.send(JSON.stringify({ id: q.id, error: { message: "the wiring can't be read" } }));
      held.push(() => there.send(m));
    });
  });
  return () => { open = true; for (const f of held.splice(0)) f(); };
}
const shot = async (page: Page, name: string) => { if (SHOTS) { mkdirSync(SHOTS, { recursive: true }); await page.screenshot({ path: join(SHOTS, `${name}.png`) }); } };

test("opened, it shows one picture: the arm with the breadboard, and the camera stays", async ({ page }) => {
  test.setTimeout(120_000);
  await patient(page);
  await watch(page);
  await page.goto(`${URL_}/?design=knob-arm`);
  await page.locator('[data-files-tab="workspace"]').click({ timeout: 60_000 });
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly/ }).first().click({ timeout: 30_000 });
  await boardIn(page);
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await page.waitForTimeout(2000); // whatever would still move
  const all = await seen(page);
  expect(all).toHaveLength(1);
  expect(all[0]).toMatchObject({ board: true });
  expect(all[0]!.bodies).toBeGreaterThan(2);
  await expect(page.getByTestId("breadboard-coming")).toHaveCount(0);
  await shot(page, "one-picture");
});

test("a slow breadboard: the arm shows and it is said; it comes into the picture, but a camera the person moved stays", async ({ page }) => {
  test.setTimeout(150_000);
  for (const moved of [false, true]) {
    const go = await slowBoard(page, "later");
    await page.goto(`${URL_}/niulang/?item=knob-arm`);
    await expect(page.getByTestId("breadboard-coming")).toHaveText("The breadboard is still coming…", { timeout: 60_000 });
    await expect(canvas(page)).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as W).__niulangWired!.viewer.bodyKeys().length)).toBeGreaterThan(2);
    if (!moved) await shot(page, "breadboard-still-coming");
    if (moved) {
      const b = (await canvas(page).boundingBox())!;
      await page.mouse.move(b.x + b.width * 0.7, b.y + b.height * 0.3);
      await page.mouse.down();
      await page.mouse.move(b.x + b.width * 0.7 + 60, b.y + b.height * 0.3 + 20, { steps: 4 });
      await page.mouse.up();
    }
    const before = await camera(page);
    go();
    await boardIn(page);
    await expect(page.getByTestId("breadboard-coming")).toHaveCount(0);
    await page.waitForTimeout(1500); // the glide, or whatever would move it
    const off = Math.hypot(...(await camera(page)).map((x, i) => x - before[i]!));
    if (moved) expect(off).toBeLessThan(0.01);
    else expect(off).toBeGreaterThan(20);
    await page.unrouteAll();
  }
});

test("a breadboard that can't be laid out: the arm shows, with why", async ({ page }) => {
  await slowBoard(page, "fails");
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await expect(page.getByTestId("breadboard-says")).toContainText("the wiring can't be read", { timeout: 60_000 });
  await expect(canvas(page)).toBeVisible();
  await expect(page.getByTestId("breadboard-coming")).toHaveCount(0);
});

test("an older copy says so once on the page, put away in one window it is gone in both; its button opens the new copy with its arm", async ({ page, context }) => {
  test.setTimeout(180_000);
  // No number, and not as Qixi's is.
  const older = (cell: string) => { const f = join(dir, "kb/projects", cell, `${cell}.cell`, "README.md"); writeFileSync(f, `${readFileSync(f, "utf8").replace(/^exampleVersion: .*\n/m, "")}\nChanged here.\n`); };
  older("knob-arm");
  const line = (p: Page) => p.getByTestId("example-news"), both = async (p: Page, cell: string) => {
    await p.goto(`${URL_}/?design=${cell}`);
    await p.locator('[data-files-tab="workspace"]').click({ timeout: 60_000 });
    await p.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Assembly/ }).first().click({ timeout: 30_000 });
    await boardIn(p);
    await expect(p.locator(".schematic canvas.viewer").first()).toBeVisible();
    await expect(p.locator(".example-news-at")).toHaveCount(2, { timeout: 30_000 }); // both windows know
    await p.waitForTimeout(500);
  };
  await both(page, "knob-arm");
  await expect(line(page)).toHaveCount(1);
  await expect(line(page)).toContainText("This Knob arm is different from Qixi's example: it was changed here, or the example was updated.");
  await shot(page, "message-once");
  // The window that said it is closed: the other one says it.
  await expect(page.locator(".schematic").getByTestId("example-news")).toHaveCount(1);
  await page.locator(".dv-groupview", { has: page.locator(".schematic") }).getByRole("button", { name: "Close" }).first().click();
  await expect(page.locator(".schematic")).toHaveCount(0);
  await expect(page.getByTestId("view-window").getByTestId("example-news")).toHaveCount(1);

  // The 3D window's button.
  await page.goto(`${URL_}/niulang/?item=knob-arm`);
  await line(page).getByRole("button", { name: "Add Qixi's as a second cell and open it" }).click({ timeout: 60_000 });
  await expect(page).toHaveURL(/item=knob-arm-2(?!.*view=breadboard)/, { timeout: 60_000 });
  await expect(page.getByTestId("breadboard-count")).toContainText("mechanical", { timeout: 60_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired!.viewer.bodyKeys().length), { timeout: 60_000 }).toBeGreaterThan(2);
  await expect(canvas(page)).toBeVisible();
  await expect(line(page)).toHaveCount(0);
  await shot(page, "new-copy-with-its-arm");

  // Put away in one window, it is gone in the other too, and on another page that is open.
  older("knob-arm-2");
  const other = await context.newPage();
  await both(page, "knob-arm-2");
  await both(other, "knob-arm-2");
  await expect(line(other)).toHaveCount(1);
  await expect(line(page)).toHaveCount(1);
  await line(page).getByRole("button", { name: "Don't say this again for this cell" }).click();
  await expect(line(page)).toHaveCount(0);
  await expect(line(other)).toHaveCount(0);
});
