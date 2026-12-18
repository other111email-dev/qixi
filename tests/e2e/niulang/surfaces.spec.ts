/**
 * Batch 21 item F by hand (Niulang D0179–D0182): a closed box made of surfaces from the key strip under the 3D view.
 * A rectangle sketch selected in Items, Q: extruded as four walls (no caps); a wall clicked near the bottom, Shift+Q:
 * the floor filled from the open edges nearest the click; near the top, Shift+Q: the lid; N: knitted into a solid of
 * 20 × 10 × 15. The sketch is made through the session first (as the chat would).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5326 npx playwright test -c niulang/playwright.config.ts --workers=1 surfaces.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const CAMERA = { position: [55, -70, 45], target: [10, 5, 7], up: [0, 0, 1], fov: 40 };

async function clickAt(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  await page.mouse.click(box.x + q.x, box.y + q.y);
}
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("surface-form");
/** Click a point of a surface until the strip says it's picked (the mesh may still be coming in after a build). */
async function pickSurface(page: Page, p: V3) {
  await expect(async () => {
    await camera(page);
    await clickAt(page, p);
    await expect(strip(page)).toContainText("Surface: Surface extrude 1", { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}
const camera = (page: Page) => page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), CAMERA);

test("a box of surfaces from the strip: Q extrudes the sketch's walls, Shift+Q fills the floor and the lid, N knits them", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-surf-box";
  await ben.call("niulang.sketch.edit", { sketch: "surf-rect", item, title: "Outline", support: { kind: "datum", plane: "XY" }, ops: [{ op: "box", from: [0, 0], to: [20, 10] }] });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);

  // Q on the sketch selected in Items: extruded 15 mm as a surface.
  await page.locator('[data-testid="sketch-home"]', { hasText: "Outline" }).click();
  await page.getByRole("tab", { name: "3D" }).click();
  await expect(strip(page)).toContainText("Sketch selected");
  await expect(strip(page)).toContainText("Surface");
  await page.keyboard.press("q");
  await expect(form(page)).toHaveAttribute("data-kind", "surface");
  await form(page).getByLabel("Length (mm)").fill("15");
  await form(page).getByLabel("Length (mm)").press("Enter");
  await expect(row(page, "Surface extrude 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await loaded(page);
  await camera(page);

  // A wall clicked near the bottom: the surface strip; Shift+Q fills the loop nearest the click (the floor).
  await pickSurface(page, [10, 0, 1]);
  await page.keyboard.press("Shift+Q");
  await expect(form(page)).toHaveAttribute("data-kind", "fill");
  await form(page).getByRole("button", { name: "Fill Enter" }).click();
  await expect(row(page, "Fill 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Near the top: the lid.
  await pickSurface(page, [10, 0, 14]);
  await page.keyboard.press("Shift+Q");
  await form(page).getByRole("button", { name: "Fill Enter" }).click();
  await expect(row(page, "Fill 2")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // N with a surface picked: every open surface chosen, Solid on; Enter knits them into the box.
  await pickSurface(page, [10, 0, 7]);
  await page.keyboard.press("n");
  await expect(form(page)).toHaveAttribute("data-kind", "knit");
  await expect(form(page).getByRole("button", { name: "Solid" })).toHaveAttribute("aria-pressed", "true");
  await form(page).getByRole("button", { name: "Knit Enter" }).click();
  await expect(row(page, "Knit 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const body = (await ben.call("niulang.body.get", { item })) as { tree: { result?: { volume?: number; surfaces?: unknown[] } } };
  expect(body.tree.result?.volume).toBeCloseTo(3000, 3);
  expect(body.tree.result?.surfaces).toBeUndefined();
  // No surface left to pick: the strip is back to the part's.
  await expect(strip(page)).not.toContainText("Surface:");
  ben.close();
});
