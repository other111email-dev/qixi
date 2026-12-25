/**
 * Supplies and the DUT console in the Lab panel (D0118), against the
 * simulated supply and a simulated DUT powered from its CH2: set a channel
 * and switch it on, a write over the card's limit is refused in the card,
 * the DUT boots when CH2 goes on, a line sent from the console is answered,
 * and closing keeps the log with the unit. Linux (the DUT is on a pty).
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("lab", "units"), offReason("lab", "units"));

const ben: Actor = { kind: "human", id: "Ben" };

test.skip(process.platform !== "linux", "simulated serial devices need a pty (Linux)");

test("a saved supply that isn't connected: the Lab says its outputs may be on, until it is", async ({ page, baseURL }) => {
  const s = await connectSession(`${baseURL!.replace(/^http/, "ws")}/rpc`, ben, WebSocket as never);
  const { id } = await s.call("lab.simulate", { model: "SUPPLY", id: "e2e-left-on", name: "Left on" });
  await s.call("lab.disconnect", { id }); // as after a restart: the card is there, the connection isn't
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const note = page.getByTestId("supply-not-connected").filter({ hasText: "Left on" });
  await expect(note).toHaveText("Left on not connected: its outputs may be on.");
  await expect(note).toBeInViewport();
  await s.call("lab.connect", { id });
  await expect(note).toHaveCount(0);
  await s.call("lab.instrument.delete", { id });
  s.close();
});

test("supply channel cards and the DUT console against the simulated supply and DUT", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  await s.call("units.create", { type: "board", serial: "E2E-PSU-1" }).catch(() => undefined);
  const psu = await s.call("lab.simulate", { model: "SUPPLY", id: "e2e-psu", name: "E2E supply", loads: { 2: { ohms: 25 } } });
  const card = (await s.call("lab.instruments", {})).instruments.find((i) => i.id === psu.id)!;
  await s.call("lab.instrument.save", { card: { ...card, supply: { limits: { "1": { maxVolts: 3.6, maxCurrent: 0.3, rail: "+3V3" }, "2": { maxVolts: 5.5, maxCurrent: 0.5, rail: "+5V" } } } } });
  const dut = await s.call("lab.simulate.dut", { poweredBy: { id: psu.id, channel: 2 } });
  s.close();

  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.getByRole("button", { name: "Lab", exact: true }).click();
  const lab = page.locator('.bench[aria-label="Lab bench"]');
  const devices = lab.getByRole("toolbar", { name: "Devices" });
  // A pill's menu (M3, batch 26 d12): Details docks the device's controls beside the terminal.
  const details = async (pill: RegExp, name: string) => {
    await devices.getByRole("button", { name: pill }).click();
    await lab.getByRole("menu", { name }).getByRole("menuitem", { name: "Details" }).click();
  };
  await details(/^E2E supply,/, "E2E supply");

  // CH1: over the card's 3.6 V limit is refused in the card, nothing sent.
  const ch1 = lab.getByLabel("Channel 1");
  await ch1.getByLabel("CH1 volts").fill("5");
  await ch1.getByLabel("CH1 current limit").fill("0.2");
  await ch1.getByRole("button", { name: "Set" }).click();
  await expect(ch1.getByRole("alert")).toContainText("Refused, nothing sent: 5 V is over the limit 3.6 V");
  // Within limits, then on: 3.3 V into the default 50 Ω load, CV.
  await ch1.getByLabel("CH1 volts").fill("3.3");
  await ch1.getByRole("button", { name: "Set" }).click();
  await ch1.getByRole("button", { name: "Turn on" }).click();
  await expect(ch1.getByLabel("CH1 measured volts")).toContainText(/3\.(29|30)\d V/);
  await expect(ch1.getByLabel("Mode")).toContainText("CV");

  // The console on the DUT's port, logged to the unit: Connect ＋ → DUT console…; once open it is a device pill
  // like the others, its lines in the one terminal (batch 26 d12).
  await devices.getByRole("button", { name: "Connect ＋" }).click();
  await lab.getByRole("menuitem", { name: "DUT console (serial port)…" }).click();
  const con = lab.getByRole("region", { name: "DUT console" });
  await con.getByLabel("Serial port", { exact: true }).selectOption(dut.path);
  await con.getByLabel("Console unit").selectOption("E2E-PSU-1");
  await con.getByRole("button", { name: "Open" }).click();
  const term = lab.getByRole("log", { name: "Terminal lines" });
  await expect(term).toContainText(`opened ${dut.path}`);
  await expect(devices.getByRole("button", { name: "E2E-PSU-1, DUT console" })).toBeVisible();
  await expect(con.getByRole("checkbox", { name: "Agents may type" })).toBeVisible();

  // CH2 on at 5 V: the board boots.
  await details(/^E2E supply,/, "E2E supply");
  const ch2 = lab.getByLabel("Channel 2");
  await ch2.getByLabel("CH2 volts").fill("5");
  await ch2.getByLabel("CH2 current limit").fill("0.3");
  await ch2.getByRole("button", { name: "Set" }).click();
  await ch2.getByRole("button", { name: "Turn on" }).click();
  await expect(term).toContainText("zhinu-sim-board v1.4.2 ready");

  // The send row sends to the DUT like to any device; Ben's line and the board's answer, grouped under its badge.
  const send = lab.getByLabel("Send", { exact: true });
  await send.getByLabel("Send to").selectOption({ label: "E2E-PSU-1" });
  await send.getByLabel("Command").fill("vin");
  await send.getByLabel("Command").press("Enter");
  const benGroup = term.locator('.lab-group[data-device^="dut:"]').filter({ hasText: "Ben" }).last();
  await expect(benGroup.locator(".lab-line.tx")).toContainText("vin");
  await expect(term).toContainText("VIN = 5.01 V");
  // What the board says back is the board's, not Ben's (batch 26 G review).
  await expect(term.locator('.lab-group[data-device^="dut:"]').filter({ hasText: "VIN = 5.01 V" }).last().locator(".lab-by")).toHaveText("board");

  // Ticking Agents may type moves nothing (batch 26 G review): the send pill stays on the supply, no lines dropped.
  await send.getByLabel("Send to").selectOption(psu.id);
  await devices.getByRole("button", { name: "E2E-PSU-1, DUT console" }).click();
  await lab.getByRole("menu", { name: "E2E-PSU-1" }).getByRole("menuitem", { name: "Details" }).click();
  const shown = await term.locator(".lab-line").count();
  const mayType = lab.getByRole("region", { name: "DUT console" }).getByRole("checkbox", { name: "Agents may type" });
  await mayType.click();
  await expect(mayType).toBeChecked();
  await expect(send.getByLabel("Send to")).toHaveValue(psu.id);
  await page.waitForTimeout(500);
  expect(await term.locator(".lab-line").count()).toBeGreaterThanOrEqual(shown);
  // An agent's line to the DUT is marked AI.
  const bot = await connectSession(RPC, { kind: "agent", id: "lab-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" }, WebSocket as never);
  const conId = (await bot.call("lab.console.list", {})).find((c) => c.open && c.path === dut.path)!.id;
  await bot.call("lab.console.send", { id: conId, text: "version" });
  await expect(term.locator('.lab-group[data-device^="dut:"]').filter({ hasText: "test-model" }).last().getByLabel("written by an AI")).toBeVisible();
  bot.close();

  // All outputs off stays in sight at the Lab's 440 px (batch 26 G review): pinned to the strip's right edge.
  await details(/^E2E supply,/, "E2E supply");
  const strip = lab.getByRole("toolbar", { name: "Lab" });
  const off = strip.getByRole("button", { name: "All outputs off" });
  const [sb, ob] = [(await strip.boundingBox())!, (await off.boundingBox())!];
  expect(ob.x).toBeGreaterThanOrEqual(sb.x);
  expect(ob.x + ob.width).toBeLessThanOrEqual(sb.x + sb.width + 1);
  expect(await off.evaluate((b) => { const r = b.getBoundingClientRect(); return document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2) === b; })).toBe(true);

  // All outputs off never asks.
  await off.click();
  await expect(ch1.getByLabel("Mode")).toContainText("off");
  await expect(ch2.getByLabel("Mode")).toContainText("off");

  await devices.getByRole("button", { name: "E2E-PSU-1, DUT console" }).click();
  await lab.getByRole("menu", { name: "E2E-PSU-1" }).getByRole("menuitem", { name: /^Close/ }).click();
  await expect(devices.getByRole("button", { name: "E2E-PSU-1, DUT console" })).toHaveCount(0);
  const c = await connectSession(RPC, ben, WebSocket as never);
  const unit = await c.call("units.get", { serial: "E2E-PSU-1" });
  expect(unit.timeline.at(-1)).toMatchObject({ kind: "link", rel: "console" });
  c.close();
});
