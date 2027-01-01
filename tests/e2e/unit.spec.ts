/**
 * Unit context (D0070): a keyboard-wedge scanner "types" a traveler code
 * anywhere in the app and the chat's unit chip fills in, with no model
 * configured. Hotkeys still work, and a person can correct a value.
 * Batch 23 (D0444): no "Scan unit" button; the chip shows only while a unit is set, and a code typed (or scanned)
 * into the chat and sent with Enter sets the unit too.
 */
import { join } from "node:path";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { scan } from "./scan.ts";
import { ask, EMPTY } from "./ask.ts";

const ben: Actor = { kind: "human", id: "Ben" };
const FIX = join(import.meta.dirname, "../../fixtures/unit");

test("a wedge scan fills the unit chip; the panel shows sources and warnings; hotkeys still work", async ({ page, baseURL }) => {
  const RPC = `${baseURL!.replace(/^http/, "ws")}/rpc`;
  const s = await connectSession(RPC, ben, WebSocket as never);
  // Its own copy of the design (as whiteboard.spec does): in the full e2e, specs before this one change the shared
  // fixture (proposals, notes, whiteboards) and leave it open in the session; a unit left from them is cleared too.
  await s.call("cell.open", { id: "fixture/rc_filter" });
  const project = { ...(await s.call("state.get", {}))!.project, proposals: {} };
  const { designId } = await s.call("cell.importProject", { name: `unit-${Date.now().toString(36)}`, project, ref: "unit e2e" });
  const label = (await s.call("cells.list", {})).find((d) => d.id === designId)?.label ?? designId;
  await s.call("unit.clear", {});
  await s.call("unit.config.set", {
    config: {
      localFile: { path: join(FIX, "units.json") },
      testLogs: { dir: join(FIX, "test-logs"), format: "auto", columns: {}, files: 5 },
      catalog: [
        { board: "RCF-100", design: designId, revision: "B" },
        { board: "OPA-200", design: "fixture/opamp_units", revision: "A" },
      ],
      people: {},
    },
  });
  s.close();

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.getByRole("button", { name: "Unit", exact: true })).toHaveCount(0); // no "Scan unit" call to action
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });

  // A scanner: a fast burst of keys ending in Enter, not in any text field.
  await scan(page, "TRV-1001");
  const chip = page.getByRole("button", { name: "Unit", exact: true });
  await expect(chip).toContainText("U-1001 rev C · ICT 3/7 · 1 failed");
  // The scan's keys didn't reach the hotkeys (e.g. "R" would rotate, "V" ...): no hotkey dialog, no tool change.
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toHaveCount(0);

  await chip.click();
  const panel = page.getByRole("dialog", { name: "Unit context" });
  await expect(panel).toContainText("board B-1001-1 is rev C, newest design here is rev B");
  await expect(panel.locator('[data-board="B-1001-1"]')).toContainText(`shown as ${label} rev B`);
  await expect(panel).toContainText("3V3 rail");
  await expect(panel).toContainText("local-file · units.json");

  // Correcting the board's revision: the warning goes, and the source says who.
  const rev = panel.getByLabel("Board B-1001-1 revision");
  await rev.fill("B");
  await rev.press("Enter");
  await expect(panel.locator('[data-board="B-1001-1"]')).toContainText("corrected by");
  await expect(panel).not.toContainText("board B-1001-1 is rev C");

  // The scan field: data on the label, typed (here) like a person would.
  await panel.getByLabel("Scan field").fill("SN=U-2002;PN=AMP-2;REV=A;STEP=FCT");
  await panel.getByLabel("Scan field").press("Enter");
  await expect(chip).toContainText("U-2002 rev A · FCT");
  await panel.getByLabel("Close").click();

  // A person's hotkey still arrives (held for a moment, then passed on).
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toBeVisible();
  await page.keyboard.press("Escape");

  // The chat agent reads the same unit.
  const c = await connectSession(RPC, ben, WebSocket as never);
  expect((await c.call("unit.get", {}))?.unit.serial).toBe("U-2002");
  await c.call("unit.clear", {});
  c.close();
  await expect(chip).toHaveCount(0);

  // Typed into the chat and sent with Enter (as a person types it, or a USB scanner into the focused box): the unit
  // is set by plain code, no model; the message is not sent to a model.
  const box = page.getByLabel("Message");
  await box.click();
  await box.pressSequentially("TRV-1001");
  await box.press("Enter");
  await expect(chip).toContainText("U-1001 rev C");
  await expect(page.locator(".chat .msg-info").last()).toContainText("Unit on the bench: U-1001");
  await expect(box).toHaveValue(EMPTY);
  // A traveler's data typed into the chat.
  await box.fill("SN=U-2002;PN=AMP-2;REV=A;STEP=FCT");
  await box.press("Enter");
  await expect(chip).toContainText("U-2002 rev A · FCT");
  // An ordinary message is not taken for a code.
  await box.fill(ask("what is the unit's revision?"));
  await box.press("Enter");
  await expect(chip).toContainText("U-2002");
  const d = await connectSession(RPC, ben, WebSocket as never);
  await d.call("unit.clear", {});
  d.close();
});
