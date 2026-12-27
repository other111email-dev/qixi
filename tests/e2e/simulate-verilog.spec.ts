/**
 * Verilog in a simulation by hand (D0527, batch 44 V): a GAL's card takes a Verilog file, shows its ports on the pins, asks
 * for the person's yes, and a transient in the Simulation window runs it with the circuit; in light and dark.
 * ZHINU_E2E_SHOTS=<folder> keeps screenshots. Skipped where Icarus or ngspice's link to it isn't there.
 */
import { byCell } from "./cell-id.ts";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, AUTO_STAND_IN_NOTE, connectSession, newSimText, type Prefs, type SessionClient, simForm, VERILOG_FIELD } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const PWM = join(import.meta.dirname, "../../fixtures/verilog/pwm.v");

const opened: SessionClient[] = [];
let prefsBefore: Prefs | undefined;
test.afterEach(async () => {
  if (opened[0] && prefsBefore) await opened[0].call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  prefsBefore = undefined;
  for (const c of opened.splice(0)) c.close();
});
const shot = async (page: Page, name: string) => {
  const dir = process.env["ZHINU_E2E_SHOTS"];
  if (!dir) return;
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.screenshot({ path: join(dir, `${name}-${colorScheme}.png`) });
  }
  await page.emulateMedia({ colorScheme: "light" });
};

async function selectPart(page: Page, ref: string) {
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill(ref);
  await expect(find.getByRole("option").first()).toContainText(ref);
  await page.keyboard.press("Enter");
  return page.locator(".panel.info", { has: page.locator("h2", { hasText: ref }) });
}

test("a GAL's card takes a Verilog file, asks before it runs, and the plot has its PWM", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  prefsBefore = await c.call("prefs.get", {});
  await c.call("cell.open", { id: "fixture/sim_verilog" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `sim_verilog_${Date.now().toString(36)}`, project, ref: "verilog e2e" });
  await c.call("cell.open", { id: cell });
  const base = newSimText("tran");
  const lines = base.split("\n");
  lines[simForm(base).analysisLine!] = ".tran 100n 400u";
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: lines.join("\n") } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }], why: "e2e" });
  const u1 = Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "U1")!.uuid;
  // As a simulation run before leaves it: a stand-in chosen by itself, which Verilog then wins over.
  await c.call("dispatch", { commands: { type: "sim.model.set", args: { symbol: u1, standIn: "oscillator", why: AUTO_STAND_IN_NOTE } } as never });

  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  const card = await selectPart(page, "U1");
  await card.getByRole("button", { name: "Model", exact: true }).click();
  await expect(page.getByLabel("Model for U1").locator("option", { hasText: "A Verilog file…" })).toHaveCount(1);
  await expect(card).toContainText("Zhinü's automatic choice, unverified");
  // The model's choice looks like the other fields and stays on the card (batch 44 fx3).
  const choice = page.getByLabel("Model for U1", { exact: true });
  await expect(choice).toHaveClass(/field-input/);
  const at = (await choice.boundingBox())!, on = (await card.boundingBox())!;
  expect(at.x + at.width).toBeLessThanOrEqual(on.x + on.width);
  const files = page.getByLabel("Verilog files for U1");
  await files.setInputFiles({ name: "notes.hex", mimeType: "text/plain", buffer: Buffer.from("00") });
  await expect(page.getByText(/choose a \.v or \.sv file/)).toBeVisible();

  // A mistake is shown with its file, line and the line's own text.
  await files.setInputFiles({ name: "pwm.v", mimeType: "text/plain", buffer: Buffer.from("module pwm(input clk, output reg io1);\n  always @(posedge clk)\n    io1 <= ;\nendmodule\n") });
  const vl = page.getByRole("group", { name: "Verilog of U1" });
  await expect(vl).toContainText("module pwm");
  await expect(card).toContainText("Runs its Verilog");
  await expect(card).not.toContainText("automatic choice");
  await expect(card).toContainText(/Its stand-in, .*, isn't used while it has Verilog\./);
  test.skip(!(await c.call("sim.part", { symbol: u1 })).verilog!.tool.available, "Icarus with libvvp and ngspice's link to it aren't installed");
  await vl.getByRole("button", { name: "Check", exact: true }).click();
  await expect(vl.getByRole("alert")).toContainText(/pwm\.v, line 3: syntax error/);
  await expect(vl.getByRole("alert")).toContainText("io1 <= ;");
  await vl.getByRole("alert").scrollIntoViewIfNeeded();
  await shot(page, "compile-error");

  // Another text over a file that is in the cell: asked first (D0534).
  page.once("dialog", (d) => (expect(d.message()).toContain("pwm.v is in this cell already"), void d.accept()));
  await files.setInputFiles(PWM);
  await expect(vl.getByRole("table", { name: "Ports of U1" })).toContainText("i6");
  await expect(vl.getByLabel("Pin for port clk")).toHaveValue("1");
  // By hand, and by name again.
  await vl.getByLabel("Pin for port i6").selectOption("7");
  await expect(vl.getByRole("button", { name: /by hand/ })).toBeVisible();
  await vl.getByRole("button", { name: /by hand/ }).click();
  await expect(vl.getByLabel("Pin for port i6")).toHaveValue("6");
  await expect(vl.getByLabel("Text of pwm.v")).toContainText("always @(posedge clk or posedge i2)");
  await vl.scrollIntoViewIfNeeded();
  // The person chose the file themselves: that was the yes. Taken back, Run asks.
  await expect(vl).toContainText("allowed it to run on this computer");
  await vl.getByRole("button", { name: "Don't allow" }).click();
  await expect(vl.getByRole("button", { name: "Allow it to run" })).toBeVisible();
  await shot(page, "card-ask");
  await shot(page, "card-allowed");
  // The other GAL has no Verilog: left out, as any part with no model.

  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  const ask = w.getByRole("group", { name: "Verilog to allow" });
  await expect(ask).toContainText("U1: pwm.v");
  await shot(page, "run-ask");
  await ask.getByRole("button", { name: "Allow and run" }).click();
  await expect(ask).toHaveCount(0);
  await expect(w.getByLabel("History")).toContainText("1 point", { timeout: 60_000 });
  await expect(w.getByLabel("History")).not.toContainText("running", { timeout: 60_000 });
  await w.getByRole("button", { name: "Plot all" }).click();
  await expect(page.locator(".plot-panel .plot-strip canvas").first()).toBeVisible({ timeout: 15_000 });
  // Alone in the window, so the picture shows the waveforms.
  await page.locator(".dv-groupview", { has: page.locator(".plot-panel") }).getByRole("button", { name: "Maximise" }).click();
  await expect(page.locator(".plot-panel .plot-strip canvas").first()).toBeVisible();
  await shot(page, "plot");

  await c.call("sim.verilog.set", { symbol: u1, remove: true });
  const after = (await c.call("state.get", {}))!.project;
  expect(Object.values(after.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === u1)!.fields[VERILOG_FIELD] ?? "").toBe("");
});
