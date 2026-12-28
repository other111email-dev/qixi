/**
 * A character display on the breadboard (batch 48 item 3, D0542, Niulang 0265): the program writes to its pins, and its
 * glass shows it while it runs, goes blank with the contrast knob, and its text is in the run's state.
 *
 * The program is fixtures/firmware/lcd, committed built, so nothing is built here.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6580 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b48-e-lcd.spec.ts
 * B48_SHOTS=<folder>: also takes the report's pictures.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

type W = { __niulangWired: { scene: { glasses(): Record<string, number> } } };
const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B48_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "lcd-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env, out = openSync(join(dir, "server.log"), "w");
  const who = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Ben" };
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, ...who, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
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
/** Where a file of this name is under the test's knowledge base. */
const find = (name: string) => join(dir, "kb", (readdirSync(join(dir, "kb"), { recursive: true }) as string[]).find((f) => f.endsWith(name))!);

/** The cell with its program as if built, on the breadboard in Niulang. */
async function open(page: Page, cell: string, program: string) {
  const ws = `${URL_.replace("http", "ws")}/rpc`, as = (on?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, on ? { cell: on } : undefined);
  const main = await as(), id = (await main.call("cells.list", {})).find((d) => d.id.endsWith(cell))!.id, c = await as(id);
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "test" } }], why: "test" });
  const FW = join(ROOT, "fixtures/firmware"), made = await c.call("code.write", { program, title: "Hello display", main: `${program}.ino`, files: { [`${program}.ino`]: readFileSync(join(FW, `${program}.ino`), "utf8") } });
  const json = find(`code/${program}/code.json`), at = join(json, "..");
  mkdirSync(join(at, "build"), { recursive: true });
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `${program}.${e}`), join(at, "build", `${program}.${e}`));
  writeFileSync(json, JSON.stringify({ ...(JSON.parse(readFileSync(json, "utf8")) as object), build: { ok: true, at: "2026-12-25T00:00:00.000Z", sourceHash: made.sourceHash, tool: "committed with the test", hex: `build/${program}.hex`, elf: `build/${program}.elf`, problems: [] } }));
  await c.call("wiring.write", { wiring: (await c.call("wiring.get", { fresh: true })).wiring });
  const row = async () => ((await (main as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.items.list", {})) as { id: string; views?: string[] }[]).find((i) => i.id.replaceAll("-", "_").endsWith(cell));
  await expect.poll(async () => (await row())?.views, { timeout: 30_000 }).toContain("breadboard");
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await row())!.id)}&view=breadboard`);
  await page.waitForFunction(() => "DS1" in ((window as unknown as W).__niulangWired?.scene.glasses() ?? {}), null, { timeout: 30_000 });
  const ink = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.glasses()["DS1"]!);
  expect(await ink()).toBe(0);
  await expect(page.getByTestId("wired-differs")).toHaveCount(0);
  await page.getByTestId("run-play").click();
  await expect.poll(ink, { timeout: 30_000 }).toBeGreaterThan(0.02);
  return { ink, look: async () => (await c.call("live.state", {})).state?.parts["DS1"]?.device, close: () => { c.close(); main.close(); } };
}

test("what the program writes is on the display's glass while it runs", async ({ page }) => {
  test.setTimeout(150_000);
  const { ink, look, close } = await open(page, "uno_lcd", "lcd");
  await expect.poll(async () => (await look())?.display?.lines?.[0], { timeout: 10_000 }).toBe("Hello, Qixi ▯");
  await expect.poll(async () => (await look())?.display?.lines?.[1], { timeout: 10_000 }).toMatch(/^up \d\d s$/);
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "lcd-live.png") });
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /^DS1/ }).click();
  await expect(page.getByTestId("wired-display")).toContainText("Hello, Qixi");

  // The contrast knob at its other end: the text is still there, and nobody can see it.
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /^RV1/ }).click(); // its slider is in its own card
  await page.getByLabel("Turn RV1").fill("0");
  await expect.poll(ink, { timeout: 10_000 }).toBe(0);
  await expect.poll(async () => (await look())?.why).toMatch(/contrast pin VO is at 5\.0 V/);
  await page.getByLabel("Turn RV1").fill("0.75");
  await expect.poll(ink, { timeout: 10_000 }).toBeGreaterThan(0.02);
  close();
});

test("over I2C too: the display with the board on its back, and an OLED", async ({ page }) => {
  test.setTimeout(200_000);
  const lcd = await open(page, "uno_lcd_i2c", "lcd-i2c");
  await expect.poll(async () => (await lcd.look())?.display?.lines?.[0], { timeout: 10_000 }).toBe("Two wires, I2C");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "lcd-i2c.png") });
  lcd.close();
  const oled = await open(page, "uno_oled", "oled");
  await expect.poll(async () => (await oled.look())?.display?.dots.slice(0, 32), { timeout: 10_000 }).toBe("f".repeat(32));
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "oled.png") });
  oled.close();
});
