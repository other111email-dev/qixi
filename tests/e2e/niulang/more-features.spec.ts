/**
 * Batch 20 item D by hand (Niulang D0169–D0173): each new feature added from the key strip under the 3D view, with
 * its small form's values, Enter; one undone (Ctrl+Z); an assembly's exploded view shown with Shift+E, stepped with
 * [ and ], hidden again. The parts and sketches are made through the session first (as the chat would).
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5324 npx playwright test -c niulang/playwright.config.ts --workers=1 more-features.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type P = [number, number];
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void; pose(inst: string): { translate: V3 } | undefined };
const xy = (z: number) => ({ origin: [0, 0, z] as V3, normal: [0, 0, 1] as V3, xDir: [1, 0, 0] as V3 });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title, plane: xy(z),
  elements: [
    { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
    { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] },
  ],
});

async function clickAt(page: Page, p: V3, shift = false) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  await page.mouse.move(box.x + q.x, box.y + q.y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(box.x + q.x, box.y + q.y);
  if (shift) await page.keyboard.up("Shift");
}
async function open(page: Page, item: string, camera?: unknown) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  if (camera) {
    await page.getByRole("button", { name: "See through" }).click(); // solid
    await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), camera);
  }
}
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("more-form");
async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}

test("rib, thicken and face fillet from the strip on an L bracket; the rib undone and added again", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-more-l";
  // An L: a 40 × 20 × 5 base and a 5 thick, 40 tall wall, y from −20 to 0; the rib's line on the plane y = −10 (XZ, 10 out).
  await ben.call("niulang.feature.add", { item, itemTitle: "More features: L", feature: { feature: "pad", title: "Base", sketch: rect("Base", [0, -20], [40, 0]), length: 5 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Wall", sketch: rect("Wall", [0, -20], [5, 0]), length: 40 } });
  await ben.call("niulang.sketch.edit", { sketch: "more-rib-line", item, title: "Rib line", support: { kind: "datum", plane: "XZ", offset: 10 }, ops: [{ op: "add", element: { id: "l", type: "line", from: [10, 20], to: [20, 10] } }] });
  await open(page, item, { position: [90, -110, 70], target: [15, -10, 12], up: [0, 0, 1], fov: 40 });

  // Rib (Shift+R): the sketch, 2 mm, Enter.
  await page.keyboard.press("Shift+R");
  await expect(form(page)).toHaveAttribute("data-kind", "rib");
  await expect(strip(page)).toContainText("Rib");
  await form(page).getByLabel("Sketch with the open line").selectOption({ label: "Rib line" });
  await form(page).getByLabel("Thickness (mm)").fill("2");
  await form(page).getByLabel("Thickness (mm)").press("Enter");
  await expect(row(page, "Rib 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Rib 1")).toHaveAttribute("title", /2 mm both sides/);
  // The tree can hear of the rib (kbChanged) before the form has its answer and closes, and Shift+R closes an open rib form.
  await expect(form(page)).toHaveCount(0, { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Rib 1")).toHaveCount(0, { timeout: 60_000 });
  // Again from the key (the strip is look-and-check only now, Niulang D0189).
  await page.keyboard.press("Shift+R");
  await form(page).getByLabel("Sketch with the open line").selectOption({ label: "Rib line" });
  await form(page).getByRole("button", { name: /^Rib/ }).click();
  await expect(row(page, /^.*Rib 1/)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Thicken (Shift+T): the base's top, 1 mm out.
  await clickAt(page, [30, -10, 5]);
  await expect(strip(page)).toContainText("1 face picked");
  await strip(page).getByRole("button", { name: /^Thicken/ }).click();
  await expect(form(page)).toHaveAttribute("data-kind", "thicken");
  await form(page).getByLabel("Thickness (mm)").fill("1");
  await form(page).getByLabel("Thickness (mm)").press("Enter");
  await expect(row(page, "Thicken 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Thicken 1")).toHaveAttribute("title", /1 mm out \(joined\)/);

  // Face fillet (Shift+B): the wall's front face (y = −20) and its inside face (x = 5): a 2 mm round between them.
  await clickAt(page, [2.5, -20, 25]);
  await expect(strip(page)).toContainText("1 face picked");
  await clickAt(page, [5, -15, 30], true);
  await expect(strip(page)).toContainText("2 faces picked");
  await page.keyboard.press("Shift+B");
  await expect(form(page)).toHaveAttribute("data-kind", "faceFillet");
  await form(page).getByLabel("Radius (mm)").fill("2");
  await form(page).getByLabel("Radius (mm)").press("Enter");
  await expect(row(page, "Face fillet 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Face fillet 1")).toHaveAttribute("title", /2 mm between/);

  // A variable fillet (B, then the second radius): every edge round the base's end face, 0.5 mm to 1.5 mm.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("b");
  await clickAt(page, [40, -10, 2.5]);
  await page.getByTestId("tool-row").getByLabel("Radius (mm)").fill("0.5");
  await page.getByTestId("tool-row").getByLabel("Radius at the other end (mm)").fill("1.5");
  await page.getByTestId("tool-row").getByLabel("Radius at the other end (mm)").press("Enter");
  const fillet = page.locator('.nl-feat[data-type-name="Fillet 1"]');
  await expect(fillet).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(fillet).toHaveAttribute("title", /0\.5 → 1\.5 mm \(variable\)/);
  ben.close();
});

test("patterns along a curve and from a table of a selected hole, from the strip", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-more-plate";
  await ben.call("niulang.feature.add", { item, itemTitle: "More features: plate", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [0, 0], [100, 100]), length: 5 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", sketch: { title: "Bore", plane: xy(5), elements: [{ id: "o", type: "circle", center: [10, 50], radius: 2 }] }, type: "through-all" } });
  await ben.call("niulang.sketch.edit", { sketch: "more-arc", item, title: "Arc path", support: { kind: "datum", plane: "XY" }, ops: [{ op: "add", element: { id: "q", type: "arc", from: [10, 50], to: [50, 90], center: [50, 50], ccw: false } }] });
  await open(page, item);

  await row(page, "Bore").click();
  await page.keyboard.press("Shift+W");
  await expect(form(page)).toHaveAttribute("data-kind", "curvePattern");
  await form(page).getByLabel("Path sketch").selectOption({ label: "Arc path" });
  await form(page).getByLabel("Count").fill("4");
  await form(page).getByLabel("Count").press("Enter");
  await expect(row(page, "Pattern 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Pattern 1")).toContainText("along a curve × 4");

  await row(page, "Bore").click();
  await strip(page).getByRole("button", { name: /^Pattern from a table/ }).click();
  await expect(form(page)).toHaveAttribute("data-kind", "tablePattern");
  const rows = form(page).getByLabel("Offsets x y z mm, rows split by ;");
  await rows.fill("0 -20 0; 0 -40 0");
  await rows.press("Enter");
  await expect(row(page, "Pattern 2")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Pattern 2")).toHaveAttribute("title", /at 2 listed places/);
  ben.close();
});

test("an assembly's exploded view: Shift+E makes and shows it, [ and ] step, Shift+E hides it", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item: "e2e-more-box", itemTitle: "Exploded box", feature: { feature: "pad", title: "Box", sketch: rect("Box", [0, 0], [20, 20]), length: 10 } });
  await ben.call("niulang.feature.add", { item: "e2e-more-lid", itemTitle: "Exploded lid", feature: { feature: "pad", title: "Lid", sketch: rect("Lid", [0, 0], [20, 20]), length: 2 } });
  await ben.call("niulang.assembly.create", { title: "Exploded pair", id: "e2e-more-pair", parts: [{ item: "e2e-more-box" }, { item: "e2e-more-lid" }] });
  await ben.call("niulang.explode", { assembly: "e2e-more-pair", steps: [{ instances: ["Exploded lid"], direction: [0, 0, 1], distance: 30 }, { instances: ["Exploded box"], direction: [0, 0, -1], distance: 10 }] });
  await open(page, "e2e-more-pair");
  const z = async (inst: string) => (await page.evaluate((i) => (window as unknown as { niulangTest: Hook }).niulangTest.pose(i)?.translate[2], inst)) ?? Number.NaN;
  const lid0 = await z("e2e-more-lid"), box0 = await z("e2e-more-box");
  await page.keyboard.press("Shift+E");
  await expect(strip(page)).toContainText("Exploded: step 2 of 2");
  await expect.poll(() => z("e2e-more-lid")).toBeCloseTo(lid0 + 30, 3);
  await expect.poll(() => z("e2e-more-box")).toBeCloseTo(box0 - 10, 3);
  // Drawn again while exploded (another part is added by a call): the parts stay where the strip says (batch 43).
  const loaded = async () => Number(await page.getByTestId("viewer").getAttribute("data-loaded"));
  const before = await loaded();
  await ben.call("niulang.feature.add", { item: "e2e-more-box", feature: { feature: "pad", title: "Rim", sketch: rect("Rim", [0, 0], [5, 5]), length: 12 } });
  await expect.poll(loaded, { timeout: 30_000 }).toBeGreaterThan(before);
  await expect.poll(() => z("e2e-more-lid")).toBeCloseTo(lid0 + 30, 3);
  await page.keyboard.press("[");
  await expect(strip(page)).toContainText("Exploded: step 1 of 2");
  await expect.poll(() => z("e2e-more-box")).toBeCloseTo(box0, 3);
  await expect.poll(() => z("e2e-more-lid")).toBeCloseTo(lid0 + 30, 3);
  await page.keyboard.press("]");
  await expect(strip(page)).toContainText("Exploded: step 2 of 2");
  await page.keyboard.press("Shift+E");
  await expect.poll(() => z("e2e-more-lid")).toBeCloseTo(lid0, 3);
  await expect(strip(page)).not.toContainText("Exploded:");
  ben.close();
});
