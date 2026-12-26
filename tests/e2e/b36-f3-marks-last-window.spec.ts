/**
 * Batch 36 f3 (batch 35's left-out e2e): marks last only while the cell is open (batch 35 n3, D0518; Ben: "keep personal
 * and lasts only while cell is open"). Every schematic and layout window on a cell holds its marks: closing one of two
 * keeps them (the other still shows them); once the last window on the cell closes they go (after a short grace,
 * RELEASE_GRACE_MS = 1.5 s, for a window that re-mounts), so the schematic opened again shows none.
 * On its own ecc83 copy (`demo/ecc83-marks-close`). Marks are the page's own (never saved); afterEach checks the cell's
 * overlays are as they were.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5820 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b36-f3-marks-last-window.spec.ts
 */
import { cellIdNow } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";

const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const DESIGN = ecc83("marks-close");
const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
/** RELEASE_GRACE_MS (find-pills.ts) and some. */
const PAST_GRACE = 2500;

const canvas = (page: Page) => page.locator(".schematic canvas.viewer").first();
const bar = (page: Page, kind: "schematic" | "layout") => page.locator(`.win-bar[data-kind="${kind}"]`).first();
const schematicWindow = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".schematic") });
const layoutWindow = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".board-panel") });
type BoardMark = { id: string; style: string };
const boardMarks = (page: Page) => page.evaluate(() => ((((globalThis as { zhinuBoardMarks?: Record<string, unknown> }).zhinuBoardMarks ?? {})["2d"] ?? []) as BoardMark[]).filter((m) => m.id.startsWith("pill:")));

async function toPage(page: Page, p: { x: number; y: number }) {
  const box = (await canvas(page).boundingBox())!;
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
/** The schematic again, from the Workspace's Schematic row. */
async function openSchematic(page: Page) {
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  await tree.getByRole("treeitem", { name: /^Schematic/ }).first().click();
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
}
async function hoverClick(target: Locator) {
  await target.hover();
  await target.page().evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await target.click();
}

let overlaysBefore = -1;
test.afterEach(async () => {
  // Marks are never saved: the cell's overlays are as they were.
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const st = await c.call("state.get", {});
    if (overlaysBefore >= 0 && st && st.designId === (await cellIdNow(DESIGN))) expect(Object.keys(st.project.overlays).length).toBe(overlaysBefore);
  } finally {
    c.close();
    overlaysBefore = -1;
  }
});

test("f3: marks stay while a window on the cell is open, and go when the last one closes", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(150_000);
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(await cellIdNow(DESIGN));
  const st = (await c.call("state.get", {}))!;
  overlaysBefore = Object.keys(st.project.overlays).length;
  const doc = Object.values(st.project.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === "R2"))!;
  const r2 = doc.symbols.find((s) => s.annotations[0]?.reference === "R2")!;
  c.close();

  // Two windows on the cell: the schematic and its layout.
  await openBoardViewer(page);
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board?: unknown } } }).zhinuBoard.get().board !== undefined), { timeout: 20_000 }).toBe(true);
  const two = page.locator(".board-panel").getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  await canvas(page).click({ position: { x: 5, y: 5 } });

  // R2 › Mark ▸ Highlight: a mark on the sheet and on the layout (R2 outlined), a Marks 1 chip in both bars.
  const at = await toPage(page, r2.at);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Mark", exact: true }).hover();
  await page.getByRole("menu", { name: "Mark" }).getByRole("menuitem", { name: "Highlight", exact: true }).click();
  await expect(bar(page, "schematic").getByRole("button", { name: "Marks 1" })).toBeVisible();
  await expect(bar(page, "layout").getByRole("button", { name: "Marks 1" })).toBeVisible();
  await expect.poll(async () => (await boardMarks(page)).filter((m) => m.style === "pad").length, { timeout: 15_000 }).toBeGreaterThanOrEqual(1);

  // Close the schematic: the layout still holds the cell, so the mark stays (also past the grace).
  await page.keyboard.press("Escape");
  await hoverClick(schematicWindow(page).getByRole("button", { name: "Close", exact: true }));
  await expect(page.locator(".schematic")).toHaveCount(0);
  await page.waitForTimeout(PAST_GRACE);
  await expect(bar(page, "layout").getByRole("button", { name: "Marks 1" })).toBeVisible();
  expect((await boardMarks(page)).filter((m) => m.style === "pad").length).toBeGreaterThanOrEqual(1);
  // The schematic opened again shows it (what the end of the test checks the absence of).
  await openSchematic(page);
  await expect(bar(page, "schematic").getByRole("button", { name: "Marks 1" })).toBeVisible();
  await hoverClick(schematicWindow(page).getByRole("button", { name: "Close", exact: true }));
  await expect(page.locator(".schematic")).toHaveCount(0);

  // Close the layout too: no window on the cell is left, and after the grace its marks are gone.
  await hoverClick(layoutWindow(page).getByRole("button", { name: "Close", exact: true }));
  await expect(page.locator(".board-panel")).toHaveCount(0);
  await page.waitForTimeout(PAST_GRACE);

  // The schematic again: no marks, no Marks chip.
  await openSchematic(page);
  await expect(bar(page, "schematic")).toBeVisible();
  await expect(bar(page, "schematic").locator(".win-pill[data-mark]")).toHaveCount(0);
  await expect(bar(page, "schematic").getByRole("button", { name: /^Marks/ })).toHaveCount(0);
});
