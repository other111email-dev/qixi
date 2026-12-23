/**
 * Tolerances set once on the part, by hand (batch 43 n4, Niulang 0246): a hole's wall clicked, O, Fit, H7, Enter → the 3D
 * view says "Ø8 H7" while it is selected, and the part's drawing shows it with nothing typed there; with nothing
 * selected, O is the general tolerance; an agent's shows as proposed and Drop puts it back. The part is this
 * spec's own; its tolerances come off in afterEach.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6062 npx playwright test -c niulang/playwright.config.ts --workers=1 b43-n4-tolerances.spec.ts
 * Screenshots: NIULANG_SHOTS=<dir> (the report's n4-shots/).
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const item = "e2e-b43-n4", DRAWING = "drawing-e2e-b43-n4";
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
type Dims = { dims: { text: string; limits?: string }[]; svg: string };
const session = (actor: object) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
async function on<T>(f: (c: Call) => Promise<T>, actor: object = { kind: "human", id: "Ben" }): Promise<T> {
  const c = await session(actor);
  try { return await f(c); } finally { c.close(); }
}
const drawing = () => on((c) => c.call("niulang.drawing.get", { drawing: DRAWING }) as Promise<Dims>);
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const plate = { title: "Plate 60 × 40", plane: plane(0), elements: [
  { id: "bottom", type: "line", from: [-30, -20], to: [30, -20] }, { id: "right", type: "line", from: [30, -20], to: [30, 20] },
  { id: "top", type: "line", from: [30, 20], to: [-30, 20] }, { id: "left", type: "line", from: [-30, 20], to: [-30, -20] },
] };
const CAMERA = { position: [45, -75, 95], target: [0, 0, 5], up: [0, 0, 1], fov: 40 };
const shot = async (page: Page, name: string) => { if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/${name}.png` }); };
async function click3d(page: Page, p: [number, number, number]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  await page.mouse.click(box.x + xy.x, box.y + xy.y);
}
let hole = "";

test.afterEach(async () => {
  await on(async (c) => {
    const b = (await c.call("niulang.body.get", { item }).catch(() => undefined)) as { pending: string[] } | undefined;
    for (const f of b?.pending ?? []) await c.call("niulang.feature.decide", { feature: f, keep: false });
    await c.call("niulang.tolerance.set", { feature: hole, tolerance: null }).catch(() => undefined);
    await c.call("niulang.params.set", { item, generalTolerance: null }).catch(() => undefined);
  });
});

for (const theme of ["light", "dark"] as const) test(`Niulang: a hole's H7 set in 3D shows on the drawing (${theme})`, async ({ page }) => {
  test.setTimeout(240_000);
  await on(async (c) => {
    if (JSON.stringify(await c.call("niulang.drawing.list", { item }).catch(() => [])).includes(DRAWING)) return; // the second theme uses the same part
    const p = (await c.call("niulang.feature.add", { item, itemTitle: "Tolerance plate", feature: { feature: "pad", title: "Plate", sketch: plate, length: 10 } })) as { changed: string[] };
    const r = (await c.call("niulang.feature.add", { item, feature: { feature: "hole", title: "Bearing hole", size: "M8", diameter: 8, sketch: { title: "Hole centre", plane: plane(10), elements: [{ id: "p", type: "point", at: [0, 0] }] } } })) as { changed: string[]; features: { refs: string[] }[] };
    hole = r.changed[0]!;
    await c.call("niulang.drawing.create", { item, id: DRAWING });
    const wall = r.features.flatMap((f) => f.refs).find((x) => x.endsWith("-wall"))!;
    await c.call("niulang.drawing.dimension", { drawing: DRAWING, view: "top", a: { ref: wall } });
    await c.call("niulang.drawing.dimension", { drawing: DRAWING, view: "front", a: { ref: `ref-${p.changed[0]}-side-left` }, b: { ref: `ref-${p.changed[0]}-side-right` } });
  });
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);

  // Nothing selected: the part's general tolerance.
  const row = page.getByTestId("tolerance-form");
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("o");
  await expect(row).toContainText("Unless noted");
  await row.getByRole("button", { name: "m medium" }).click();
  await shot(page, `general-${theme}`);
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);

  // The hole's far wall, seen from the front: O, Fit, H7, Enter.
  await click3d(page, [0, 4, 8]);
  await expect(page.getByTestId("face-card")).toContainText("Ø8");
  await expect(page.getByTestId("tolerance-label")).toHaveCount(0);
  await expect(page.getByTestId("key-strip")).toContainText("Tolerance");
  await page.keyboard.press("o");
  await expect(row).toContainText("Bearing hole Ø8");
  await row.getByRole("button", { name: "Fit", exact: true }).click();
  const fit = row.getByRole("textbox", { name: /Fit/ });
  await expect(fit).toBeFocused();
  await page.keyboard.type("g6");
  await expect(page.getByTestId("tolerance-limits")).toContainText("shaft's class");
  await fit.fill("H7");
  await expect(page.getByTestId("tolerance-limits")).toHaveText("8.000 to 8.015 mm");
  await expect(page.getByTestId("tolerance-label")).toHaveText("Ø8 H7");
  await shot(page, `row-${theme}`);
  await page.keyboard.press("Enter");
  await expect(row).toHaveCount(0);
  // Only while it is selected.
  await expect(page.getByTestId("tolerance-label")).toHaveText("Ø8 H7");
  await shot(page, `selected-${theme}`);
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await expect(page.getByTestId("tolerance-label")).toHaveCount(0);
  expect((await drawing()).dims).toMatchObject([{ text: "Ø8 H7", limits: "8.000 to 8.015 mm" }, { text: "60" }]);

  // The drawing: there, with nothing typed.
  await page.keyboard.press("Shift+O");
  const win = page.getByTestId("drawing-window");
  await expect(win.locator("text", { hasText: "Ø8 H7" })).toHaveCount(1, { timeout: 60_000 });
  await expect(win.locator("text", { hasText: "8.000 to 8.015 mm" })).toHaveCount(1);
  await expect(win.locator("text", { hasText: "Unless noted: ISO 2768-m" })).toHaveCount(1);
  await shot(page, `drawing-${theme}`);

  // An agent's is a proposal: marked on the part, not on the drawing; Drop puts H7 back.
  await on((c) => c.call("niulang.tolerance.set", { feature: hole, tolerance: "G7", reason: "Ben: \"a running fit\"" }), { kind: "agent", id: "claude-opus-5-6", model: "claude-opus-5-6", provider: "anthropic" });
  expect((await drawing()).dims[0]!.text).toBe("Ø8 H7");
  await page.goto(`/?item=${item}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);
  await click3d(page, [0, 4, 8]);
  await expect(page.getByTestId("tolerance-label")).toContainText("Ø8 G7");
  await expect(page.getByTestId("tolerance-label")).toContainText("AI");
  await page.keyboard.press("o");
  await expect(row).toContainText("a running fit");
  // The row makes the view shorter: the label moves with the hole (its leader's foot on the wall's top end).
  await expect.poll(async () => {
    const box = (await page.getByTestId("viewer").boundingBox())!, l = (await page.getByTestId("tolerance-label").locator(".nl-tol").boundingBox())!;
    const y = await page.evaluate(() => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project([0, 0, 10]).y);
    return Math.abs(l.y + l.height + 18 - box.y - y);
  }).toBeLessThan(3);
  await shot(page, `proposed-${theme}`);
  await row.getByRole("button", { name: "Drop" }).click();
  await expect(page.getByTestId("tolerance-label")).toHaveText("Ø8 H7", { timeout: 30_000 });
  // Esc leaves the row and changes nothing.
  await page.keyboard.press("o");
  await expect(row).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(row).toHaveCount(0);
  expect((await drawing()).dims[0]!.text).toBe("Ø8 H7");
});
