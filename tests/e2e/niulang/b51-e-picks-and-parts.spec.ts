/**
 * Each window stays with its own part (batch 51 item 6, Qixi Q0105):
 *  - a picked face stays the same face when the part changes elsewhere, and Delete takes that one;
 *  - a parameter typed and not entered stays with its part;
 *  - Ctrl+Z takes back what was done in the part you look at, not your newest change anywhere;
 *  - picking an edge for a sketch, or for a fillet, goes on when another 3D window comes to the front, and takes only
 *    an edge of its own part.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6577 npx playwright test -c niulang/playwright.config.ts --workers=1 b51-e-picks-and-parts.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
type V3 = [number, number, number];
type T = { niulangTest: { project(p: number[]): { x: number; y: number }; setCamera(c: unknown): void } };
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const block = { title: "Block", plane: plane(0), elements: [
  { id: "b", type: "line", from: [0, 0], to: [30, 0] }, { id: "r", type: "line", from: [30, 0], to: [30, 20] },
  { id: "t", type: "line", from: [30, 20], to: [0, 20] }, { id: "l", type: "line", from: [0, 20], to: [0, 0] },
] };
const hole = (title: string, x: number, radius: number) => ({ feature: "pocket", title, type: "through-all", sketch: { title, plane: plane(10), elements: [{ id: "c", type: "circle", center: [x, 10], radius }] } });
const win = (page: Page, slot: number) => page.locator(`[data-testid="view-window"][data-slot="${slot}"]`);
const make = (c: Call, item: string, itemTitle: string) => c.call("niulang.feature.add", { item, itemTitle, feature: { feature: "pad", title: "Block", sketch: block, length: 10 } });
const tree = async (c: Call, item: string) => (await c.call("niulang.body.get", { item })) as { tree: { result?: { volume?: number } }; features: { feature: { title: string } }[] };
const volume = async (c: Call, item: string) => (await tree(c, item)).tree.result?.volume ?? 0;
const loaded = (page: Page, slot = 0) => expect(win(page, slot).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

async function open(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.goto(`/?item=${item}`);
  await expect(win(page, 0)).toHaveAttribute("data-cell", item, { timeout: 30_000 });
  await loaded(page);
}
/** Another cell in this 3D window, by the name on it. */
async function other(page: Page, slot: number, item: string, title: string) {
  await win(page, slot).getByTestId("cell-pill").click();
  // Into the field itself: keys pressed while the window still settles its focus can go astray on a slow machine (later.md).
  const find = win(page, slot).getByRole("combobox", { name: "Open a cell in this window" });
  await find.fill(title);
  await find.press("Enter");
  await expect(win(page, slot)).toHaveAttribute("data-cell", item);
  await loaded(page, slot);
}
/** A second 3D window on this part. */
async function second(page: Page, item: string, title: string) {
  await page.getByTestId("new-3d").click();
  const find = win(page, 1).getByRole("combobox", { name: "Open a cell in this window" });
  await find.fill(title);
  await find.press("Enter");
  await expect(win(page, 1)).toHaveAttribute("data-cell", item);
  await loaded(page, 1);
}
/** The pointer comes to an edge as a hand's does, in more than one step: one step may fall while the window draws itself anew. */
const onEdge = (page: Page, p: { x: number; y: number }) => expect(async () => {
  await page.mouse.move(p.x + 3, p.y + 2);
  await page.mouse.move(p.x, p.y);
  await expect(page.getByTestId("hover-tip")).toContainText("Edge", { timeout: 1000 });
}).toPass({ timeout: 30_000 });
async function front(page: Page, slot: number) {
  await win(page, slot).getByTestId("cell-row").click();
  await expect(win(page, slot)).toHaveAttribute("data-front", "true");
}
/** Where a point of the part is on the screen in the window in front, once the picture stands still. */
async function at(page: Page, slot: number, p: V3, camera: { position: V3; target: V3 }) {
  const look = async () => {
    await page.evaluate((c) => (window as unknown as T).niulangTest.setCamera({ ...c, up: [0, 0, 1], fov: 40 }), camera);
    const box = (await win(page, slot).getByTestId("viewer").boundingBox())!;
    const xy = await page.evaluate((q) => (window as unknown as T).niulangTest.project(q), p);
    return { x: box.x + xy.x, y: box.y + xy.y };
  };
  let e = await look();
  await expect.poll(async () => { const was = e; await page.waitForTimeout(300); e = await look(); return Math.hypot(e.x - was.x, e.y - was.y); }, { timeout: 15_000 }).toBeLessThan(0.5);
  return e;
}
const away = (page: Page) => page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());

const full = 30 * 20 * 10, round = (r: number) => Math.PI * r * r * 10;
/** A plate with three holes, open, the middle one's wall picked. Returns the left hole's id. */
async function pickMiddle(page: Page, c: Call, item: string): Promise<string> {
  await make(c, item, "Picks plate");
  const ids: string[] = [];
  for (const [t, x, r] of [["Left", 5, 1.5], ["Middle", 15, 3], ["Right", 25, 2]] as const) ids.push(((await c.call("niulang.feature.add", { item, feature: hole(t, x, r) })) as { changed: string[] }).changed[0]!);
  await open(page, item);
  // Seen from above.
  const wall = await at(page, 0, [15, 13, 6], { position: [15, -14, 42], target: [15, 10, 8] });
  await page.mouse.click(wall.x, wall.y);
  await expect(win(page, 0).getByTestId("face-card")).toContainText("Ø6");
  return ids[0]!;
}

/** Drawn: the picture's count stands still. */
async function settled(page: Page) {
  let n = "";
  await expect.poll(async () => { const was = n; n = (await win(page, 0).getByTestId("viewer").getAttribute("data-loaded"))!; return n === was; }, { intervals: [1500], timeout: 60_000 }).toBe(true);
}

test("a picked face stays the same face when the part changes elsewhere, and Delete takes that one", async ({ page }, info) => {
  test.setTimeout(240_000);
  const c = await session(), item = `e2e-b51-pick-${info.repeatEachIndex}`;
  const left = await pickMiddle(page, c, item);
  // Somebody takes the left hole out: every number after it is one less.
  await c.call("niulang.feature.suppress", { feature: left, suppressed: true });
  await expect(win(page, 0).getByRole("treeitem", { name: /Left.*suppressed/ })).toBeVisible({ timeout: 60_000 });
  await settled(page);
  await expect(win(page, 0).getByTestId("face-card")).toContainText("Ø6");
  await away(page);
  await page.keyboard.press("Delete");
  await expect.poll(() => volume(c, item), { timeout: 60_000 }).toBeCloseTo(full - round(2), 0);
  c.close();
});

test("Delete pressed while the changed part is being drawn asks for the picked face only", async ({ page }, info) => {
  test.setTimeout(240_000);
  const c = await session(), item = `e2e-b51-moment-${info.repeatEachIndex}`;
  const left = await pickMiddle(page, c, item);
  await away(page);
  // The moment is short: the view has the new shape, the page still the pick of the old one (on a busy computer Delete
  // looked the old number up in the new shape, and the right hole went). It is when the view, just given the new shape,
  // asks for its next frame. What the page would send is kept here and goes no further.
  await page.evaluate(() => {
    const w = window as unknown as { asked: string[]; press(): void }, frame = window.requestAnimationFrame, send = WebSocket.prototype.send;
    let busy = false;
    w.asked = [];
    w.press = () => { document.body.dispatchEvent(new KeyboardEvent("keydown", { key: "Delete", code: "Delete", bubbles: true, cancelable: true })); };
    WebSocket.prototype.send = function (data) {
      const m = typeof data === "string" && data.includes("niulang.direct") ? (JSON.parse(data) as { method: string; params: { faces?: string[]; pick?: number[] } }) : undefined;
      if (m?.method === "niulang.direct") w.asked.push(JSON.stringify(m.params.faces ?? m.params.pick));
      else send.call(this, data);
    };
    window.requestAnimationFrame = (f) => {
      if (!busy) { busy = true; w.press(); busy = false; }
      return frame.call(window, f);
    };
    w.press();
  });
  await c.call("niulang.feature.suppress", { feature: left, suppressed: true });
  await expect(win(page, 0).getByRole("treeitem", { name: /Left.*suppressed/ })).toBeVisible({ timeout: 60_000 });
  await settled(page);
  const asked = await page.evaluate(() => { const w = window as unknown as { asked: string[]; press(): void }; w.press(); return w.asked; });
  expect(asked.length, "a Delete before the change and one after").toBeGreaterThan(1);
  expect([...new Set(asked)], "the middle hole's wall, by its name").toEqual([expect.stringContaining("pocket-2-side")]);
  c.close();
});

test("a parameter typed and not entered stays with its part", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await session(), A = "e2e-b51-params-a", B = "e2e-b51-params-b";
  await make(c, A, "Typed plate");
  await make(c, B, "Other plate");
  for (const [item, h] of [[A, "20 mm"], [B, "7 mm"]] as const) await c.call("niulang.params.set", { item, set: { h } });
  const names = async (item: string) => ((await c.call("niulang.params.get", { item })) as { parameters: { name: string; using: string }[] }).parameters.map((p) => `${p.name} = ${p.using}`);
  await open(page, A);
  await away(page);
  await page.keyboard.press("=");
  const table = page.getByTestId("params-table");
  await table.getByLabel("h expression").fill("33 mm");
  await table.getByTestId("param-add").fill("wall = 3 mm");
  await other(page, 0, B, "other plate");
  // Another part closes Parameters. Opened again, it is this part's, with nothing typed.
  await away(page);
  await expect(async () => { if (!(await table.isVisible())) await page.keyboard.press("="); await expect(table).toBeVisible({ timeout: 2000 }); }).toPass({ timeout: 30_000 });
  await expect(table.getByTestId("param-value")).toHaveText("7 mm", { timeout: 30_000 });
  await expect(table.getByLabel("h expression")).toHaveValue("7 mm");
  await expect(table.getByTestId("param-add")).toHaveValue("");
  await table.getByLabel("h expression").press("Enter");
  await table.getByTestId("param-add").press("Enter");
  await expect(page.getByTestId("params-error")).toContainText("Type name = expression");
  expect(await names(B)).toEqual(["h = 7 mm"]);
  expect(await names(A)).toEqual(["h = 20 mm"]);
  c.close();
});

test("Ctrl+Z takes back what was done in the part you look at, not a newer change in another", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await session(), A = "e2e-b51-undo-a", B = "e2e-b51-undo-b";
  await make(c, A, "Looked at plate");
  await make(c, B, "Out of sight plate");
  await c.call("niulang.feature.add", { item: A, feature: hole("Hole in A", 8, 2) });
  await c.call("niulang.feature.add", { item: B, feature: hole("Hole in B", 8, 2) });
  await open(page, A);
  const holes = async (item: string) => (await tree(c, item)).features.length - 1;
  await away(page);
  await page.keyboard.press("Control+z");
  await expect.poll(() => holes(A), { timeout: 60_000 }).toBe(0);
  expect(await holes(B)).toBe(1);
  await page.keyboard.press("Control+y");
  await expect.poll(() => holes(A), { timeout: 60_000 }).toBe(1);
  expect(await holes(B)).toBe(1);
  c.close();
});

test("a sketch's picking of edges, and a fillet, go on when another 3D window comes to the front", async ({ page }) => {
  test.setTimeout(300_000);
  const c = await session(), A = "e2e-b51-front-a", B = "e2e-b51-front-b", sketch = `${A}-hole`;
  await make(c, A, "Picked plate");
  await make(c, B, "Beside plate");
  await c.call("niulang.sketch.edit", { sketch, item: A, title: "Corner hole", ops: [{ op: "add", infer: false, element: { id: "h", type: "circle", center: [5, 5], radius: 1.5 } }] });
  await open(page, A);
  await second(page, B, "beside plate");
  const camera = { position: [15, -45, 50] as V3, target: [15, 5, 5] as V3 }, says = page.locator(".nl-error");

  // A fillet started on A: over to B and back, and it still waits for an edge of A.
  await front(page, 0);
  await away(page);
  await page.keyboard.press("b");
  await expect(win(page, 0).getByTestId("tool-row")).toContainText("Click edges");
  await front(page, 1);
  await expect(page.getByTestId("tool-row")).toHaveCount(0);
  const other = await at(page, 1, [15, 0, 10], camera);
  await page.mouse.click(other.x, other.y);
  await expect(says).toContainText("Fillet is in Picked plate");
  await front(page, 0);
  await expect(win(page, 0).getByTestId("tool-row")).toContainText("Click edges");
  const edge = await at(page, 0, [15, 0, 10], camera);
  await onEdge(page, edge);
  await page.mouse.click(edge.x, edge.y);
  await expect(win(page, 0).getByTestId("tool-row")).not.toContainText("Click edges");
  await win(page, 0).getByTestId("tool-row").getByRole("button", { name: /^Fillet/ }).click();
  await expect.poll(async () => (await tree(c, A)).features.length, { timeout: 60_000 }).toBe(2);
  expect((await tree(c, B)).features.length).toBe(1);
  // The page selects the new fillet when it hears of it, later than the server's tree says so: its card would then lie over the edge below.
  const card = page.getByRole("complementary", { name: "Fillet 1 · feature card" });
  await expect(card).toBeVisible({ timeout: 30_000 });

  // The sketch of A picks edges; B comes to the front; then the edge is clicked in A's window.
  await win(page, 0).locator(".nl-sk-item", { hasText: "Corner hole" }).click();
  await expect(card).toHaveCount(0);
  const sk = page.getByTestId("sketcher"), pick = sk.getByTestId("sketch-pick-edges");
  await pick.click();
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await front(page, 1);
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  await front(page, 0);
  await expect(pick).toHaveAttribute("aria-pressed", "true");
  const back = await at(page, 0, [15, 20, 10], camera);
  await onEdge(page, back);
  await page.mouse.click(back.x, back.y);
  await expect(sk.locator("[data-external-row=x1]")).toContainText("x1 line", { timeout: 30_000 });
  c.close();
});
