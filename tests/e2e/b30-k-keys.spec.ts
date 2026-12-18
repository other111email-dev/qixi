/**
 * Batch 30 group K (Zhinü D0499), in the browser:
 * - e1: a right-press and drag on the layout never shows the browser's menu (a `contextmenu` event's `defaultPrevented`
 *   is true): on a board file (no tool holds the canvas, the batch 28 W regression), and on a cell layout in View only.
 * - e2: M starts Measure in Zhinü's layout; the strip has no Move or Drag; a drag on a part moves it (Drag), Ctrl+drag
 *   moves it alone (Move); both commands are still in find-a-command, without a key.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("keys");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

const shot = (page: Page, name: string) => page.screenshot({ path: `shots/batch-30/K-shots/${name}.png` }).catch(() => undefined);
const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d").first();

/** Count the browser menus that would have shown (contextmenu events not cancelled) on the canvas from now on. */
async function watchMenus(page: Page) {
  await page.evaluate(() => {
    const w = window as unknown as { __menus: { fired: number; shown: number } };
    w.__menus = { fired: 0, shown: 0 };
    // Bubble phase on window: after the canvas's own handlers.
    window.addEventListener("contextmenu", (e) => {
      w.__menus.fired++;
      if (!e.defaultPrevented) w.__menus.shown++;
    });
  });
}
const menus = (page: Page) => page.evaluate(() => (window as unknown as { __menus: { fired: number; shown: number } }).__menus);

/** A right-press, a drag and the release over the canvas (the release fires contextmenu on Linux / Windows). */
async function rightDrag(page: Page, c: ReturnType<typeof canvas>) {
  const box = (await c.boundingBox())!;
  const x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(x + 40, y + 25, { steps: 6 });
  await page.mouse.up({ button: "right" });
  // Chromium under Playwright fires contextmenu on the press; dispatch one at the release too, as Firefox on Linux does.
  await c.dispatchEvent("contextmenu", { button: 2, clientX: x + 40, clientY: y + 25, bubbles: true, cancelable: true });
}

async function screenOf(page: Page, nm: { x: number; y: number }) {
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas(page).boundingBox())!;
  const mm = { x: nm.x / 1e6, y: nm.y / 1e6 };
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

test("e1: right-drag on a board file's layout pans and shows no browser menu", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  await panel.getByRole("button", { name: "show the example board" }).click();
  await expect(panel.getByRole("region", { name: "Layers" })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByRole("button", { name: "View only" })).toHaveAttribute("aria-pressed", "true");
  const c = panel.locator("canvas.board-2d").first();
  await expect(c).toHaveAttribute("data-view", /scale/);
  await watchMenus(page);
  const before = await c.getAttribute("data-view");
  await rightDrag(page, c);
  const m = await menus(page);
  expect(m.fired).toBeGreaterThan(0);
  expect(m.shown).toBe(0);
  await expect.poll(() => c.getAttribute("data-view")).not.toBe(before);
});

test("e1 + e2: View only menu; M measures; no Move / Drag on the strip; drag drags, Ctrl+drag moves alone", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const db = (await me.call("layout.get", {})).layout!;
  const top = db.cells.find((x) => x.name === db.top)!;
  const part = top.instances.find((i) => /^R\d/.test(i.name) && !i.locked) ?? top.instances.find((i) => !i.locked)!;
  const atOf = async () => (await me!.call("layout.get", {})).layout!.cells.find((x) => x.name === db.top)!.instances.find((i) => i.name === part.name)!.at;

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/);
  const strip = page.locator(".board-panel .key-strip").first();

  // e2: M is Measure; K is nothing.
  await canvas(page).click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Escape");
  await page.keyboard.press("m");
  await expect(editor).toHaveAttribute("data-tool", "measure");
  await expect(strip).toContainText("Measure");
  await shot(page, "e2-layout-measure-on-m");
  await page.keyboard.press("Escape");
  await expect(editor).toHaveAttribute("data-tool", "select");
  await page.keyboard.press("k");
  await expect(editor).toHaveAttribute("data-tool", "select");

  // A part selected: the strip has Rotate, no Move or Drag.
  const p0 = await screenOf(page, part.at);
  await page.mouse.click(p0.x, p0.y);
  await expect(strip).toContainText("Rotate");
  for (const gone of ["Move", "Drag"]) await expect(strip.getByRole("button", { name: new RegExp(`^${gone}\\b`) })).toHaveCount(0);
  await shot(page, "e2-layout-strip-selected");

  // A drag on the part moves it (Drag).
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number };
  const step = Math.max(30, view.scale * 2.54);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p0.x + step, p0.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await atOf()).x, { timeout: 15_000 }).toBeGreaterThan(part.at.x);
  const a1 = await atOf();

  // Ctrl+drag moves it alone (Move).
  const p1 = await screenOf(page, a1);
  await page.keyboard.down("Control");
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move(p1.x, p1.y + step, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => (await atOf()).y, { timeout: 15_000 }).toBeGreaterThan(a1.y);

  // Both commands are still in find-a-command, without a key.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press("Shift+?");
  const find = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(find).toBeVisible();
  await find.getByLabel("Type what you want").fill("Move alone");
  await expect(find.getByRole("option").filter({ hasText: "Move alone" }).first()).toBeVisible();
  // Run from there it still works, with the part selected: the selection follows the mouse.
  await find.getByRole("option").filter({ hasText: "Move alone" }).first().click();
  await expect(editor).toHaveAttribute("data-tool", "move");
  // A click puts it down (where the part already is: nothing moves) and leaves the tool.
  const p2 = await screenOf(page, await atOf());
  await page.mouse.click(p2.x, p2.y);
  await expect(editor).toHaveAttribute("data-tool", "select");
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
  await page.keyboard.press("Shift+?");
  await expect(find).toBeVisible();
  await find.getByLabel("Type what you want").fill("Drag");
  await expect(find.getByRole("option").filter({ hasText: /^Drag/ }).first()).toBeVisible();
  await find.getByLabel("Type what you want").fill("Measure");
  // The layout's footer: Shift adds, Ctrl+drag moves alone, no Ctrl toggle (that's the schematic's).
  await expect(find).toContainText("Shift+click adds or takes out");
  await expect(find).not.toContainText("Ctrl+click toggles");
  await shot(page, "e2-hotkey-index-measure");
  await page.keyboard.press("Escape");

  // e1: View only on a cell layout: a right-drag shows no browser menu.
  await page.getByRole("region", { name: "Layout" }).getByRole("button", { name: "View only" }).click();
  await watchMenus(page);
  await rightDrag(page, canvas(page));
  const m = await menus(page);
  expect(m.fired).toBeGreaterThan(0);
  expect(m.shown).toBe(0);
  await page.getByRole("region", { name: "Layout" }).getByRole("button", { name: "View only" }).click();
});
