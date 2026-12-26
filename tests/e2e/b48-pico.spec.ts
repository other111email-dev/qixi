/**
 * A Raspberry Pi Pico's program in the Code window (batch 48 item 1, D0538): loaded as a .uf2 built elsewhere, compared
 * with the schematic, played with its circuit. The program is fixtures/firmware/pico/knob.uf2; no compiler is needed.
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const UF2 = new URL("../../fixtures/firmware/pico/knob.uf2", import.meta.url).pathname;

test("load a built program for a Pico, and run it: the button lights the LED (D0538)", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/pico_button" });
  await page.goto("/?design=fixture/pico_button");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { v: 1 } })));
  const w = page.locator(".code-win");
  await expect(w.getByText("Qixi can't build for a Raspberry Pi Pico yet.")).toBeVisible();
  const [chooser] = await Promise.all([page.waitForEvent("filechooser"), w.getByRole("button", { name: "Load a built program" }).click()]);
  await chooser.setFiles(UF2);
  await expect(w.getByRole("heading", { name: "knob" })).toBeVisible({ timeout: 30_000 });
  await expect(w.locator(".code-target")).toContainText("Runs on A1 · Raspberry Pi Pico (RP2040)");
  await expect(w.locator("tr", { hasText: "GP2" }).first()).toContainText("Match");
  await expect(w.getByText("Ready to play")).toBeVisible();
  await w.getByRole("button", { name: /^Run/ }).click();
  await expect.poll(async () => (await c.call("live.state", {})).state?.status, { timeout: 30_000 }).toBe("playing");
  const amps = async () => (await c.call("live.state", {})).state?.parts["D1"]?.amps ?? 0;
  expect(await amps()).toBeLessThan(1e-5);
  await c.call("live.input", { ref: "SW1", input: { kind: "pressed", value: true } });
  await expect.poll(amps, { timeout: 20_000 }).toBeGreaterThan(0.002);
  if (process.env["B48_SHOTS"]) await page.screenshot({ path: `${process.env["B48_SHOTS"]}/pico-code.png` });
  await c.call("live.do", { do: "stop" });
  c.close();
});
