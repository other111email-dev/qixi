/**
 * Draw mode's Clear erases every drawing on the view: ink and the sheet's blocks sketch (a block
 * drawn as a box, and one typed with no stroke), whether or not Blocks is on. One design undo
 * brings the blocks back. A right-drag pans under the drawing layer without the browser's menu.
 */
import { expect, test } from "@playwright/test";
import { connectSession, findSymbols, type Project } from "@zhinu/core";

const session = () => connectSession(`ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never);

test("Clear erases ink and blocks; right-click while drawing shows no browser menu", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  const c = await session();
  const state = async () => (await c.call("state.get", {}))!.project as Project;
  const p0 = await state();
  const path = findSymbols(p0, "R1")[0]!.path;
  for (const k of Object.values(p0.sketches)) await c.call("dispatch", { commands: { type: "sketch.remove", args: { sketch: k.id } } as never });

  // A blocks sketch on the sheet: a drawn box (its stroke) and a typed block (no stroke).
  const box = { x: 20, y: 20, w: 40, h: 20 };
  const stroke = { id: "st1", width: 0.3, color: "ink", points: [{ x: 20, y: 20 }, { x: 60, y: 20 }, { x: 60, y: 40 }, { x: 20, y: 40 }, { x: 20, y: 20 }] };
  await c.call("dispatch", {
    commands: [
      { type: "sketch.create", args: { id: "k1", name: "Blocks on the top sheet", kind: "schematic", sheet: path } },
      { type: "sketch.strokes.add", args: { sketch: "k1", strokes: [stroke] } },
      { type: "sketch.shapes.put", args: { sketch: "k1", shapes: [{ id: "b1", kind: "block", box, label: "", strokes: ["st1"], source: "recognized" }, { id: "b2", kind: "block", box: { x: 80, y: 20, w: 30, h: 20 }, label: "MCU", strokes: [], source: "typed" }] } },
    ] as never,
  });

  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  const ink = page.getByRole("toolbar", { name: "Ink" });
  await expect(ink).toBeVisible();

  // Right-click on the drawing layer: the browser's menu is suppressed (as on the bare schematic).
  const prevented = await page.locator(".ink-surface").first().evaluate((el) => !el.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, button: 2 })));
  expect(prevented).toBe(true);

  // Blocks is off and there's no ink, yet Clear is on and erases the blocks.
  await expect(ink.getByRole("button", { name: "Clear" })).toBeEnabled();
  await ink.getByRole("button", { name: "Clear" }).click();
  await expect.poll(async () => { const k = (await state()).sketches["k1"]; return k ? k.strokes.length + k.shapes.length : -1; }).toBe(0);

  // One design undo brings them back.
  await c.call("undo", {});
  await expect.poll(async () => (await state()).sketches["k1"]?.shapes.length).toBe(2);
  await c.call("dispatch", { commands: { type: "sketch.remove", args: { sketch: "k1" } } as never });
  c.close();
});
