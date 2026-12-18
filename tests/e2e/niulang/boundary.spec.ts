/**
 * Batch 22 item K by hand (Niulang D0203–D0206): the surface forms' new choices. Q on a sketch of four lines, Boundary:
 * a Coons patch over them; a dome picked near its opening, Shift+Q with "Tangent G1": the cap tangent to the dome; a sheet
 * across a block picked, Shift+K by "This body's solid": the clicked piece kept. The starting shapes are made through
 * the session first (as the chat would).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5510 npx playwright test -c niulang/playwright.config.ts --workers=1 boundary.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type Body = { tree: { result?: { surfaces?: { feature: string; area: number }[] } }; features: { feature: { id: string; title: string } }[] };
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("surface-form");
const camera = (page: Page, c: unknown) => page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(x), c);

async function clickAt(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  await page.mouse.click(box.x + q.x, box.y + q.y);
}
/** Click a point of a surface until the strip says it's picked (the mesh may still be coming in after a build). */
async function pickSurface(page: Page, p: V3, title: string, cam: unknown) {
  await expect(async () => {
    await camera(page, cam);
    await clickAt(page, p);
    await expect(strip(page)).toContainText(`Surface: ${title}`, { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
}
const area = (b: Body, title: string) => b.tree.result?.surfaces?.find((x) => x.feature === b.features.find((f) => f.feature.title === title)?.feature.id)?.area;

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
});

test("Q on a sketch of four lines, Boundary: a Coons patch over them", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-boundary-quad";
  await ben.call("niulang.sketch.edit", { sketch: "bnd-rect", item, title: "Quad", support: { kind: "datum", plane: "XY" }, ops: [{ op: "box", from: [0, 0], to: [20, 10] }] });
  await page.goto(`/?item=${item}`);
  await page.locator('[data-testid="sketch-home"]', { hasText: "Quad" }).click();
  await page.getByRole("tab", { name: "3D" }).click();
  await expect(strip(page)).toContainText("Sketch selected");
  await page.keyboard.press("q");
  await expect(form(page)).toHaveAttribute("data-kind", "surface");
  await form(page).getByRole("button", { name: "Boundary", exact: true }).click();
  await form(page).getByRole("button", { name: "Surface Enter" }).click();
  await expect(row(page, "Boundary 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const b = (await ben.call("niulang.body.get", { item })) as Body;
  expect(area(b, "Boundary 1")).toBeCloseTo(200, 6);
  ben.close();
});

test("a dome picked near its opening, Shift+Q, Tangent G1: the cap meets the dome without a crease", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-boundary-dome";
  const h = 10 * Math.sin(Math.PI / 3);
  await ben.call("niulang.feature.add", { item, feature: { feature: "surface-revolve", title: "Dome", sketch: { title: "Arc", plane: { origin: [0, 0, 0], normal: [0, -1, 0], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "arc", from: [10, 0], to: [5, h], center: [0, 0], ccw: true }] }, axis: { sketchAxis: "v" }, angle: 360 } });
  await page.goto(`/?item=${item}`);
  await page.getByRole("tab", { name: "3D" }).click();
  await loaded(page);
  const cam = { position: [35, -35, 40], target: [0, 0, 4], up: [0, 0, 1], fov: 40 };
  await pickSurface(page, [6, 0, 8], "Dome", cam);
  await page.keyboard.press("Shift+Q");
  await expect(form(page)).toHaveAttribute("data-kind", "fill");
  await form(page).getByRole("button", { name: "Tangent G1" }).click();
  await form(page).getByRole("button", { name: "Fill Enter" }).click();
  await expect(row(page, "Fill 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const b = (await ben.call("niulang.body.get", { item })) as Body;
  // The flat disc would be π·5² = 78.54 mm²; tangent to the sphere the cap is 84.76 (FreeCAD's Filling: 84.7603).
  expect(area(b, "Fill 1")).toBeCloseTo(84.7603, 3);
  ben.close();
});

test("a sheet across a block picked outside it, Shift+K by This body's solid: the clicked piece kept", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-boundary-trim";
  const sq = (title: string, z: number, a: number, c: number) => ({ title, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "line", from: [a, a], to: [c, a] }, { id: "b", type: "line", from: [c, a], to: [c, c] }, { id: "c", type: "line", from: [c, c], to: [a, c] }, { id: "d", type: "line", from: [a, c], to: [a, a] }] });
  const blk = (await ben.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Block", sketch: sq("Base", 0, 0, 20), length: 10 } })) as { body: { id: string } };
  await ben.call("niulang.feature.add", { item, body: blk.body.id, feature: { feature: "fill", title: "Sheet", edges: [{ sketch: sq("S", 5, -10, 30) }] } });
  await page.goto(`/?item=${item}`);
  await page.getByRole("tab", { name: "3D" }).click();
  await loaded(page);
  const cam = { position: [-45, -70, 55], target: [10, 10, 5], up: [0, 0, 1], fov: 40 };
  await pickSurface(page, [-6, -6, 5], "Sheet", cam);
  await page.keyboard.press("Shift+K");
  await expect(form(page)).toHaveAttribute("data-kind", "trim");
  await form(page).getByLabel("Surface to trim by").selectOption({ label: "This body's solid" });
  await form(page).getByRole("button", { name: "Trim Enter" }).click();
  await expect(row(page, "Trim 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const b = (await ben.call("niulang.body.get", { item })) as Body;
  // The ring outside the 20 × 20 block of the 40 × 40 sheet.
  expect(area(b, "Sheet")).toBeCloseTo(1200, 6);
  ben.close();
});
