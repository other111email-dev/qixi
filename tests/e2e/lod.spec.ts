/**
 * Level of detail tied to perception (D0149): the canvas draws only what can be seen (its frame
 * time and item count are on the canvas for checks like this), and hovering something too small to
 * read shows its name. Sub-sheet names (item 14): readable inside the box when zoomed out, dropped
 * further out, then named on hover.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const view = async (page: Page) => JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };

test("names of things too small to read show on hover; sub-sheet names stay readable as long as they fit", async ({ page }) => {
  await page.goto("/?design=fixture/reused_sheet");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/reused_sheet"], [data-design="reused_sheet"])')).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  // The canvas says what it drew and how long it took.
  await expect(canvas).toHaveAttribute("data-frame-ms", /^\d+(\.\d+)?$/);
  await expect(canvas).toHaveAttribute("data-drawn", /^[1-9]\d*$/);

  const c = await connectSession(RPC, ben, WebSocket as never);
  const project = (await c.call("state.get", {}))!.project;
  c.close();
  const s = project.sheets[project.rootFile]!.sheets.find((x) => x.name === "stage_a")!;
  const r = (await canvas.boundingBox())!;
  const at = async () => {
    const v = await view(page);
    return { x: r.x + (s.at.x + s.size.x / 2) * v.scale + v.ox, y: r.y + (s.at.y + s.size.y / 2) * v.scale + v.oy };
  };

  // Readable (at KiCad's place or inside the box): no tip needed.
  let p = await at();
  await page.mouse.move(p.x, p.y);
  await page.mouse.move(p.x + 2, p.y);
  await expect(page.locator(".lod-tip")).toHaveCount(0);

  // Zoomed far out the box is a few pixels: its name is dropped from the drawing, and hover names it.
  // (Zoomed fully out: the design is a few dozen px, D0159.)
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 600);
  const min = (JSON.parse((await canvas.getAttribute("data-zoom-limits"))!) as { min: number }).min;
  await expect.poll(async () => (await view(page)).scale).toBeLessThan(min * 1.01);
  p = await at();
  await page.mouse.move(p.x, p.y);
  await page.mouse.move(p.x + 1, p.y);
  await expect(page.locator(".lod-tip")).toHaveText("stage_a");
  // Leaving the canvas takes the tip away.
  await page.mouse.move(r.x - 20, r.y - 20);
  await expect(page.locator(".lod-tip")).toHaveCount(0);
});
