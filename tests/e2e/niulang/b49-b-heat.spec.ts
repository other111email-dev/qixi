/**
 * A circuit that warms its own sensor (batch 49 item 5): a small plate is worked out over time in Niulang by the real solver, the
 * TMP36's card says that R1 is what heats it, and the program on the Uno switches R1 by what the TMP36 feels. Going back
 * in time gives the same numbers. Needs Gmsh and CalculiX; skipped without. The plate, its cooling and the air are the
 * test's own values.
 *
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=5G ZHINU_E2E_SKIP_PREVIEW=1 NIULANG_E2E_PORT=6520 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b49-b-heat.spec.ts
 * Pictures, light and dark, with B49_SHOTS=<folder>.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, copyFileSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B49_SHOTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.use({ actionTimeout: 15_000 });
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "b49-b-"));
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
/** Light, then dark. */
const shots = async (page: Page, name: string) => {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  const theme = page.getByRole("combobox", { name: "Theme" });
  for (const t of ["dark", "light"]) {
    await theme.selectOption(t);
    await page.waitForTimeout(600);
    await page.screenshot({ path: join(SHOTS, `${name}-${t}.png`) });
  }
};

test("a resistor warms the plate its sensor sits on, and the program switches it", async ({ page }) => {
  test.setTimeout(400_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`, as = (on?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 30_000, undefined, on ? { cell: on } : undefined);
  const main = await as(), id = (await main.call("cells.list", {})).find((d) => d.id.endsWith("uno_thermostat"))!.id, c = await as(id);
  const n = c as unknown as { call(m: string, p: unknown): Promise<any> };

  // The program, committed built, so that no Arduino tools are needed.
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "test" } }], why: "test" });
  const FW = join(ROOT, "fixtures/firmware"), program = "thermostat";
  const made = await c.call("code.write", { program, title: "Thermostat", main: `${program}.ino`, files: { [`${program}.ino`]: readFileSync(join(FW, `${program}.ino`), "utf8") } });
  const json = join(dir, "kb", (readdirSync(join(dir, "kb"), { recursive: true }) as string[]).find((f) => f.endsWith(`code/${program}/code.json`))!), at = join(json, "..");
  mkdirSync(join(at, "build"), { recursive: true });
  for (const e of ["hex", "elf"]) copyFileSync(join(FW, `${program}.${e}`), join(at, "build", `${program}.${e}`));
  writeFileSync(json, JSON.stringify({ ...(JSON.parse(readFileSync(json, "utf8")) as object), build: { ok: true, at: "2026-12-25T00:00:00.000Z", sourceHash: made.sourceHash, tool: "committed with the test", hex: `build/${program}.hex`, elf: `build/${program}.elf`, problems: [] } }));
  await c.call("wiring.write", { wiring: (await c.call("wiring.get", { fresh: true })).wiring });

  // The plate, 8 × 5 × 0.3 mm of aluminium so that it warms in seconds, its heat on one face, and how it warms up.
  const line = (k: string, from: number[], to: number[]) => ({ id: k, type: "line", from, to });
  await n.call("niulang.feature.add", { item: "plate", itemTitle: "Heater plate", feature: { feature: "pad", length: 0.3, sketch: { title: "Plate", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [line("a", [0, 0], [8, 0]), line("b", [8, 0], [8, 5]), line("c", [8, 5], [0, 5]), line("d", [0, 5], [0, 0])] } } });
  await n.call("niulang.params.set", { item: "plate", material: "aluminium" });
  await n.call("niulang.heat.set", { item: "plate", source: { faces: [0], watts: 0.05 }, time: {} });
  const set = await n.call("niulang.heat.set", { item: "plate", air: { h: 10, celsius: 25 } });
  test.skip(!!set.missing, set.missing);
  await n.call("niulang.heat.run", { item: "plate" });
  await expect.poll(async () => { const h = await n.call("niulang.heat.get", { item: "plate" }); return h.job?.state === "running" ? "running" : h.result ? "done" : (h.job?.error ?? JSON.stringify(h.blocked ?? h)); }, { timeout: 250_000, intervals: [1000] }).toBe("done");

  const items = async () => (await n.call("niulang.items.list", {})) as { id: string; views?: string[] }[];
  const row = async () => (await items()).find((i) => i.id.replaceAll("-", "_").endsWith("uno_thermostat"));
  await expect.poll(async () => (await row())?.views, { timeout: 30_000 }).toContain("breadboard");
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await row())!.id)}&view=breadboard`);
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /U1/ }).click();
  const sense = page.getByTestId("sense-temperature");
  await page.getByLabel("Where the temperature at U1 comes from").selectOption("result");
  await expect(page.getByLabel("Part whose heat U1 senses")).toContainText("Heater plate, hottest");
  await page.getByLabel(/^How warm/).selectOption("time");
  await page.getByLabel(/^What makes the heat/).selectOption({ label: "what R1 gives off" });
  await shots(page, "choose");
  await page.getByRole("button", { name: "Use it" }).click();
  await expect.poll(async () => (await c.call("sources.get", {})).quantities[0]?.source).toMatchObject({ kind: "result", cell: "plate", time: { from: [{ ref: "R1" }] } });
  await expect(sense).toContainText("R1 gives off its heat");

  await page.getByTestId("run-play").click();
  await expect(page.getByTestId("sense-warmed")).toContainText(/Warmed by R1, which gives off [78]\d mW/, { timeout: 60_000 });
  await c.call("live.do", { do: "pause" });
  const look = async () => { const s = (await c.call("live.state", {})).state!; return { t: s.t, celsius: s.parts["U1"]!.device!.senses![0]!.value, warmed: s.parts["U1"]!.device!.senses![0]!.warmed![0]!, serial: s.serial.map((l) => l.text.trim()) }; };
  // Ahead, as fast as it goes: it has got past 40 °C and the program has switched R1 off.
  const ahead = async (t: number) => { for (let k = 0; k < 20 && (await look()).t < t - 1e-3; k++) await c.call("live.do", { do: "ahead", t }); return look(); };
  const first = await ahead(8);
  expect(first.serial.at(-1)).toMatch(/off$/);
  expect(first.warmed.watts).toBeLessThan(1e-4);
  await expect(sense).toContainText(`${Math.floor(first.celsius)}`);
  const later = await ahead(18);
  expect(later.serial.some((x) => x.endsWith("heating"))).toBe(true);
  expect(later.celsius).toBeGreaterThan(34);
  expect(later.celsius).toBeLessThan(44);
  await shots(page, "running");
  // Back: the same numbers.
  await c.call("live.do", { do: "seek", t: first.t });
  const back = await look();
  expect(back.t).toBeCloseTo(first.t, 6);
  expect(back.celsius).toBe(first.celsius);
  expect(back.serial).toEqual(first.serial);
  await ahead(18);
  // R1 gets another name: the card still knows what heats the plate, and has nothing new to use.
  const r1 = (await c.call("sources.results", {})).heaters!.find((x) => x.ref === "R1")!, maker = page.getByLabel(/^What makes the heat/);
  await expect(maker.locator("option:checked")).toHaveText("what R1 gives off");
  await c.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.part, name: "Reference", value: "R7" } }], why: "test" });
  await expect.poll(async () => (await c.call("sources.results", {})).heaters!.map((x) => x.ref)).toEqual(["R7"]);
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /^R/ }).click();
  await page.getByTestId("breadboard-pane").getByRole("button", { name: /U1/ }).click();
  await expect(maker.locator("option:checked")).toHaveText("what R7 gives off");
  await expect(page.getByRole("button", { name: "Use it" })).toHaveCount(0);
  await c.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: r1.part, name: "Reference", value: "R1" } }], why: "test" });
  // Zhinü's Plot shows both first: what the sensor feels and what warms it.
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(`${URL_}/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: {} })));
  const w = page.getByTestId("code-window");
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await w.getByRole("button", { name: "Plot", exact: true }).click();
  await expect(page.locator(".live-plot")).toContainText("U1", { timeout: 30_000 });
  await expect(page.locator(".live-plot")).toContainText("R1 gives off");
  await shots(page, "plot");
  if (SHOTS) {
    const [temp, power] = (await c.call("live.traces", { from: 0, to: 18, names: ["temperature(U1)", "power(R1)"], points: 600 })).traces;
    writeFileSync(join(SHOTS, "traces.json"), JSON.stringify({ temp, power }));
  }
  c.close();
  main.close();
});
