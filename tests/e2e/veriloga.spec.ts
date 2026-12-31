/**
 * Verilog-A models (D0122, D0132) in a real browser: an agent writes the
 * crystal's Verilog-A model (the person's OpenVAF compiles it, its datasheet
 * checks pass), the design's narrow AC sweep through the crystal opens in the
 * Plot tab on a linear frequency axis, the DC rails (no AC signal) don't
 * stretch the dB scale to -6000 dB, and the model's internal nodes are listed
 * under Y1, not as nets. Skips without ngspice or OpenVAF, or with the
 * sim-models add-on off.
 */
import { expect, type Locator, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { crystal } from "../../fixtures/sim-models/veriloga.ts";
import { addonsOn, offReason } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "va-e2e", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };

/** The x scale's distribution (1 linear, 3 log) and each y range, from the uPlots the tab exposes for tests. */
const scales = (plot: Locator) =>
  plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number; distr?: number }> }> };
    return Object.values(box.zhinuPlots).map((u) => ({ xDistr: u.scales.x!.distr ?? 1, y: Object.entries(u.scales).filter(([k]) => k.includes("|")).map(([, s]) => [s.min, s.max] as [number, number]) }));
  });

test("an agent's Verilog-A crystal: checks pass, its AC sweep in the Plot tab on a linear axis with sane dB, its nodes under Y1", async ({ page }) => {
  test.skip(!addonsOn("sim-models"), offReason("sim-models"));
  const c = await connectSession(RPC, agent, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_veriloga" });
  const status = await c.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed");
  test.skip(!status.openvaf?.available, "OpenVAF isn't installed");

  const { why_this_form, ...rest } = crystal;
  const w = await c.call("sim.model.write", { ...rest, whyThisForm: why_this_form } as never);
  expect(w.validation?.pass, w.validateError ?? JSON.stringify(w.validation)).toBe(true);
  expect(w.model.usable).toBe(true);

  await page.goto("/?design=fixture/sim_veriloga");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/sim_veriloga"], [data-design="sim_veriloga"])')).toBeVisible({ timeout: 15_000 });
  const { run } = await c.call("sim.run", { sim: "xtal", analysis: { kind: "ac", sweep: "lin", points: 2001, start: "15.993Meg", stop: "16.003Meg" } });
  expect(run.error).toBeUndefined();
  expect(run.models.find((m) => m.ref === "Y1")?.source).toBe("library");
  await c.call("view.openTab", { tab: "plot", file: `${run.dir}/out.raw`, title: "xtal" });

  const plot = page.locator(".plot-panel");
  await expect(plot).toBeVisible({ timeout: 15_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
  const tree = plot.getByRole("tree", { name: "Signals" });
  // The crystal model's internal nodes belong to Y1, not to the nets.
  await expect(tree.getByRole("checkbox", { name: "V(XY1.n1#m1) dB" })).toBeAttached();
  await expect(tree).not.toContainText("n.xy1");
  await tree.getByRole("checkbox", { name: "V(/XA)" }).check();
  await expect.poll(async () => (await scales(plot)).length).toBeGreaterThan(0);
  await plot.screenshot({ path: "test-results/veriloga-crystal.png" });
  for (const s of await scales(plot)) {
    expect(s.xDistr, "a linear sweep on a linear axis").toBe(1);
    for (const [min] of s.y) expect(min, "no -6000 dB from DC rails").toBeGreaterThan(-200);
  }
  c.close();
});
