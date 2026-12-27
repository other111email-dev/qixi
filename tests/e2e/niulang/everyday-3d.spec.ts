/**
 * The everyday 3D tools by hand (batch 43 n9, Niulang 0240), in the windows there are: a pocket's end and taper in its
 * card, a mirror across a clicked face, a polar pattern about a clicked hole, the whole body scaled and copied, a failed
 * fillet's words, slot and polygon in the sketcher, a part mirrored in an assembly. Each on items of its own.
 * N9_SHOTS=<folder> also keeps pictures, light and dark.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6040 npx playwright test -c niulang/playwright.config.ts --workers=1 everyday-3d.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pageSettled } from "./settled.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type P = [number, number];
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const hook = "niulangTest";
const CAMERA = { position: [70, -100, 80], target: [0, 0, 3], up: [0, 0, 1], fov: 40 };
const xy = (z: number) => ({ origin: [0, 0, z] as V3, normal: [0, 0, 1] as V3, xDir: [1, 0, 0] as V3 });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title, plane: xy(z),
  elements: [
    { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
    { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] },
  ],
});
const circ = (title: string, c: P, r: number, z: number) => ({ title, plane: xy(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("feature-form");
const details = (page: Page) => page.getByTestId("feature-details");

async function clickAt(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate(([h, x]) => (window as unknown as Record<string, Hook>)[h as string]!.project(x as number[]), [hook, p] as const);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  await page.mouse.click(box.x + q.x, box.y + q.y);
}
async function open(page: Page, item: string, camera: unknown = CAMERA) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByRole("button", { name: "See through" }).click();
  await page.evaluate(([h, c]) => (window as unknown as Record<string, Hook>)[h as string]!.setCamera(c), [hook, camera] as const);
}
async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}
async function shot(page: Page, name: string) {
  const dir = process.env.N9_SHOTS;
  if (!dir) return;
  for (const t of ["light", "dark"] as const) {
    await page.getByLabel("Theme", { exact: true }).first().selectOption(t);
    await page.waitForTimeout(400); // the 3D view draws itself again in the new colours
    await page.screenshot({ path: `${dir}/${name}-${t}.png` });
  }
  await page.getByLabel("Theme", { exact: true }).first().selectOption("light");
}
const ok = (page: Page, title: string | RegExp) => expect(row(page, title)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

let before: unknown;
test.beforeEach(async () => { // no bedtime bubble over the window at night
  const c = await ben();
  before = ((await c.call("prefs.get", {})) as { companion?: unknown }).companion ?? {};
  await c.call("prefs.set", { prefs: { companion: { nightFrom: 0, nightTo: 0 } } });
  c.close();
});
test.afterEach(async () => {
  if (before === undefined) return;
  const c = await ben();
  await c.call("prefs.set", { prefs: { companion: before } });
  c.close();
  before = undefined;
});

test("a pocket's end and taper in its card; a failed fillet says its edge", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben(), item = "e2e-n9-ends";
  await c.call("niulang.feature.add", { item, itemTitle: "Ends", feature: { feature: "pad", title: "Base", sketch: rect("Base", [-30, -20], [30, 20]), length: 10 } });
  await c.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Step", sketch: rect("Step", [0, -20], [30, 20], 10), length: 10 } });
  await c.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Well", sketch: rect("Well", [8, -10], [20, 10], 20), length: 4 } });
  await open(page, item);
  await row(page, "Well").dblclick();
  await details(page).getByLabel("taper", { exact: true }).fill("-10");
  await details(page).getByLabel("taper", { exact: true }).press("Enter");
  await expect(row(page, "Well")).toContainText("4 mm · -10°", { timeout: 60_000 });
  await ok(page, "Well");
  await shot(page, "pocket-taper");
  await undo(page);
  await expect(row(page, "Well")).not.toContainText("°", { timeout: 60_000 });
  // Up to the base's top: the chip waits for a click on the face (again: it stops waiting), then the pocket goes there.
  await row(page, "Well").dblclick();
  await details(page).getByRole("button", { name: "Up to face" }).click();
  await expect(details(page)).toContainText("Click the face it should end at");
  await details(page).getByRole("button", { name: "Up to face" }).click();
  await expect(details(page)).not.toContainText("Click the face it should end at");
  await details(page).getByRole("button", { name: "Up to face" }).click();
  await clickAt(page, [-20, 0, 10]); // clear of the card
  await expect(row(page, "Well")).toContainText("up to a face", { timeout: 60_000 });
  await ok(page, "Well");
  await expect(details(page)).toContainText("Base end face");
  await shot(page, "pocket-up-to-face");

  const v = (await c.call("niulang.item.get", { item })) as { bodies: { refs: { id: string; name: string; geometry: { type: string; normal?: V3; origin?: V3 } }[] }[] };
  const front = v.bodies[0]!.refs.find((r) => r.geometry.normal?.[0] === -1)!, top = v.bodies[0]!.refs.find((r) => r.name === "Base end face")!;
  await c.call("niulang.feature.add", { item, feature: { feature: "fillet", title: "Too big", edges: [{ between: [front.id, top.id] }], radius: 45 } });
  await expect(row(page, "Too big")).toHaveAttribute("data-status", "failed", { timeout: 60_000 });
  await row(page, "Too big").click();
  await expect(details(page).getByRole("alert")).toContainText(/45 mm doesn't fit on the edge between .*Base end face/);
  await shot(page, "failed-fillet");
  c.close();
});

test("the mirror takes a clicked face, the polar pattern a clicked hole; the whole body scaled, and mirrored as a new body", async ({ page }) => {
  test.setTimeout(300_000);
  const c = await ben(), item = "e2e-n9-picks";
  await c.call("niulang.feature.add", { item, itemTitle: "Picks", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-20, -20], [20, 20]), length: 6 } });
  await c.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", sketch: circ("Bore", [0, 0], 6, 6), type: "through-all" } });
  await c.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Screw", sketch: circ("Screw", [14, 0], 1.5, 6), type: "through-all" } });
  await open(page, item);
  // Polar: the screw hole round the bore, whose wall is clicked in the view.
  await row(page, "Screw").click();
  await page.keyboard.press("Shift+P");
  await expect(form(page)).toHaveAttribute("data-kind", "polar");
  await expect(details(page)).toHaveCount(0); // its card steps aside while the form waits for a click
  await clickAt(page, [0, 6, 3]);
  await expect(page.getByTestId("form-pick")).toContainText("Bore side");
  await shot(page, "polar-about-hole");
  await form(page).getByRole("button", { name: /^Polar/ }).click();
  await ok(page, "polar × 6");
  // Mirror: a face clicked, then Shift+M: the whole body across it.
  await clickAt(page, [20, 5, 3]);
  await page.keyboard.press("Shift+M");
  await expect(form(page)).toHaveAttribute("data-kind", "mirror");
  await expect(page.getByTestId("form-pick")).toHaveAttribute("aria-pressed", "true");
  await shot(page, "mirror-across-face");
  await form(page).getByRole("button", { name: /^Mirror/ }).last().click();
  await ok(page, "mirror · whole body");
  await undo(page);
  await expect(row(page, "mirror · whole body")).toHaveCount(0, { timeout: 60_000 });
  // The whole body, from the Move faces row's chip.
  await clickAt(page, [-14, -14, 6]);
  await page.keyboard.press("g");
  await page.getByTestId("tool-row").getByRole("button", { name: "Whole body" }).click();
  await expect(form(page)).toHaveAttribute("data-kind", "body");
  await form(page).getByRole("button", { name: "Scale", exact: true }).click();
  await form(page).getByLabel("Factor").fill("1.5");
  // The Enter hint inside the filled button is in the button's own colours, in both themes (batch 43 rn2).
  for (const t of ["dark", "light"]) {
    await page.getByLabel("Theme", { exact: true }).first().selectOption(t);
    await expect.poll(() => form(page).locator("button.primary kbd").evaluate((k) => {
      const a = getComputedStyle(k), b = getComputedStyle(k.closest("button")!);
      return a.color === b.color && a.borderTopColor === b.color && a.backgroundColor === "rgba(0, 0, 0, 0)";
    })).toBe(true);
  }
  await shot(page, "whole-body");
  await form(page).getByLabel("Factor").press("Enter");
  await ok(page, "× 1.5");
  await undo(page);
  await expect(row(page, "× 1.5")).toHaveCount(0, { timeout: 60_000 });
  // G with a feature selected goes there too; mirrored as a new body.
  await row(page, "Plate").click();
  await page.keyboard.press("g");
  await form(page).getByRole("button", { name: "Mirror", exact: true }).first().click();
  await form(page).getByRole("button", { name: "As a new body" }).click();
  await form(page).locator("button.primary").click();
  await expect(page.locator(".nl-bodyrow")).toHaveCount(2, { timeout: 60_000 });
  c.close();
});

test("slot and polygon in the sketcher", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await ben(), item = "e2e-n9-sketch", id = `${item}-sk`;
  await c.call("niulang.sketch.edit", { sketch: id, item, title: "Shapes", support: { kind: "datum", plane: "XY" }, ops: [{ op: "add", element: { id: "near", type: "point", at: [0, -10] } }, { op: "add", element: { id: "far", type: "point", at: [60, 40] } }] });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await pageSettled(page);
  await page.locator(".nl-sk-item", { hasText: "Shapes" }).click();
  const svg = page.getByTestId("sketcher").locator("svg").first();
  await expect(svg).toBeVisible();
  const click = async (p: P) => {
    const b = (await svg.boundingBox())!;
    const [s, cx, cy] = await svg.evaluate((e) => [Number(e.dataset.scale), Number(e.dataset.cx), Number(e.dataset.cy)]);
    await page.mouse.click(b.x + b.width / 2 + (p[0] - cx!) * s!, b.y + b.height / 2 - (p[1] - cy!) * s!);
  };
  // Clicks are placed from the canvas' view: let its first fit settle.
  const scale = () => svg.evaluate((el) => el.dataset.scale);
  await expect.poll(async () => { const a = await scale(); await page.waitForTimeout(300); return a === (await scale()); }, { timeout: 10_000 }).toBe(true);
  await page.getByTestId("sketcher").locator(".nl-sketch-canvas").focus();
  await page.keyboard.press("s");
  await click([10, 10]); await click([35, 10]); await click([20, 14]);
  await expect(page.getByTestId("sketch-status")).toContainText("free", { timeout: 30_000 });
  await expect.poll(async () => ((await c.call("niulang.sketch.get", { sketch: id })) as { sketch: { elements: { id: string }[] } }).sketch.elements.map((e) => e.id)).toEqual(expect.arrayContaining(["slot1-side1", "slot1-end2", "slot1-side2", "slot1-end1"]));
  await page.keyboard.press("y");
  await click([45, 28]); await click([55, 28]);
  await page.getByLabel("Polygon: how many sides").press("Enter");
  await expect.poll(async () => ((await c.call("niulang.sketch.get", { sketch: id })) as { sketch: { elements: { id: string }[] } }).sketch.elements.filter((e) => /^poly1-\d$/.test(e.id)).length, { timeout: 30_000 }).toBe(6);
  await shot(page, "slot-polygon");
  c.close();
});

test("a part mirrored in an assembly, from the same Mirror form", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben(), item = "e2e-n9-arm";
  await c.call("niulang.feature.add", { item, itemTitle: "Arm", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [10, -10], [30, 10]), length: 6 } });
  await c.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Lug", sketch: rect("Lug", [10, -10], [16, -2], 6), length: 6 } });
  await c.call("niulang.assembly.create", { title: "Arm pair", id: "e2e-n9-pair", parts: [{ item }] });
  await open(page, "e2e-n9-pair");
  await clickAt(page, [25, 5, 6]);
  await page.keyboard.press("Shift+M");
  await expect(form(page)).toContainText("Arm");
  await expect(form(page)).toContainText("Opposite hand");
  await shot(page, "assembly-mirror");
  await form(page).locator("button.primary").click();
  await expect(page.locator('[data-instance="e2e-n9-arm-mirrored"]')).toBeVisible({ timeout: 60_000 });
  await shot(page, "assembly-mirrored");
  c.close();
});
