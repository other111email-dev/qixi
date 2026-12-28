/**
 * The Code window on the knob dimmer (batch 45 V, D0529): the summary with the pins against the schematic, the source
 * with colours and folds, a breakpoint in the gutter, and the live run stopping there with the line and values shown.
 * Needs the Arduino AVR core on the computer for the build; skips without it.
 */
import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SKETCH = readFileSync(new URL("../../fixtures/firmware/knob-dimmer.ino", import.meta.url), "utf8");
const BREAK = SKETCH.split("\n").findIndex((l) => l.includes("analogWrite")) + 1;

test("the Code window: summary, pins, source with a breakpoint, and the run stopping at it (D0529)", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/knob_dimmer" });
  await c.call("code.write", { program: "knob-dimmer", title: "Knob dimmer", target: "uno", ref: "A1", main: "knob-dimmer.ino", files: { "knob-dimmer.ino": SKETCH } });
  test.skip(!!(await c.call("code.list", {})).noBuild, "no Arduino AVR core here");
  await page.goto("/?design=fixture/knob_dimmer");
  await expect(page.locator(".conn-live")).toBeVisible();

  // From the cell's Code row in the Workspace.
  await page.getByRole("tab", { name: "Workspace" }).click();
  await page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^Code(,|$)/ }).first().click();
  const w = page.getByTestId("code-window");
  await expect(w.getByRole("heading", { name: "Knob dimmer" })).toBeVisible();
  await expect(w.getByText("Nobody has written what this program does yet.")).toBeVisible();
  await expect(w.locator("tr", { hasText: "A0" })).toContainText("Match");
  await expect(w.locator("tr", { hasText: "D7" })).toContainText("Check");

  await w.getByRole("button", { name: "Source", exact: true }).click();
  await expect(w.locator(".tk-kw", { hasText: "analogWrite" })).toBeVisible();
  await w.getByTitle(`Stop the run at line ${BREAK} (F9)`).click();
  await expect.poll(async () => (await c.call("code.breaks", { program: "knob-dimmer" })).breaks["knob-dimmer.ino"]).toEqual([BREAK]);

  await w.getByRole("button", { name: /^Play/ }).click();
  await expect(w.locator(".code-now")).toContainText("analogWrite(LED, duty)", { timeout: 60_000 });
  await expect(w.getByTestId("code-clock")).toContainText(`before line ${BREAK}`);
  await expect(w.locator(".code-val").first()).toContainText("raw = ");
  await w.getByRole("button", { name: "Step", exact: true }).click();
  await expect(w.locator(".code-now")).toContainText("Serial.println");
  await w.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(w.locator(".code-now")).toHaveCount(0);
  c.close();
});
