/**
 * Batch 18 session view-keys (Niulang D0137–D0140, Zhinü D0384), on 20 mm cubes made through the commands:
 *  - item 5: corners without Measure: hover just outside a corner shows the dot, a click opens the corner card;
 *    Shift+click a corner on each of two parts, J → a coincident proposal, kept, the two corners meet.
 *  - item 6: Delete removes the selected measurement (view and Items › Measurements), Ctrl+Z brings it back, Delete
 *    typed in the chat doesn't.
 *  - item 7: F fits the view (Home still does).
 *  - item 12: the view cube: Top looks down z, the Front · Top edge from (0, −1, 1), a corner isometric from it, hover
 *    lights a bevel, the axes turn with the view, ▶ turns the cube the way a drag right does, it covers no card.
 *  - item 11: D, a stroke, U takes it back, Shift+U redoes, C clears, P / E switch tools; after Done, C is Chamfer.
 * Written in day mode (not run by the session): the coordinator runs it at the merge.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5332 npx playwright test -c niulang/playwright.config.ts --workers=1 view-keys.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
// The clicks on the 3D view were placed for a 3D window about 1000 px wide (its width at 1360 px before batch 34 d1
// opened the Files window at start); 1600 px gives it that room again, with Files open (batch 35 z1).
test.use({ viewport: { width: 1600, height: 820 } });

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
type V3 = [number, number, number];
type XY = { x: number; y: number };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };
type Cam = { position: V3; target: V3; up: V3; fov: number };
type CubeInfo = { at?: XY; hot?: string; rect: { x: number; y: number; size: number }; axes: Record<"X" | "Y" | "Z", XY> };
type Hook = { project(p: number[]): XY; setCamera(c: unknown): void; camera(): Cam; snapDot(tone?: string): V3 | undefined; cube(key?: string): CubeInfo; pose(inst: string): { translate: V3 } | undefined };
const T = <R,>(page: Page, f: (h: Hook, a: never) => R, a?: unknown) => page.evaluate(([src, arg]) => new Function("h", "a", `return (${src})(h, a)`)((window as unknown as { niulangTest: Hook }).niulangTest, arg) as R, [f.toString(), a] as const);

async function at(page: Page, p: V3): Promise<XY> {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await T(page, (h, q: V3) => h.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}
/** Just outside a corner, away from a point on the part (off its outline): within the snap radius. */
async function outside(page: Page, corner: V3, inner: V3, px = 9): Promise<XY> {
  const c = await at(page, corner), i = await at(page, inner);
  const d = Math.hypot(c.x - i.x, c.y - i.y);
  return { x: c.x + ((c.x - i.x) / d) * px, y: c.y + ((c.y - i.y) / d) * px };
}
async function cubeAt(page: Page, key: string): Promise<XY> {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const info = await T(page, (h, k: string) => h.cube(k), key);
  expect(info.at, `${key} faces the camera`).toBeTruthy();
  return { x: box.x + info.at!.x, y: box.y + info.at!.y };
}
const dirOf = (c: Cam): V3 => { const d = c.position.map((x, i) => x - c.target[i]!) as V3; const l = Math.hypot(...d); return d.map((x) => x / l) as V3; };
const near = (a: number[], b: number[], tol = 0.02) => a.forEach((x, i) => expect(Math.abs(x - b[i]!)).toBeLessThan(tol));
async function settle(page: Page) { await page.waitForTimeout(500); } // the camera eases for 320 ms

async function openCube(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await T(page, (h, c) => h.setCamera(c), CAMERA);
}
async function makeCube(item: string) {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item, itemTitle: `View-keys cube ${item}`, feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  return ben;
}

test("Niulang corners outside Measure: the dot on hover, a click opens the corner card (batch 18 item 5)", async ({ page }) => {
  test.setTimeout(180_000);
  await makeCube("e2e-vk-corner");
  await openCube(page, "e2e-vk-corner");
  const out = await outside(page, [-10, -10, 20], [0, 0, 20]);
  await page.mouse.move(out.x, out.y);
  await expect(page.getByTestId("hover-tip")).toContainText("Corner");
  const dot = await T(page, (h) => h.snapDot("hover"));
  near(dot!, [-10, -10, 20], 1e-3);
  await page.mouse.click(out.x, out.y);
  const card = page.getByTestId("corner-card");
  await expect(card).toBeVisible();
  await expect(card).toContainText("In the part: (-10.00, -10.00, 20.00) mm");
  await expect(card.getByTestId("corner-faces").getByRole("button")).toHaveCount(3);
  // A face click still picks the face (farther in than the snap radius).
  const mid = await at(page, [0, 0, 20]);
  await page.mouse.click(mid.x, mid.y);
  await expect(page.getByTestId("face-card")).toBeVisible();
  // Measure unchanged: a corner in Measure is the measure card's "the corner".
  await page.keyboard.press("m");
  await page.mouse.move(out.x, out.y);
  await expect(page.getByTestId("hover-tip")).toHaveText("Corner");
});

test("Niulang: Shift+click a corner on each of two parts, J → coincident, the corners meet (batch 18 item 5)", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  for (const id of ["e2e-vk-a", "e2e-vk-b"]) await ben.call("niulang.pad", { item: id, itemTitle: `Corner cube ${id.slice(-1)}`, sketch: square, length: 20 });
  await ben.call("niulang.assembly.create", { id: "e2e-vk-pair", title: "Corner pair", parts: [{ item: "e2e-vk-a" }, { item: "e2e-vk-b" }] });
  const asm = (await ben.call("niulang.assembly.get", { item: "e2e-vk-pair" })) as { item: { id: string }; instances: { id: string; transform: { translate: V3 } }[] };
  const [A, B] = ["e2e-vk-a", "e2e-vk-b"].map((id) => asm.instances.find((i) => i.id === id)!.transform.translate);
  const wa = (p: V3): V3 => [p[0] + A![0], p[1] + A![1], p[2] + A![2]], wb = (p: V3): V3 => [p[0] + B![0], p[1] + B![1], p[2] + B![2]];
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${asm.item.id}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click();
  await page.keyboard.press("f"); // fit both
  await page.waitForTimeout(300);
  // B's top-front-left corner and A's top-front-right corner.
  const cb = await outside(page, wb([-10, -10, 20]), wb([0, 0, 20]));
  const ca = await outside(page, wa([10, -10, 20]), wa([0, 0, 20]));
  await page.mouse.click(cb.x, cb.y);
  await expect(page.getByTestId("corner-card")).toBeVisible();
  await page.keyboard.down("Shift");
  await page.mouse.click(ca.x, ca.y);
  await page.keyboard.up("Shift");
  await expect(page.getByTestId("corner-card")).toContainText("2 corners selected");
  await page.keyboard.press("j");
  const prop = page.getByTestId("mate-proposal");
  await expect(prop).toBeVisible({ timeout: 60_000 });
  await expect(prop.locator(".chip.on")).toHaveText("coincident");
  await page.keyboard.press("Control+Enter");
  // Kept: B moved so its corner is on A's.
  await expect.poll(async () => {
    const v = (await ben.call("niulang.assembly.get", { item: "e2e-vk-pair" })) as { instances: { id: string; transform: { translate: V3 } }[] };
    const tb = v.instances.find((i) => i.id === "e2e-vk-b")!.transform.translate, ta = v.instances.find((i) => i.id === "e2e-vk-a")!.transform.translate;
    return Math.hypot(tb[0] - 10 - (ta[0] + 10), tb[1] - 10 - (ta[1] - 10), tb[2] + 20 - (ta[2] + 20));
  }, { timeout: 60_000 }).toBeLessThan(0.01);
});

test("Niulang: Delete removes the selected measurement, Ctrl+Z brings it back, Delete in the chat doesn't (batch 18 item 6)", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await makeCube("e2e-vk-delete");
  const body = ((await ben.call("niulang.item.get", { item: "e2e-vk-delete" })) as { bodies: { body: { id: string } }[] }).bodies[0]!.body.id;
  await ben.call("niulang.measure", { item: "e2e-vk-delete", a: { body }, show: true });
  await openCube(page, "e2e-vk-delete");
  const rows = page.getByTestId("measurement-row");
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
  await page.getByTestId("dim").first().click();
  await expect(page.getByTestId("measure-card")).toBeVisible();
  // Typing Delete in the chat's box leaves it.
  const box = page.locator(".chat-input textarea");
  if (await box.count()) {
    await box.click();
    await box.press("Delete");
    await expect(rows).toHaveCount(1);
    await page.getByTestId("viewer").click({ position: { x: 300, y: 20 } }); // focus back on the view (empty space)
    await page.getByTestId("dim").first().click();
  }
  await page.keyboard.press("Delete");
  await expect(rows).toHaveCount(0, { timeout: 30_000 });
  await expect(page.getByTestId("dims")).toHaveAttribute("data-count", "0");
  await page.keyboard.press("Control+z");
  await expect(rows).toHaveCount(1, { timeout: 30_000 });
});

test("Niulang: F fits the view, Home too (batch 18 item 7)", async ({ page }) => {
  test.setTimeout(120_000);
  await makeCube("e2e-vk-fit");
  await openCube(page, "e2e-vk-fit");
  const fitted = async () => T(page, (h) => h.camera());
  await T(page, (h) => h.setCamera({ position: [400, 400, 400], target: [0, 0, 8], up: [0, 0, 1], fov: 40 }));
  await page.getByTestId("viewer").click({ position: { x: 300, y: 20 } });
  await page.keyboard.press("f");
  const a = await fitted();
  expect(Math.hypot(...a.position)).toBeLessThan(200);
  await T(page, (h) => h.setCamera({ position: [400, 400, 400], target: [0, 0, 8], up: [0, 0, 1], fov: 40 }));
  await page.keyboard.press("Home");
  near((await fitted()).position, a.position, 1e-3);
});

test("Niulang view cube: faces, edges, corners; hover; the axes turn; ▶ like a drag right; no card covered (batch 18 item 12)", async ({ page }) => {
  test.setTimeout(180_000);
  await makeCube("e2e-vk-cube");
  await openCube(page, "e2e-vk-cube");
  await page.keyboard.press("f");
  await settle(page);
  await expect(page.getByTestId("view-cube")).toBeAttached();
  // Hover the Front · Top edge's bevel: it lights, and its name shows.
  const edge = await cubeAt(page, "0,-1,1");
  await page.mouse.move(edge.x, edge.y);
  await expect.poll(() => T(page, (h) => h.cube().hot)).toBe("0,-1,1");
  await expect(page.getByTestId("view-cube-name")).toHaveText("Front · Top edge");
  // Click it: looking from (0, −1, 1).
  await page.mouse.click(edge.x, edge.y);
  await settle(page);
  near(dirOf(await T(page, (h) => h.camera())), [0, -Math.SQRT1_2, Math.SQRT1_2]);
  // Top: looking straight down z.
  await page.mouse.click(...Object.values(await cubeAt(page, "0,0,1")) as [number, number]);
  await settle(page);
  expect(dirOf(await T(page, (h) => h.camera()))[2]).toBeGreaterThan(0.999);
  // Home (⌂), then a corner: isometric from the front-right-top corner.
  await page.getByRole("button", { name: "Home view" }).click();
  await settle(page);
  await page.mouse.click(...Object.values(await cubeAt(page, "1,-1,1")) as [number, number]);
  await settle(page);
  near(dirOf(await T(page, (h) => h.camera())), [1 / Math.sqrt(3), -1 / Math.sqrt(3), 1 / Math.sqrt(3)]);
  // The axes turn with the view: ▶ moves the X tip.
  const x0 = (await T(page, (h) => h.cube())).axes.X;
  const front0 = await T(page, (h) => h.cube("0,-1,0").at);
  await page.getByRole("button", { name: "Turn the view right 90°" }).click();
  await settle(page);
  const x1 = (await T(page, (h) => h.cube())).axes.X;
  expect(Math.hypot(x1.x - x0.x, x1.y - x0.y)).toBeGreaterThan(10);
  // ▶ turns the cube right: the Front face moved right on screen (or went round, out of sight).
  const front1 = await T(page, (h) => h.cube("0,-1,0").at);
  if (front0 && front1) expect(front1.x).toBeGreaterThan(front0.x);
  // A drag right on the cube turns it the same way (it is the view's own orbit).
  await page.getByRole("button", { name: "Home view" }).click();
  await settle(page);
  const r = (await T(page, (h) => h.cube())).rect, vb = (await page.getByTestId("viewer").boundingBox())!;
  const f0 = (await T(page, (h) => h.cube("0,-1,0").at))!;
  await page.mouse.move(vb.x + r.x + r.size / 2, vb.y + r.y + r.size / 2);
  await page.mouse.down();
  await page.mouse.move(vb.x + r.x + r.size / 2 + 40, vb.y + r.y + r.size / 2, { steps: 8 });
  await page.mouse.up();
  const f1 = (await T(page, (h) => h.cube("0,-1,0").at))!;
  expect(f1.x).toBeGreaterThan(f0.x);
  // A card (top right) and the cube (bottom left) don't overlap.
  const mid = await at(page, [0, 0, 20]);
  await page.mouse.click(mid.x, mid.y);
  const card = page.getByTestId("face-card");
  await expect(card).toBeVisible();
  const cb = (await card.boundingBox())!;
  const cube = { x: vb.x + r.x, y: vb.y + r.y, w: r.size, h: r.size };
  expect(cb.x > cube.x + cube.w || cb.y + cb.height < cube.y).toBe(true);
});

test("Niulang drawing keys: U undo, R / Shift+U redo, C clear, P / E; after Done C is Chamfer (batch 18 item 11, batch 23 item 5)", async ({ page }) => {
  test.setTimeout(180_000);
  const ben = await makeCube("e2e-vk-draw");
  await openCube(page, "e2e-vk-draw");
  type Ink = { spaces: { space: string; count: number }[] };
  // The strokes kept on this item's 3D view (the knowledge base's ink, as whiteboard-ink.spec.ts counts them).
  const strokes = async () => ((await ben.call("kb.ink.list", {})) as Ink).spaces.filter((x) => x.space.startsWith("view:e2e-vk-draw@")).reduce((n, x) => n + x.count, 0);
  const draw = async (y: number) => {
    const b = (await page.getByTestId("viewer").boundingBox())!;
    await page.mouse.move(b.x + 200, b.y + y);
    await page.mouse.down();
    await page.mouse.move(b.x + 320, b.y + y + 30, { steps: 8 });
    await page.mouse.up();
  };
  await page.keyboard.press("d");
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await expect(bar).toBeVisible();
  await expect(page.getByTestId("key-strip")).toContainText("Drawing");
  await expect(bar.getByRole("button", { name: /Pen/ })).toContainText("P");
  const before = await strokes();
  await draw(120);
  await expect.poll(strokes).toBeGreaterThan(before);
  const one = await strokes();
  await page.keyboard.press("u");
  await expect.poll(strokes).toBeLessThan(one);
  await page.keyboard.press("Shift+U");
  await expect.poll(strokes).toBe(one);
  // R redoes too while drawing (batch 23 item 5, D0442), not Rotate.
  await page.keyboard.press("u");
  await expect.poll(strokes).toBeLessThan(one);
  await page.keyboard.press("r");
  await expect.poll(strokes).toBe(one);
  await expect(bar.getByRole("button", { name: "Redo ink" })).toContainText("R");
  await page.keyboard.press("e");
  await expect(bar.getByRole("button", { name: /Eraser/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("p");
  await expect(bar.getByRole("button", { name: /^Pen/ })).toHaveAttribute("aria-pressed", "true");
  await page.keyboard.press("c");
  await expect.poll(strokes).toBeLessThan(one);
  await page.keyboard.press("u"); // Clear is undoable
  await expect.poll(strokes).toBe(one);
  await bar.getByRole("button", { name: /^Done/ }).click();
  await expect(bar).toHaveCount(0);
  // After Done, C is Niulang's Chamfer again.
  await page.keyboard.press("c");
  await expect(page.getByTestId("key-strip")).toContainText("Chamfer");
});

