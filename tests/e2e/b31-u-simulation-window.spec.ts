/**
 * The Simulation window (batch 31 f12, D0504) in a real browser: the run bar, the Data View and the tabs Outputs /
 * Results / Corners; an agent's setup change shows in the window and the window's in the setup (one setup, Q0016);
 * a sweep of R2 over two values runs two points whose output is judged against its spec; a Results cell lists its
 * points and opens one in the Plot; the window keeps its own cell when another window opens another. Run needs ngspice.
 * Each test works on its own copy of the divider in the (throwaway) knowledge base and puts Recent and the Workspace back (afterEach).
 */
import { byCell } from "./cell-id.ts";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, newSimText, type Prefs, type SessionClient } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
/** A cell needs a folder in the knowledge base to have a simulation view (Q0016): each test works on its own copy of the divider. */
const FIXTURE = "fixture/sim_divider";

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
test.afterEach(async () => {
  // Opening and importing cells adds them to Recent and the Workspace: put both back (batch 30's lesson).
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function open(page: Page): Promise<{ w: Locator; cell: string }> {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  await c.call("cell.open", { id: FIXTURE });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `divider_tb_${Date.now().toString(36)}`, project, ref: "b31-u e2e" });
  await c.call("cell.open", { id: cell });
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await expect(w.getByLabel("Data View")).toBeVisible();
  return { w, cell };
}

/** Answer the next window.prompt()s in order. */
function answer(page: Page, ...replies: string[]) {
  const left = [...replies];
  const on = (d: import("@playwright/test").Dialog) => {
    const r = left.shift();
    void (r === undefined ? d.dismiss() : d.type() === "confirm" ? d.accept() : d.accept(r));
    if (!left.length) page.off("dialog", on);
  };
  page.on("dialog", on);
}

test("the window's parts; a setup change from the agent shows here and one from here reaches the setup", async ({ page }) => {
  const { w } = await open(page);
  // The run bar: the cell, run mode, Run, Stop, History.
  const bar = w.getByRole("toolbar", { name: "Run" });
  await expect(bar.locator(".win-cell")).toContainText("divider_tb_");
  await expect(bar.getByLabel("Run mode")).toHaveValue("single");
  await expect(bar.getByRole("button", { name: "Run", exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: "Stop" })).toBeDisabled();
  await expect(bar.getByLabel("History")).toBeVisible();
  // The Data View's sections; the tabs, one at a time.
  const dv = w.getByLabel("Data View");
  for (const s of ["Tests", "Variables", "Parameters", "Corners", "Netlist", "Run options"]) await expect(dv.getByRole("region", { name: s })).toBeVisible();
  await expect(dv.getByRole("region", { name: "Netlist" })).toContainText("schematic");
  const tabs = w.getByRole("tablist", { name: "Simulation tabs" });
  await expect(tabs.getByRole("tab")).toHaveText(["Outputs", "Results", "Corners"]);
  await expect(w.getByRole("table", { name: "Outputs" })).toBeVisible();
  await expect(w.getByRole("table", { name: "Results" })).toHaveCount(0);

  // The agent adds a variable and a corner: the window shows them.
  await c!.call("sim.setup.edit", { ops: [{ op: "variable.set", variable: { name: "VDD", value: "12" } }, { op: "corner.set", corner: { name: "Hot", temp: "85", vars: { VDD: "11" } } }], why: "e2e: the agent's change" });
  await expect(dv.getByRole("region", { name: "Variables" })).toContainText("VDD");
  await expect(dv.getByRole("region", { name: "Corners" })).toContainText(/Hot\s*85 °C · VDD 11/);
  // The person turns the corner off and changes its temperature in Corners: the setup has it.
  await dv.getByLabel("Corner Hot").uncheck();
  await tabs.getByRole("tab", { name: "Corners" }).click();
  const t = w.getByLabel("Hot temperature");
  await t.fill("100");
  await t.press("Enter");
  await expect.poll(async () => (await c!.call("sim.setup.get", {})).setup.corners.find((x) => x.name === "Hot")).toMatchObject({ enabled: false, temp: "100", vars: { VDD: "11" } });
  // The Corners section's tick leaves the section out of a run.
  await dv.getByLabel("Use Corners").uncheck();
  await expect.poll(async () => (await c!.call("sim.setup.get", {})).setup.sections.corners).toBe(false);
});

test("a sweep of R2 runs two points; Results judges the output against its spec and opens a point in the Plot", async ({ page }) => {
  const { w } = await open(page);
  test.skip(!(await c!.call("sim.status", {})).available, "ngspice isn't installed");
  const dv = w.getByLabel("Data View");
  // A test from the window (Add…: its name and its analysis), then a sweep and an output with a spec.
  answer(page, "tr", "tran 1u 1m");
  await dv.getByRole("region", { name: "Tests" }).getByRole("button", { name: "Add…" }).click();
  await expect(dv.getByLabel("tr analysis")).toHaveValue("tran 1u 1m");
  for (const t of (await c!.call("sim.setup.get", {})).setup.tests) if (t.name !== "tr") await c!.call("sim.setup.edit", { ops: [{ op: "test.set", test: { ...t, enabled: false } }] });
  answer(page, "R2", "4.7k, 10k");
  await dv.getByRole("region", { name: "Parameters" }).getByRole("button", { name: "Add…" }).click();
  await expect(dv.getByLabel("R2 values")).toHaveValue("4.7k, 10k");
  await c!.call("sim.setup.edit", { ops: [{ op: "output.set", output: { test: "tr", name: "vout", kind: "expression", expr: 'max(V("/VOUT"))' } }] });
  const spec = w.getByLabel("vout spec");
  await spec.fill("< 5");
  await spec.press("Enter");
  await expect.poll(async () => (await c!.call("sim.setup.get", {})).setup.outputs.find((o) => o.name === "vout")?.spec).toEqual({ max: "5" });
  await w.getByLabel("Run mode").selectOption("sweeps");
  await expect(dv.getByLabel("Points")).toContainText("2 R2 = 2 points");

  await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  // Results comes forward; 4.7k gives 3.84 V (pass), 10k gives 6 V (fail): the cell shows the worst, failed.
  const results = w.getByRole("table", { name: "Results" });
  await expect(results).toBeVisible({ timeout: 30_000 });
  await expect(w.getByLabel("Run summary")).toContainText("1 pass, 1 fail", { timeout: 30_000 });
  const cell = results.getByRole("button", { name: /^vout Nominal: 6 fail$/ });
  await expect(cell).toBeVisible();
  await expect(w.getByLabel("History")).toContainText("2 points");
  // Its points, worst first; one opens in the Plot.
  await cell.click();
  const pts = w.getByLabel("Points of vout in Nominal");
  await expect(pts.getByRole("button").first()).toContainText("R2 = 10k → 6");
  await pts.getByRole("button", { name: /R2 = 4\.7k/ }).click();
  await expect(page.locator(".plot-panel")).toBeVisible({ timeout: 15_000 });

  // A name for the run shows in History.
  const name = w.getByLabel("Run name");
  await name.fill("two R2");
  await name.press("Enter");
  await expect(w.getByLabel("History")).toContainText("two R2");
});

test("the window keeps its cell when another window opens another cell (D0456)", async ({ page }) => {
  const { w } = await open(page);
  // A test of this cell's own, to open later from the window.
  const text = newSimText("check").replace(/\n\.op\n/, "\n* divider copy's own test\n.op\n");
  await c!.call("dispatch", { commands: { type: "sim.file.write", args: { name: "check", text } } as never });
  await c!.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "check" } }], why: "e2e" });
  await expect(w.locator(".win-cell")).toContainText("divider_tb_");
  // The schematic window picks sim_rc: the page follows it; the Simulation window stays on the divider's copy.
  await pickDesign(page, "fixture/sim_rc");
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  await expect(w.locator(".win-cell")).toContainText("divider_tb_");
  await expect(w.getByLabel("Data View")).toBeVisible();
  // A test's name opens the window's own cell's file, not the front cell's (review fix 1).
  const tests = w.getByLabel("Data View").getByRole("region", { name: "Tests" });
  await expect(tests).toContainText("check");
  await tests.getByRole("button", { name: "check", exact: true }).click();
  await expect(page.locator(".code, .file-edit").filter({ hasText: "* divider copy's own test" }).first()).toBeVisible({ timeout: 10_000 });
});

test("a test clicked before the list of test files has come still opens (batch 46)", async ({ page }) => {
  // The setup's tests and the test files are two answers: hold the second, as a slow moment does.
  const held = { on: false, queue: [] as (() => void)[] };
  const filesIds = new Set<number>();
  const read = (m: string | Buffer) => {
    try {
      return JSON.parse(String(m)) as { id?: number; method?: string };
    } catch {
      return {}; // not JSON: passed on as it is
    }
  };
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const r = read(m);
      if (r.method === "sim.files" && r.id !== undefined) filesIds.add(r.id);
      server.send(m);
    });
    server.onMessage((m) => {
      const { id } = read(m);
      if (held.on && id !== undefined && filesIds.has(id)) held.queue.push(() => ws.send(m));
      else ws.send(m);
    });
  });
  const { w } = await open(page);
  held.on = true;
  const text = newSimText("early").replace(/\n\.op\n/, "\n* clicked early\n.op\n");
  await c!.call("dispatch", { commands: { type: "sim.file.write", args: { name: "early", text } } as never });
  await c!.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "early" } }], why: "e2e" });
  await w.getByLabel("Data View").getByRole("region", { name: "Tests" }).getByRole("button", { name: "early", exact: true }).click();
  await expect(page.getByText("early.cir isn't there")).toHaveCount(0);
  held.on = false;
  for (const send of held.queue.splice(0)) send();
  await expect(page.locator(".code, .file-edit").filter({ hasText: "* clicked early" }).first()).toBeVisible({ timeout: 10_000 });
});
