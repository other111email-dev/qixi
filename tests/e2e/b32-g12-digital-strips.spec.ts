/**
 * Batch 32 g12 (D0510): the Plot's digital strips. A CD4011-style NAND oscillator of generic NAND2 gates, run with
 * their functional (XSPICE) entries, opens in the Plot: the capacitor's node and the gate outputs (analog, V) in one
 * strip, the digital nodes (high / low / X, as steps) in another, on one time axis (D0123, D0505). The digital
 * strip's range is fixed round 0 and 1, its readout says 0 / 1 / X / Z. Screenshots go to
 * tests/e2e/shots/batch-32/g12-shots/.
 *
 * Restores in afterEach: the cell it made (removed with its folder), the cell that was open.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, parseVcd, pinLocation, type Prefs, type SessionClient } from "@zhinu/core";
import { HAS_NGSPICE, NO_NGSPICE } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = join(import.meta.dirname, "shots/batch-32/g12-shots");
const CELL = "g12-nand-osc";

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

let c: SessionClient | undefined;
let made: string | undefined;
let prefsBefore: Prefs | undefined;
/** The cell open before the test (put back afterwards; review fix: not always fixture/sim_rc). */
let openBefore: string | undefined;

test.afterEach(async () => {
  // Remove the cell this spec made (its folder, its runs), put Recent and the Workspace back (as g8's spec does).
  if (openBefore) await c?.call("cell.open", { id: openBefore }).catch(() => undefined);
  if (c && made) await c.call("files.delete", { paths: [made], root: "kb", why: "b32-g12 spec cleanup", confirm: true }).catch(() => undefined);
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  made = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
});

test("a functional NAND oscillator's run: digital strips beside the analog ones, on one time axis", async ({ page }) => {
  test.skip(!HAS_NGSPICE, NO_NGSPICE);
  test.setTimeout(120_000);
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  const kb = await kbOf(c);
  const { designId } = await c.call("cell.create", { name: `${CELL}-${Date.now().toString(36)}` });
  made = (await c.call("sim.model.entries", { cell: designId })).dir;
  const parts: [string, string | undefined, number, number][] = [["NAND2", undefined, 50.8, 50.8], ["NAND2", undefined, 101.6, 50.8], ["R", "100k", 76.2, 101.6], ["R", "1Meg", 25.4, 101.6], ["C", "10n", 127, 101.6]];
  for (const [cell, value, x, y] of parts) await c.call("libraries.place", { library: "generic", cell, ...(value ? { parameters: { value } } : {}), at: { x, y } });
  let project = (await c.call("state.get", {}))!.project;
  const nets: Record<string, string[]> = { IN: ["U1.1", "U1.2", "R2.2"], NX: ["R1.1", "R2.1", "C1.2"], N1: ["U1.4", "U2.1", "U2.2", "R1.2"], N2: ["U2.4", "C1.1"], VDD: ["U1.5", "U2.5"], GND: ["U1.3", "U2.3"] };
  const sym = (ref: string) => Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === ref)!.uuid;
  await c.call("dispatch", { commands: [
    ...Object.entries(nets).flatMap(([net, pins]) => pins.map((rp) => {
      const [ref, pin] = rp.split(".");
      return { type: "label.add" as const, args: { sheet: project.rootFile, kind: "local" as const, text: net, at: pinLocation(project, ref!, pin!)!.at } };
    })),
    { type: "symbol.setField", args: { uuid: sym("U1"), name: "Zhinu.Sim.Model", value: "generic-nand2:functional" } },
    { type: "symbol.setField", args: { uuid: sym("U2"), name: "Zhinu.Sim.Model", value: "generic-nand2:functional" } },
    { type: "symbol.setField", args: { uuid: sym("U1"), name: "Value", value: "CD4011B" } },
    { type: "symbol.setField", args: { uuid: sym("U2"), name: "Value", value: "CD4011B" } },
  ] });
  project = (await c.call("state.get", {}))!.project;
  const r = await c.call("sim.run", { text: "VGND /GND 0 DC 0\nVDD /VDD 0 DC 5\n.ic v(/NX)=1\n.tran 2u 6m uic", facts: false, overlays: false });
  expect(r.run.error).toBeUndefined();
  const runDir = (r.run.dir ?? "").replace(/^sims\//, "");
  expect(runDir).not.toBe("");
  // The run's out.raw, as the Plot names a knowledge base file (Q0016: <cell>/views/simulation/<run>/).
  const raw = `${made}/views/simulation/${runDir}/out.raw`;
  // It oscillates: the digital node N1 goes high and low many times (the X of the first steps aside).
  const n1 = parseVcd(readFileSync(join(kb, made!, "views/simulation", runDir, "digital.vcd"), "utf8")).find((x) => /^\/?n1(__d\w*)?$/i.test(x.name));
  expect(n1).toBeDefined();
  expect(n1!.v.filter((v) => v === "1").length).toBeGreaterThan(2);
  expect(n1!.v.filter((v) => v === "0").length).toBeGreaterThan(2);

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.evaluate((kbFile) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", kbFile, title: "NAND oscillator" } })), raw);
  const plot = page.locator(".plot-panel");
  await expect(plot).not.toHaveAttribute("data-traces", "0", { timeout: 20_000 });
  // Show the capacitor's node, U2's output and the digital nodes: the window forms strips by unit (D0501).
  const box = plot.getByRole("complementary", { name: "Signals and legend" });
  await expect(box.getByRole("treeitem").filter({ hasText: "Digital" }).first()).toBeVisible();
  const show = async (name: string) => {
    await box.getByRole("searchbox", { name: "Search signals" }).fill(name);
    const cb = box.getByRole("checkbox", { name, exact: true }).first();
    await cb.check();
    await box.getByRole("searchbox", { name: "Search signals" }).fill("");
  };
  for (const n of ["V(/NX)", "V(/N2)", "D(/IN)", "D(/N1)"]) await show(n);
  // Its default signals stay too: a strip of volts, one of amps, the digital one.
  await expect.poll(async () => Number(await plot.getAttribute("data-strips")), { timeout: 10_000 }).toBeGreaterThanOrEqual(2);
  const ranges = await plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number }> }> };
    return Object.values(box.zhinuPlots).map((u) => Object.fromEntries(Object.entries(u.scales).map(([k, s]) => [k, [s.min, s.max]])));
  });
  // One strip's y is the fixed digital range; both share the run's time axis.
  expect(ranges.some((sc) => Object.entries(sc).some(([k, v]) => k !== "x" && v[0] === -0.25 && v[1] === 1.25))).toBe(true);
  expect(new Set(ranges.map((sc) => JSON.stringify(sc["x"]))).size).toBe(1);
  await plot.screenshot({ path: join(SHOTS, "g12-plot-digital-strips.png") });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
  await plot.screenshot({ path: join(SHOTS, "g12-plot-digital-strips-maximised.png") });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
});
