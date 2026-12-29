/**
 * Simulate (PLAN §5.11, D0097–D0099, D0124) in the Simulation window (batch 31 f12, D0504) in a real browser: Run adds
 * a stand-in for a part with no model to the cell and says so (no dropdowns), each Run is a run folder with its
 * points (Qixi Q0016), a transient point opens in the Plot from the Results; a test's analysis line is edited in the
 * Data View and the file's other lines stay as written; the info card's Model shows a part's model.
 * Each test works on a copy of a fixture in the (throwaway) knowledge base: a cell needs a folder there to have a
 * simulation view. Skipped when ngspice isn't installed (program or library).
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, newSimText, type Prefs, type SessionClient, simForm } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

// Every connection a test opens is closed after it, even when it fails or skips (batch-6 A); Recent and the Workspace
// go back as they were (importing and opening cells adds to them).
const opened: SessionClient[] = [];
let prefsBefore: Prefs | undefined;
test.afterEach(async () => {
  if (opened[0] && prefsBefore) await opened[0].call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  prefsBefore = undefined;
  for (const c of opened.splice(0)) c.close();
});

/** A copy of a fixture as a cell of the knowledge base, open in the page and in `c`. */
async function openCopy(page: Page, fixture: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  prefsBefore ??= await c.call("prefs.get", {});
  await c.call("cell.open", { id: fixture });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `${fixture.split("/").pop()}_${Date.now().toString(36)}`, project, ref: "simulate e2e" });
  await c.call("cell.open", { id: cell });
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  return { c, cell };
}

/** A test file with this analysis line, in the setup. */
async function addTest(c: SessionClient, name: string, line: string, extra: string[] = []) {
  const base = newSimText(name);
  const lines = base.split("\n");
  lines[simForm(base).analysisLine!] = [line, ...extra].join("\n");
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name, text: lines.join("\n") } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name } }], why: "e2e" });
}

async function openWindow(page: Page) {
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await expect(w.getByLabel("Data View")).toBeVisible();
  return w;
}
const run = async (page: Page) => {
  const w = page.locator(".simw");
  await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  await expect(w.getByLabel("History")).toContainText("1 point", { timeout: 30_000 });
  await expect(w.getByLabel("History")).not.toContainText("running", { timeout: 30_000 });
};

test("Run adds stand-ins and says so; a run folder with its point; a transient point opens in the Plot", async ({ page }) => {
  const { c } = await openCopy(page, "fixture/sim_opamp");
  const status = await c.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed");
  await addTest(c, "op", ".op");

  const w = await openWindow(page);
  // No per-part dropdowns, no netlist buttons (D0124).
  await expect(w.locator("select[aria-label^='Stand-in for']")).toHaveCount(0);
  await expect(w.getByRole("button", { name: "Export SPICE netlist" })).toHaveCount(0);
  await expect(w.getByRole("note", { name: "Parts left out" })).toContainText("U1 has no model, left out Ask");

  await run(page);
  // U1 (LM2904) got the ideal op-amp stand-in, as part of the cell, and the window says so.
  await expect(w.getByRole("note", { name: "Stand-in models" })).toContainText("U1 uses a stand-in model Ask");
  // No model chosen: Ask shows the details in place (D0158).
  await w.getByRole("note", { name: "Stand-in models" }).getByRole("button", { name: "Ask" }).click();
  await expect(w.getByLabel("Stand-in models: details")).toContainText(/U1 uses a stand-in \(Op-amp.*added by Zhinü: you may want to inspect these/);
  await expect(w.getByRole("button", { name: "U1: show it on the schematic" }).first()).toBeVisible();
  const state = await c.call("state.get", {});
  const u1 = Object.values(state!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "U1")!;
  expect(u1.fields["Zhinu.Sim.StandIn"]).toBe("opamp");
  // One Run, one folder with its point (Q0016).
  const runs = (await c.call("sim.runs.list", {})).runs;
  expect(runs[0]!.record).toMatchObject({ points: 1, state: "done", tests: ["op"] });

  // Transient on the RC: a point opens in the Plot from the Results.
  const rc = await openCopy(page, "fixture/sim_rc");
  await addTest(rc.c, "tran", ".tran 10u 5m");
  await rc.c.call("sim.setup.edit", { ops: [{ op: "output.set", output: { test: "tran", name: "vmax", kind: "expression", expr: 'max(V("/OUT"))', spec: { max: "6" } } }], why: "e2e" });
  const w2 = await openWindow(page);
  await expect(w2.locator(".win-cell")).toContainText("sim_rc_");
  await run(page);
  await w2.getByRole("tab", { name: "Results" }).click();
  await w2.getByRole("button", { name: "Plot all" }).click();
  const plot = page.locator(".plot-panel");
  await expect(plot).toBeVisible({ timeout: 15_000 });
  await expect(plot).toHaveAttribute("data-traces", /^[2-9]/);
});

test("Y1 gets the oscillator on Run and its info card's Model shows its SPICE; a part nothing fits is named; a test's analysis is edited in place, its other lines kept (D0122, D0124)", async ({ page }) => {
  const { c } = await openCopy(page, "fixture/sim_clock");
  const status = await c.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed");
  // R1 renamed W1: no SPICE prefix, so no model and no stand-in that fits.
  const p = (await c.call("state.get", {}))!.project;
  const r1 = Object.values(p.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "R1")!;
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: r1.uuid, name: "Reference", value: "W1" } } });
  // A test file with lines the window doesn't show: they stay as written.
  await addTest(c, "clock", ".tran 10n 5u", ["* Ben's note", ".meas tran vmax max v(/CLK)"]);
  const before = (await c.call("sim.files", {})).sims.find((s) => s.name === "clock")!.text;

  const w = await openWindow(page);
  const line = w.getByLabel("clock analysis");
  await expect(line).toHaveValue("tran 10n 5u");
  await line.fill("tran 10n 10u");
  await line.press("Enter");
  await expect.poll(async () => (await c.call("sim.files", {})).sims.find((s) => s.name === "clock")!.text).toBe(before.replace(".tran 10n 5u", ".tran 10n 10u"));

  await run(page);
  await expect(w.getByRole("note", { name: "Stand-in models" })).toContainText(/\bY1 uses? stand-in models? Ask/);
  await expect(w.getByRole("note", { name: "Parts left out" })).toContainText("W1 has no model, left out");
  // The info card's Model: Y1's model, its frequency from the value, the SPICE it adds.
  await w.getByRole("button", { name: "Y1: show it on the schematic" }).first().click();
  const card = page.locator(".panel.info", { has: page.locator("h2", { hasText: "Y1" }) });
  await card.getByRole("button", { name: "Model", exact: true }).click();
  const model = card.getByRole("region", { name: "Simulation model" });
  await expect(model).toContainText("Stand-in model: Clock oscillator");
  await expect(model).toContainText("Zhinü's automatic choice, unverified");
  await expect(model.getByLabel("Y1 freq")).toHaveValue("1Meg");
  await expect(model.getByLabel("SPICE of Y1")).toContainText(/^XY1 /m);
});
