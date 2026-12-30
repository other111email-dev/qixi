/**
 * Zoom without a fixed limit (D0159, next-batch item 22): zoom into the innermost exploded sub-sheet
 * far past the old 400 px/mm until its smallest text fills the view, then out until the whole design
 * is a few dozen px, where it stops. Frames stay within D0149's budget at both ends.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const canvasOf = (page: Page) => page.locator("canvas.viewer").first();
const view = async (page: Page) => JSON.parse((await canvasOf(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
const limits = async (page: Page) => JSON.parse((await canvasOf(page).getAttribute("data-zoom-limits"))!) as { min: number; max: number };

/** Wheel at `at` until the scale stops changing; returns the last scale. */
async function wheelUntilStuck(page: Page, at: () => Promise<{ x: number; y: number }>, dy: number): Promise<number> {
  let last = (await view(page)).scale;
  for (let i = 0; i < 80; i++) {
    const p = await at();
    await page.mouse.move(p.x, p.y);
    await page.mouse.wheel(0, dy);
    await page.waitForTimeout(40);
    const s = (await view(page)).scale;
    if (Math.abs(s - last) / last < 1e-9) return s;
    last = s;
  }
  return last;
}

test("zoom in past the old limit into nested sub-sheets, and out until the design is a dot", { tag: "@perf" }, async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.goto("/?design=fixture/reused_sheet");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/reused_sheet"], [data-design="reused_sheet"])')).toBeVisible({ timeout: 15_000 });
  const canvas = canvasOf(page);
  await expect(canvas).toHaveAttribute("data-zoom-limits", /max/);

  const c = await connectSession(RPC, ben, WebSocket as never);
  const project = (await c.call("state.get", {}))!.project;
  await c.call("view.explode", { levels: "all" });
  c.close();
  await expect.poll(async () => ((await page.locator(".schematic").first().getAttribute("data-exploded")) ?? "").length).toBeGreaterThan(0);

  // A point inside the first sub-sheet box (its contents are drawn scaled down there).
  const root = project.sheets[project.rootFile]!;
  const s = root.sheets[0]!;
  const target = { x: s.at.x + s.size.x / 2, y: s.at.y + s.size.y / 2 };
  const r = (await canvas.boundingBox())!;
  const at = async () => {
    const v = await view(page);
    return { x: r.x + target.x * v.scale + v.ox, y: r.y + target.y * v.scale + v.oy };
  };

  const lim = await limits(page);
  expect(lim.max).toBeGreaterThan(400); // the old fixed limit
  const inMost = await wheelUntilStuck(page, at, -700);
  expect(inMost).toBeGreaterThan(400);
  expect(inMost).toBeCloseTo(lim.max, -1);
  // Still drawing something there, quickly (D0149's budget: a 60 Hz frame).
  await expect(canvas).toHaveAttribute("data-drawn", /^[1-9]\d*$/);
  expect(Number(await canvas.getAttribute("data-frame-ms"))).toBeLessThan(50);

  // Out: it stops once the design (its drawing, on an infinite page) is a few dozen px across.
  const outMost = await wheelUntilStuck(page, at, 700);
  expect(outMost).toBeCloseTo(lim.min, 5);
  const px = Math.max(root.paper.x, root.paper.y) * outMost;
  expect(px).toBeGreaterThan(16); // the paper is at least the design
  expect(px).toBeLessThan(200);
  expect(Number(await canvas.getAttribute("data-frame-ms"))).toBeLessThan(50);
  expect(errors).toEqual([]);
});
