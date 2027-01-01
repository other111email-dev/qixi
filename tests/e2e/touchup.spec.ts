/**
 * Teardrops and stitching vias (D0551) from find a command, on the board view of KiCad's ecc83 demo: over the whole board, off again,
 * and vias over the ground pours, each one undo step. They are commands only: not in the key
 * strip, not on a card, and not in a phone's Tools menu (Ben, 2026-12-31: "Don't want ui bloat").
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer, runCommand } from "./open-window.ts";
import { goTo } from "./phone-menus.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("touchup");
const NAMES = /teardrop|stitch|fence of vias/i;

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

/** ecc83's own board with a second ground pour, on the front, both filled. */
async function board() {
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const l = (await me.call("layout.get", {})).layout!, top = l.cells.find((c) => c.name === l.top)!;
  const pts = top.shapes.filter((x) => x.layer === "Edge.Cuts").flatMap((x) => ("points" in x.geom ? x.geom.points : "start" in x.geom ? [x.geom.start, x.geom.end] : []));
  const x0 = Math.min(...pts.map((p) => p.x)), x1 = Math.max(...pts.map((p) => p.x)), y0 = Math.min(...pts.map((p) => p.y)), y1 = Math.max(...pts.map((p) => p.y));
  await me.call("layout.edit", { ops: [{ op: "add_zone", zone: { net: "GND", layers: ["F.Cu"], fills: [], outline: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }], clearance: 500_000, name: "GND top" } }] });
  await me.call("layout.pour.fill", {});
}
const top = async () => {
  const l = (await me!.call("layout.get", {})).layout!;
  return l.cells.find((c) => c.name === l.top)!;
};
const drops = async () => ((await top()).zones ?? []).filter((z) => z.teardrop).length;
const stitched = async () => ((await top()).vias ?? []).filter((v) => v.stitch).length;
async function open(page: Page) {
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
}

test("teardrops and stitching vias from find a command, each undone as one", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(400_000);
  await board();
  await open(page);
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  const strip = page.locator(".key-strip");
  await expect(strip.filter({ hasText: "Path" })).toBeVisible();
  await expect(strip.filter({ hasText: NAMES })).toHaveCount(0);

  await runCommand(page, "Add teardrops");
  await expect.poll(drops, { timeout: 90_000 }).toBeGreaterThan(10);
  const all = await drops();
  await expect(editor).toContainText(/\d+ teardrops \(\d+ pads\)/);

  await runCommand(page, "Add stitching vias");
  await expect.poll(stitched, { timeout: 90_000 }).toBeGreaterThan(5);
  await expect(editor).toContainText(/GND vias .* on a 5 mm grid/);
  await expect(strip.filter({ hasText: NAMES })).toHaveCount(0);
  await page.getByRole("button", { name: "Maximise" }).nth(1).click();
  await runCommand(page, "Fit");
  await page.screenshot({ path: test.info().outputPath("touchup.png") });

  // One undo step each.
  await me!.call("layout.undo", {});
  expect(await stitched()).toBe(0);
  expect(await drops()).toBe(all);

  // Off everywhere.
  await runCommand(page, "Remove teardrops");
  await expect.poll(drops, { timeout: 60_000 }).toBe(0);
});

test.describe("on a phone", () => {
  test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });
  test("the board's Tools menu doesn't have them", async ({ page }) => {
    test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
    test.setTimeout(200_000);
    me = await connectSession(RPC, ben, WebSocket as never, 20_000);
    await me.call("cell.open", { id: DESIGN });
    if (!(await me.call("layout.get", {})).layout) await me.call("layout.start", { from: "board" });
    await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
    await goTo(page, "Layout");
    await expect(page.locator(".layout-editor")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Tools:/ }).tap();
    // The menu is there, with the strip's own tools.
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
    await expect(page.getByRole("button", { name: "Route", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: NAMES })).toHaveCount(0);
    await page.screenshot({ path: test.info().outputPath("phone-tools.png") });
  });
});
