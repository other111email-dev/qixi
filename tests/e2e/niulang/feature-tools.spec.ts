/**
 * Batch 19's features by hand (batch 20 item A, Niulang D0154): each is added from the key strip under the 3D view
 * (or its key), with the small form's values, Enter; edited in its card (double-click its row); and undone (Ctrl+Z).
 *  - A sketch selected in Items: Hole, Revolve, Groove, Sweep, Loft.
 *  - Faces picked: Shell, Split (the other side its own body), Draft.
 *  - A feature selected: Pattern, Polar pattern, Mirror.
 *  - Two bodies: Boolean.
 * The parts and sketches are made through the session first (as the chat would), on items of their own.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5321 npx playwright test -c niulang/playwright.config.ts --workers=1 feature-tools.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type P = [number, number];
const row = (page: Page, title: string | RegExp) => page.locator(".nl-feat", { hasText: title });
const byId = (page: Page, id: string) => page.locator(`.nl-feat[data-feature="${id}"]`);
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [70, -100, 80], target: [0, 0, 3], up: [0, 0, 1], fov: 40 };
type Hook = { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void };
const xy = (z: number) => ({ origin: [0, 0, z] as V3, normal: [0, 0, 1] as V3, xDir: [1, 0, 0] as V3 });
const rect = (title: string, [x0, y0]: P, [x1, y1]: P, z = 0) => ({
  title, plane: xy(z),
  elements: [
    { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
    { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] },
  ],
});
const circ = (title: string, c: P, r: number, z: number) => ({ title, plane: xy(z), elements: [{ id: "o", type: "circle", center: c, radius: r }] });

async function at(page: Page, p: V3) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const q = await page.evaluate((x) => (window as unknown as { niulangTest: Hook }).niulangTest.project(x), p);
  return { x: box.x + q.x, y: box.y + q.y };
}
async function clickAt(page: Page, p: V3, shift = false) {
  const q = await at(page, p);
  await page.mouse.move(q.x, q.y);
  if (shift) await page.keyboard.down("Shift");
  await page.mouse.click(q.x, q.y);
  if (shift) await page.keyboard.up("Shift");
}
async function open(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), CAMERA);
}
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("feature-form");
/** Ctrl+Z with the focus out of any box (undo is the person's own last change). */
async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}
/** Edit a number in the feature's card: double-click its row, type, Enter. */
async function editNumber(page: Page, title: string | ReturnType<Page["locator"]>, key: string, value: string) {
  await (typeof title === "string" ? row(page, title) : title).dblclick();
  const box = page.getByTestId("feature-details").getByLabel(key, { exact: true });
  await box.fill(value);
  await box.press("Enter");
}
async function sketch(ben: Ses, item: string, id: string, title: string, support: Record<string, unknown>, ops: unknown[]) {
  await ben.call("niulang.sketch.edit", { sketch: id, item, title, support, ops });
}

test("sketch tools from the strip: Hole, Revolve, Groove, Sweep, Loft; edited in the card; undone", async ({ page }) => {
  test.setTimeout(360_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ff-sketch";
  await ben.call("niulang.feature.add", { item, itemTitle: "Feature tools: sketches", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
  await sketch(ben, item, "ff-points", "Points", { kind: "datum", plane: "XY", offset: 5 }, [{ op: "add", element: { id: "p1", type: "point", at: [-15, 0] } }, { op: "add", element: { id: "p2", type: "point", at: [15, 0] } }]);
  await sketch(ben, item, "ff-ring", "Ring", { kind: "datum", plane: "XZ" }, [{ op: "box", from: [24, -2], to: [27, 8] }]);
  await sketch(ben, item, "ff-channel", "Channel", { kind: "datum", plane: "XZ" }, [{ op: "box", from: [10, 3], to: [12, 8] }]);
  await sketch(ben, item, "ff-rod", "Rod", { kind: "datum", plane: "XY", offset: 3 }, [{ op: "add", element: { id: "o", type: "circle", center: [20, 10], radius: 2 } }]);
  await sketch(ben, item, "ff-path", "Path", { kind: "datum", plane: "XZ" }, [{ op: "add", element: { id: "l", type: "line", from: [20, 3], to: [20, 15] } }]);
  await sketch(ben, item, "ff-low", "Low", { kind: "datum", plane: "XY", offset: 4 }, [{ op: "box", from: [-25, -15], to: [-15, -5] }]);
  await sketch(ben, item, "ff-high", "High", { kind: "datum", plane: "XY", offset: 15 }, [{ op: "box", from: [-23, -13], to: [-17, -7] }]);
  await open(page, item);
  const pick = async (title: string) => {
    // Until that row is the one selected: sketch rows sit in the tree by where they're used, so right after an
    // undo the tree reloads and a row can move under the click (once in six runs the click landed on a feature).
    const home = page.locator('[data-testid="sketch-home"]', { hasText: title });
    await expect(async () => {
      // The tree is the 3D window's pane (batch 25 L9): 3D in front, not the sketcher's tab, before the click and after
      // it (the click opens the sketch in its tab over the 3D view).
      await page.getByRole("tab", { name: "3D", exact: true }).click();
      await home.click();
      await page.getByRole("tab", { name: "3D", exact: true }).click();
      await expect(home).toHaveAttribute("aria-selected", "true", { timeout: 1000 });
    }).toPass({ timeout: 15_000 });
    // It opens in the sketcher's tab, over the 3D view; it stays selected when the 3D view is in front again.
    await page.getByRole("tab", { name: "3D" }).click();
    await expect(strip(page)).toContainText("Sketch selected");
  };

  // Hole: H on the Points sketch: M3 clearance through, then counterbored in the card, then undone.
  await pick("Points");
  await strip(page).getByRole("button", { name: /^Hole/ }).click();
  await expect(form(page)).toHaveAttribute("data-kind", "hole");
  await expect(form(page)).toContainText("Points");
  await form(page).getByRole("button", { name: /^Hole/ }).click();
  await expect(row(page, "Hole 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Hole 1")).toContainText("M3 clearance");
  await row(page, "Hole 1").dblclick();
  await page.getByTestId("feature-details").getByRole("button", { name: "Counterbore" }).click();
  await expect(row(page, "Hole 1")).toContainText("M3 counterbore", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Hole 1")).toContainText("M3 clearance", { timeout: 60_000 });

  // Revolve: the Ring about the sketch's V axis (model z), half a turn, then a full one in the card; undone.
  await pick("Ring");
  await strip(page).getByRole("button", { name: /^Revolve/ }).click();
  const angle = form(page).getByLabel("Angle (°)");
  await expect(angle).toBeFocused();
  await angle.fill("180");
  await angle.press("Enter");
  await expect(row(page, "Revolve 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Revolve 1")).toContainText("180°");
  await editNumber(page, "Revolve 1", "angle", "360");
  await expect(row(page, "Revolve 1")).toContainText("360°", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Revolve 1")).toContainText("180°", { timeout: 60_000 });

  // Groove: Shift+V on the Channel (a revolve that cuts), a full turn.
  await pick("Channel");
  await strip(page).getByRole("button", { name: /^Groove/ }).click();
  await expect(form(page)).toHaveAttribute("data-kind", "groove");
  await form(page).getByLabel("Angle (°)").press("Enter");
  await expect(row(page, "Groove 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Sweep: the Rod along the Path (chosen in the form).
  await pick("Rod");
  await strip(page).getByRole("button", { name: /^Sweep/ }).click();
  await form(page).getByLabel("Path sketch").selectOption({ label: "Path" });
  await form(page).getByRole("button", { name: /^Sweep/ }).click();
  await expect(row(page, "Sweep 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await row(page, "Sweep 1").dblclick();
  await page.getByTestId("feature-details").getByRole("button", { name: "subtractive" }).click();
  await expect(row(page, "Sweep 1")).toContainText("cut", { timeout: 60_000 });

  // Loft: Low then High (a chip for each section after it, in order), ruled.
  await pick("Low");
  await strip(page).getByRole("button", { name: /^Loft/ }).click();
  await form(page).getByRole("button", { name: "High" }).click();
  await form(page).getByRole("button", { name: "Ruled" }).click();
  await form(page).getByRole("button", { name: /^Loft/ }).click();
  await expect(row(page, "Loft 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Loft 1")).toContainText("2 sections");
  ben.close();
});

test("a form's first field doesn't take the focus from the field being typed in, on a slow page", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ff-focus";
  await ben.call("niulang.feature.add", { item, itemTitle: "Feature tools: focus", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", sketch: circ("Bore", [-20, 0], 2, 5), type: "through-all" } });
  await open(page, item);
  await row(page, "Bore").click();
  await expect(strip(page)).toContainText("Feature selected");
  // Frames that take 400 ms, as on a busy computer: the form is there well before it takes the focus.
  await page.evaluate(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => window.setTimeout(() => raf(f), 400) as unknown as number; });
  await page.keyboard.press("p");
  const length = form(page).getByLabel("Length (mm)");
  await length.click();
  await page.waitForTimeout(1500);
  await expect(length).toBeFocused();
  await page.keyboard.press("Control+a");
  await page.keyboard.type("40");
  await expect(length).toHaveValue("40");
  await expect(form(page).getByLabel("Count")).toHaveValue("3");
  ben.close();
});

test("face tools from the strip: Shell, Split (its other side a body of its own), Draft; edited; undone", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ff-faces";
  await ben.call("niulang.feature.add", { item, itemTitle: "Feature tools: faces", feature: { feature: "pad", title: "Block", sketch: rect("Block", [-30, -20], [30, 20]), length: 10 } });
  await open(page, item);

  // Shell: the top picked, S, a 2 mm wall, Enter; 1.5 mm in the card; undone to 2; undone away.
  await clickAt(page, [0, 0, 10]);
  await expect(strip(page)).toContainText("Shell");
  await page.keyboard.press("s");
  const wall = form(page).getByLabel("Wall (mm)");
  await expect(wall).toBeFocused();
  await wall.press("Enter");
  await expect(row(page, "Shell 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Shell 1")).toContainText("2 mm wall");
  await editNumber(page, "Shell 1", "thickness", "1.5");
  await expect(row(page, "Shell 1")).toContainText("1.5 mm wall", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Shell 1")).toContainText("2 mm wall", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Shell 1")).toHaveCount(0, { timeout: 60_000 });

  // Split: the right face (x = 30) picked, K, 10 mm back along it: x < 20 kept, the other side its own body.
  await clickAt(page, [30, 0, 5]);
  await page.keyboard.press("k");
  const off = form(page).getByLabel("Offset (mm)");
  await off.fill("-10");
  await off.press("Enter");
  const split = byId(page, "e2e-ff-faces-split-1");
  await expect(split).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(".nl-bodyrow")).toHaveCount(2, { timeout: 60_000 });
  await expect(byId(page, "e2e-ff-faces-split-2")).toContainText("other side"); // the other body's first feature
  await editNumber(page, split, "offset", "-20");
  await expect(split).toContainText("-20 mm", { timeout: 60_000 });
  await undo(page);
  await expect(split).toContainText("-10 mm", { timeout: 60_000 });

  // Draft: the front (y = −20) picked, Shift+D, 3° along z, Enter; 5° in the card.
  await page.keyboard.press("Escape");
  await clickAt(page, [-10, -20, 5]);
  await page.keyboard.press("Shift+D");
  const ang = form(page).getByLabel("Angle (°)");
  await expect(ang).toBeFocused();
  await ang.press("Enter");
  await expect(row(page, "Draft 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Draft 1")).toContainText("3°");
  await editNumber(page, "Draft 1", "angle", "5");
  await expect(row(page, "Draft 1")).toContainText("5°", { timeout: 60_000 });
  ben.close();
});

test("patterns from the strip: a feature selected, P / Shift+P / Shift+M; edited; undone", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ff-pattern";
  await ben.call("niulang.feature.add", { item, itemTitle: "Feature tools: patterns", feature: { feature: "pad", title: "Plate", sketch: rect("Plate", [-30, -20], [30, 20]), length: 5 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", sketch: circ("Bore", [-20, 0], 2, 5), type: "through-all" } });
  await open(page, item);

  // Linear: Bore selected, P, 3 along X over 40 mm; 4 in the card; undone to 3; undone away.
  await row(page, "Bore").click();
  await expect(strip(page)).toContainText("Feature selected");
  await page.keyboard.press("p");
  await form(page).getByLabel("Length (mm)").fill("40");
  await form(page).getByLabel("Count").press("Enter");
  await expect(row(page, "Pattern 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Pattern 1")).toContainText("linear × 3");
  await editNumber(page, "Pattern 1", "occurrences", "4");
  await expect(row(page, "Pattern 1")).toContainText("linear × 4", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Pattern 1")).toContainText("linear × 3", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Pattern 1")).toHaveCount(0, { timeout: 60_000 });

  // Polar: Shift+P, 6 round z.
  await row(page, "Bore").click();
  await page.keyboard.press("Shift+P");
  await form(page).getByLabel("Count").press("Enter");
  // (Undo took Pattern 1 away for good, so the number is free again.)
  await expect(row(page, "polar × 6")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "polar × 6")).toHaveCount(0, { timeout: 60_000 });

  // Mirror: Shift+M across the YZ plane, from the strip's button this time.
  await row(page, "Bore").click();
  await strip(page).getByRole("button", { name: /^Mirror/ }).click();
  await form(page).getByRole("button", { name: /^Mirror/ }).click();
  await expect(row(page, "mirror")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  ben.close();
});

test("boolean from the strip: U with two bodies, subtract; intersect in the card; undone", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-ff-bool";
  await ben.call("niulang.feature.add", { item, itemTitle: "Feature tools: boolean", feature: { feature: "pad", title: "Block", sketch: rect("Block", [-10, -10], [10, 10]), length: 10 } });
  await ben.call("niulang.feature.add", { item, newBody: true, feature: { feature: "pad", title: "Pin", sketch: circ("Pin", [0, 0], 3, -5), length: 20 } });
  await open(page, item);
  await row(page, "Block").click();
  await expect(strip(page)).toContainText("Boolean");
  await page.keyboard.press("u");
  await expect(form(page)).toHaveAttribute("data-kind", "boolean");
  await form(page).getByRole("button", { name: /^Boolean/ }).click();
  await expect(row(page, "Boolean 1")).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(row(page, "Boolean 1")).toContainText("subtract 1 body");
  await row(page, "Boolean 1").dblclick();
  await page.getByTestId("feature-details").getByRole("button", { name: "Intersect" }).click();
  await expect(row(page, "Boolean 1")).toContainText("intersect 1 body", { timeout: 60_000 });
  await undo(page);
  await expect(row(page, "Boolean 1")).toContainText("subtract 1 body", { timeout: 60_000 });
  ben.close();
});
