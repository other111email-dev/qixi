/**
 * Items (D0298, D0299), the simple tab beside Files, in a real browser: the same entries in the same
 * order for a PCB (the ecc83 demo, when KiCad's demos are installed), an IC design on GF180MCU and a
 * chiplet package with two dies; each view row opens what it says (a sheet, the board, the BOM), the ERC is the
 * schematic window's Checks (views only since batch 34 w1, Q0029; the die test rewritten in batch 35 z1). The IC and package are
 * made through the session in this run's throwaway workspace (packages/server/src/items-fixture.ts).
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { openPicker } from "./design-picker.ts";
import { ITEMS_DESIGNS, makeItemsDesigns } from "../../packages/server/src/items-fixture.ts";
import { ecc83 } from "./demos.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DEMOS = process.env["KICAD_DEMOS_DIR"] ?? "/usr/share/kicad/demos";

async function openItems(page: Page, id: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id });
  c.close();
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 15_000 });
  // The workspace is a tab of the Files window, before Files (D0462).
  await expect(page.locator(".files-tab [role=tab]").first()).toHaveText("Workspace");
  await page.locator('[data-files-tab="workspace"]').click();
  return page.getByRole("tree", { name: "Workspace" });
}
const row = (page: Page, name: string | RegExp) => page.getByRole("treeitem", { name: typeof name === "string" ? new RegExp(`^${name}(,|$)`) : name });
/** The entry labels under the design, in order. */
const entries = (page: Page) => page.locator('[role="treeitem"][aria-level="2"] .items-name').allTextContents();

test("ecc83-pp: Schematic, Layout, BOM…; entries open the sheet, the layout, the BOM and the ERC", async ({ page }) => {
  test.skip(!existsSync(`${DEMOS}/ecc83`), "KiCad's demos aren't installed");
  await openItems(page, ecc83("items"));
  // The top row shows the cell's name only; what it is is its hover text (D0452 §3).
  await expect(row(page, "ecc83-pp")).toHaveAttribute("title", /PCB · 2-layer/);
  const list = await entries(page);
  // The BOM row is "BOM & configs" since batch 32 g10 (Qixi Q0022). A KiCad demo has no cell folder: no Symbol row (D0507).
  expect(list.slice(0, 3)).toEqual(["Schematic", "Layout", "BOM & configs"]);
  // Views only since batch 34 w1 (Q0029): Checks is the schematic window's row's.
  expect(list).not.toContain("Checks");

  await row(page, "Layout").click();
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  await row(page, "BOM & configs").click();
  await expect(page.locator(".dv-tab", { hasText: /BOM|Bill of materials|Design table/ })).toBeVisible();
  await page.locator('[data-files-tab="workspace"]').click();
  await page.locator('.win-bar[data-kind="schematic"]').first().getByTestId("view-bar-checks").click();
  await expect(page.getByRole("status").filter({ hasText: /Electrical check/ })).toBeVisible();
});

// Rewritten in batch 35 z1: since batch 34 w1 (Qixi Q0029) a cell's rows are its views. The dies were the BOM row's
// children and the "Back to" breadcrumb came from them: neither is in the tree any more (w1's For Ben: a die opens from
// its part on the schematic or the BOM window), so this tests what each kind of cell's rows say and open.
test("an IC's Layout says GF180MCU; a package says Package layout; each cell's views open; other cells come from the pill", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await makeItemsDesigns(c);
  // The die in the Workspace too, so its rows are listed (the person's list, batch 30 e3); put back after.
  const before = await c.call("prefs.get", {});
  const mine = before.workspace?.zhinu ?? [];
  await c.call("prefs.set", { prefs: { workspace: { ...before.workspace, zhinu: [...mine, ...[ITEMS_DESIGNS.die].filter((x) => !mine.includes(x))] } } });
  c.close();
  try {
    await openItems(page, ITEMS_DESIGNS.pkg);
    await expect(row(page, "hub_package")).toHaveAttribute("title", /package · 4-layer substrate/);
    // Views only: Schematic, Package layout (its technology as the note), BOM & configs.
    expect((await entries(page)).slice(0, 3)).toEqual(["Schematic", "Package layout", "BOM & configs"]);
    for (const gone of ["Make a symbol…", "Checks", "Outputs"]) expect(await entries(page)).not.toContain(gone);
    await expect(page.locator(".items-hdr", { hasText: "Other designs" })).toHaveCount(0);
    // The way to another cell is a window's title search: amp_core is there.
    const picks = await openPicker(page);
    await page.getByRole("combobox", { name: /Open a cell/ }).first().fill(ITEMS_DESIGNS.ic);
    await expect(picks.and(page.locator(`[data-value="${ITEMS_DESIGNS.ic}"]`)).first()).toBeVisible();
    await page.keyboard.press("Escape");

    // The die, from its own Workspace row: an IC on GF180MCU, its Layout (the GDS) opens in the board view.
    await page.locator('[data-files-tab="workspace"]').click();
    const die = row(page, "usb_phy");
    // A closed cell's hover is generic ("Cell · …") until it's read; its Layout row's note says the technology.
    await expect(die).toBeVisible();
    const dieRows = page.getByRole("tree", { name: "Workspace" }).locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="usb_phy"])').first();
    if ((await die.getAttribute("aria-expanded")) === "false") await die.getByRole("button", { name: "Unfold usb_phy" }).click();
    await expect(dieRows.getByRole("treeitem", { name: /^Layout, .*GF180MCU/ })).toBeVisible({ timeout: 20_000 });
    await dieRows.getByRole("treeitem", { name: /^Layout/ }).click();
    await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
    await expect(page.locator(`.app[data-design="${ITEMS_DESIGNS.die}"]`)).toBeVisible({ timeout: 15_000 });
    // Its schematic opens: the window's pill names it (batch 26 d7, D0470).
    await page.locator('[data-files-tab="workspace"]').click();
    await dieRows.getByRole("treeitem", { name: /^Schematic/ }).click();
    await expect(page.locator('.win-row[data-kind="schematic"] .win-cell-name', { hasText: "usb_phy" }).first()).toBeVisible({ timeout: 15_000 });
  } finally {
    const c2 = await connectSession(RPC, ben, WebSocket as never);
    await c2.call("prefs.set", { prefs: { workspace: before.workspace ?? { zhinu: [] } } }).catch(() => undefined);
    c2.close();
  }
});
