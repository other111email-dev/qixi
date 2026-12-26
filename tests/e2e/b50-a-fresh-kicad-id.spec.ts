/**
 * Batch 50 item 1 (Qixi Q0084): a KiCad file nobody has edited yet opens by its address; the first edit makes it a cell
 * of its own, and from then on its new id, and only that, is in the page, the address and every window, with its board
 * still in Layout. On its own ecc83 copy (demos.ts), which no other spec opens.
 * Run: cd tests/e2e && npx playwright test b50-a-fresh-kicad-id.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { cellIdNow } from "./cell-id.ts";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const FILE = ecc83("fresh");

/** What the page, its address, the schematic and the layout window say the cell is. */
const said = (page: Page) => page.evaluate(() => ({
  page: document.querySelector(".app")?.getAttribute("data-design"),
  address: new URL(location.href).searchParams.get("design"),
  schematic: [...document.querySelectorAll('.win-bar[data-kind="schematic"]')].map((e) => e.getAttribute("data-cell")),
  layout: [...document.querySelectorAll('[data-kind="layout"][data-cell]')].map((e) => e.getAttribute("data-cell")),
}));
const all = (id: string) => ({ page: id, address: id, schematic: [id], layout: [id] });
/** The cell's own board is drawn, not the blank one shown while it loads. */
const board = (page: Page) => page.evaluate(() => {
  const s = (window as unknown as { zhinuBoard: { get(): { board?: unknown; from?: string } } }).zhinuBoard.get();
  return s.board !== undefined && s.from !== "sketch";
});

test("a KiCad file edited for the first time: its new id everywhere, its board still in Layout", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.skip(!addonsOn("layout"), offReason("layout"));
  test.setTimeout(150_000);
  // Nobody has edited it: the server still knows it by its address.
  expect(await cellIdNow(FILE)).toBe(FILE);
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const before = (await c.call("cells.list", {})).map((d) => d.id);
    await page.goto(`/?design=${encodeURIComponent(FILE)}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    const canvas = page.locator(".schematic canvas.viewer").first();
    await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
    await openBoardViewer(page);
    await expect.poll(() => board(page), { timeout: 30_000 }).toBe(true);
    await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
    await expect.poll(() => said(page)).toEqual(all(FILE));

    // The person turns R1 by hand: the first edit.
    await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(FILE);
    const r1 = async () => Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols).find((s) => s.annotations[0]?.reference === "R1")!;
    const was = await r1();
    await canvas.click({ position: { x: 5, y: 5 } });
    const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    await canvas.click({ position: { x: was.at.x * view.scale + view.ox, y: was.at.y * view.scale + view.oy } });
    await page.keyboard.press("r");
    await expect.poll(async () => (await r1()).rotation).not.toBe(was.rotation);

    // Exactly the new id, one no other cell had, named after the file.
    await expect.poll(() => cellIdNow(FILE), { timeout: 15_000 }).toMatch(/^ecc83-pp( \(\d+\))?$/);
    const id = await cellIdNow(FILE);
    expect(before).not.toContain(id);
    await expect.poll(() => said(page), { timeout: 15_000 }).toEqual(all(id));
    await expect.poll(() => board(page)).toBe(true);

    // And after a reload, from the new address.
    await page.reload();
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => said(page), { timeout: 30_000 }).toEqual(all(id));
    await expect.poll(() => board(page), { timeout: 30_000 }).toBe(true);
    await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
    expect((await r1()).rotation).not.toBe(was.rotation);
  } finally {
    c.close();
  }
});
