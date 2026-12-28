/**
 * Zhinü's Workspace (batch 25 group A; D0452, D0453, D0455) on fixture/reused_sheet, one sheet file placed twice
 * (stage_a, stage_b), each box with IN and OUT pins:
 * - c15: the schematic window's cell pill lists the boxes as pages, each saying on hover what it is and its path
 *   (batch 35 z1 rewrite: the Workspace lists views only since Q0029);
 * - c19: with "Pin ends show squares" on always, the boxes' wired pins get the square like a part's;
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const ID = "fixture/reused_sheet";

async function open(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: ID });
  await page.goto(`/?design=${ID}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", ID)}`)).toBeVisible({ timeout: 15_000 });
  await page.locator('[data-files-tab="workspace"]').click();
  return { c, tree: page.getByRole("tree", { name: "Workspace" }) };
}
const row = (page: Page, name: RegExp) => page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name });

// Rewritten in batch 35 z1: since batch 34 w1 (Qixi Q0029) the Workspace's Schematic row has no children; a cell's
// pages are listed by its schematic window's cell pill (D0469, D0471), each told apart by its path on hover.
test("c15: the reused sheet's two boxes are pages in the schematic window's cell pill, told apart by their path on hover; a pick opens its sheet", async ({ page }) => {
  const { c } = await open(page);
  try {
    // The Workspace's Schematic row: a view, no page rows under it (they're the pill's).
    await expect(row(page, /^Schematic/).first()).toBeVisible();
    await expect(row(page, /^page \d+ · stage_(a|b)$/)).toHaveCount(0);
    const pill = page.locator(`.win-row[data-kind="schematic"]${byCell("data-cell", ID)} .win-cell`).first();
    await pill.click();
    const list = page.locator(".bar-drop.cell-search");
    await expect(list).toHaveCount(1);
    const pageRow = (name: string) => list.locator('[role="option"][data-section="page"]', { hasText: name }).first();
    const a = pageRow("stage_a"), b = pageRow("stage_b");
    await expect(a).toBeVisible();
    await expect(b).toBeVisible();
    await expect(a).toHaveAttribute("title", new RegExp(`stage_a`));
    await expect(b).toHaveAttribute("aria-description", new RegExp(`stage_b`));
    expect(await a.getAttribute("title")).not.toBe(await b.getAttribute("title"));
    await b.click();
    await expect(page.locator('.win-row[data-kind="schematic"] .win-cell-page', { hasText: "stage_b" }).first()).toBeVisible({ timeout: 10_000 });
  } finally {
    await page.keyboard.press("Escape").catch(() => undefined);
    c.close();
  }
});

test("c19: with pin ends on always, a box's wired pins get the square", async ({ page }) => {
  const { c } = await open(page);
  try {
    await c.call("prefs.set", { prefs: { pinMarks: "always" } });
    const canvas = page.locator("canvas.viewer").first();
    await expect(canvas).toHaveAttribute("data-pin-marks", /stage_a\.IN:square/);
    await expect(canvas).toHaveAttribute("data-pin-marks", /stage_b\.OUT:(square|circle)/);
    await c.call("prefs.set", { prefs: { pinMarks: "off" } });
    await expect(canvas).not.toHaveAttribute("data-pin-marks", /stage_a\.IN:square/);
  } finally {
    await c.call("prefs.set", { prefs: { pinMarks: "off" } }).catch(() => {});
    c.close();
  }
});

// c1 (the cell's Whiteboards rows and ＋ New whiteboard in the Workspace) was removed in batch 35 z1: batch 34 w1 took
// every Whiteboards row out of the tree (Q0029), and batch 35 t8 makes a whiteboard a view of a cell (Add a view… ›
// Whiteboard, Q0031) and owns its tests. The draw bar's missing Whiteboards button is checked by t8's specs.
