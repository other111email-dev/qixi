/**
 * An out-of-date native engine is said once in the page (batch 44 E, Niulang 0239). Its own server, one port up, whose
 * NIULANG_ENGINE_NATIVE is a planted script with an old protocol number; the suite's server is left alone.
 * E_SHOTS=<folder> keeps pictures. Run: cd tests/e2e && NIULANG_E2E_PORT=6145 npx playwright test -c niulang/playwright.config.ts --workers=1 b44-e-engine-note.spec.ts
 */
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { plantedWorker } from "../../../packages/niulang-engine/src/test-planted.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1;
const URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.skip(process.platform !== "linux", "the native engine is Linux only");
test.beforeAll(async () => {
  test.setTimeout(120_000);
  dir = mkdtempSync(join(tmpdir(), "engine-note-"));
  const env: NodeJS.ProcessEnv = { ...process.env, NIULANG_E2E_PORT: String(PORT), NIULANG_ENGINE_NATIVE: plantedWorker(dir, 10) };
  delete env.NIULANG_ENGINE;
  server = spawn("node", [join(import.meta.dirname, "real-server.ts")], { cwd: join(import.meta.dirname, "../../.."), env, stdio: "inherit", detached: true }); // its own process group, so all of it can be ended
  await expect.poll(() => fetch(URL_).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterAll(async () => {
  // The whole group: ending real-server.ts alone leaves Vite, and with it the port, behind.
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

const open = async (page: Page, theme: string) => {
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(URL_);
};

for (const theme of ["light", "dark"]) test(`an out-of-date engine: said, and after OK not again (${theme})`, async ({ page }) => {
  await open(page, theme);
  const note = page.getByTestId("engine-note");
  await expect(note).toContainText("built for another version of Niulang", { timeout: 30_000 });
  await expect(note).toContainText("start Qixi again");
  if (process.env.E_SHOTS) await page.screenshot({ path: `${process.env.E_SHOTS}/note-${theme}.png` });
  await note.getByRole("button", { name: "OK" }).click();
  await expect(note).toHaveCount(0);
  // Asked again after a reload, and still not shown.
  let asked = 0; // on any of the page's sockets: React's development mode connects twice and drops the first
  page.on("websocket", (ws) => ws.on("framesent", (f) => { if (String(f.payload).includes("niulang.engine.get")) asked++; }));
  await page.reload();
  await expect.poll(() => asked, { timeout: 30_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(1500);
  await expect(note).toHaveCount(0);
});

test("an engine with nothing wrong: no note", async ({ page }) => {
  await page.goto("/"); // the suite's own server
  await expect(page.locator(".app.niulang")).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(1500);
  await expect(page.getByTestId("engine-note")).toHaveCount(0);
});
