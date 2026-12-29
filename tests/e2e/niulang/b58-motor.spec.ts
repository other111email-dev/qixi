/**
 * A DC motor behind a DRV8833 on the breadboard (batch 58, Q0150): the example Knob motor, played. Its card says how fast it
 * turns, faster with the knob, and that it stands with the knob at its end. The program comes built, so no tools are needed.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6330 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b58-motor.spec.ts
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const ROOT = join(import.meta.dirname, "../../..");
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "motor-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

test("the knob sets the motor's speed, and its card says it", async ({ page }) => {
  test.setTimeout(150_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`, join_ = (cell?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined);
  const main = await join_(), { designId } = await main.call("examples.add", { id: "knob-motor" }), c = await join_(designId);
  await page.goto(`${URL_}/niulang/?item=knob-motor&view=breadboard`);
  const pane = page.getByTestId("breadboard-pane"), words = page.getByTestId("wired-motor");
  await expect(pane.getByRole("button", { name: /M1/ })).toBeVisible({ timeout: 60_000 });
  await pane.getByRole("button", { name: /RV1/ }).click();
  await page.getByLabel("Turn RV1").fill("1");
  await page.getByTestId("run-play").click();
  const rpm = async () => (await c.call("live.state", {})).state?.parts["M1"]?.motor?.rpm ?? 0;
  await expect.poll(rpm, { timeout: 60_000 }).toBeGreaterThan(250);
  await pane.getByRole("button", { name: /M1/ }).click();
  await expect(words).toContainText(/2[67]\d turns a minute/);
  await pane.getByRole("button", { name: /RV1/ }).click();
  await page.getByLabel("Turn RV1").fill("0.5");
  await expect.poll(rpm, { timeout: 30_000 }).toBeLessThan(140);
  expect(await rpm()).toBeGreaterThan(100);
  await page.getByLabel("Turn RV1").fill("0");
  await expect.poll(rpm, { timeout: 30_000 }).toBe(0);
  c.close();
  main.close();
});
