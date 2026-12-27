/**
 * Nothing of a mechanical cell opens a second tab (batch 51 item 2, Qixi Q0100): in Zhinü's page a part's drawing (from
 * its Workspace row, from its Knowledge page and with Shift+O in the 3D window), a sketch and the mechanical library open
 * as windows here; Undo in a drawing's window takes back the dimension; a part placed from the library goes in the
 * assembly in the 3D window; Print / Make and the checks answer in the 3D window. Opening a drawing makes none.
 * Any page the browser opens fails the test.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5414 npx playwright test -c niulang/playwright.config.ts --workers=1 b51-b-one-page.spec.ts
 * Pictures (light, dark, phone width) with B51_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type Prefs } from "@zhinu/core";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B51_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000, viewport: { width: 1440, height: 950 } });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "b51-one-page-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.evaluate((s) => { document.documentElement.dataset["theme"] = s; }, scheme);
    await page.waitForTimeout(500);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}.png`) });
  }
}

const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const plate = { title: "Plate 40 × 20", plane: plane(0), elements: [
  { id: "bottom", type: "line", from: [-20, -10], to: [20, -10] }, { id: "right", type: "line", from: [20, -10], to: [20, 10] },
  { id: "top", type: "line", from: [20, 10], to: [-20, 10] }, { id: "left", type: "line", from: [-20, 10], to: [-20, -10] },
] };
const hole = { title: "Hole", plane: plane(10), elements: [{ id: "c", type: "circle", center: [0, 0], radius: 1.7 }] };

test("a part, an assembly and a drawing: every window opens in the one page, no second tab", async ({ page, context }) => {
  test.setTimeout(300_000);
  const c = await connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);
  const call = <T,>(m: string, p: unknown) => c.call(m as never, p as never) as unknown as Promise<T>;
  for (const [id, title] of [["one-plate", "Plate"], ["one-bare", "Bare plate"]]) {
    await call("niulang.feature.add", { item: id, itemTitle: title, feature: { feature: "pad", title: "Plate", sketch: plate, length: 10 } });
    await call("niulang.feature.add", { item: id, feature: { feature: "pocket", title: "Hole", sketch: hole, type: "through-all", length: 10 } });
  }
  await call("niulang.assembly.create", { title: "Two plates", id: "one-pair", parts: [{ item: "one-plate" }, { item: "one-bare" }] });
  const { drawing } = await call<{ drawing: { id: string } }>("niulang.drawing.create", { item: "one-plate" });
  await c.call("prefs.set", { prefs: { workspace: { cells: ["one-plate", "one-bare", "one-pair"] } } as Prefs });
  const dims = async () => (await call<{ dims: unknown[] }>("niulang.drawing.get", { drawing: drawing.id })).dims.length;

  await page.goto(URL_);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  const opened: string[] = [];
  context.on("page", (p) => opened.push(p.url()));

  await page.getByRole("tab", { name: "Workspace" }).click();
  const tree = page.getByRole("tree", { name: "Workspace" }), row = (name: RegExp) => tree.getByRole("treeitem", { name });
  /** Unfold a cell; its views are the rows of the next level. */
  const unfold = async (name: RegExp) => { const r = row(name).first(); if ((await r.getAttribute("aria-expanded")) !== "true") { await r.focus(); await page.keyboard.press("ArrowRight"); } await expect(r).toHaveAttribute("aria-expanded", "true"); };

  // ---------- The drawing from its row, with no 3D window open ----------
  await unfold(/^Plate/);
  const drawingRow = row(/^Drawing/);
  await expect(drawingRow).toHaveCount(1, { timeout: 30_000 });
  await expect(drawingRow).not.toContainText("in Niulang");
  await drawingRow.click();
  const win = page.getByTestId("drawing-window");
  await expect(win.locator("svg").first()).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId("view-window")).toHaveCount(0);
  // Its own keys, and Undo in its own part.
  await win.focus();
  await page.keyboard.press("m");
  await expect(page.getByTestId("drawing-strip")).toContainText("Dimension");
  const lines = await page.evaluate(() => [...document.querySelectorAll<SVGLineElement>('[data-testid=drawing-window] line[data-view="front"].hit')].map((e) => e.getBoundingClientRect()).filter((r) => r.height < 6 && r.width > 20).sort((a, b) => a.top - b.top).map((r) => ({ x: r.left + r.width / 4, y: r.top + r.height / 2 })));
  expect(lines.length).toBeGreaterThan(1);
  const before = await dims();
  await page.mouse.click(lines[0]!.x, lines[0]!.y);
  await page.mouse.click(lines.at(-1)!.x, lines.at(-1)!.y);
  await expect.poll(dims, { timeout: 30_000 }).toBe(before + 1);
  await shots(page, "drawing");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+z");
  await expect.poll(dims, { timeout: 30_000 }).toBe(before);

  // ---------- The same from its Knowledge page: the same window, not one more ----------
  await row(/^Knowledge/).first().click();
  const know = page.locator(".wiki").first();
  await expect(know).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Open drawing" }).first().click();
  await expect(win).toHaveCount(1);
  await expect(win).toBeVisible();

  // ---------- The 3D window: Shift+O, the sketch, the checks, Print ----------
  await row(/^3D/).first().click();
  const view = page.getByTestId("view-window");
  await expect(view.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await view.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await expect(view.getByTestId("key-strip")).toContainText("Drawing");
  await page.keyboard.press("Shift+O");
  await expect(win).toBeVisible();
  await expect(win).toHaveCount(1);
  // The checks and how it is made answer in the 3D window.
  await row(/^3D/).first().click();
  await view.getByTestId("item-header").click();
  const make = view.getByTestId("make");
  await make.getByRole("button", { name: "3D printing" }).click();
  await make.getByLabel("Whose limits").selectOption("jlc3dp-fdm");
  await view.getByTestId("make-check").click();
  await expect(make.getByTestId("make-not")).toContainText("no limit set", { timeout: 60_000 });
  // Reading a cell's rows makes no drawing: the bare plate has none.
  await unfold(/^Bare plate/);
  await expect(row(/^Drawing/)).toHaveCount(1);

  // ---------- The mechanical library, into the assembly in the 3D window ----------
  await unfold(/^Two plates/);
  await row(/^Assembly/).first().click();
  await expect(view.last().getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await view.last().getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await view.last().getByTestId("key-strip").getByRole("button", { name: /Library/ }).click();
  const lib = page.locator(".nl-library").getByLabel("Library view");
  await expect(lib.getByLabel("Library", { exact: true }).locator('[data-library="standard-hardware"]')).toHaveAttribute("aria-pressed", "true", { timeout: 60_000 });
  await lib.getByLabel("Cell", { exact: true }).locator('[data-cell="ISO4762"]').click();
  await shots(page, "library");
  const parts = async () => (await call<{ instances: unknown[] }>("niulang.assembly.get", { item: "one-pair" })).instances.length;
  expect(await parts()).toBe(2);
  await lib.getByRole("button", { name: "Place in Two plates" }).click();
  await expect(lib.getByRole("status", { name: "Placed" })).toContainText("built", { timeout: 120_000 });
  await expect.poll(parts).toBe(3);

  // ---------- A name nobody taught this page is said, not opened elsewhere ----------
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("niulang-panel", { detail: "no-such-window" })));
  await expect(page.getByText('This page has no window named "no-such-window".')).toBeVisible();

  if (SHOTS) {
    await page.setViewportSize({ width: 390, height: 800 });
    await drawingRow.first().click().catch(() => undefined);
    await page.waitForTimeout(800);
    await shots(page, "phone");
  }
  expect(opened).toEqual([]);
  c.close();
});
