/**
 * Every view is its own window (D0079): opening the board, the session map
 * and a second sheet tiles them, one panel per window; each
 * window's bar has worded buttons (Pop out, Maximise, Close; no Float, D0168),
 * a popped-out window docks back with its zoom (Dock, or closing its window),
 * and one dropped on another's bar is a tab there, out again with Own window (D0595; the rest in b60-window-tabs.spec.ts).
 */
import { existsSync } from "node:fs";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { addKicadOriginal, resetExplorerRoots } from "./explorer-roots.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

async function hoverClick(target: Locator) {
  await target.hover();
  await target.page().evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await target.click();
}

test.afterEach(resetExplorerRoots);

const windowOf = (page: Page, title: string) => page.locator(".dv-groupview", { has: page.locator(".dv-tab", { hasText: title }) });
/** The schematic's window (titled by the design's name). */
const schematicWindow = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".schematic") });

test("views open as their own tiled windows with worded buttons", async ({ page }) => {
  // Wide enough for all five side by side (at 1280 px the fifth folds to a tab: batch 36 M, Q0034, its own spec).
  await page.setViewportSize({ width: 1920, height: 900 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });

  await openBoardViewer(page);
  await hoverClick(page.getByRole("button", { name: "Settings", exact: true }));
  await expect(page.locator(".settings")).toBeVisible();

  // One panel per window: as many windows as tabs, each a single tab.
  const tabs = await page.locator(".dv-tab").count();
  expect(tabs).toBeGreaterThanOrEqual(5); // files, schematic, chat, board, settings
  // Each view its own window; Workspace and Files are two tabs inside the Files window, one dock tab (D0462).
  await expect(page.locator(".dv-groupview")).toHaveCount(tabs);
  for (const g of await page.locator(".dv-groupview").all()) await expect(g.locator(".dv-tab")).toHaveCount(1);

  // Worded window buttons: Maximise and Close always; a wide window also has Pop out. No Float anywhere (D0168).
  const map = windowOf(page, "Settings");
  await expect(map.getByRole("button", { name: "Close", exact: true })).toBeVisible();
  await hoverClick(map.getByRole("button", { name: "Maximise" }));
  await expect(map.getByRole("button", { name: "Maximise" })).toHaveText("Restore");
  await expect(map.getByRole("button", { name: "Pop out", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Float", exact: true })).toHaveCount(0);
  await hoverClick(map.getByRole("button", { name: "Maximise" }));
  await expect(map.getByRole("button", { name: "Maximise" })).toHaveText("Maximise");

  // Dropped on another's title bar a window is a tab there (D0595), and Own window takes it out again.
  const target = page.locator(".dv-groupview", { has: page.locator(".schematic") }).first();
  await windowOf(page, "Settings").locator(".dv-tab").dragTo(target.locator(".dv-tab"));
  await expect(windowOf(page, "Settings").locator(".dv-tab")).toHaveCount(2);
  // (From the title's menu: the button is there from 480 px on, and one of five windows is narrower.)
  await windowOf(page, "Settings").locator(".dv-tab", { hasText: "Settings" }).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Own window", exact: true }).click();
  for (const g of await page.locator(".dv-groupview").all()) await expect(g.locator(".dv-tab")).toHaveCount(1);

  // Close takes the window away.
  await hoverClick(windowOf(page, "Settings").getByRole("button", { name: "Close", exact: true }));
  await expect(page.locator(".settings")).toHaveCount(0);
  await expect(page.locator(".dv-groupview")).toHaveCount(tabs - 1);
});

test("a popped-out schematic docks back with its zoom: by Dock, and by closing its window (D0168)", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const scaleOf = async (c: Locator) => (JSON.parse((await c.getAttribute("data-view")) ?? "{}") as { scale?: number }).scale ?? 0;
  const windows = await page.locator(".dv-groupview").count();
  for (const how of ["Dock", "close the window"] as const) {
    const popup = page.waitForEvent("popup");
    await hoverClick(schematicWindow(page).getByRole("button", { name: "Pop out", exact: true }));
    const pop = await popup;
    const canvas = pop.locator("canvas.viewer");
    await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
    await expect(page.locator("canvas.viewer")).toHaveCount(0);
    // A pop-out's bar: Dock and Close, no Float or Pop out.
    await expect(pop.getByRole("button", { name: "Dock", exact: true })).toBeVisible();
    await expect(pop.getByRole("button", { name: "Close", exact: true })).toBeVisible();
    for (const name of ["Float", "Pop out"]) await expect(pop.getByRole("button", { name, exact: true })).toHaveCount(0);
    // Zoom in there: the zoom comes back with it.
    const before = await scaleOf(canvas);
    const box = (await canvas.boundingBox())!;
    await pop.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await pop.mouse.wheel(0, -500);
    await expect.poll(() => scaleOf(canvas)).toBeGreaterThan(before * 1.5);
    const zoomed = await scaleOf(canvas);
    // Dock closes this very window, now and then before Playwright has counted the click as done; that it closed is asked next.
    if (how === "Dock") await pop.getByRole("button", { name: "Dock", exact: true }).click().catch((e: Error) => { if (!/has been closed/.test(e.message)) throw e; });
    else await pop.close({ runBeforeUnload: true }); // the window's own ×
    await expect.poll(() => pop.isClosed()).toBe(true);
    const back = page.locator("canvas.viewer");
    await expect(back).toHaveCount(1, { timeout: 10_000 });
    await expect(schematicWindow(page)).toHaveCount(1);
    await expect(page.locator(".dv-groupview")).toHaveCount(windows);
    await expect.poll(() => scaleOf(back)).toBeCloseTo(zoomed, 5);
  }
});

test("schematic sheets share a window as tabs, or tile into their own windows (D0080)", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  await page.goto("/?design=demo/complex_hierarchy");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="demo/complex_hierarchy"], [data-design="complex_hierarchy"])')).toBeVisible({ timeout: 15_000 });
  const schematicWindows = page.locator(".dv-groupview", { has: page.locator(".schematic") });
  await expect(schematicWindows).toHaveCount(1);

  // The sheet files are under the KiCad original, a right-click away since the knowledge base became the only default root (D0448).
  await addKicadOriginal(page);
  // By default another sheet opens as a tab in the schematic window.
  const sheet = page.locator(".tree-file", { hasText: "ampli_ht.kicad_sch" });
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as schematic: ampli_ht_horizontal" }).click();
  await expect(schematicWindows).toHaveCount(1);
  await expect(schematicWindows.locator(".dv-tab")).toHaveCount(2);

  // Tile sheets: each in its own window, side by side.
  await hoverClick(schematicWindows.getByRole("button", { name: "Tile sheets" }));
  await expect(schematicWindows).toHaveCount(2);
  for (const g of await schematicWindows.all()) await expect(g.locator(".dv-tab")).toHaveCount(1);

  // The choice is remembered: with "their own window", the next sheet tiles too.
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Their own window, tiled" }).click();
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as schematic: ampli_ht_vertical" }).click();
  await expect(schematicWindows).toHaveCount(3);

  // Dragging a sheet onto another schematic window's title bar makes it a tab there again.
  const [first, , last] = await schematicWindows.all();
  await last!.locator(".dv-tab").dragTo(first!.locator(".dv-tabs-container"));
  await expect(schematicWindows).toHaveCount(2);
  await expect(schematicWindows.filter({ has: page.locator(".dv-tab + .dv-tab") })).toHaveCount(1);
});

test("the files window keeps its width when others open and close; a divider drag changes it", async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 850 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  const files = windowOf(page, "Files");
  await expect(files).toBeVisible();
  const width = async () => Math.round((await files.boundingBox())!.width);
  // Within a few pixels (dockview rounds while fitting the other windows in); growing into freed space is tens of pixels or more.
  const near = (w: number) => async () => Math.abs((await width()) - w) <= 4;
  const start = await width();

  // Open the board and another view (Settings; the session map is a section of it now, D0438), close them, and close the schematic: Files stays put.
  const other = { button: "Settings", inside: ".settings" };
  await openBoardViewer(page);
  await hoverClick(page.getByRole("button", { name: other.button, exact: true }));
  await expect(page.locator(other.inside)).toBeVisible();
  await expect.poll(near(start)).toBe(true);
  for (const inside of [other.inside, ".board-panel", ".schematic"]) {
    await hoverClick(page.locator(".dv-groupview", { has: page.locator(inside) }).getByRole("button", { name: "Close", exact: true }));
    await expect.poll(near(start)).toBe(true);
  }

  // Drag the divider to the right of Files: that's its new width, and it stays when a window opens and closes.
  const b = (await files.boundingBox())!;
  const sash = { x: b.x + b.width + 5, y: b.y + b.height / 2 };
  await page.mouse.move(sash.x, sash.y);
  await page.mouse.down();
  await page.mouse.move(sash.x + 60, sash.y, { steps: 6 });
  await page.mouse.up();
  await expect.poll(width).toBeGreaterThan(start + 30);
  const dragged = await width();
  await openBoardViewer(page);
  await expect(page.locator(".board-panel")).toBeVisible();
  // The layout window's bar names its cell (D0456), not "Layout": found by what it shows.
  await hoverClick(page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Close", exact: true }));
  await expect.poll(near(dragged)).toBe(true);
});
