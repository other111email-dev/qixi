/**
 * The board view's Fab files section (D0275, add-on "layout"): on KiCad's ecc83 demo, Write puts Zhinü's own
 * Gerber X2 + Excellon files in the design's exports/fab folder and lists them with their layers and counts;
 * an agent's write_fab_files (the same session method) updates the list in the window; the GF180 cell in the
 * same view writes GDS.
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
const DESIGN = ecc83("fab"); // its own copy (demos.ts)

test("Fab files: Write lists the Gerbers and drill files; an agent's write shows up; the GF180 cell writes GDS", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(120_000);
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${DESIGN}"]`)).toBeVisible({ timeout: 30_000 });
  await openBoardViewer(page);
  await openLayoutChecks(page); // a card on the board when asked for (batch 28 e7, D0492)
  const fab = page.locator(".check-pane .fab-section");
  await expect(fab).toBeVisible({ timeout: 30_000 });
  await expect(fab).toContainText("Texts are drawn in Zhinü's stroke font");

  await fab.getByRole("button", { name: "Write", exact: true }).click();
  await expect(fab.locator(".fab-files li")).toHaveCount(10, { timeout: 30_000 }); // 9 Gerbers (copper ×2, mask ×2, paste ×2, silk ×2, edge) + PTH; ecc83 has no NPTH
  await expect(fab).toContainText("ecc83-pp-top_cu.gtl");
  await expect(fab).toContainText("Copper,L1,Top");
  await expect(fab).toContainText("ecc83-pp-PTH.drl");
  await expect(fab).toContainText(/exports\/fab/);
  await expect(fab).toContainText(/F\.SilkS \(Legend,Top\): \d+ flashes, [1-9]\d* draws, \d+ regions, \d+ texts?/); // reference designators drawn (D0417)

  // An agent writes only the copper: the window's list follows (the "files" event).
  const a = await connectSession(RPC, agent, WebSocket as never, 20_000);
  await a.call("cell.open", { id: DESIGN });
  await a.call("layout.fab.write", { layers: ["F.Cu", "B.Cu"] });
  await expect(fab.locator(".fab-files li")).toHaveCount(3, { timeout: 15_000 });
  await expect(fab).toContainText("by claude-opus-5-5");
  a.close();

  // The GF180 cell in the same view: the same action writes GDS.
  await page.locator(".check-pane").getByRole("button", { name: "Try it on a GF180 cell" }).click();
  await expect(fab).toContainText("GDS of the sample cell");
  await fab.getByRole("button", { name: "Write", exact: true }).click();
  await expect(fab.locator(".fab-files li")).toHaveCount(1, { timeout: 15_000 });
  await expect(fab.locator(".fab-files li")).toContainText(".gds");
});
