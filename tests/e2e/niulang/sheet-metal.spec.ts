/**
 * Sheet metal by hand (batch 21 item G, Niulang D0188): a plate made as a base flange through the session (as the chat
 * would), then from the keys: a second base flange (Shift+N, its small form), an edge flange on the plate's picked side
 * (Shift+L, length 20, Enter), the flange undone and added again, and the flat pattern (Shift+X) shown with its size.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5327 npx playwright test -c niulang/playwright.config.ts --workers=1 sheet-metal.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Ses = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Ses>;
type V3 = [number, number, number];
type P = [number, number];
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
type Hook = { project(p: number[]): { x: number; y: number } | undefined; setCamera(c: unknown): void; pick(x: number, y: number): { at: V3 } | undefined };
const xy = { origin: [0, 0, 0] as V3, normal: [0, 0, 1] as V3, xDir: [1, 0, 0] as V3 };
const lines = ([x0, y0]: P, [x1, y1]: P) => [
  { id: "a", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "b", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "c", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "d", type: "line", from: [x0, y1], to: [x0, y0] },
];

/**
 * The 3D view shows `n` bodies (batch 37 fixN). A feature's row says "ok" before the view has its body: the tree comes
 * with the command's answer and the cell is read again after it (state.tsx `treeChanged` → `reload`), and a second
 * body brings the "Bodies shown" bar above the view, which moves the canvas 33 px down. A point projected before the
 * bar came was clicked that much above where it aimed (the plate's top, "Plate end face", or past the plate).
 */
async function bodiesShown(page: Page, n: number) {
  await expect.poll(() => page.getByTestId("viewer").evaluate((el) => Object.keys(JSON.parse((el as HTMLElement).dataset["colours"] || "{}")).length), { timeout: 60_000 }).toBe(n);
}

/**
 * The camera set, then a click on `p` once the view would hit it (batch 37 fixN): `p` projected and picked with the
 * view's own raycast (the hook's `pick`, what a click uses) at the viewer's box now, again until the hit is on `p`
 * (the model shown, the view at its size, the camera drawn). Then the click, at the point checked. No sleeping for the
 * view to settle.
 */
async function clickWhenAimed(page: Page, p: V3, cam: unknown) {
  let at: { x: number; y: number } | undefined;
  await expect.poll(async () => {
    const r = await page.getByTestId("viewer").evaluate(async (el, [p, cam]) => {
      const t = (window as unknown as { niulangTest: Hook }).niulangTest;
      t.setCamera(cam);
      // The camera's matrices are brought up to date when the view draws (its next frame): project and pick after it.
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const q = t.project(p);
      if (!q) return undefined;
      const box = el.getBoundingClientRect();
      const x = box.left + q.x, y = box.top + q.y;
      const hit = t.pick(x, y);
      return { x, y, off: hit ? Math.hypot(hit.at[0] - p[0], hit.at[1] - p[1], hit.at[2] - p[2]) : Infinity };
    }, [p, cam] as const);
    at = r && r.off < 0.3 ? r : undefined;
    return !!at;
  }, { timeout: 60_000 }).toBe(true);
  await page.mouse.move(at!.x, at!.y);
  await page.mouse.click(at!.x, at!.y);
}
const strip = (page: Page) => page.getByTestId("key-strip");
const form = (page: Page) => page.getByTestId("sheet-form");
async function undo(page: Page) {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Control+z");
}

test("sheet metal from the keys: base flange, edge flange on a picked side (undone, again), flat pattern", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  // No night for the companion (as sketch-free.spec.ts): after 23:00 her bedtime bubble covers the form's chips.
  await ben.call("prefs.set", { prefs: { companion: { nightFrom: 0, nightTo: 0 } } });
  // A fresh item for each --repeat-each round (batch 37 fixN), so the test can be run again on one server.
  const n = test.info().repeatEachIndex;
  const item = `e2e-sheet-l${n ? `-${n}` : ""}`;
  // A 50 × 30 × 2 plate (a base flange, R 2, K 0.4), and a second sketch for Shift+N to use, beside it.
  await ben.call("niulang.feature.add", { item, itemTitle: "Sheet: L bracket", feature: { feature: "base-flange", title: "Plate", sketch: { title: "Plate", plane: xy, elements: lines([0, 0], [50, 30]) }, thickness: 2, radius: 2, kFactor: 0.4 } });
  await ben.call("niulang.sketch.edit", { sketch: `${item}-tab`, item, title: "Tab", support: { kind: "datum", plane: "XY", offset: 0 }, ops: lines([0, 60], [20, 80]).map((element) => ({ op: "add", element })) });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  const cam = { position: [110, -25, 18], target: [40, 20, 1], up: [0, 0, 1], fov: 40 };
  await page.evaluate((c) => (window as unknown as { niulangTest: Hook }).niulangTest.setCamera(c), cam);

  // Off the idle strip (look-and-check only, Niulang D0189); Shift+? still finds it.
  await expect(strip(page)).not.toContainText("Flat pattern");

  // Base flange (Shift+N): the Tab sketch, 2 mm thick, Enter: a new body.
  await page.keyboard.press("Shift+N");
  await expect(form(page)).toHaveAttribute("data-kind", "baseFlange");
  await form(page).getByLabel("Sketch", { exact: true }).selectOption({ label: "Tab" });
  await form(page).getByLabel("Thickness (mm)").fill("2");
  await form(page).getByLabel("Thickness (mm)").press("Enter");
  // Its id: the item's second base flange (a new body, so its type name is that body's "Base flange 1").
  await expect(page.locator(`.nl-feat[data-feature="${item}-base-flange-2"]`)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });

  // Edge flange (Shift+L) on the plate's x = 50 side, 20 mm to the outside corner, once the view has the new body.
  await bodiesShown(page, 2);
  await clickWhenAimed(page, [50, 15, 1], cam);
  await expect(strip(page)).toContainText("1 face picked");
  await expect(strip(page)).toContainText("Edge flange");
  await page.keyboard.press("Shift+L");
  await expect(form(page)).toHaveAttribute("data-kind", "edgeFlange");
  await expect(form(page)).toContainText("Plate side b");
  await form(page).getByLabel("Length (mm)", { exact: true }).fill("20");
  await form(page).getByLabel("Length (mm)", { exact: true }).press("Enter");
  await expect(page.locator(`.nl-feat[data-feature="${item}-edge-flange-1"]`)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(`.nl-feat[data-feature="${item}-edge-flange-1"]`)).toHaveAttribute("title", /20 mm \(outer corner\) up 90°/);
  await undo(page);
  await expect(page.locator(`.nl-feat[data-feature="${item}-edge-flange-1"]`)).toHaveCount(0, { timeout: 60_000 });
  // Again, from the strip's button, as a 60° flange down (the click waits until the view would hit the plate's side there).
  await clickWhenAimed(page, [50, 15, 1], cam);
  await strip(page).getByRole("button", { name: /^Edge flange/ }).click();
  await form(page).getByLabel("Length (mm)", { exact: true }).fill("20");
  await form(page).getByLabel("Angle (°)").fill("60");
  await form(page).getByRole("button", { name: "Down" }).click();
  await form(page).getByRole("button", { name: /^Edge flange/ }).click();
  await expect(page.locator(`.nl-feat[data-feature^="${item}-edge-flange-"]`)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(`.nl-feat[data-feature^="${item}-edge-flange-"]`)).toHaveAttribute("title", /down 60°/);

  // Flat pattern (Shift+X): shown under the view with its size; the DXF written; Esc hides it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Shift+X");
  const flat = page.getByTestId("sheet-flat");
  await expect(flat).toBeVisible({ timeout: 60_000 });
  await expect(flat).toContainText(/Flat pattern( of .+)? \d+(\.\d+)? × 30 mm, 1 bend/);
  await expect(flat.getByRole("link", { name: "DXF" })).toHaveAttribute("href", new RegExp(`exports/${item}-flat\\.dxf$`));
  await expect(page.getByTestId("sheet-flat-svg").locator("svg")).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(flat).toHaveCount(0);
  ben.close();
});

// Batch 22 item L (Niulang D0207, D0210): a hem (Shift+G, Open) and a jog (Shift+J, 8 mm) from the keys on a plate
// with a hole pocketed after it; the flat pattern shows the three bends and says the hole's cut-out is in it.
test("sheet metal step 2 from the keys: hem, jog, and the flat pattern with a cut-out", async ({ page }) => {
  test.setTimeout(300_000);
  const ben = await session({ kind: "human", id: "Ben" });
  // No night for the companion (as sketch-free.spec.ts): after 23:00 her bedtime bubble covers the form's chips.
  await ben.call("prefs.set", { prefs: { companion: { nightFrom: 0, nightTo: 0 } } });
  const item = "e2e-sheet-hem";
  await ben.call("niulang.feature.add", { item, itemTitle: "Sheet: hem and jog", feature: { feature: "base-flange", title: "Plate", sketch: { title: "Plate", plane: xy, elements: lines([0, 0], [50, 30]) }, thickness: 2, radius: 2, kFactor: 0.4 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Hole", sketch: { title: "Hole", plane: { ...xy, origin: [0, 0, 2] }, elements: [{ id: "o", type: "circle", center: [20, 15], radius: 3 }] }, type: "through-all" } });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  const camera = (position: V3, target: V3) => ({ position, target, up: [0, 0, 1], fov: 40 });

  // Hem (Shift+G) on the plate's y = 0 side: Open, width 10 (with its bend), Enter.
  await clickWhenAimed(page, [25, 0, 1], camera([25, -90, 30], [25, 15, 1]));
  await expect(strip(page)).toContainText("Hem");
  await page.keyboard.press("Shift+G");
  await expect(form(page)).toHaveAttribute("data-kind", "hem");
  await expect(form(page)).toContainText("Plate side a");
  await form(page).getByRole("button", { name: "Open", exact: true }).click();
  await form(page).getByLabel("Width with its bend (mm)").press("Enter");
  await expect(page.locator(`.nl-feat[data-feature="${item}-hem-1"]`)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(`.nl-feat[data-feature="${item}-hem-1"]`)).toHaveAttribute("title", /open hem 10 mm \(with its bend\), 1 mm open/);

  // Jog (Shift+J) on the plate's x = 0 side: 8 mm up, then 10 mm.
  await clickWhenAimed(page, [0, 15, 1], camera([-90, 15, 30], [25, 15, 1]));
  await page.keyboard.press("Shift+J");
  await expect(form(page)).toHaveAttribute("data-kind", "jog");
  await form(page).getByLabel("Offset, face to face (mm)").fill("8");
  await form(page).getByLabel("Offset, face to face (mm)").press("Enter");
  await expect(page.locator(`.nl-feat[data-feature="${item}-jog-1"]`)).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  await expect(page.locator(`.nl-feat[data-feature="${item}-jog-1"]`)).toHaveAttribute("title", /8 mm up at 90°, then 10 mm/);

  // The flat pattern: three bends, the hole's cut-out in it.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("Shift+X");
  const flat = page.getByTestId("sheet-flat");
  await expect(flat).toBeVisible({ timeout: 60_000 });
  await expect(flat).toContainText(/3 bends/);
  await expect(flat).toContainText("Cut-outs in it: Hole");
  ben.close();
});
