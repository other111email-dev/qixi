/**
 * Sensors on the breadboard (batch 48 item 2, D0539, Niulang 0264, Qixi Q0071): the example Thermometer plays with its own
 * build; the TMP36 is clicked and its temperature moved, which the program reads and sends over serial; then its source is
 * a fixed value and a curve from a file, chosen in the same card, with the sensor and the program as they were. Last, a heat simulation of a
 * Niulang part (needs Gmsh and CalculiX; skipped without): the sensor reads what was found at a place on it.
 *
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G ZHINU_E2E_SKIP_PREVIEW=1 NIULANG_E2E_PORT=6520 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b48-b-sensors.spec.ts
 * Pictures with B48_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdirSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B48_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "b48-b-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const who = { GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "user.name", GIT_CONFIG_VALUE_0: "Ben" };
  const out = openSync(join(dir, "server.log"), "w");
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

const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: join(SHOTS, `${name}.png`) });
};
/** A session on an example's cell, and the page on its breadboard. */
async function open(page: Page, example: string) {
  const ws = `${URL_.replace("http", "ws")}/rpc`, ben = { kind: "human", id: "Ben" } as const;
  const main = await connectSession(ws, ben, WebSocket as never, 30_000);
  const { designId: cell } = await main.call("examples.add", { id: example });
  const c = await connectSession(ws, ben, WebSocket as never, 30_000, undefined, { cell });
  const items = async () => (await (main as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.items.list", {})) as { id: string; views?: string[] }[];
  await expect.poll(async () => (await items()).find((i) => i.id.includes(example))?.views, { timeout: 30_000 }).toContain("breadboard");
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await items()).find((i) => i.id.includes(example))!.id)}&view=breadboard`);
  const state = async () => (await c.call("live.state", {})).state;
  return { c, state, lines: async () => ((await state())?.serial ?? []).map((l) => l.text.trim()), close: () => { c.close(); main.close(); } };
}

test("a temperature is moved while the program runs, then fixed, then a curve; the program reads each", async ({ page }) => {
  test.setTimeout(150_000);
  const s = await open(page, "thermometer");
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /U1/ }).click();
  const card = page.getByTestId("wired-card"), sense = page.getByTestId("sense-temperature");
  await expect(card).toContainText("TMP36");
  const play = async () => { await page.getByTestId("run-play").click(); await expect.poll(async () => (await s.state())?.status, { timeout: 60_000 }).toBe("playing"); };
  const stop = async () => { await page.getByRole("button", { name: "Stop" }).click(); await expect.poll(() => s.state()).toBeNull(); };
  /** What the program last sent, to within the step of the Uno's converter (0.49 °C). */
  const reads = (celsius: number) => expect.poll(async () => Math.abs(Number.parseFloat((await s.lines()).at(-1) ?? "") - celsius), { timeout: 30_000 }).toBeLessThan(0.6);
  await play();
  await expect(sense).toContainText("25 °C");
  await reads(25);
  await page.getByLabel("Temperature at U1", { exact: true }).fill("80");
  await expect(sense).toContainText("80 °C");
  await expect(page.getByTestId("wired-device")).toHaveText("Gives 1300 mV");
  await reads(80);
  await shot(page, "thermometer-80");

  const from = page.getByLabel("Where the temperature at U1 comes from");
  await from.selectOption("fixed");
  await expect(sense).toContainText("Counts from the next start");
  await page.getByLabel("Fixed temperature at U1").fill("-12.5");
  await page.getByLabel("Fixed temperature at U1").press("Enter");
  await expect.poll(async () => (await s.c.call("sources.get", {})).quantities[0]?.source).toEqual({ kind: "fixed", value: -12.5 });
  await stop();
  await play();
  await reads(-12.5);
  await expect(page.getByLabel("Temperature at U1", { exact: true })).toHaveCount(0);

  await page.getByLabel("Curve of the temperature at U1").setInputFiles({ name: "oven run.csv", mimeType: "text/csv", buffer: Buffer.from("time (s),T (°C)\n0,20\n0.5,100\n") });
  await expect(from).toHaveValue("curve");
  await expect(sense).toContainText("the curve oven-run.csv");
  await stop();
  await play();
  await reads(100);
  expect(Math.abs(Number.parseFloat((await s.lines())[0]!) - 20)).toBeLessThan(1);
  await shot(page, "thermometer-curve");
  // A file that can't be read says why, and the one before stays.
  await page.getByLabel("Curve of the temperature at U1").setInputFiles({ name: "bad.csv", mimeType: "text/csv", buffer: Buffer.from("time (s),T (°F)\n0,70\n") });
  await expect(page.getByTestId("viewer").getByRole("alert")).toContainText("°F");
  await expect(sense).toContainText("oven-run.csv");
  await stop();
  s.close();
});

test("a distance is moved in centimetres and the echo follows", async ({ page }) => {
  const s = await open(page, "distance-meter");
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /U1/ }).click();
  await page.getByTestId("run-play").click();
  const slider = page.getByLabel("Distance at U1", { exact: true });
  await expect(slider).toBeVisible({ timeout: 60_000 });
  await slider.fill("1234");
  await expect(page.getByTestId("sense-distance")).toContainText("123.4 cm");
  await expect.poll(async () => Math.abs(Number.parseFloat((await s.lines()).at(-1) ?? "") - 123.4 * (20_000 / 340 / 58)), { timeout: 30_000 }).toBeLessThan(1);
  await shot(page, "distance");
  s.close();
});

test("a heat simulation's result at a place on a part is what the sensor reads", async ({ page }) => {
  test.setTimeout(300_000);
  const s = await open(page, "thermometer"), n = s.c as unknown as { call(m: string, p: unknown): Promise<any> };
  const line = (id: string, from: number[], to: number[]) => ({ id, type: "line", from, to });
  await n.call("niulang.feature.add", { item: "sink", itemTitle: "Heatsink", feature: { feature: "pad", length: 4, sketch: { title: "Bar", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("a", [0, 0], [60, 0]), line("b", [60, 0], [60, 15]), line("c", [60, 15], [0, 15]), line("d", [0, 15], [0, 0])] } } });
  await n.call("niulang.params.set", { item: "sink", material: "aluminium" });
  await n.call("niulang.heat.set", { item: "sink", source: { faces: [0], watts: 3 } });
  const set = await n.call("niulang.heat.set", { item: "sink", air: { h: 30, celsius: 25 } });
  test.skip(!!set.missing, set.missing);
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /U1/ }).click();
  const from = page.getByLabel("Where the temperature at U1 comes from"), sense = page.getByTestId("sense-temperature");
  // Nothing was run yet: it says what to do.
  await from.selectOption("result");
  await expect(sense).toContainText("No part here has a heat simulation that was run");
  await from.selectOption("slider");
  await n.call("niulang.heat.run", { item: "sink" });
  let heat: any;
  await expect.poll(async () => { heat = await n.call("niulang.heat.get", { item: "sink" }); return heat.job?.state === "running" ? "running" : heat.result ? "done" : heat.job?.error; }, { timeout: 200_000, intervals: [1000] }).toBe("done");
  const { coldest } = heat.result.passes.at(-1), { field } = await n.call("niulang.heat.field", { item: "sink" });
  /** What a sensor on it can feel at most: the surface's hottest, not the body's. */
  const hottest = Math.max(...field.celsius);
  // Choosing it and then what there was again keeps the person's own source.
  await s.c.call("sources.set", { ref: "U1", source: { kind: "fixed", value: 30 } });
  await expect(from).toHaveValue("fixed");
  await from.selectOption("result");
  await from.selectOption("fixed");
  await expect(page.getByLabel("Fixed temperature at U1")).toHaveValue("30");
  expect((await s.c.call("sources.get", {})).quantities[0]?.source).toEqual({ kind: "fixed", value: 30 });

  await from.selectOption("result");
  await expect(page.getByLabel("Part whose heat U1 senses")).toContainText("Heatsink, hottest");
  await expect(sense).toContainText("Its hottest place");
  await page.getByRole("button", { name: "Use it" }).click();
  await expect(sense).toContainText("the heat simulation of");
  const play = async () => { await page.getByTestId("run-play").click(); await expect.poll(async () => (await s.state())?.status, { timeout: 60_000 }).toBe("playing"); };
  const reads = (celsius: number) => expect.poll(async () => Math.abs(Number.parseFloat((await s.lines()).at(-1) ?? "") - celsius), { timeout: 30_000 }).toBeLessThan(0.6);
  await play();
  await reads(hottest);
  await shot(page, "heat-source");
  await page.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => s.state()).toBeNull();
  // Another place on the same part.
  await page.getByLabel("Place on the part that U1 senses").fill(coldest.at.join(", "));
  await page.getByRole("button", { name: "Use it" }).click();
  await expect.poll(async () => (await s.c.call("sources.get", {})).quantities[0]?.source).toMatchObject({ kind: "result", cell: "sink", at: coldest.at });
  await play();
  await reads(coldest.celsius);
  await page.getByRole("button", { name: "Stop" }).click();
  await expect.poll(() => s.state()).toBeNull();
  // The part gets more heat: the old answer isn't used for it.
  await n.call("niulang.heat.set", { item: "sink", change: { id: heat.setup.sources[0].id, watts: 6 } });
  await expect(s.c.call("live.start", { program: "thermometer" })).rejects.toThrow(/temperature at U1 has no value: the heat simulation of .* is out of date .* run it again/);
  s.close();
});
