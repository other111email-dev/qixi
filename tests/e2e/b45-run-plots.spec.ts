/**
 * After a Run, the outputs ticked Plot open by themselves (batch 45, Ben: "didn't seem to work"): a strip each, digital-looking
 * ones as a solid line, and the next Run's take the same window. ZHINU_E2E_SHOTS=<folder> keeps screenshots.
 */
import { byCell } from "./cell-id.ts";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { connectSession, newSimText, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const opened: SessionClient[] = [];
test.afterEach(() => { for (const c of opened.splice(0)) c.close(); });

test("a run's ticked signals open in one Plot window, digital ones as lines", async ({ page }) => {
  test.setTimeout(90_000);
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  opened.push(c);
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  await c.call("cell.open", { id: "fixture/sim_verilog" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `run_plots_${Date.now().toString(36)}`, project, ref: "run plots e2e" });
  await c.call("cell.open", { id: cell });
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: newSimText("tran", { analysis: { kind: "tran", step: "10n", stop: "20u" } }) } } as never });
  const out = (name: string, plot: boolean) => ({ op: "output.set", output: { test: "tran", name, kind: "signal", expr: `/${name}`, plot } }) as never;
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }, out("CLK", true), out("RST", true), out("VCC", false)], why: "e2e" });

  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const run = page.locator(".simw").getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true });
  await run.click();
  const plot = page.locator(".plot-panel");
  await expect(plot.locator(".uplot")).toHaveCount(2, { timeout: 45_000 });
  await expect(plot.locator(".plot-key-glyph")).toHaveCount(0);
  // Beside the other windows the Plot is narrow: the curves get the room, the signal list is a click away.
  await expect.poll(async () => (await plot.locator(".uplot").first().boundingBox())!.width).toBeGreaterThan(250);
  const signals = plot.getByRole("button", { name: "Signals", exact: true });
  await expect(signals).toHaveAttribute("aria-pressed", "false");
  await signals.click();
  await expect(plot.locator(".plot-signals")).toBeVisible();
  await signals.click();
  await expect(plot.locator(".plot-signals")).toHaveCount(0);
  const dir = process.env["ZHINU_E2E_SHOTS"];
  if (dir) await page.screenshot({ path: join(dir, "run-plots.png") });

  // The next Run's curves take that window's place.
  const history = page.locator(".simw").getByLabel("History");
  await run.click();
  await expect(history.locator("option")).toHaveCount(2, { timeout: 45_000 });
  await expect(plot.locator(".uplot")).toHaveCount(2, { timeout: 45_000 });
  await expect(page.locator(".dv-tab", { hasText: /^Plot/ })).toHaveCount(1);
});

test("Plot all beside the other windows of a first visit: the curves get the room, the signal list is a click away (batch 49)", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1360, height: 900 });
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  opened.push(c);
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  await c.call("cell.open", { id: "fixture/sim_verilog" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `first_plot_${Date.now().toString(36)}`, project, ref: "first plot e2e" });
  await c.call("cell.open", { id: cell });
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: newSimText("tran", { analysis: { kind: "tran", step: "10n", stop: "20u" } }) } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }] as never, why: "e2e" });
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  await page.locator(".simw").getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  await page.locator(".simw").getByRole("button", { name: "Plot all", exact: true }).click({ timeout: 45_000 });
  const plot = page.locator(".plot-panel");
  await expect(plot.locator(".uplot").first()).toBeVisible({ timeout: 45_000 });
  const wide = (await plot.boundingBox())!.width;
  expect(wide).toBeLessThan(440); // else this looks at another layout than a first visit's
  await expect.poll(async () => (await plot.locator(".uplot").first().boundingBox())!.width).toBeGreaterThan(wide * 0.85);
  await expect(plot.locator(".plot-signals")).toHaveCount(0);
  const dir = process.env["ZHINU_E2E_SHOTS"];
  if (dir) await page.screenshot({ path: join(dir, "first-plot.png") });
  await plot.getByRole("button", { name: "Signals", exact: true }).click();
  await expect(plot.locator(".plot-signals")).toBeVisible();
});
