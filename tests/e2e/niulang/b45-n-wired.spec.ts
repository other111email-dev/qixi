/**
 * The breadboard in the 3D window (batch 45 N, Niulang 0257): the knob dimmer opens on one with the run's row, its card
 * sets the knob, a clicked part is selected on the cell for Zhinü's windows; the run plays, lights the LED, pauses and goes
 * back. A schematic with no program has none until someone adds it, and then no run row; a changed schematic offers Update.
 * Its own server, one port up: a whole Qixi, since Niulang's test server has no schematics of Zhinü's.
 * Run: cd tests/e2e && ZHINU_SAFE_MEM=4G NIULANG_E2E_PORT=6245 ../../scripts/safe-run.sh npx playwright test -c niulang/playwright.config.ts --workers=1 b45-n-wired.spec.ts
 * (4 GB: with the two dev servers and the browser, 3 GB ran out in 2 of 6 runs: "Page crashed", "Connection closed".)
 */
import { type ChildProcess, spawn } from "node:child_process";
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

type W = { __niulangWired: { scene: { screenOf(ref: string, body?: string): { x: number; y: number }; lights(): Record<string, number> } } };

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203) + 1, URL_ = `http://localhost:${PORT}`;
let server: ChildProcess, dir: string;
test.beforeAll(async () => {
  test.setTimeout(90_000);
  dir = mkdtempSync(join(tmpdir(), "wired-"));
  const { ZHINU_WORKSPACE: _w, ...env } = process.env;
  const out = openSync(join(dir, "server.log"), "w");
  server = spawn("node", ["apps/qixi/src/main.ts"], { cwd: join(import.meta.dirname, "../../.."), env: { ...env, QIXI_DEV: "1", QIXI_PORT: String(PORT), ZHINU_KB: join(dir, "kb"), ZHINU_CONFIG_DIR: join(dir, "config") }, stdio: ["ignore", out, out], detached: true });
  closeSync(out);
  await expect.poll(() => fetch(`${URL_}/niulang/`).then((r) => r.ok, () => false), { timeout: 60_000 }).toBe(true);
});
// What the server said, and whether it still ran: a closed connection says neither.
test.afterEach(({}, info) => {
  if (info.status !== info.expectedStatus) console.log(`server: ${server.exitCode ?? server.signalCode ?? "running"}\n${readFileSync(join(dir, "server.log"), "utf8").slice(-3000)}`);
});
test.afterAll(async () => {
  try { process.kill(-server.pid!, "SIGTERM"); } catch { /* it has ended */ }
  await expect.poll(() => fetch(URL_).then(() => true, () => false), { timeout: 20_000 }).toBe(false);
  rmSync(dir, { recursive: true, force: true });
});

test("the breadboard is a view in the 3D window, with the run where there is one", async ({ page }) => {
  test.setTimeout(120_000);
  const ws = `${URL_.replace("http", "ws")}/rpc`, join_ = (cell?: string) => connectSession(ws, { kind: "human", id: "Ben" }, WebSocket as never, 10_000, undefined, cell ? { cell } : undefined);
  const main = await join_();
  const { designId: id } = await main.call("examples.add", { id: "knob-dimmer" });
  const row = async (re: RegExp) => ((await (main as unknown as { call(m: string, p: unknown): Promise<unknown> }).call("niulang.items.list", {})) as { id: string; views?: string[] }[]).find((i) => re.test(i.id));
  // The first list reads the engine and the knowledge base cold: over 5 s in a test slot.
  await expect.poll(async () => (await row(/knob-dimmer/))?.views, { timeout: 30_000 }).toContain("breadboard");
  const c = await join_(id);
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await row(/knob-dimmer/))!.id)}&view=breadboard`);
  await page.waitForFunction(() => "D1" in ((window as unknown as W).__niulangWired?.scene.lights() ?? {}), null, { timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Wired up" })).toHaveCount(0);
  await expect(page.getByTestId("breadboard-pane")).toContainText("RV1");
  await expect(page.getByTestId("run-row")).toBeVisible();
  // Where the schematic has it: the run starts it there too. The slider works whether or not the shape can move.
  const card = page.getByTestId("wired-card");
  await expect(card).toContainText("turned to 20 %");
  await page.getByLabel("Turn RV1").fill("0.7");
  await expect(card).toContainText("turned to 70 %");

  const heard = new Promise<string[]>((r) => c.on("selection", (s) => s?.anchors.length && r(s.anchors.map((a) => a.type))));
  const b = (await page.locator(".nl-canvas").first().boundingBox())!;
  const cap = await page.evaluate(() => (window as unknown as W).__niulangWired.scene.screenOf("C1"));
  await page.mouse.click(b.x + cap.x, b.y + cap.y + 4);
  await expect(card).toContainText("C1");
  expect(await heard).toEqual(["symbol"]);

  // The live run, where this computer can build for the Uno.
  const list = await c.call("code.list", {});
  if (!list.noBuild) {
    const light = () => page.evaluate(() => (window as unknown as W).__niulangWired.scene.lights()["D1"]!);
    const state = async () => (await c.call("live.state", {})).state;
    await page.getByTestId("run-play").click();
    // The knob was turned before Play: the run begins with it there.
    await expect.poll(async () => (await state())?.parts["RV1"]?.position, { timeout: 30_000 }).toBeCloseTo(0.7, 1);
    await expect.poll(light, { timeout: 10_000 }).toBeGreaterThan(0.2);
    await page.getByTestId("run-play").click();
    await expect.poll(async () => (await state())?.status).toBe("paused");
    // The slider back to the start of the run: dark, as it was then.
    await page.getByLabel("Time in the run").fill("0.001");
    await expect.poll(async () => (await state())?.t).toBeLessThan(0.01);
    await expect.poll(light).toBeLessThan(0.05);
    await page.getByRole("button", { name: "Stop" }).click();
    await expect.poll(state).toBeNull();
  }

  // The schematic changes: offered, never done by itself; kept arrangements ask first.
  const r2 = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((s) => s.symbols).find((s) => s.annotations.some((a) => a.reference === "R2"))!;
  await c.call("dispatch", { commands: [{ type: "object.delete", args: { uuid: r2.uuid } }], why: "test" });
  const differs = page.getByTestId("wired-differs");
  await expect(differs).toBeVisible();
  await expect(page.getByTestId("breadboard-pane")).toContainText("7 parts");
  await differs.getByRole("button", { name: "Update" }).click();
  await expect(page.getByTestId("breadboard-pane")).toContainText("6 parts");
  await c.call("wiring.write", { wiring: (await c.call("wiring.get", {})).wiring });
  await c.call("undo", {});
  await expect(differs).toContainText("R2");
  await differs.getByRole("button", { name: "Update" }).click();
  await expect(page.getByTestId("breadboard-pane")).toContainText("6 parts");
  await differs.getByRole("button", { name: "Lay out again" }).click();
  await expect(page.getByTestId("breadboard-pane")).toContainText("7 parts");
  c.close();

  // A schematic with no program: no breadboard until it is added, then one with nothing to run.
  const amp = (await main.call("cells.list", {})).find((d) => /ecc83-pp/.test(d.label) || /ecc83/.test(d.id))!;
  const z = await join_(amp.id);
  await z.call("dispatch", { commands: [{ type: "sketch.create", args: { name: "test" } }], why: "test" });
  await expect.poll(async () => (await row(/ecc83/))?.views, { timeout: 15_000 }).toContain("schematic");
  expect((await row(/ecc83/))!.views).not.toContain("breadboard");
  await z.call("wiring.write", { wiring: (await z.call("wiring.get", { fresh: true })).wiring });
  await expect.poll(async () => (await row(/ecc83/))?.views, { timeout: 15_000 }).toContain("breadboard");
  z.close();
  await page.goto(`${URL_}/niulang/?item=${encodeURIComponent((await row(/ecc83/))!.id)}&view=breadboard`);
  await expect(page.getByTestId("breadboard-pane")).toContainText("12 parts", { timeout: 30_000 });
  await expect(page.getByTestId("run-row")).toHaveCount(0);
  main.close();
});
