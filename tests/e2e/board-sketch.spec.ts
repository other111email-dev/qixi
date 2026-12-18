/**
 * The board drawn on the board view itself (D0077, was the ✎ Board sketch
 * panel of D0085): a design with no board shows a blank mm grid; in ✎ Draw
 * (▭ Board is on), a closed stroke is the outline and a mark on an edge a
 * connector; the view then shows the starter board with that outline, live.
 * A typed dimension rescales it; export writes the starter .kicad_pcb.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, boardSketches, connectSession, type SessionClient } from "@zhinu/core";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
type Shown = { from?: string; board?: { outline: { type: string; points?: { x: number; y: number }[] }[] } };
const shown = (page: Page) => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): unknown } }).zhinuBoard.get() as Shown);

/** A freehand stroke with the mouse through page points; hover first (app.spec.ts's pattern). */
async function stroke(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 2 });
  await page.mouse.up();
}

/** Page point of a board point (mm) in the 2D view. */
async function at(page: Page, x: number, y: number) {
  const canvas = (await page.locator("canvas.board-2d").boundingBox())!;
  const v = JSON.parse((await page.locator("canvas.board-2d").getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: canvas.x + x * v.scale + v.ox, y: canvas.y + y * v.scale + v.oy };
}

/** A wobbly closed box through board mm corners, as a hand draws it. */
async function wobblyBox(page: Page, x0: number, y0: number, x1: number, y1: number) {
  const c = [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]] as const;
  const out: { x: number; y: number }[] = [];
  for (let i = 0; i < 4; i++)
    for (let s = 0; s < 12; s++) {
      const t = s / 12, w = Math.sin(out.length * 1.3) * 0.4;
      out.push(await at(page, c[i]![0] + (c[i + 1]![0] - c[i]![0]) * t + w, c[i]![1] + (c[i + 1]![1] - c[i]![1]) * t - w));
    }
  out.push(await at(page, x0 + 0.8, y0 + 0.6));
  return out;
}

test("board drawn on the board view: outline and a connector mark make the board shown there", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `board sketch ${Date.now().toString(36)}` });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 15_000 });

  // No board yet: the board view is a blank grid to draw on.
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click();
  await expect(panel.locator(".board-blank-hint")).toContainText("No board yet");
  await expect(panel.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/);
  expect((await shown(page)).from).toBe("sketch");
  expect((await shown(page)).board!.outline).toHaveLength(0);

  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await expect(page.getByRole("button", { name: "Board shapes", exact: true })).toHaveAttribute("aria-pressed", "true");

  // The outline: 60 × 40 mm at (10, 10) on the grid.
  await stroke(page, await wobblyBox(page, 10, 10, 70, 50));
  await expect.poll(async () => (await shown(page)).board?.outline.length).toBe(1);
  const outline = (await shown(page)).board!.outline[0]!.points!;
  const xs = outline.map((p) => p.x), ys = outline.map((p) => p.y);
  expect(Math.abs(Math.min(...xs) - 10)).toBeLessThan(2);
  expect(Math.abs(Math.max(...xs) - Math.min(...xs) - 60)).toBeLessThan(2);
  expect(Math.abs(Math.max(...ys) - Math.min(...ys) - 40)).toBeLessThan(2);
  await expect(page.locator(".bs-size")).toContainText(/^(59|60|61)(\.\d)? × (39|40|41)(\.\d)? mm$/);

  // A short mark across the left edge: a connector there, facing out.
  await stroke(page, [await at(page, 8.5, 28), await at(page, 10, 30), await at(page, 11.5, 32)]);
  await expect.poll(async () => boardSketches(await state(c))[0]?.shapes.map((s) => s.kind)).toEqual(["outline", "connector"]);
  const k = boardSketches(await state(c))[0]!;
  expect(k.mmPerUnit).toBe(1);
  expect(k.shapes[1]).toMatchObject({ kind: "connector", edge: "left" });
  await expect(panel.locator(".board-status")).toContainText("Board sketch");

  // One real dimension rescales it: 120 mm wide doubles the board shown.
  await page.getByLabel("Real length (mm)").fill("120");
  await page.getByRole("button", { name: "Set", exact: true }).click();
  await expect.poll(async () => {
    const pts = (await shown(page)).board!.outline[0]!.points!.map((p) => p.x);
    return Math.round(Math.max(...pts) - Math.min(...pts));
  }).toBe(120);

  // Export: no real board, so the starter board is written beside the schematic.
  const out = await c.call("cell.export", {});
  expect(out.board).toMatchObject({ written: true });
  expect(out.files.some((f) => f.endsWith(".kicad_pcb"))).toBe(true);
  c.close();
});

test("board shapes on the board view: Select picks them, drags move them (connectors along the edge), Delete removes, undo restores", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `board shapes select ${Date.now().toString(36)}` });
  // A 60 × 40 mm board with a connector on its left edge and a hole, typed through the command API.
  await c.call("dispatch", { commands: [
    { type: "sketch.create", args: { id: "bs", name: "Board", kind: "board", mmPerUnit: 1 } },
    { type: "sketch.shapes.put", args: { sketch: "bs", shapes: [
      { id: "o", kind: "outline", points: [{ x: 10, y: 10 }, { x: 70, y: 10 }, { x: 70, y: 50 }, { x: 10, y: 50 }], strokes: [] },
      { id: "j1", kind: "connector", at: { x: 10, y: 25 }, edge: "left", rotation: 90, label: "J1", strokes: [] },
      { id: "h1", kind: "hole", at: { x: 30, y: 30 }, diameter: 3.2, strokes: [] },
    ] } },
  ] as never });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 15_000 });
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click();
  await expect.poll(async () => (await shown(page)).board?.outline.length).toBe(1);
  // Draw is in the top bar, its bar is the app's (D0107).
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await expect(bar.getByRole("button", { name: "Board shapes" })).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "Select", exact: true }).click();
  const shape = async (id: string) => boardSketches(await state(c))[0]!.shapes.find((s) => s.id === id);
  const drag = async (from: { x: number; y: number }, to: { x: number; y: number }) => {
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
    await page.mouse.move(to.x, to.y, { steps: 4 });
    await page.mouse.up();
  };

  // The connector, dragged down and a little inside, slides along the left edge.
  await drag(await at(page, 10, 25), await at(page, 13, 40));
  await expect.poll(async () => {
    const j = await shape("j1");
    return j?.kind === "connector" ? [Math.round(j.at.x), Math.round(j.at.y), j.edge] : undefined;
  }).toEqual([10, 40, "left"]);

  // The hole goes where it's dragged; the starter board shown follows.
  await drag(await at(page, 30, 30), await at(page, 55, 20));
  await expect.poll(async () => {
    const h = await shape("h1");
    return h?.kind === "hole" ? [Math.round(h.at.x), Math.round(h.at.y)] : undefined;
  }).toEqual([55, 20]);

  // Picked (the hole is still), Delete removes it; undo brings it back where it was moved to.
  await page.keyboard.press("Delete");
  await expect.poll(async () => await shape("h1")).toBeUndefined();
  await bar.getByRole("button", { name: "Undo ink" }).click();
  await expect.poll(async () => {
    const h = await shape("h1");
    return h?.kind === "hole" ? [Math.round(h.at.x), Math.round(h.at.y)] : undefined;
  }).toEqual([55, 20]);
  // Undo again: the hole's move.
  await bar.getByRole("button", { name: "Undo ink" }).click();
  await expect.poll(async () => {
    const h = await shape("h1");
    return h?.kind === "hole" ? [Math.round(h.at.x), Math.round(h.at.y)] : undefined;
  }).toEqual([30, 30]);
  c.close();
});
