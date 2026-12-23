/**
 * Freer 3D shapes by hand (batch 43 n10, Niulang 0241), in the windows there are: a loft to a point leaving its sketch
 * square, a sweep along two sketches with a twist, text cut into a sketch's part from the sketcher and laid on a round
 * face from its card, a loose surface extended and thickened both ways. Each on items of its own.
 * N10_SHOTS=<folder> also keeps pictures, light and dark.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6042 npx playwright test -c niulang/playwright.config.ts --workers=1 freer-shapes.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const CAMERA = { position: [45, -90, 60], target: [0, 0, 15], up: [0, 0, 1], fov: 40 };
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("feature-form");
const details = (page: Page) => page.getByTestId("feature-details");
const ok = (page: Page, title: string | RegExp) => expect(row(page, title)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

const camera = (page: Page, c: unknown = CAMERA) => page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(x), c);
async function clickAt(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  await page.mouse.click(box.x + q.x, box.y + q.y);
}
async function open(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await expect(page.locator(".nl-feat, [data-testid=sketch-home]").first()).toBeVisible({ timeout: 60_000 });
}
/** A sketch selected in the Workspace, the 3D view in front (its tools are on the strip there). */
async function pick(page: Page, title: string) {
  await page.getByTestId("sketch-home").filter({ hasText: title }).click();
  await page.getByRole("tab", { name: "3D" }).click();
  await expect(strip(page)).toContainText("Sketch selected");
}
async function shot(page: Page, name: string, c: unknown = CAMERA) {
  const dir = process.env.N10_SHOTS;
  if (!dir) return;
  await camera(page, c);
  for (const t of ["light", "dark"] as const) {
    await page.getByLabel("Theme", { exact: true }).first().selectOption(t);
    await page.waitForTimeout(400); // the 3D view draws itself again in the new colours
    await page.screenshot({ path: `${dir}/${name}-${t}.png` });
  }
  await page.getByLabel("Theme", { exact: true }).first().selectOption("light");
}
const sketch = (c: Ses, item: string, id: string, title: string, plane: "XY" | "XZ", ops: unknown[], offset?: number) =>
  c.call("niulang.sketch.edit", { sketch: `${item}-${id}`, item, title, support: { kind: "datum", plane, ...(offset ? { offset } : {}) }, ops });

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

test("a loft to a point, square at its base; a sweep along two sketches, twisted in its card", async ({ page }) => {
  test.setTimeout(300_000);
  const c = await ben(), item = "e2e-n10-loft";
  await sketch(c, item, "base", "Base", "XY", [{ op: "box", from: [-15, -15], to: [15, 15] }]);
  await sketch(c, item, "tip", "Tip", "XY", [{ op: "add", element: { id: "p", type: "point", at: [0, 0] } }], 30);
  await open(page, item);
  await pick(page, "Base");
  await strip(page).getByRole("button", { name: /^Loft/ }).click();
  await form(page).getByRole("button", { name: "Tip" }).click();
  await form(page).getByRole("button", { name: "Square start" }).click();
  await shot(page, "loft-form");
  await form(page).getByRole("button", { name: /^Loft/ }).click();
  await ok(page, "Loft 1");
  await row(page, "Loft 1").dblclick();
  await expect(details(page).getByRole("button", { name: "squareStart" })).toHaveAttribute("aria-pressed", "true");
  await shot(page, "loft-to-a-point");
  await details(page).getByRole("button", { name: "squareStart" }).click();
  const volume = async () => ((await c.call("niulang.body.get", { item })) as { tree: { result: { volume: number } } }).tree.result.volume;
  await expect.poll(volume, { timeout: 60_000 }).toBeCloseTo((900 * 30) / 3, 2);

  const bar = "e2e-n10-sweep";
  await sketch(c, bar, "sec", "Section", "XY", [{ op: "box", from: [-6, -3], to: [6, 3] }]);
  await sketch(c, bar, "up", "Up", "XZ", [{ op: "add", element: { id: "p", type: "line", from: [0, 0], to: [0, 30] } }]);
  await sketch(c, bar, "over", "Over", "XY", [{ op: "add", element: { id: "p", type: "line", from: [0, 0], to: [30, 0] } }], 30);
  await open(page, bar);
  await pick(page, "Section");
  await strip(page).getByRole("button", { name: /^Sweep/ }).click();
  await form(page).getByLabel("Path sketch", { exact: true }).selectOption({ label: "Up" });
  await form(page).getByLabel("Next path sketch").selectOption({ label: "Over" });
  await expect(form(page).getByLabel("Path sketch: chosen, in order")).toContainText("Up");
  await shot(page, "sweep-form");
  await form(page).getByRole("button", { name: /^Sweep/ }).click();
  await ok(page, "Sweep 1");
  // One path again and twisted, from the card.
  await c.call("niulang.feature.edit", { feature: (await c.call("niulang.body.get", { item: bar }) as { features: { feature: { id: string } }[] }).features[0]!.feature.id, set: { paths: null } });
  await row(page, "Sweep 1").dblclick();
  await details(page).getByLabel("twist", { exact: true }).fill("90");
  await details(page).getByLabel("twist", { exact: true }).press("Enter");
  await expect(row(page, "Sweep 1")).toContainText("90°", { timeout: 60_000 });
  await ok(page, "Sweep 1");
  await shot(page, "sweep-twist");
  c.close();
});

test("text cut from the sketcher, then laid on the round face from its card", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben(), item = "e2e-n10-label";
  await c.call("niulang.feature.add", { item, itemTitle: "Knob", feature: { feature: "pad", title: "Knob", sketch: { title: "Round", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 20 }] }, length: 30 } });
  await sketch(c, item, "label", "Label", "XZ", [{ op: "text", text: "QIXI 8", size: 8, at: [-16, 11] }]);
  await open(page, item);
  await page.getByTestId("sketch-home").filter({ hasText: "Label" }).click();
  const side = page.getByTestId("sketcher");
  await side.getByLabel("Pad length (mm)").fill("1");
  await side.getByRole("button", { name: "Cut", exact: true }).click();
  await shot(page, "sketcher-cut");
  await side.getByRole("button", { name: "Cut in", exact: true }).click();
  await expect(side.getByTestId("sketch-pad")).toContainText("volume", { timeout: 60_000 });
  await page.getByRole("tab", { name: "3D" }).click();
  await row(page, /^.*Pocket/).last().dblclick();
  await details(page).getByRole("button", { name: "Onto a curved face" }).click();
  await expect(details(page)).toContainText("Click the curved face");
  await camera(page);
  await clickAt(page, [-20 * Math.sin(0.6), -20 * Math.cos(0.6), 26]);
  await expect(details(page)).toContainText("Knob side", { timeout: 60_000 });
  await ok(page, /Pocket/);
  await shot(page, "text-on-a-round-face", { position: [15, -80, 45], target: [0, 0, 15], up: [0, 0, 1], fov: 36 });
  // Flat again by choosing a length; undone, it's back on the face.
  await details(page).getByRole("button", { name: "Length", exact: true }).click();
  await expect(details(page)).not.toContainText("Knob side", { timeout: 60_000 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
  await expect(details(page)).toContainText("Knob side", { timeout: 60_000 });
  c.close();
});

test("a loose surface extended past the clicked edge and thickened both ways, by hand", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben(), item = "e2e-n10-fin";
  await sketch(c, item, "line", "Line", "XZ", [{ op: "add", element: { id: "p", type: "line", from: [-15, 5], to: [15, 5] } }]);
  await c.call("niulang.feature.add", { item, feature: { feature: "surface-extrude", title: "Fin", sketch: `${item}-line`, length: 20 } });
  await open(page, item);
  const at = async (p: V3) => expect(async () => {
    await camera(page);
    await clickAt(page, p);
    await expect(strip(page)).toContainText("Surface: Fin", { timeout: 2_000 });
  }).toPass({ timeout: 60_000 });
  await at([12, -10, 5]);
  await strip(page).getByRole("button", { name: /^Trim/ }).click();
  const surf = page.getByTestId("surface-form");
  await surf.locator("select").first().selectOption({ label: "Nothing: extend it" });
  await surf.getByLabel("Extend by (mm)").fill("10");
  await shot(page, "extend-form");
  await surf.getByLabel("Extend by (mm)").press("Enter");
  await expect(row(page, "extended 10 mm")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await at([12, -10, 5]);
  await strip(page).getByRole("button", { name: /^Thicken/ }).click();
  const more = page.getByTestId("more-form");
  await more.getByRole("button", { name: "Both ways" }).click();
  await shot(page, "thicken-form");
  await more.getByLabel("Thickness (mm)").press("Enter");
  await expect(row(page, "2 mm both ways")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  expect(((await c.call("niulang.body.get", { item })) as { tree: { result: { volume: number } } }).tree.result.volume).toBeCloseTo(40 * 20 * 2, 3);
  await shot(page, "fin");
  c.close();
});
