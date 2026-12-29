/**
 * Batch 17 item 6 (Niulang D0125): a sketch's external geometry in the 3D view, and body edges for it picked by
 * clicking them in 3D. On a 20 mm cube (made through the commands) a hole sketch is opened in the sketcher; "Pick
 * edges in 3D" on, the top's front edge clicked in the view: the sketch uses it (stored by its two faces' refs,
 * projected on the sketch's plane), the sketcher lists it, the 3D view draws it dashed with the sketch, Esc stops.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5329 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch-edges-3d.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as Promise<Client>;
const item = "e2e-sketch-edges-3d";
const square = { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
type T = { niulangTest: { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void; sketchExternal(id: string): number; sketchLines(id: string): number } };

async function at(page: Page, p: [number, number, number]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as T).niulangTest.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}

test("Niulang: a sketch picks a body edge by clicking it in 3D; the 3D view draws its external geometry", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await ben();
  await c.call("niulang.feature.add", { item, itemTitle: "E2E edges in 3D", feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  const sketch = `${item}-hole`;
  await c.call("niulang.sketch.edit", { sketch, item, title: "Corner hole", ops: [{ op: "add", infer: false, element: { id: "h", type: "circle", center: [5, -5], radius: 1.5 } }] });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.locator(".nl-sk-item", { hasText: "Corner hole" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();
  await expect.poll(() => page.evaluate((id) => (window as unknown as T).niulangTest.sketchLines(id), sketch)).toBe(1);
  expect(await page.evaluate((id) => (window as unknown as T).niulangTest.sketchExternal(id), sketch)).toBe(0);

  // Pick edges in 3D, then the top's front edge (y = −10, z = 20): hover lights it, the click uses it.
  const pick = sk.getByTestId("sketch-pick-edges");
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  // The sketch opened as a tab over the 3D view; picking moves it beside the view, so both show.
  await expect(page.getByTestId("viewer")).toBeVisible();
  await expect(sk).toBeVisible();
  await page.evaluate((cam) => (window as unknown as T).niulangTest.setCamera(cam), CAMERA);
  // The view has its new size: the edge is drawn in the same place at two looks (on GitHub it still moved after the hover,
  // and the click met the face beside it).
  let e = await at(page, [3, -9.8, 20]);
  await expect.poll(async () => { const was = e; await page.waitForTimeout(300); e = await at(page, [3, -9.8, 20]); return Math.hypot(e.x - was.x, e.y - was.y); }, { timeout: 15_000 }).toBeLessThan(0.5);
  await page.mouse.move(e.x, e.y);
  await expect(page.getByTestId("hover-tip")).toContainText("Edge");
  await page.mouse.click(e.x, e.y);
  await expect(sk.locator("[data-external-row=x1]")).toContainText("x1 line, from the edge between");
  await expect(sk.getByTestId("sketch-picked-edge")).toContainText("Using");
  // Stored by its two faces' refs (D0032), projected on the sketch plane (z = 0): the line y = −10 across the cube.
  const got = (await c.call("niulang.sketch.get", { sketch })) as { sketch: { external: { id: string; type: string; from: number[]; to: number[]; source: { kind: string; edge?: { between?: string[] } } }[] } };
  const x1 = got.sketch.external.find((x) => x.id === "x1")!;
  expect(x1.source.kind).toBe("edge");
  expect(x1.source.edge?.between).toHaveLength(2);
  expect(x1.type).toBe("line");
  for (const p of [x1.from, x1.to]) expect(p[1]).toBeCloseTo(-10, 3);
  expect(Math.abs(x1.from[0]! - x1.to[0]!)).toBeCloseTo(20, 3);
  // The 3D view draws it with the sketch (dashed, its own colour); the hole's own line is still there.
  await expect.poll(() => page.evaluate((id) => (window as unknown as T).niulangTest.sketchExternal(id), sketch)).toBe(1);
  expect(await page.evaluate((id) => (window as unknown as T).niulangTest.sketchLines(id), sketch)).toBe(1);
  // The 2D drawing shows it too.
  await expect(sk.locator("svg [data-external=x1]")).toHaveCount(1);

  // Esc stops picking: a click on an edge now opens the edge's card, not another external element.
  await page.keyboard.press("Escape");
  await expect(pick).toHaveAttribute("aria-pressed", "false");
  const f = await at(page, [10, 3, 20]);
  await page.mouse.move(f.x, f.y);
  await page.mouse.click(f.x, f.y);
  await expect(sk.locator("[data-external-row=x2]")).toHaveCount(0);
  c.close();
});
