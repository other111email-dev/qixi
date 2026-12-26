/**
 * Batch 50 item 1 (Qixi Q0084): a KiCad file nobody has edited yet opens by its address; the first edit makes it a cell
 * of its own, and from then on its new id, and only that, is in the page, the address and every window, with its board
 * still in Layout. On its own ecc83 copy (demos.ts), which no other spec opens.
 * Run: cd tests/e2e && npx playwright test b50-a-fresh-kicad-id.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, placedPinsOf } from "@zhinu/core";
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
  // The windows come back after a reload, as for a person (dock-memory.ts: off under a test driver unless asked).
  await page.addInitScript(() => localStorage.setItem("zhinu.e2e.dockMemory", "on"));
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
    const sheet = async () => Object.values((await c.call("state.get", {}))!.project.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === "R1"))!;
    const r1 = async () => (await sheet()).symbols.find((s) => s.annotations[0]?.reference === "R1")!;
    const was = await r1();
    // Its middle, between the two pins: at a pin the click picks the pin.
    const [a, b] = placedPinsOf(await sheet(), was).map((p) => p.at), mid = { x: (a!.x + b!.x) / 2, y: (a!.y + b!.y) / 2 };
    await canvas.click({ position: { x: 5, y: 5 } });
    const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
    // Beside the layout the sheet is small, a pin always near: zoom in on R1 first; the point under the pointer stays.
    const box = (await canvas.boundingBox())!;
    await page.mouse.move(box.x + mid.x * view.scale + view.ox, box.y + mid.y * view.scale + view.oy);
    for (let i = 0; i < 6; i++) await page.mouse.wheel(0, -200);
    await expect.poll(async () => (JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number }).scale).toBeGreaterThan(view.scale * 2);
    await page.mouse.down();
    await page.mouse.up();
    await expect(page.locator('.schematic').getByRole("complementary", { name: /^Pin / })).toHaveCount(0);
    await page.keyboard.press("r");
    await expect.poll(async () => (await r1()).rotation).not.toBe(was.rotation);

    // Exactly the new id, one no other cell had, named after the file.
    await expect.poll(() => cellIdNow(FILE), { timeout: 15_000 }).toMatch(/^ecc83-pp( \(\d+\))?$/);
    const id = await cellIdNow(FILE);
    expect(before).not.toContain(id);
    await expect.poll(() => said(page), { timeout: 15_000 }).toEqual(all(id));
    await expect.poll(() => board(page)).toBe(true);

    // And after a reload, from the new address; the windows are kept under the new id (saved a moment after the change).
    await expect.poll(async () => Object.keys(((await c.call("prefs.get", {})).dockLayouts?.zhinu?.[id]?.layout as { panels?: object } | undefined)?.panels ?? {}).length, { timeout: 15_000 }).toBeGreaterThan(1);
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
