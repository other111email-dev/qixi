/**
 * Firmware in a simulation by hand (D0526, batch 44 F): an Arduino Uno's card takes a .hex, a transient in the Simulation
 * window runs it with the circuit, and the Plot shows the serial text beside the waveforms, in light and dark.
 * ZHINU_E2E_SHOTS=<folder> keeps screenshots. Skipped when ngspice (with XSPICE) isn't installed.
 */
import { byCell } from "./cell-id.ts";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, AUTO_STAND_IN_NOTE, connectSession, FIRMWARE_FIELD, newSimText, type Prefs, type SessionClient, simForm } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const HEX = join(import.meta.dirname, "../../fixtures/firmware/pwm-adc.hex");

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

test("an Uno's card takes a .hex; its serial text shows beside the waveforms", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  opened.push(c);
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  prefsBefore = await c.call("prefs.get", {});
  await c.call("cell.open", { id: "fixture/sim_uno" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `sim_uno_${Date.now().toString(36)}`, project, ref: "firmware e2e" });
  await c.call("cell.open", { id: cell });
  const base = newSimText("tran");
  const lines = base.split("\n");
  lines[simForm(base).analysisLine!] = ".tran 10u 12m";
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "tran", text: lines.join("\n") } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "tran" } }], why: "e2e" });
  const a1 = Object.values(project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]!.reference === "A1")!.uuid;
  // A stand-in chosen by itself, which firmware then wins over.
  await c.call("dispatch", { commands: { type: "sim.model.set", args: { symbol: a1, standIn: "regulator", why: AUTO_STAND_IN_NOTE } } as never });

  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 15_000 });
  const card = await selectPart(page, "A1");
  await card.getByRole("button", { name: "Model", exact: true }).click();
  const fw = page.getByRole("group", { name: "Firmware of A1" });
  await expect(fw).toContainText("none");
  await expect(card).toContainText("Zhinü's automatic choice, unverified");
  // The model's choice looks like the other fields and stays on the card (batch 44 fx3).
  const choice = page.getByLabel("Model for A1", { exact: true });
  await expect(choice).toHaveClass(/field-input/);
  const at = (await choice.boundingBox())!, on = (await card.boundingBox())!;
  expect(at.x + at.width).toBeLessThanOrEqual(on.x + on.width);
  // What isn't firmware is refused in words, and nothing is set.
  await fw.getByLabel("Firmware file for A1").setInputFiles({ name: "blink.hex", mimeType: "text/plain", buffer: Buffer.from("void setup() {}") });
  await expect(page.getByText(/Not a \.hex file/)).toBeVisible();
  await expect(fw).toContainText("none");
  await fw.getByLabel("Firmware file for A1").setInputFiles(HEX);
  await expect(fw).toContainText("pwm-adc.hex");
  await expect(card).toContainText("Runs its firmware");
  await expect(card).not.toContainText("automatic choice");
  await expect(card).toContainText(/Its stand-in, .*, isn't used while it has firmware\./);
  await shot(page, "card");

  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  await expect(w.getByLabel("History")).toContainText("1 point", { timeout: 60_000 });
  await expect(w.getByLabel("History")).not.toContainText("running", { timeout: 60_000 });
  await w.getByRole("button", { name: "Plot all" }).click();
  const serial = page.getByRole("complementary", { name: "Serial output" });
  await expect(serial).toContainText(/\d+\.\d{3} ms\s*A0=2\d\d/, { timeout: 15_000 });
  await expect(serial).toContainText("times slower than the real board");
  // Beside the waveforms in a wide window, under them in a narrow one.
  const panel = page.locator(".plot-panel", { has: serial });
  await expect(panel.locator(".plot-strip canvas").first()).toBeVisible({ timeout: 15_000 });
  const strips = panel.locator(".plot-strips");
  await expect.poll(async () => (await serial.boundingBox())!.y >= (await strips.boundingBox())!.y + (await strips.boundingBox())!.height - 1).toBe(true);
  await shot(page, "serial-narrow");
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click();
  await expect.poll(async () => (await serial.boundingBox())!.x >= (await strips.boundingBox())!.x + (await strips.boundingBox())!.width - 1).toBe(true);
  await shot(page, "serial");

  // Remove: the field goes, by one undoable command.
  await c.call("sim.firmware.set", { symbol: a1, remove: true });
  const after = (await c.call("state.get", {}))!.project;
  expect(Object.values(after.sheets).flatMap((d) => d.symbols).find((s) => s.uuid === a1)!.fields[FIRMWARE_FIELD] ?? "").toBe("");
});
