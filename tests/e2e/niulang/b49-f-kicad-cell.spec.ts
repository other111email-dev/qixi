/**
 * A cell from a KiCad file, in Niulang (batch 49 item 2), by hand from start to end: opened in Zhinü and never changed, Add a
 * view… › Assembly, which opens it in 3D, Play, and its button held down with the mouse lights the LED. Then one with parts put
 * together by hand: Build its schematic on a breadboard, in its row's menu. And the examples OLED and Pico button (item 3),
 * added from the menu: they play at once. And an older copy of an example, which says that Qixi has a newer one (item 4).
 *
 * The program is fixtures/firmware/pico/knob.uf2, committed built.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=5G NIULANG_E2E_PORT=6560 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b49-f-kicad-cell.spec.ts
 * B49_SHOTS=<folder>: also takes the report's pictures.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellRow, showWorkspace } from "./workspace.ts";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B49_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "kicad-cell-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterEach(async ({ page }, info) => {
  if (info.status !== info.expectedStatus && SHOTS) await page.screenshot({ path: join(SHOTS, `failed-${info.title.slice(0, 20).replace(/\W+/g, "-")}.png`) }).catch(() => undefined);
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}
type XY = { x: number; y: number };
type W = { __niulangWired: { scene: { screenOf(ref: string, body?: string): XY | undefined; lights(): Record<string, number>; glasses(): Record<string, number> } } };
const session = async (cell?: string) => (await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined)) as unknown as { call(m: string, p: unknown): Promise<any>; close(): void }; // eslint-disable-line @typescript-eslint/no-explicit-any

test("opened from a KiCad file and never changed: its assembly from Zhinü, open in 3D, its button held by hand", async ({ page, context }) => {
  test.setTimeout(240_000);
  await page.goto(`${URL_}/?design=fixture/pico_button`);
  await page.locator('[data-files-tab="workspace"]').click({ timeout: 90_000 }); // the first page of a server just started
  const ws = page.getByRole("tree", { name: "Workspace" });
  await ws.getByTestId("tree-link-add-view").first().click({ timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Assembly" }).click();
  const row = ws.getByRole("treeitem", { name: /^Assembly/ }).first();
  await expect(row).toBeVisible({ timeout: 20_000 });
  const c = await session("fixture/pico_button");
  await c.call("code.load", { program: "loaded", path: join(ROOT, "fixtures/firmware/pico/knob.uf2") });
  // Added, it is in this page's 3D window (Qixi Q0099).
  const n = page, view = page.getByTestId("view-window");
  await n.waitForFunction(() => "D1" in ((window as unknown as W).__niulangWired?.scene.lights() ?? {}), null, { timeout: 60_000 });
  await expect(view.getByTestId("cell-pill")).toContainText("pico_button");
  expect(context.pages()).toHaveLength(1);
  const led = () => n.evaluate(() => (window as unknown as W).__niulangWired.scene.lights()["D1"] ?? 0);
  await view.getByTestId("run-play").click();
  await expect.poll(async () => (await c.call("live.state", {})).state?.status, { timeout: 30_000 }).toBe("playing");
  expect(await led()).toBeLessThan(0.05);
  const box = (await view.locator(".nl-canvas").first().boundingBox())!, cap = (await n.evaluate(() => (window as unknown as W).__niulangWired.scene.screenOf("SW1", "cap")))!;
  await n.mouse.move(box.x + cap.x, box.y + cap.y + 2);
  await n.mouse.down();
  await expect.poll(led, { timeout: 20_000 }).toBeGreaterThan(0.1);
  await shots(n, "kicad-cell");
  await n.mouse.up();
  await expect.poll(led, { timeout: 20_000 }).toBeLessThan(0.05);
  await c.call("live.do", { do: "stop" });
  c.close();
});

test("with parts put together by hand: Build its schematic on a breadboard, on its row", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await session("fixture/rc_filter");
  // An export gives it a folder, and nothing else.
  await c.call("cell.export", { force: true });
  await c.call("niulang.assembly.create", { title: "Case", id: "case", parts: [] });
  await c.call("niulang.assembly.create", { title: "Filter", id: "rc_filter", parts: [{ item: "case" }] });
  await page.goto(`${URL_}/niulang/?item=rc_filter`);
  await showWorkspace(page);
  await cellRow(page, "rc_filter").click({ button: "right", timeout: 30_000 });
  await page.getByRole("menuitem", { name: "Build its schematic on a breadboard" }).click();
  await page.waitForFunction(() => !!(window as unknown as W).__niulangWired?.scene.screenOf("R1"), null, { timeout: 60_000 });
  expect((await c.call("niulang.assembly.get", { item: "rc_filter" })).instances).toHaveLength(1);
  c.close();
});

test("the examples OLED and Pico button, from Find a cell…: they come built, and play at once", async ({ page }) => {
  test.setTimeout(240_000);
  await page.goto(`${URL_}/niulang/`);
  const add = async (name: string, ready: "glasses" | "lights", ref: string) => {
    await showWorkspace(page);
    await page.getByRole("combobox", { name: "Find a cell" }).click();
    await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-section="actions"]').getByText(name, { exact: true }).click();
    await page.waitForFunction(([k, r]) => r! in ((window as unknown as W).__niulangWired?.scene[k as "glasses"]() ?? {}), [ready, ref], { timeout: 60_000 });
    await page.getByTestId("run-play").click();
  };
  await add("OLED", "glasses", "DS1");
  await expect.poll(() => page.evaluate(() => (window as unknown as W).__niulangWired.scene.glasses()["DS1"]!), { timeout: 30_000 }).toBeGreaterThan(0.02);
  await shots(page, "oled");
  await add("Pico button", "lights", "D1");
  const led = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.lights()["D1"] ?? 0);
  await expect(page.getByTestId("run-clock")).toContainText("s of", { timeout: 30_000 });
  await page.waitForTimeout(1500); // the Pico's start
  const box = (await page.locator(".nl-canvas").first().boundingBox())!, cap = (await page.evaluate(() => (window as unknown as W).__niulangWired.scene.screenOf("SW1", "cap")))!;
  await page.mouse.move(box.x + cap.x, box.y + cap.y + 2);
  await page.mouse.down();
  await expect.poll(led, { timeout: 20_000 }).toBeGreaterThan(0.1);
  await shots(page, "pico-button");
  await page.mouse.up();
  await expect.poll(led, { timeout: 20_000 }).toBeLessThan(0.05);
});

test("an older copy of an example says so once, in both apps: the new one comes beside it, or the line is put away", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await session();
  const { designId: old } = await c.call("examples.add", { id: "knob-dimmer" });
  await c.call("examples.add", { id: "box-with-pins" });
  // The one of several parts has a folder of its own (Qixi Q0577).
  const readme = (cell: string) => join(dir, "kb/projects", cell === "box-with-pins" ? cell : "", `${cell}.cell`, "README.md");
  for (const cell of ["knob-dimmer", "box-with-pins"]) writeFileSync(readme(cell), readFileSync(readme(cell), "utf8").replace(/^exampleVersion: .*$/m, "exampleVersion: 0.5"));
  const line = page.getByTestId("example-news");

  // Zhinü: the new one beside it opens in this window, where there is nothing to say.
  await page.goto(`${URL_}/?design=${encodeURIComponent(old)}`);
  await expect(line).toContainText("Qixi's example Knob dimmer was updated after this one was added.", { timeout: 60_000 });
  await shots(page, "newer-zhinu");
  await line.getByRole("button", { name: "Add Qixi's as a second cell and open it" }).click();
  await expect(page).toHaveURL(/knob-dimmer-2/, { timeout: 30_000 });
  await expect(line).toHaveCount(0);
  await expect.poll(async () => (await c.call("cells.list", {})).filter((x: { id: string }) => x.id.startsWith("knob-dimmer")).map((x: { id: string }) => x.id).sort()).toEqual(["knob-dimmer", "knob-dimmer-2"]);
  await page.goto(`${URL_}/?design=${encodeURIComponent(old)}`);
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 60_000 }); // the old one's sheet is there
  await page.waitForTimeout(1500);
  await expect(line).toHaveCount(0); // said once

  // Niulang: put away, it doesn't come back.
  await page.goto(`${URL_}/niulang/?item=box-with-pins`);
  await expect(line).toContainText("Qixi's example Box with two pins was updated after this one was added.", { timeout: 60_000 });
  await shots(page, "newer-niulang");
  await line.getByRole("button", { name: "Don't say this again for this cell" }).click();
  await expect(line).toHaveCount(0);
  await expect.poll(async () => Object.entries((await c.call("prefs.get", {})).exampleNews ?? {}).find(([k]) => k.endsWith("/box-with-pins"))?.[1]).toBeGreaterThan(0);
  await page.reload();
  await page.waitForFunction(() => document.querySelector("[data-testid=viewer]")?.getAttribute("data-loaded") === "true", null, { timeout: 60_000 }).catch(() => undefined);
  await page.waitForTimeout(1500);
  await expect(line).toHaveCount(0);
  c.close();
});
