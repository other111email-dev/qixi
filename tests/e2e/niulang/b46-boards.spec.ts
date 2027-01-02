/**
 * Boards that plug into the breadboard (batch 46 item 5): a Nano whose program runs live, its knob on A6; a Pico, whose
 * program was built elsewhere (D0538). And what an open breadboard does when something changes elsewhere: a new
 * value comes in quietly, another person's kept arrangement is offered, a wrong one is never passed off as right.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6245 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b46-boards.spec.ts
 * B46_SHOTS=<folder>: also takes the report's pictures. B46_PARTS=<a libraries/shared folder with scripts/hobby-parts built
 * in it>: the same with the library's shapes instead of the plain ones.
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, cpSync, mkdtempSync, openSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type LibSymbol, PLUGGED_BOARDS, type PluggedBoardId } from "@zhinu/core";

type W = { __niulangWired: { scene: { lights(): Record<string, number>; railLabels(): string[] } } };
const ROOT = join(import.meta.dirname, "../../.."), SHOTS = process.env.B46_SHOTS, PARTS = process.env.B46_PARTS;
const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "boards-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: ROOT, env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
  if (PARTS) for (const e of readdirSync(PARTS, { withFileTypes: true })) if (e.isDirectory()) cpSync(join(PARTS, e.name), join(dir, "kb/libraries/shared", e.name), { recursive: true });
});
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

const join_ = (id: string, cell?: string) => connectSession(`${URL_.replace("http", "ws")}/rpc`, { kind: "human", id }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined);
/** A test design's breadboard, kept, open in Niulang. */
async function open(page: Page, fixture: string, fill?: (c: Awaited<ReturnType<typeof join_>>) => Promise<void>, built?: string) {
  const main = await join_("Ben");
  if (fill) await main.call("cell.create", { name: fixture });
  const id = (await main.call("cells.list", {})).find((d) => d.id.endsWith(fixture))!.id, c = await join_("Ben", id);
  await fill?.(c);
  // Niulang lists cells by their README, which a new cell has none of yet.
  if (fill) writeFileSync(join(dir, "kb/projects", `${fixture}.cell`, "README.md"), `---\nid: ${fixture}\nkind: cell\nschemaVersion: 3\ntitle: ${fixture}\n---\n\n# ${fixture}\n`);
  // An edit gives the test design a folder in the knowledge base.
  await c.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "test" } }], why: "test" });
  const row = async () => ((await (main as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.items.list", {})) as { id: string; views?: string[] }[]).find((i) => i.id.replace(/_/g, "-").includes(fixture.replace(/_/g, "-")));
  await expect.poll(async () => (await row())?.views, { timeout: 30_000 }).toContain("schematic");
  await c.call("wiring.write", { wiring: (await c.call("wiring.get", { fresh: true })).wiring });
  await expect.poll(async () => (await row())?.views, { timeout: 30_000 }).toContain("breadboard");
  if (built) await c.call("code.load", { program: "loaded", path: built });
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await row())!.id)}&view=breadboard`);
  await page.waitForFunction(() => "D1" in ((window as unknown as W).__niulangWired?.scene.lights() ?? {}), null, { timeout: 30_000 });
  if (PARTS) await expect(page.getByTestId("breadboard-pane").getByRole("button", { name: /^A1/ })).not.toContainText("plain", { timeout: 120_000 });
  main.close();
  return c;
}
async function shots(page: Page, name: string) {
  if (!SHOTS) return;
  await expect(page.getByTestId("wired-reading")).toHaveCount(0, { timeout: 240_000 });
  for (const scheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: scheme });
    await page.waitForTimeout(800);
    await page.screenshot({ path: join(SHOTS, `${name}-${scheme}${PARTS ? "-library" : ""}.png`) });
  }
}

test("a Nano on the breadboard runs its program; changes made elsewhere are taken or offered", async ({ page }) => {
  test.setTimeout(PARTS ? 500_000 : 150_000);
  const c = await open(page, "nano_knob"), pane = page.getByTestId("breadboard-pane"), differs = page.getByTestId("wired-differs");
  await expect(pane).toContainText("Arduino_Nano");
  await expect(differs).toHaveCount(0);
  await shots(page, "nano");

  // A value changed in the schematic: in the list at once, with nothing to say about the build.
  const uuid = async (ref: string) => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.annotations.some((a) => a.reference === ref))!.uuid;
  await c.call("dispatch", { commands: [{ type: "symbol.setField", args: { uuid: await uuid("R1"), name: "Value", value: "470" } }], why: "test" });
  await expect(pane.getByRole("button", { name: /^R1/ })).toContainText("470");
  await expect(differs).toHaveCount(0);

  // Ann keeps another arrangement: this window goes on showing its own, and says that it is out of date.
  const ann = await join_("Ann", (await c.call("cells.list", {})).find((d) => d.id.includes("nano"))!.id);
  const v = await ann.call("wiring.get", {});
  const moved = { ...v.wiring, wires: v.wiring.wires.map((w, i) => (i ? w : { ...w, colour: "#8e44ad" })) };
  await ann.call("wiring.write", { wiring: moved, baseHash: v.hash! });
  await expect(differs).toContainText("Ann kept another arrangement");
  await differs.getByRole("button", { name: "Update" }).click();
  await expect(differs).toHaveCount(0);
  ann.close();

  // The live run, where this computer can build for the Nano.
  await c.call("code.write", { program: "nano-knob", files: { "nano-knob.ino": readFileSync(join(ROOT, "fixtures/firmware/nano-knob.ino"), "utf8") } });
  if (!(await c.call("code.list", {})).noBuild) {
    await c.call("code.build", { program: "nano-knob" });
    await expect(page.getByTestId("run-play")).toBeEnabled();
    await page.getByLabel("Turn RV1").fill("0.9");
    await page.getByTestId("run-play").click();
    const light = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.lights()["D1"]!);
    await expect.poll(light, { timeout: 30_000 }).toBeGreaterThan(0.2);
    await expect(pane.getByRole("button", { name: /KNOB/ })).toContainText("4.50 V");
    await shots(page, "nano-live");
    await page.getByLabel("Turn RV1").fill("0");
    await expect.poll(light, { timeout: 10_000 }).toBeLessThan(0.05);
    // Paused while it is lit, then in a window of its own: still lit there.
    await page.getByLabel("Turn RV1").fill("0.9");
    await expect.poll(light, { timeout: 10_000 }).toBeGreaterThan(0.2);
    await page.getByTestId("run-play").click();
    await expect.poll(async () => (await c.call("live.state", {})).state?.status).toBe("paused");
    await page.evaluate(() => { const w = window as unknown as W & { before: unknown }; w.before = w.__niulangWired.scene; });
    const popup = page.waitForEvent("popup");
    await page.locator(".dv-groupview").filter({ has: page.locator(".dv-tab", { hasText: "3D" }) }).getByRole("button", { name: "Pop out", exact: true }).dispatchEvent("click");
    await popup;
    // The new window has a 3D scene of its own.
    await expect.poll(() => page.evaluate(() => { const w = window as unknown as W & { before: unknown }; return w.__niulangWired.scene !== w.before; }), { timeout: 20_000 }).toBe(true);
    await expect.poll(light, { timeout: 10_000 }).toBeGreaterThan(0.2);
  }
  c.close();
});

test("a Pico is wired up, and a program loaded for it plays: its button lights the LED", async ({ page }) => {
  test.setTimeout(PARTS ? 500_000 : 120_000);
  const c = await open(page, "pico_button", undefined, join(ROOT, "fixtures/firmware/pico/knob.uf2"));
  await expect(page.getByTestId("wired-differs")).toHaveCount(0);
  const led = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.lights()["D1"] ?? 0);
  await page.getByTestId("run-play").click();
  await expect.poll(async () => (await c.call("live.state", {})).state?.status, { timeout: 30_000 }).toBe("playing");
  expect(await led()).toBeLessThan(0.05);
  await c.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
  await expect.poll(led, { timeout: 15_000 }).toBeGreaterThan(0.1);
  await c.call("live.do", { do: "stop" });
  await page.getByText(/^\d+ notes?$/).click();
  await expect(page.locator(".nl-wired-foot")).toContainText("the board's thickness (1 mm) is what shops say");
  await shots(page, "pico");
  c.close();
});

// KiCad has no symbols for these two: drawn here with the makers' pin names, two LEDs on them. For looking at.
for (const [id, value, pins] of [["esp32-devkitc-v4", "ESP32-DevKitC V4", ["IO25", "IO26"]], ["nucleo-l432kc", "NUCLEO-L432KC", ["D9", "A0"]], ["pico", "RaspberryPi_Pico", ["GP14", "GP15"]]] as const) test(id === "pico" ? "a knob on 5 V at a Pico's pin is said on the picture, and 3.3 V and 5 V are told apart" : `pictures of the ${value}`, async ({ page }) => {
  test.skip(!SHOTS && id !== "pico", "only for the report's pictures (B46_SHOTS)");
  test.setTimeout(PARTS ? 500_000 : 120_000);
  const c = await open(page, `board-${id}`, async (c) => {
    const sheet = (await c.call("state.get", {}))!.project.rootFile, commands: unknown[] = [];
    const pin = (number: string, name: string, x: number, y: number) => ({ number, name, type: "passive", at: { x, y }, angle: 0, length: 2.54, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 0, bodyStyle: 0 });
    const place = (lib: string, ref: string, val: string, x: number, y: number, list: [string, string, string?][]) => {
      const libSymbol = { libId: lib, fields: { Reference: ref.replace(/\d+$/, ""), Value: val }, power: "none", unitCount: 1, pinNames: { offset: 0, hidden: false }, pinNumbersHidden: false, graphics: [], pins: list.map(([n, name], i) => pin(n, name, 0, i * 2.54)) } as unknown as LibSymbol;
      commands.push({ type: "symbol.place", args: { sheet, libSymbol, at: { x, y }, rotation: 0, fields: { Reference: ref, Value: val } } });
      list.forEach(([, , net], i) => { if (net) for (const s of [1, -1]) commands.push({ type: "label.add", args: { sheet, kind: "local", text: net, at: { x, y: y + s * i * 2.54 } } }); });
    };
    const on: Record<string, string> = { GND: "GND", "5V": "+5V", [pins[0]]: "LED1", [pins[1]]: "LED2", ...(id === "pico" ? { "3V3": "+3V3", VBUS: "+5V", GP26: "WIPER" } : {}) };
    place("mine:board", "A1", value, 25.4, 101.6, PLUGGED_BOARDS[id as PluggedBoardId].pins.map((p) => [String(p.number), p.point.replace(/^(GND|RESET)\d$/, "$1"), on[p.point]]));
    [1, 2].forEach((n) => {
      place("Device:R", `R${n}`, "330", 76.2 + n * 25.4, 50.8, [["1", "~", `LED${n}`], ["2", "~", `X${n}`]]);
      place("Device:LED", `D${n}`, n === 1 ? "LED_Green" : "LED", 76.2 + n * 25.4, 101.6, [["1", "K", "GND"], ["2", "A", `X${n}`]]);
    });
    if (id === "pico") {
      place("Device:R_Potentiometer", "RV1", "10k", 152.4, 50.8, [["1", "1", "+5V"], ["2", "2", "WIPER"], ["3", "3", "GND"]]);
      place("Device:C_Polarized", "C1", "47uF", 152.4, 101.6, [["1", "~", "+3V3"], ["2", "~", "GND"]]);
    }
    await c.call("dispatch", { commands: commands as never, why: "test" });
  });
  await expect(page.getByTestId("wired-differs")).toHaveCount(0);
  if (id === "pico") {
    await expect(page.getByTestId("wired-danger")).toHaveText("Check A1's GP26: up to 5 V can get there from +5V through RV1, and Raspberry Pi Pico's pins are for 0 to 3.3 V");
    expect((await page.evaluate(() => (window as unknown as W).__niulangWired.scene.railLabels())).sort()).toEqual(expect.arrayContaining(["5 V", "GND"]));
    const nets = page.getByTestId("breadboard-pane");
    await expect(nets).toContainText("3.3 V");
  } else await expect(page.getByTestId("wired-danger")).toHaveCount(0);
  await shots(page, id === "pico" ? "voltages" : id);
  c.close();
});
