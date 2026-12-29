/**
 * The live Plot opened from the Code window (batch 45 P, D0530): a tall pair with the schematic a tab behind Code, all
 * three waveforms on screen without scrolling, and no second set of run buttons. A window put somewhere by hand stays.
 * Needs the Arduino AVR core on the computer for the build; skips without it.
 */
import { readFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SKETCH = readFileSync(new URL("../../fixtures/firmware/knob-dimmer.ino", import.meta.url), "utf8");

const boxes = (page: Page) => page.evaluate(() => {
  const r = (q: string) => document.querySelector(q)!.getBoundingClientRect();
  const s = document.querySelector(".live-plot .plot-strips")!, view = s.getBoundingClientRect();
  return {
    code: r("[data-testid=code-window]"), plot: r(".live-plot"),
    hidden: s.scrollHeight - s.clientHeight,
    strips: [...s.querySelectorAll("canvas")].map((c) => c.getBoundingClientRect()).filter((c) => c.height >= 44 && c.top >= view.top && c.bottom <= view.bottom + 1).length,
  };
});

test("the live Plot opens beside the Code window with its waveforms in view (D0530)", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/knob_dimmer" });
  await c.call("code.write", { program: "knob-dimmer", title: "Knob dimmer", target: "uno", ref: "A1", main: "knob-dimmer.ino", files: { "knob-dimmer.ino": SKETCH } });
  test.skip(!!(await c.call("code.list", {})).noBuild, "no Arduino AVR core here");
  await c.call("code.build", { program: "knob-dimmer" });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto("/?design=fixture/knob_dimmer");
  await expect(page.locator(".conn-live")).toBeVisible();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-code", { detail: {} })));
  const w = page.getByTestId("code-window");
  await w.getByRole("button", { name: "Source", exact: true }).click();
  await w.getByRole("button", { name: "Plot", exact: true }).click();
  await w.getByRole("button", { name: /^Play/ }).click();
  await expect(page.locator(".live-plot canvas")).toHaveCount(3, { timeout: 30_000 });

  const b = await boxes(page);
  expect(b).toMatchObject({ hidden: 0, strips: 3 });
  // Side by side, both tall; the schematic is still there, behind Code.
  expect(b.plot.left).toBeGreaterThanOrEqual(b.code.right);
  expect(Math.min(b.plot.height, b.code.height)).toBeGreaterThan(700);
  await expect(page.locator(".dv-tab", { hasText: "Schematic" })).toHaveCount(1);
  await expect(page.locator(".live-plot .run-controls")).toHaveCount(0);

  // A low window: still all three.
  await page.setViewportSize({ width: 1440, height: 470 });
  await expect.poll(async () => (({ hidden, strips }) => ({ hidden, strips }))(await boxes(page))).toEqual({ hidden: 0, strips: 3 });
  // The Code window's buttons gone (its Summary): the Plot has its own.
  await w.getByRole("button", { name: "Summary", exact: true }).click();
  await expect(page.locator(".live-plot .run-controls")).toHaveCount(1);
  await c.call("live.do", { do: "stop" });
  c.close();
});
