/**
 * The board view's Check pane (D0266–D0268, add-on "layout"): DRC + LVS on KiCad's ecc83 demo (the same
 * two silk-to-edge warnings kicad-cli finds, plus our two join warnings, D0312: KiCad's own 0.8 mm tracks
 * that end 1.66 / 1.78 mm from the centre of P1's / P4's 3 mm pads; LVS 9 of 9 nets), zoom to a finding, waive it with a reason
 * (kept with the person's name, out of the count); an agent's waiver shows as proposed with Keep / Drop;
 * then the GF180MCU rule-breaker cell in the same view, its findings by rule with the PDK deck as source.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer, openLayoutChecks } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const DESIGN = ecc83("drc"); // its own copy (demos.ts)

test("Check pane: findings by rule, zoom, waive with a reason; agent's waiver kept; GF180 cell", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${DESIGN}"]`)).toBeVisible({ timeout: 30_000 });
  await openBoardViewer(page);
  await openLayoutChecks(page); // a card on the board when asked for (batch 28 e7, D0492)
  const pane = page.locator(".check-pane");
  await expect(pane).toBeVisible({ timeout: 30_000 });
  await expect(pane).toContainText("Not checked yet");

  // Ctrl+Alt+C in the pane runs the check.
  await pane.focus();
  await page.keyboard.press("Control+Alt+c");
  await expect(pane.locator("h3 .badge.warn")).toHaveText("4", { timeout: 30_000 });
  await expect(pane.locator("h3")).toContainText("LVS ✓");
  await expect(pane).toContainText("LVS: 9 of 9 nets built in one piece of copper");
  await expect(pane.locator(".check-group-head", { hasText: "Silk to edge" })).toContainText("2");
  // Zhinü's own join check (D0312, not a KiCad type): the demo's tracks into P1 pad 2 and P4 pad 1.
  await expect(pane.locator(".check-group-head", { hasText: "Track ends off pad centre" })).toContainText("2");

  // Select a silk finding: its rule and where the rule came from.
  const silk = pane.locator(".check-group", { has: page.locator(".check-group-head", { hasText: "Silk to edge" }) });
  const first = silk.locator(".row").first();
  await first.click();
  await expect(pane).toContainText("min_silk_clearance");
  await expect(pane).toContainText("ecc83-pp.kicad_pro");

  // Waive it with a reason.
  await pane.getByRole("button", { name: "Waive…" }).click();
  await pane.getByLabel("Reason for the waiver").fill("P4 overhangs the edge on purpose");
  await pane.getByLabel("Reason for the waiver").press("Enter");
  await expect(pane.locator("h3 .badge.warn")).toHaveText("3");
  await expect(pane).toContainText("show 1 waived");

  // An agent proposes a waiver on the other one: still counted, Keep / Drop for the person.
  const a = await connectSession(RPC, agent, WebSocket as never, 20_000);
  await a.call("cell.open", { id: DESIGN });
  const last = (await a.call("layout.drc.get", {}))!;
  const other = last.report.findings.find((f) => f.check === "silk_edge_clearance" && !f.waived)!;
  await a.call("layout.drc.waive", { finding: other.id, reason: "same connector, other side" });
  await expect(pane.locator(".row .badge", { hasText: "waive proposed" })).toBeVisible();
  await expect(pane.locator("h3 .badge.warn")).toHaveText("3");
  await pane.locator(".row", { hasText: "waive proposed" }).click();
  await pane.getByRole("button", { name: "Keep" }).click();
  // Both silk warnings waived: only the two track ends are left.
  await expect(pane.locator("h3 .badge.warn")).toHaveText("2");
  await expect(pane).toContainText("show 2 waived");
  expect((await a.call("layout.drc.get", {}))!.report.findings.filter((f) => !f.waived).map((f) => f.check)).toEqual(["track_end_off_pad", "track_end_off_pad"]);
  a.close();

  // The same engine on a GF180MCU cell.
  await pane.getByRole("button", { name: "Try it on a GF180 cell" }).click();
  await expect(pane).toContainText("The GF180MCU cell made to break one rule per structure");
  await pane.getByRole("button", { name: /^Check/ }).click();
  await expect(pane.locator("h3 .badge.bad")).toHaveText("11", { timeout: 30_000 });
  for (const g of ["Area", "Enclosure", "Space", "Width"]) await expect(pane.locator(".check-group-head", { hasText: g })).toBeVisible();
  await pane.locator(".row", { hasText: "0.2 µm < 0.23 µm" }).click();
  await expect(pane).toContainText("tech:M1.2a");
  await expect(pane).toContainText("gf180mcu_fd_pr@9f992d5");
  await pane.getByRole("button", { name: "Back to the cell's layout" }).click();
  await expect(pane).toContainText("ecc83-pp.kicad_pcb");
});
