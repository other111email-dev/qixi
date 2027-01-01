/**
 * An ESP32's program in the Code window (batch 53, Q0114): built and run with its circuit from the window, its pin seen
 * to change, and a loop without a pause said to run slower than real time while it runs.
 * Needs Espressif's Arduino core on the computer for the build (ARDUINO_PACKAGES may say where). Without it the other
 * test runs: the window says what is missing, before Run and at Run.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const BLINK = readFileSync(new URL("../../fixtures/firmware/esp32-blink.ino", import.meta.url), "utf8");
/** Blink as many write it: the loop looks at the clock and never waits. */
const POLLS = `const int LED = 4;
unsigned long last = 0;

void setup() {
  pinMode(LED, OUTPUT);
}

void loop() {
  if (millis() - last >= 100) {
    last += 100;
    digitalWrite(LED, !digitalRead(LED));
  }
}
`;

test("without Espressif's core the Code window says what to install (Q0114)", async ({ page }) => {
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/esp32_board" });
  await c.call("code.write", { program: "nocore", title: "No core", ref: "A1", main: "nocore.ino", files: { "nocore.ino": BLINK } });
  test.skip(!(await c.call("code.list", {})).noBuild, "the Arduino core for the ESP32 is here");
  await page.goto("/?design=fixture/esp32_board");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { v: 1 } })));
  const w = page.getByTestId("code-window"), says = /The ESP32's compiler isn't on this computer\. Install it with the Arduino IDE/;
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await expect(w.getByTestId("cant-build")).toContainText(says);
  await expect(w.getByRole("button", { name: /^Build/ })).toBeDisabled();
  await w.getByRole("button", { name: /^Run/ }).click();
  await expect(page.getByText(/isn't built yet\. The ESP32's compiler isn't on this computer/).first()).toBeVisible();
  if (process.env["B53_SHOTS"]) await page.screenshot({ path: `${process.env["B53_SHOTS"]}/esp32-nocore.png` });
  c.close();
});

test("an ESP32 runs its program from the Code window: its pin changes, and a slow run says how slow (Q0114)", async ({ page }) => {
  test.setTimeout(400_000);
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/esp32_board" });
  await c.call("code.write", { program: "blink", title: "Blink", ref: "A1", main: "blink.ino", files: { "blink.ino": BLINK } });
  test.skip(!!(await c.call("code.list", {})).noBuild, "no Arduino core for the ESP32 here");
  await page.goto("/?design=fixture/esp32_board");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: { v: 1 } })));
  const w = page.getByTestId("code-window"), clock = w.getByTestId("code-clock");
  await expect(w.locator(".code-target")).toContainText("Runs on A1 · ESP32-DevKitC V4 (ESP32)");
  await expect(w.locator("tr", { hasText: "IO4" }).first()).toContainText("Match");
  await w.getByRole("button", { name: "Source", exact: true }).click();

  // Run saves, builds and starts it. The first build makes the core too.
  await w.getByRole("button", { name: /^Run/ }).click();
  await expect(clock).toContainText("playing", { timeout: 180_000 });
  const led = w.locator(".code-vars span", { hasText: /^IO4 / }).locator("b");
  const volts = async () => parseFloat((await led.textContent()) ?? "");
  await expect.poll(volts, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(2);
  await expect.poll(volts, { timeout: 30_000, intervals: [50] }).toBeLessThan(0.1);
  await expect.poll(volts, { timeout: 30_000, intervals: [50] }).toBeGreaterThan(2);
  // It keeps up, once the chip has started.
  await expect(clock).not.toContainText("slower");
  if (process.env["B53_SHOTS"]) await page.screenshot({ path: `${process.env["B53_SHOTS"]}/esp32-blink.png` });
  await w.getByRole("button", { name: "Stop", exact: true }).click();

  const { sourceHash } = (await c.call("code.list", {})).programs.find((x) => x.name === "blink")!;
  await c.call("code.write", { program: "blink", files: { "blink.ino": POLLS }, baseHash: sourceHash });
  await expect(w.locator(".cm-content")).toContainText("last += 100");
  await w.getByRole("button", { name: /^Run/ }).click();
  // Starting is slow work for the emulator too, so not before the loop turns (setup() is there at 0.06 s).
  await expect.poll(async () => { const x = (await c.call("live.state", {})).state; return x?.status === "playing" ? x.t : 0; }, { timeout: 240_000 }).toBeGreaterThan(0.12);
  await expect(clock).toContainText(/playing, about [\d.]+ times slower than real time/, { timeout: 180_000 });
  // The figure is the run's own.
  const { speed } = (await c.call("live.state", {})).state!;
  const said = Number(/about ([\d.]+) times/.exec((await clock.textContent()) ?? "")?.[1]);
  expect(said * speed).toBeGreaterThan(0.4);
  expect(said * speed).toBeLessThan(2.5);
  if (process.env["B53_SHOTS"]) await page.screenshot({ path: `${process.env["B53_SHOTS"]}/esp32-slow.png` });
  await c.call("live.do", { do: "stop" });
  c.close();
});
