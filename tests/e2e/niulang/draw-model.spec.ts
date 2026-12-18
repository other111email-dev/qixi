/**
 * Draw to model (batch 12 item 12, Niulang D0043–D0046), no model: on a lid made in Niulang, Ben draws with
 * Draw on the 3D view a rectangle + an arrow out of the top face → the reading "Pad 20 × 10 mm rectangle
 * 6 mm out of …" shows as a ghost and a card with its numbers dashed; Ctrl+Enter keeps it (a Boss in the
 * tree). Then a circle + an arrow into the lid → a hole through; Tab shows the blind pocket and back;
 * Ctrl+Enter keeps the through one. On the ECC83 enclosure (an imported STEP) the lid's top is read too.
 * NIULANG_SHOTS=<dir> writes screenshots.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 draw-model.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { inkOnFaces } from "./ink-faces.ts";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const shots = process.env.NIULANG_SHOTS;
const shot = async (page: Page, name: string) => { if (shots) await page.screenshot({ path: `${shots}/${name}.png` }); };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const row = (page: Page, title: string) => page.locator(".nl-feat", { hasText: title });
type V3 = [number, number, number];
type T = { project(p: V3): { x: number; y: number }; setCamera(c: unknown): void; drawGhostLines(): number };

/** Page px of model points (the view's dev hook, panels.tsx). */
async function screen(page: Page, pts: V3[]): Promise<{ x: number; y: number }[]> {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const ps = await page.evaluate((p) => p.map((q) => (window as unknown as { niulangTest: T }).niulangTest.project(q)), pts);
  return ps.map((p) => ({ x: box.x + p.x, y: box.y + p.y }));
}
async function stroke(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y, { steps: 3 });
  await page.mouse.up();
}
/** An arrow as one stroke: the shaft from `a` to `b` (model mm), then a head drawn at `b` on screen. */
async function arrow(page: Page, a: V3, b: V3) {
  const [A, B] = await screen(page, [a, b]);
  const ang = Math.atan2(B!.y - A!.y, B!.x - A!.x), h = 12;
  const barb = (s: number) => ({ x: B!.x - h * Math.cos(ang + s * 0.5), y: B!.y - h * Math.sin(ang + s * 0.5) });
  const shaft = Array.from({ length: 8 }, (_, i) => ({ x: A!.x + ((B!.x - A!.x) * i) / 7, y: A!.y + ((B!.y - A!.y) * i) / 7 }));
  await stroke(page, [...shaft, barb(1), B!, barb(-1)]);
}
async function camera(page: Page, c: { position: V3; target: V3 }) {
  for (let i = 0; i < 2; i++) {
    await page.waitForTimeout(400);
    await page.evaluate((cc) => (window as unknown as { niulangTest: T }).niulangTest.setCamera({ ...cc, up: [0, 0, 1] }), c);
  }
}
/** Draw off again: D (the ink surface covers the button while drawing). */
const drawOff = async (page: Page) => { await page.keyboard.press("d"); await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(0); };

test("Niulang: draw to model, a boss and a hole through on a lid, no model", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const lid = { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
    { id: "bottom", type: "line", from: [-40, -25], to: [40, -25] }, { id: "right", type: "line", from: [40, -25], to: [40, 25] },
    { id: "top", type: "line", from: [40, 25], to: [-40, 25] }, { id: "left", type: "line", from: [-40, 25], to: [-40, -25] },
  ] };
  await ben.call("niulang.feature.add", { item: "e2e-lid", itemTitle: "E2E lid", feature: { feature: "pad", title: "Lid", sketch: lid, length: 8 } });

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-lid");
  await loaded(page);
  await camera(page, { position: [45, -95, 110], target: [0, 0, 8] });

  // A rectangle 20 × 10 at (5, 3) on the top face, and an arrow out of it 6 mm.
  await inkOnFaces(page);
  const z = 8;
  const corners = await screen(page, [[-5, -2, z], [15, -2, z], [15, 8, z], [-5, 8, z], [-5, -1.6, z]]);
  await stroke(page, corners.flatMap((p, i) => (i ? Array.from({ length: 6 }, (_, k) => ({ x: corners[i - 1]!.x + ((p.x - corners[i - 1]!.x) * (k + 1)) / 6, y: corners[i - 1]!.y + ((p.y - corners[i - 1]!.y) * (k + 1)) / 6 })) : [p])));
  await arrow(page, [5, 3, z], [5, 3, z + 6]);
  await drawOff(page);

  const card = page.getByTestId("draw-proposal");
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(page.getByTestId("draw-title")).toContainText(/Pad 20 × 10 mm rectangle 6 mm out of/);
  await expect(card.getByLabel("Length")).toHaveValue("6");
  await expect(card.getByLabel("Length")).toHaveClass(/inferred/);
  await expect(page.getByTestId("draw-checks")).toContainText("matches strokes ✓");
  await expect(page.getByTestId("draw-strip")).toContainText("Keep");
  await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: T }).niulangTest.drawGhostLines())).toBeGreaterThan(4);
  await shot(page, "draw-boss-proposal");
  await page.keyboard.press("Control+Enter");
  await expect(row(page, "Boss")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(card).toHaveCount(0);

  // A circle ⌀8 at (−25, 0) and an arrow into the lid: a hole through; Tab shows the blind pocket and back.
  await loaded(page);
  await camera(page, { position: [45, -95, 110], target: [0, 0, 8] });
  await inkOnFaces(page);
  const ring = await screen(page, Array.from({ length: 25 }, (_, i) => [-25 + 4 * Math.cos((i / 24) * 2 * Math.PI), 4 * Math.sin((i / 24) * 2 * Math.PI), z] as V3));
  await stroke(page, ring);
  await arrow(page, [-25, 0, z + 9], [-25, 0, z]);
  await drawOff(page);
  await expect(page.getByTestId("draw-title")).toContainText(/Pocket ⌀8 circle through/, { timeout: 20_000 });
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("draw-title")).toContainText(/Pocket ⌀8 circle 8 mm into/);
  await page.keyboard.press("Tab");
  await expect(page.getByTestId("draw-title")).toContainText(/through/);
  await shot(page, "draw-hole-proposal");
  await page.keyboard.press("Control+Enter");
  await expect(row(page, "Hole")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const body = (await ben.call("niulang.body.get", { item: "e2e-lid" })) as { features: { feature: { feature: string; type?: string }; status: { delta?: number } }[] };
  expect(body.features.map((f) => f.feature.feature)).toEqual(["pad", "pad", "pocket"]);
  expect(body.features[2]!.feature.type).toBe("through-all");
  expect(body.features[2]!.status.delta).toBeCloseTo(-Math.PI * 16 * 8, 0);
  ben.close();
});

test("Niulang: draw to model reads the ECC83 enclosure's lid (an imported STEP)", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const top = 72; // the lid's outside (fixture: lid inside at z 70, 2 mm thick)
  await camera(page, { position: [60, -130, 160], target: [28, 25, top] });
  await inkOnFaces(page);
  const corners = await screen(page, [[18, 18, top], [38, 18, top], [38, 28, top], [18, 28, top], [18, 18.4, top]]);
  await stroke(page, corners.flatMap((p, i) => (i ? Array.from({ length: 6 }, (_, k) => ({ x: corners[i - 1]!.x + ((p.x - corners[i - 1]!.x) * (k + 1)) / 6, y: corners[i - 1]!.y + ((p.y - corners[i - 1]!.y) * (k + 1)) / 6 })) : [p])));
  await arrow(page, [28, 23, top], [28, 23, top + 15]);
  await drawOff(page);
  await expect(page.getByTestId("draw-title")).toContainText(/Pad 20 × 10 mm rectangle 15 mm out of/, { timeout: 20_000 });
  await shot(page, "draw-enclosure-lid");
  // Keeping onto an imported STEP needs its feature tree (item 15): either it fuses, or it says so in words.
  await page.keyboard.press("Control+Enter");
  await expect(page.getByTestId("draw-proposal").or(page.locator(".nl-feat", { hasText: "Boss" }))).toBeVisible();
});
