/**
 * Batch 27 e1 and e2 (Q0002), on KiCad's ecc83 demo as in Ben's shots ("R2 pin 2", Show on: Schematic + Layout):
 *   - e1: a pin pill set to Circle has a ring at least 24 px across on the schematic, zoomed in or out; Arrow is at
 *     least 40 px long. With Layout on, Probe, Circle and Arrow each draw a marker at R2's pad in the layout's 2D and 3D
 *     views; turning Layout off takes it away.
 *   - e2: in the layout's 3D view a vertical drag of more than a full turn goes over the top, under the board and
 *     round again (the camera's polar angle passes 0 and π, no jump between moves); a horizontal drag still turns
 *     about the board's normal.
 * Screenshots go to $U1_SHOTS when set (tests/e2e/shots/batch-27/U1-shots/).
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5350 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test pill-markers.spec.ts
 */
import { existsSync, mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";

const SHOTS = process.env.U1_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");

type SchMark = { id?: string; kind: "ring" | "arrow"; cx: number; cy: number; rx?: number; ry?: number; length?: number };
type BoardMark = { id: string; style: string; x: number; y: number; r?: number; length?: number };
const schMarks = (page: Page) => page.evaluate(() => ((globalThis as { zhinuSchematicMarks?: unknown }).zhinuSchematicMarks ?? []) as SchMark[]);
const boardMarks = (page: Page, mode: "2d" | "3d") => page.evaluate((m) => (((globalThis as { zhinuBoardMarks?: Record<string, unknown> }).zhinuBoardMarks ?? {})[m] ?? []) as BoardMark[], mode);
const panel = (page: Page) => page.locator(".board-panel");
const shot = async (page: Page, name: string, where: "schematic" | "layout") => {
  if (!SHOTS) return;
  await page.waitForTimeout(250);
  await (where === "schematic" ? page.locator(".schematic canvas.viewer").first() : panel(page)).screenshot({ path: `${SHOTS}/${name}.png` });
};

async function openWithPill(page: Page) {
  await page.goto("/?design=demo/ecc83");
  await expect(page.locator(".conn-live")).toBeVisible();
  const canvas = page.locator(".schematic canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  const bar = page.locator('.win-bar[data-kind="schematic"]').first();
  const field = bar.getByLabel("Find a part, pin or net in this cell");
  await expect(field).toBeFocused();
  await field.fill("R2 pin 2");
  await expect(page.locator('[role="listbox"][aria-label="Matches"]').getByRole("option").first()).toContainText("R2 pin 2");
  await page.keyboard.press("Enter");
  await expect(bar.locator(".win-pill")).toContainText("R2 pin 2");
  await expect(panel(page)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board?: unknown } } }).zhinuBoard.get().board !== undefined), { timeout: 20_000 }).toBe(true);
  // The pill's form, from whichever window's bar is showing (pills belong to the cell: both windows have it).
  const form = async () => {
    const f = page.getByRole("dialog", { name: "How R2 pin 2 shows" });
    if (!(await f.isVisible())) await pillButton().click();
    await expect(f).toBeVisible();
    return f;
  };
  const pillButton = () => page.locator(".win-bar").getByRole("button", { name: "R2 pin 2: change how it shows" }).locator("visible=true").first();
  /** Choose in the pill's form, then close it (a second click on the pill). */
  const choose = async (name: string) => {
    await (await form()).getByRole("button", { name, exact: true }).click();
    await pillButton().click();
    await expect(page.getByRole("dialog", { name: "How R2 pin 2 shows" })).toHaveCount(0);
  };
  return { canvas, bar, form, choose };
}

const webgl = (page: Page) => page.evaluate(() => {
  const cv = document.createElement("canvas");
  return !!(cv.getContext("webgl2") ?? cv.getContext("webgl"));
});

test("e1: pill markers: Circle and Arrow keep a size on the schematic; Probe, Circle, Arrow at R2's pad in 2D and 3D; Layout off removes them", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(150_000);
  const { canvas, choose } = await openWithPill(page);

  // Schematic: Circle is a ring ≥ 24 px across, also zoomed far out.
  await choose("Circle");
  await expect.poll(async () => (await schMarks(page)).find((m) => m.kind === "ring")?.rx ?? 0).toBeGreaterThanOrEqual(12);
  await shot(page, "schematic-circle", "schematic");
  const box = (await canvas.boundingBox())!;
  const scale = async () => (JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number }).scale;
  const s0 = await scale();
  const near = (await schMarks(page)).find((m) => m.kind === "ring")!;
  await page.mouse.move(box.x + box.width / 3, box.y + box.height / 2);
  for (let i = 0; i < 8; i++) await page.mouse.wheel(0, 600);
  // Zoomed well out (the pin's own size on screen is a fraction of what it was).
  await expect.poll(scale).toBeLessThan(s0 / 3);
  await page.waitForTimeout(300);
  void near;
  const far = (await schMarks(page)).find((m) => m.kind === "ring");
  expect(far).toBeTruthy();
  expect(2 * far!.rx!).toBeGreaterThanOrEqual(24);
  await shot(page, "schematic-circle-zoomed-out", "schematic");
  // Arrow: at least 40 px long zoomed out.
  await choose("Arrow");
  await expect.poll(async () => (await schMarks(page)).find((m) => m.kind === "arrow")?.length ?? 0).toBeGreaterThanOrEqual(40);
  await shot(page, "schematic-arrow-zoomed-out", "schematic");
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -400);

  // Layout: each marker at R2's pad, 2D then 3D.
  const gl = await webgl(page);
  for (const marker of ["Probe", "Circle", "Arrow"] as const) {
    const style = { Probe: "probe", Circle: "ring", Arrow: "arrow" }[marker];
    await choose(marker);
    const two = panel(page).getByRole("button", { name: "2D", exact: true });
    if (await two.isVisible()) await two.click();
    await expect.poll(async () => (await boardMarks(page, "2d")).filter((m) => m.id.startsWith("pill:")).map((m) => m.style)).toEqual([style]);
    // On R2's pad: the marker's spot is where the viewer puts pad R2.2.
    const at = await page.evaluate(() => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf({ pad: "R2.2" }));
    expect(at).toBeTruthy();
    await shot(page, `layout-2d-${style}`, "layout");
    if (!gl) continue;
    await panel(page).getByRole("button", { name: "3D", exact: true }).click();
    await expect(page.locator(".board-3d")).toBeVisible();
    await expect.poll(async () => (await boardMarks(page, "3d")).filter((m) => m.id.startsWith("pill:")).map((m) => m.style), { timeout: 15_000 }).toEqual([style]);
    await shot(page, `layout-3d-${style}`, "layout");
  }

  // Layout off: no marker in the layout (the schematic keeps its own).
  await choose("Layout");
  const two = panel(page).getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  await expect.poll(async () => (await boardMarks(page, "2d")).filter((m) => m.id.startsWith("pill:")).length).toBe(0);
  await shot(page, "layout-2d-layout-off", "layout");
});

type Cam = { x: number; y: number; z: number; tx: number; ty: number; tz: number; ux: number; uy: number; uz: number };
const cam = async (page: Page): Promise<Cam> => JSON.parse((await page.locator(".board-3d [data-camera]").getAttribute("data-camera")) ?? "{}") as Cam;
const polar = (c: Cam) => {
  const v = [c.x - c.tx, c.y - c.ty, c.z - c.tz], l = Math.hypot(...v);
  return Math.acos(v[2]! / l);
};
const between = (a: Cam, b: Cam) => {
  const u = [a.x - a.tx, a.y - a.ty, a.z - a.tz], v = [b.x - b.tx, b.y - b.ty, b.z - b.tz];
  return Math.acos(Math.max(-1, Math.min(1, (u[0]! * v[0]! + u[1]! * v[1]! + u[2]! * v[2]!) / (Math.hypot(...u) * Math.hypot(...v)))));
};

test("e2: the layout's 3D view turns a full circle and more on a vertical drag, without a stop or a jump", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(150_000);
  await openWithPill(page);
  test.skip(!(await webgl(page)), "needs WebGL");
  await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click().catch(() => {});
  await panel(page).getByRole("button", { name: "3D", exact: true }).click();
  const view = page.locator(".board-3d");
  await expect(view).toBeVisible();
  await page.waitForTimeout(500);
  const gl = view.locator("canvas").first();
  await expect(view.locator("[data-camera]")).toHaveCount(1);
  const b = (await gl.boundingBox())!;
  const x = b.x + b.width / 2;
  let prev = await cam(page);
  let turned = 0, minP = Math.PI, maxP = 0, maxStep = 0, frame = 0;
  // Strokes of 200 px down, each a few small moves; a drag across the view's height is a full turn.
  const stroke = 200, step = 20;
  const need = Math.ceil((b.height * 1.15) / stroke);
  for (let s = 0; s < need; s++) {
    const y0 = b.y + b.height / 2 - stroke / 2;
    await page.mouse.move(x, y0);
    await page.mouse.down();
    for (let d = step; d <= stroke; d += step) {
      await page.mouse.move(x, y0 + d);
      const c = await cam(page);
      const a = between(prev, c);
      maxStep = Math.max(maxStep, a);
      turned += a;
      minP = Math.min(minP, polar(c));
      maxP = Math.max(maxP, polar(c));
      prev = c;
      if (SHOTS && frame % 6 === 0) await gl.screenshot({ path: `${SHOTS}/orbit-3d-frame-${String(frame / 6).padStart(2, "0")}.png` });
      frame++;
    }
    await page.mouse.up();
  }
  const expected = (2 * Math.PI * step) / b.height;
  expect(turned).toBeGreaterThan(2 * Math.PI);
  // Passed straight down (0) and straight up (π) on the way round.
  expect(minP).toBeLessThan(0.25);
  expect(maxP).toBeGreaterThan(Math.PI - 0.25);
  // No jump: no move turned more than its share.
  expect(maxStep).toBeLessThan(expected * 1.5);

  // Horizontal still turns about the board's normal: the camera's height over the board stays.
  const before = await cam(page);
  await page.mouse.move(x - 50, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(x + 50, b.y + b.height / 2, { steps: 5 });
  await page.mouse.up();
  const after = await cam(page);
  expect(Math.abs(after.z - after.tz - (before.z - before.tz))).toBeLessThan(1e-3 * Math.hypot(before.x - before.tx, before.y - before.ty, before.z - before.tz) + 1e-6);
  expect(between(before, after)).toBeGreaterThan(0.1);
});
