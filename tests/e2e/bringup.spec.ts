/**
 * Bring-up into diagnosis in a real browser, with no model (D0121, in the
 * chat since D0148): scanning the unit's traveler answers `/unit` in the chat,
 * whose Resume bring-up puts the step card there. Two steps pass on the card
 * (one typed, one powered from a simulated supply, D0118); the +3V3 rail is
 * read from a simulated 34465A (a dead rail), the step fails and the
 * diagnosis card comes in with the evidence, the unknown hypothesis and a
 * next measurement; showing it puts probes on the schematic; a person
 * confirms the root cause. The fault library is hand-written
 * (fixtures/faults/board.ts) and passed with the run.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { boardLibrary } from "../../fixtures/faults/board.ts";
import { addonsOn, offReason } from "./features.ts";
import { scan } from "./scan.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("bringup", "lab"), offReason("bringup", "lab"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const shots = (name: string) => (process.env.ZHINU_SHOTS ? `${process.env.ZHINU_SHOTS}/${name}` : `test-results/${name}`);

test("scan, /bringup in the chat with no model: two steps pass, one fails into the diagnosis card; a person confirms", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const name = `bringup-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.importNetlist", {
    name,
    text: part("J1", "Conn") + part("U1", "AMS1117-3.3") + part("C2", "10u") + part("Y1", "8MHz Crystal") + part("U2", "MCU") + part("R1", "10k")
      + net("+5V", "J1-1", "U1-3") + net("+3V3", "U1-2", "C2-1", "U2-1", "R1-1") + net("GND", "J1-2", "U1-1", "C2-2", "U2-2") + net("NRST", "R1-2", "U2-3") + net("XIN", "Y1-1", "U2-4") + net("XOUT", "Y1-2", "U2-5"),
  });
  const item = `projects/${name}.cell/views/schematic`;
  const serial = `RB-${name.slice(8).toUpperCase()}`; // its own, so the spec runs again on the same server
  await c.call("units.create", { type: "board", serial, item });
  const lib = boardLibrary("hand");
  lib.rows = lib.rows.map((r) => ({ ...r, predictions: r.predictions.map((p) => (p.observable.type === "supply_current" ? { ...p, observable: { type: "supply_current" as const, rail: "+5V" } } : p)) }));
  // A simulated 34465A reading 21 mV: the +3V3 rail is dead.
  await c.call("lab.simulate", { model: "34465A", id: "dmm-e2e", signals: { 1: { shape: "dc", offset: 0.021, noise: 0.0002 } } });
  // A simulated bench supply (D0118) whose CH1 the card says powers +5V.
  await c.call("lab.simulate", { model: "SUPPLY", id: "psu-e2e", loads: { 1: { ohms: 1000 } } });
  const psuCard = (await c.call("lab.instruments", {})).instruments.find((i) => i.id === "psu-e2e")!;
  await c.call("lab.instrument.save", { card: { ...psuCard, supply: { limits: { "1": { maxVolts: 6, maxCurrent: 0.5, rail: "+5V" } } } } });
  // The run starts with the library (a file in the design's knowledge folder would do too, until a save prunes it: see D0121);
  // the first two steps are recorded through the API, the rest on the card.
  const run = await c.call("bringup.run.start", { serial, library: lib });
  for (const [step, value] of [["inspect.visual", "ok"], ["unpowered.+5V", 12000]] as const) await c.call("bringup.run.record", { serial, id: run.run.id, step, values: [{ check: 0, value }] });

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  // No Bring-up or Units window any more.
  await expect(page.getByRole("button", { name: "Bring-up", exact: true })).toHaveCount(0);

  // Scan the traveler: the chat answers /unit, offering to resume the open run.
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await scan(page, serial);
  const chat = page.locator(".chat");
  await expect(chat.locator(".msg-ai:not(.chat-welcome)").last()).toContainText(`bring-up ${run.run.id}`);
  await chat.getByRole("button", { name: "Resume bring-up" }).last().click();
  const card = chat.getByLabel(`Bring-up ${serial}`);
  await expect(card).toContainText("2/7 passed");

  // Step 3, typed: unpowered +3V3 resistance, in limits → Pass.
  const r33 = card.locator('[data-step="unpowered.+3V3"]');
  await r33.getByRole("textbox").first().fill("4.7k");
  await expect(r33).toContainText("in limits");
  await expect(r33).toContainText("step 3 of 7");
  await page.setViewportSize({ width: 1280, height: 1300 });
  await card.screenshot({ path: shots("bringup-card.png") });
  await r33.getByRole("button", { name: "Pass", exact: true }).click();

  // Step 4: +5V powered from the simulated supply through the step (the unpowered checks passed, so it isn't refused), then typed in.
  const vin = card.locator('[data-step="rail.+5V"]');
  await expect(vin).toContainText("Supply: 5 V on +5V, current limit 100 mA");
  await vin.getByRole("button", { name: /^Power \+5V/ }).click();
  await expect(vin.locator(".supply-controls")).toContainText(/CH1 \(\+5V\): 5 V, limit 100 mA, output ON\. Now: on, (4\.9|5\.0)\d* V/);
  const ch1 = (await c.call("lab.supply.status", { id: "psu-e2e" })).channels.find((x) => x.channel === 1)!;
  expect(ch1).toMatchObject({ output: true, mode: "CV" });
  expect(ch1.volts).toBeCloseTo(5, 3);
  expect(ch1.currentLimit).toBeCloseTo(0.1, 3);
  await vin.getByLabel("Value for DC volts at net +5V to GND").fill("5.01");
  await vin.getByLabel("Value for current drawn from +5V").fill("4m");
  await vin.getByRole("button", { name: "Pass", exact: true }).click();
  await expect(card).toContainText("4/7 passed");

  // Step 5: +3V3 read from the meter → fails → the diagnosis card.
  const rail = card.locator('[data-step="rail.+3V3"]');
  await rail.getByRole("button", { name: /^Read 34465A/ }).click();
  await expect(card).toContainText("1 failed");
  await expect(card).toContainText("clock.Y1"); // waits on the failed rail
  const dx = chat.locator(".diagnosis-card");
  await expect(dx).toContainText("DX-001", { ignoreCase: true });
  const cands = dx.locator(".candidate");
  await expect(cands.first()).toContainText("U1 damaged (no output)");
  await expect(cands.first()).toContainText("for: DC volts at net +3V3 to GND");
  await expect(dx.locator(".candidate.unknown")).toContainText("none of the above");
  await dx.screenshot({ path: shots("bringup-diagnosis-card.png") });
  await page.screenshot({ path: shots("bringup-chat.png") });

  // The next measurement, with its own field, and as probes on the schematic.
  await expect(dx.getByLabel("Next measurement")).toContainText("Measure next:");
  await dx.getByRole("button", { name: "Show probes" }).click();
  await expect.poll(async () => Object.values((await c.call("state.get", {}))!.project.overlays).filter((o) => o.kind === "probe").length).toBeGreaterThan(0);

  // A person confirms the root cause (repaired). Cancel records nothing.
  await cands.first().getByRole("button", { name: "Confirm root cause…" }).click();
  await cands.first().getByRole("button", { name: "Cancel" }).click();
  expect((await c.call("diagnosis.get", { serial, id: (await c.call("diagnosis.list", { serial }))[0]!.id })).diagnosis.confirmed).toBeUndefined();
  await cands.first().getByRole("button", { name: "Confirm root cause…" }).click();
  await cands.first().getByRole("button", { name: "Confirmed, repaired" }).click();
  await expect(dx.locator(".confirmed")).toContainText("Root cause confirmed by Ben: U1.no_start, repaired");
  const unit = await c.call("units.get", { serial });
  expect(unit.timeline.some((e) => e.kind === "repair" && e.text.includes("U1.no_start"))).toBe(true);
  expect(unit.timeline.some((e) => e.kind === "reading" && e.target === "+3V3" && e.instrument?.model === "34465A")).toBe(true);
  const results = (await c.call("bringup.run.get", { serial })).results;
  expect([results["unpowered.+3V3"]?.status, results["rail.+5V"]?.status, results["rail.+3V3"]?.status]).toEqual(["pass", "pass", "fail"]);

  // /units failing finds it; /usage counts what was typed or clicked, on this machine only.
  const box = chat.getByLabel("Message");
  await box.fill("/units failing");
  await box.press("Enter");
  // Its own answer: the bring-up's above it names the unit too, so waiting for the serial alone was met before /units
  // had answered, and /usage, asked then, could be answered first (batch 46 item 1).
  await expect(chat.locator(".msg-ai").last()).toContainText("1 unit failing:");
  await expect(chat.locator(".msg-ai").last()).toContainText(serial);
  await box.fill("/usage");
  await box.press("Enter");
  await expect(chat.locator(".msg-ai").last()).toContainText("/bringup");
  c.close();
});
