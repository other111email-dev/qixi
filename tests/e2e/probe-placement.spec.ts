/**
 * Probes lean clear of text (D0340): on the clock amp, probes on Y1's V+ and GND (named the way people
 * type them, D0339) are drawn with their labels off "V+", "EN", "GND" and "Y1": the placement the
 * schematic drew covers no text. Written 2026-11-27 (batch 14), to be run by the coordinator at night.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "e2e-probes", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

test("probes on Y1 V+ and GND: their labels cover no text, and the forms people type name the pins (D0339, D0340)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_clock" });
  await page.goto("/?design=fixture/sim_clock");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/sim_clock"], [data-design="sim_clock"])')).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator(".schematic canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);

  // The server reads the same forms as Find: "Y1 V+" is pin 4, "y1pin2" pin 2 (GND).
  const ai = await connectSession(RPC, agent, WebSocket as never);
  const red = (await ai.call("query.resolve", { target: "Y1 V+" })).anchors[0]!;
  const black = (await ai.call("query.resolve", { target: "y1pin2" })).anchors[0]!;
  expect(red).toMatchObject({ type: "pin", pin: "4" });
  expect(black).toMatchObject({ type: "pin", pin: "2" });
  await ai.call("dispatch", { commands: { type: "probe.show", args: { red: { anchor: red }, black: { anchor: black }, instrument: "dc_volts", expected: { value: 4.9, tolerance: 0.05, unit: "V" } } } });

  // Close in on Y1 (Find, D0339), where its pin text is readable.
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill("Y1");
  await expect(find.getByRole("option").first()).toContainText("Y1");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);

  // What the schematic drew: two probes, neither covering any text.
  await expect.poll(() => page.evaluate(() => ((globalThis as { zhinuProbeLeans?: { overlap: number }[] }).zhinuProbeLeans ?? []).length), { timeout: 10_000 }).toBe(2);
  const leans = await page.evaluate(() => (globalThis as unknown as { zhinuProbeLeans: { angle: number; overlap: number }[] }).zhinuProbeLeans);
  for (const l of leans) expect(l.overlap).toBe(0);
  ai.close();
  c.close();
});
