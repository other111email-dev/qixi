/**
 * Computed traces in the Plot window (batch 30 e9, D0503; mockup computed-traces-batch-30.html). Ben, 2026-12-08:
 * "so are you not able to do calculations on simulation results? ... try to do math with the results of the sim,
 * and plot result of that math"; "for computed traces, it'd be nice if when click and open card, it can show
 * nicely printed latex of the math".
 *
 * Checked here: the agent's plot_compute puts a named trace under Computed (counted as AI-made, not kept), its
 * chip shows the name, its card shows the formula printed from the Python (KaTeX) and the Python folded under
 * "Python"; Keep keeps it; editing the Python (Enter) recomputes; reopening the plot keeps it; a scalar shows its
 * value in the tree. Screenshots for the report go to tests/e2e/shots/batch-30/C-shots/.
 *
 * Python: the batch's test venv (~/.cache/zhinu/py-venv, numpy + scipy) when it's there, set in Ben's Settings →
 * Python for this run; otherwise whatever the server finds (Pyodide when python3 has no scipy: slower).
 */
import { existsSync, mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, kbPathOf, plotViewPathFor, type PlotView, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-calc", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" };
const VENV = process.env["ZHINU_TEST_PYTHON"] ?? join(homedir(), ".cache/zhinu/py-venv/bin/python");
const SHOTS = new URL("shots/batch-30/C-shots/", import.meta.url).pathname;
const ctxOf = (c: SessionClient): ToolContext => ({ call: ((m: never, p: never) => c.call(m, p)) as ToolContext["call"], project: async () => (await c.call("state.get", {}))?.project });

test("the agent's computed trace: under Computed, its card with the formula and the Python, Keep, edit, reopen", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_rc" });
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  if (existsSync(VENV)) await c.call("prefs.set", { prefs: { python: { path: VENV } } });
  mkdirSync(SHOTS, { recursive: true });
  // Daytime on the page: at night the companion's "It's late" bubble covers the plot.
  const morning = new Date();
  morning.setHours(11, 0, 0, 0);
  await page.clock.install({ time: morning });
  await page.clock.resume();
  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });

  const { run } = await c.call("sim.run", { analysis: { kind: "tran", stop: "4m" } });
  await c.call("view.openTab", { tab: "plot", run: run.uuid, plot: 0, title: "RC transient" });
  const plot = page.locator(".plot-panel");
  await expect(plot).toBeVisible({ timeout: 15_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();

  // The window shows the run by its file and tells the session (D0505), so the agent's trace goes into it.
  await expect.poll(async () => (await c.call("view.plots", {})).windows.some((w) => !!w.file), { timeout: 15_000 }).toBe(true);
  // The agent adds one, named from its signals (Ben's style), with why.
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const code = 'from scipy.signal import hilbert\nshifted = np.imag(hilbert(V("OUT")))   # OUT, 90° later at every frequency\nresult  = V("IN") + shifted';
  const answer = await runTool("plot_compute", { run: run.uuid, name: "IN + (OUT shifted 90°)", unit: "V", code, why: "phase shift one by 90deg and add to another" }, ctxOf(bot));
  expect(answer.text).toMatch(/Added "IN \+ \(OUT shifted 90°\)"/);
  expect(answer.text).toMatch(/mathcal\{H\}/);
  // And a scalar, which shows its value in the tree.
  await runTool("plot_compute", { run: run.uuid, name: "RMS(OUT)", unit: "V", code: 'rms(V("OUT"))', why: "how big OUT is" }, ctxOf(bot));

  const tree = plot.getByRole("tree", { name: "Signals" });
  await expect(tree).toContainText("Computed");
  const row = tree.locator('.plot-computed-row[data-computed="c1"]');
  await expect(row).toContainText("IN + (OUT shifted 90°)");
  await expect(row.locator(".tree-size")).toHaveText("V", { timeout: 120_000 }); // computed (not "computing…" or "error")
  await expect(tree.locator('.plot-computed-row[data-computed="c2"] .tree-size')).toHaveText(/^\d[\d.]* ?m?V$/, { timeout: 60_000 });
  await expect(tree.getByText("AI-made, not kept yet:")).toBeVisible();
  // A number is listed with its value, not drawn until ticked (the mockup's RMS(OUT)).
  await expect(tree.getByRole("checkbox", { name: "RMS(OUT)" })).not.toBeChecked();
  await expect(plot.locator('.plot-chip[data-signal="computed:c2"]')).toHaveCount(0);
  // Drawn: its chip carries the name, not the key.
  const chip = plot.locator('.plot-chip[data-signal="computed:c1"]');
  await expect(chip).toContainText("IN + (OUT shifted 90°)");
  await expect(chip).not.toHaveClass(/loading/);

  // The card: formula from the Python, the Python folded, who and why.
  await row.getByRole("button", { name: "Open the card of IN + (OUT shifted 90°)" }).click();
  const card = plot.getByRole("dialog", { name: "Computed trace IN + (OUT shifted 90°)" });
  await expect(card).toBeVisible();
  await expect(card.locator(".computed-card-formula .katex")).toBeVisible();
  await expect(card.locator(".computed-card-formula")).toHaveAttribute("data-latex", /V\(\\text\{IN\}\) \+ \\mathcal\{H\}/);
  await expect(card).toContainText("Hilbert transform");
  await expect(card).toContainText("AI proposal");
  await expect(card).toContainText("claude-opus-5-5");
  await expect(card).toContainText("phase shift one by 90deg");
  await expect(card).toContainText(/ran in (your Python|Pyodide)/);
  const python = card.locator("details.computed-card-python");
  await expect(python).not.toHaveAttribute("open", "");
  await page.screenshot({ path: join(SHOTS, "e9-computed-card.png") });
  await python.locator("summary").click();
  await expect(card.getByRole("textbox", { name: "Python" })).toHaveValue(code);
  await page.screenshot({ path: join(SHOTS, "e9-computed-card-python.png") });

  // Keep: no longer a proposal, kept by Ben in the run's view.
  await card.getByRole("button", { name: "Keep" }).click();
  await expect(card).not.toContainText("AI proposal");
  // Kept beside the run's file (D0505: a Plot shows a run by its file).
  const runFile = kbPathOf((await c.call("plot.runFile", { run: run.uuid })).file)!;
  // The window keeps its view a moment after the last change (0.4 s): until the first time there is no file (batch 46).
  const viewOf = async () => JSON.parse((await c.call("files.read", { root: "kb", path: plotViewPathFor(runFile) }).catch((e: Error) => { if (/ENOENT/.test(e.message)) return { text: "{}" }; throw e; })).text) as Partial<PlotView>;
  await expect.poll(async () => (await viewOf()).computed?.find((x) => x.id === "c1")?.kept?.by).toBe("Ben");

  // Edit the Python: Enter recomputes and keeps it as Ben's.
  const box = card.getByRole("textbox", { name: "Python" });
  await box.fill('V("IN") - np.imag(hilbert(V("OUT")))');
  await box.press("Enter");
  await expect.poll(async () => (await viewOf()).computed?.find((x) => x.id === "c1")?.code).toBe('V("IN") - np.imag(hilbert(V("OUT")))');
  // A name that was its formula's follows the formula (Ben's style: "IN − (OUT shifted 90°)").
  const edited = plot.getByRole("dialog", { name: "Computed trace IN − (OUT shifted 90°)" });
  await expect(edited.locator(".computed-card-formula")).toHaveAttribute("data-latex", /V\(\\text\{IN\}\) - \\mathcal\{H\}/);
  await expect(row).toContainText("IN − (OUT shifted 90°)");
  await expect(row.locator(".tree-size")).toHaveText("V", { timeout: 60_000 });
  await edited.getByRole("button", { name: "Close" }).click();
  await expect(plot.locator(".computed-card")).toHaveCount(0);
  await page.screenshot({ path: join(SHOTS, "e9-computed-folder.png") });

  // Reopening the plot keeps it (the view stores the script; the window runs it again).
  await page.reload();
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  await c.call("view.openTab", { tab: "plot", run: run.uuid, plot: 0, title: "RC transient" });
  await expect(page.locator(".plot-panel").getByRole("tree", { name: "Signals" }).locator('.plot-computed-row[data-computed="c1"] .tree-size')).toHaveText("V", { timeout: 120_000 });
  await expect(page.locator('.plot-panel .plot-chip[data-signal="computed:c1"]')).toContainText("IN − (OUT shifted 90°)");

  // Settings → Python shows which Python and how it's contained.
  await page.locator(".bar").getByRole("button", { name: "Settings", exact: true }).click();
  await page.locator(".settings-nav").getByRole("tab", { name: "Python", exact: true }).click();
  await expect(page.locator('li[data-python="native"]')).toContainText(/Your Python:/);
  await expect(page.locator('li[data-python="pyodide"]')).toContainText(/Pyodide/);
  await page.screenshot({ path: join(SHOTS, "e9-settings-python.png") });

  // Tidy: the computed traces go, Ben's Python setting is cleared.
  await c.call("files.writePlotView", { root: "kb", path: runFile, ops: [{ op: "uncompute", id: "c1" }, { op: "uncompute", id: "c2" }] }).catch(() => undefined);
  await c.call("prefs.set", { prefs: { python: { path: "" } } });
  bot.close();
  c.close();
});
