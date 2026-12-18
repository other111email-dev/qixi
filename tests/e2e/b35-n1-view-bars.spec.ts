/**
 * n1 (batch 35, Zhinü D0516): the schematic and layout windows' bars.
 *  - Schematic: Checks, Netlist (the Nets table until n2's Netlist window) and Export…; no Outputs ▾. Export… opens the
 *    Export… form on "For another tool", with the schematic's earlier exports inside (a netlist written before is
 *    listed; the BOM and the plain netlist aren't) and Show in Files.
 *  - Layout: Checks and Export… (the form on "To make it", the fab files listed inside); no Outputs ▾.
 * What the test writes goes again in afterEach (the new cell's folder; the fab files in its own ecc83 copy).
 * Screenshots go to $N1_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b35-n1-view-bars.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["N1_SHOTS"];
const LAYOUT = ecc83("view-bars");

let c: SessionClient | undefined;
const made: { paths: string[]; root: "kb" | "design" }[] = [];
test.afterEach(async () => {
  for (const m of made) await c?.call("files.delete", { ...m, why: "b35-n1 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  c?.close();
  c = undefined;
});

async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 60_000 });
}

test("schematic bar: Checks, Netlist, Export… (earlier exports inside, no BOM), no Outputs ▾", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never, 20_000);
  const { designId } = await c.call("cell.create", { name: `n1-bar-${Date.now().toString(36)}` });
  made.push({ paths: [(await c.call("sim.model.entries", { cell: designId })).dir], root: "kb" });
  await c.call("cell.open", { id: designId });
  await c.call("cell.exportNetlist", { format: "pads" });
  await goto(page, designId);
  const bar = page.locator(`.win-bar[data-cell="${designId}"][data-kind="schematic"]`).first();
  await expect(bar.getByTestId("view-bar-checks")).toBeVisible();
  await expect(bar.getByTestId("view-bar-outputs")).toHaveCount(0);
  await expect(bar.getByTestId("view-bar-netlist")).toHaveText("Netlist");
  await expect(bar.getByTestId("view-bar-export")).toHaveText("Export…");
  if (SHOTS) await bar.screenshot({ path: `${SHOTS}/schematic-bar.png` });

  // Netlist: the cell's nets.
  await bar.getByTestId("view-bar-netlist").click();
  await expect(page.locator('.table-viewer[data-table="nets"]')).toBeVisible({ timeout: 10_000 });

  // Export…: the form on "For another tool", the earlier netlist inside, no BOM.
  await bar.getByTestId("view-bar-export").click();
  const form = page.getByRole("dialog", { name: "Export" });
  await expect(form).toBeVisible();
  await expect(form.locator('details[data-section="tool"]')).toHaveAttribute("open", "");
  await expect(form.locator('details[data-section="make"]')).not.toHaveAttribute("open", "");
  const earlier = form.getByTestId("export-earlier");
  // The PADS netlist (exports/pads/), and only it: the BOM (exports/bom.csv, written with every save) isn't listed.
  await expect(earlier.locator('tr[data-output^="exports/"]')).toHaveCount(1, { timeout: 10_000 });
  await expect(earlier.locator('tr[data-output="exports/pads"]')).toContainText("pads");
  await expect(earlier.locator('tr[data-output="exports/bom.csv"], tr[data-output="derived/netlist.json"]')).toHaveCount(0);
  if (SHOTS) await form.screenshot({ path: `${SHOTS}/schematic-export.png` });
  // Show in Files closes the form and shows Files.
  await earlier.getByRole("button", { name: "Show in Files" }).click();
  await expect(form).toHaveCount(0);
  await expect(page.locator('[data-files-tab="files"]')).toHaveAttribute("aria-selected", "true");
});

test("layout bar: Checks and Export… (fab files inside), no Outputs ▾", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.skip(!addonsOn("layout"), "the layout add-on is off");
  test.setTimeout(180_000);
  c = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await c.call("cell.open", { id: LAYOUT });
  await c.call("layout.start", { from: "board", replace: true });
  await c.call("layout.fab.write", {});
  made.push({ paths: ["exports/fab"], root: "design" });
  await goto(page, LAYOUT);
  await openBoardViewer(page);
  const panel = page.locator(".board-panel").first();
  await expect(panel.getByTestId("view-bar-checks")).toBeVisible({ timeout: 60_000 });
  await expect(panel.getByTestId("view-bar-outputs")).toHaveCount(0);
  await expect(panel.getByTestId("view-bar-netlist")).toHaveCount(0);
  const exp = panel.getByRole("button", { name: "Export…", exact: true });
  await expect(exp).toHaveCount(1);
  if (SHOTS) await panel.locator(".win-bar, .board-bar").first().screenshot({ path: `${SHOTS}/layout-bar.png` }).catch(() => undefined);
  await exp.click();
  const form = page.getByRole("dialog", { name: "Export" });
  await expect(form.locator('details[data-section="make"]')).toHaveAttribute("open", "");
  const earlier = form.getByTestId("export-earlier");
  await expect(earlier.locator('tr[data-output="exports/fab"]')).toContainText("Fab files", { timeout: 10_000 });
  await expect(earlier.locator('tr[data-output="exports/bom.csv"]')).toHaveCount(0);
  if (SHOTS) await form.screenshot({ path: `${SHOTS}/layout-export.png` });
  await form.getByRole("button", { name: "Close" }).click();
  await expect(form).toHaveCount(0);
});
