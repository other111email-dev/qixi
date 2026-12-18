/**
 * Batch 15 items 3 and 9 (Zhinü D0348, Niulang D0080, D0081): Whiteboards opens on an item with a whiteboard
 * ready (once, kept with the item); and Clear on the 3D view erases the item's ink at every camera, no "older
 * ink" bar left, Undo brings all of it back.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5312 npx playwright test -c niulang/playwright.config.ts whiteboard-ink --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

// Rewritten in batch 35 t8 (Qixi Q0031; was Zhinü D0348's "one ready"): a whiteboard is a view of the cell, made only
// on purpose. No Whiteboard tab at start; Add a view… › Whiteboard makes "Whiteboard 1", the cell's Whiteboard row opens it.
test("no whiteboard tab or board at start; Add a view… › Whiteboard makes Whiteboard 1, then the cell's Whiteboard row opens it; none made by reopening", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const item = "ecc83-enclosure-bad";
  const clean = async () => {
    for (const w of (await c.call("kb.whiteboard.list", { item })).whiteboards) await c.call("kb.whiteboard.remove", { id: w.id, item });
  };
  try {
    await clean();
    await page.goto(`/?item=${item}`);
    await loaded(page);
    await page.waitForTimeout(500);
    await expect(page.getByRole("tab", { name: /^Whiteboard/ })).toHaveCount(0);
    expect((await c.call("kb.whiteboard.list", { item })).whiteboards).toHaveLength(0);
    // No knowledge base whiteboards (Q0031): none listed, and one with no cell is refused.
    expect((await c.call("kb.whiteboard.list", {})).whiteboards).toEqual([]);
    await expect(c.call("kb.whiteboard.put", { whiteboard: { id: "", name: "Loose", strokes: [], shapes: [] } })).rejects.toThrow(/view of a cell/);
    const tree = await showWorkspace(page);
    const cell = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 enclosure (bad)"])').first();
    await expect(cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(0);
    await cell.getByTestId("tree-link-add-view").click();
    await page.locator(".ctx-menu").getByRole("menuitem", { name: "Whiteboard" }).click();
    const panel = page.locator(".nl-whiteboard");
    await expect(panel.locator("canvas.scratch-canvas")).toBeVisible({ timeout: 10_000 });
    await expect.poll(async () => (await c.call("kb.whiteboard.list", { item })).whiteboards.map((w) => w.name)).toEqual(["Whiteboard 1"]);
    await expect(cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ })).toHaveCount(1, { timeout: 15_000 });
    if (process.env["WS_SHOTS"]) await page.screenshot({ path: `${process.env["WS_SHOTS"]}/niulang-whiteboard-row.png` });
    // The row opens it again: still one; after a reload too.
    await page.getByRole("tab", { name: "3D", exact: true }).first().click();
    await cell.getByRole("treeitem", { name: /^Whiteboard(,|$)/ }).click();
    await expect(panel.locator("canvas.scratch-canvas")).toBeVisible();
    await page.waitForTimeout(500);
    expect((await c.call("kb.whiteboard.list", { item })).whiteboards).toHaveLength(1);
    await page.reload();
    await loaded(page);
    await page.waitForTimeout(500);
    expect((await c.call("kb.whiteboard.list", { item })).whiteboards).toHaveLength(1);
  } finally {
    await clean().catch(() => undefined);
    c.close();
  }
});

test("Clear on the 3D view erases the item's ink at every camera; Undo brings it all back", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const item = "ecc83-in-bad-enclosure";
  const viewInk = async () => {
    let n = 0;
    for (const s of (await c.call("kb.ink.list", {})).spaces) if (s.space.startsWith(`view:${item}@`)) n += s.count;
    return n;
  };
  try {
    for (const s of (await c.call("kb.ink.list", {})).spaces) await c.call("kb.ink.remove", { space: s.space, ids: (await c.call("kb.ink.get", { space: s.space })).ink.map((i) => i.id) });
    await page.goto(`/?item=${item}`);
    await loaded(page);
    const box = (await page.getByTestId("viewer").boundingBox())!;
    const mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const draw = page.getByRole("button", { name: "Draw", exact: true });
    const scribble = async (dx: number) => {
      await draw.click();
      await page.mouse.move(mid.x + dx, mid.y);
      await page.mouse.down();
      await page.mouse.move(mid.x + dx + 50, mid.y + 20, { steps: 6 });
      await page.mouse.up();
      await page.getByRole("button", { name: "Done" }).click();
    };
    const orbit = async () => {
      await page.mouse.move(mid.x - 60, mid.y + 60);
      await page.mouse.down();
      await page.mouse.move(mid.x + 40, mid.y + 20, { steps: 8 });
      await page.mouse.up();
    };
    // Three drawings, each from its own camera.
    await scribble(-120);
    await expect.poll(viewInk, { timeout: 10_000 }).toBe(1);
    await orbit();
    await scribble(0);
    await expect.poll(viewInk, { timeout: 10_000 }).toBe(2);
    await orbit();
    await scribble(80);
    await expect.poll(viewInk, { timeout: 10_000 }).toBe(3);
    // The other two cameras' ink, with the bar back to them (Niulang D0128). The top bar's Draw is the global Draw,
    // flat over the 3D view (Qixi Q0030, batch 35 t9): its ink isn't read into the model (that is the 3D window's own
    // Ink tool, Niulang D0220), so the other cameras' marks show faded, as 2D (updated in batch 35 t8b).
    await expect(page.getByTestId("back-views")).toContainText("2 other views");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "0");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "2");

    // Clear (in Draw): nothing left at any camera, no bar of older ink.
    await draw.click();
    await page.getByRole("button", { name: "Clear", exact: true }).click();
    await expect.poll(viewInk, { timeout: 10_000 }).toBe(0);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("back-views")).toHaveCount(0);
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-count", "0");
    await expect(page.getByTestId("faded-ink")).toHaveAttribute("data-in-model", "0");

    // Undo: all three come back, each at its camera.
    await draw.click();
    await page.getByRole("button", { name: "Undo ink" }).click();
    await expect.poll(viewInk, { timeout: 10_000 }).toBe(3);
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByTestId("back-views")).toContainText("2 other views");
  } finally {
    c.close();
  }
});
