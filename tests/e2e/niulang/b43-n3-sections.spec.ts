/**
 * Sections, details and broken-out sections by hand (batch 43 n3, Niulang 0245): a plate with a blind and a
 * through hole; C, a click on the hole in the top view and Enter → SECTION A-A, hatched; E and a drag → DETAIL B,
 * + makes it larger; B, a loop in the front view and Enter → a cut-away; a view's name and Delete remove one;
 * the PDF is written. The part is this spec's own; its drawing's views are put back in afterEach.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=6060 npx playwright test -c niulang/playwright.config.ts --workers=1 b43-n3-sections.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const DRAWING = "drawing-e2e-b43-n3";
type View = { id: string; scale: number; at: [number, number]; centre: [number, number]; title?: string };
type Answer = { views: View[]; sheet: [number, number] };
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
const plane = (z: number) => ({ origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] });
const plate = { title: "Plate 40 × 20", plane: plane(0), elements: [
  { id: "bottom", type: "line", from: [-20, -10], to: [20, -10] }, { id: "right", type: "line", from: [20, -10], to: [20, 10] },
  { id: "top", type: "line", from: [20, 10], to: [-20, 10] }, { id: "left", type: "line", from: [-20, 10], to: [-20, -10] },
] };
const round = (x: number, r: number) => ({ title: "Hole", plane: plane(10), elements: [{ id: "c", type: "circle", center: [x, 0], radius: r }] });

/** Run `f` on a session of its own. */
async function on<T>(f: (c: Call) => Promise<T>): Promise<T> {
  const c = await session();
  try { return await f(c); } finally { c.close(); }
}
const drawing = () => on((c) => c.call("niulang.drawing.get", { drawing: DRAWING }) as Promise<Answer>);
/** A place of a view (its own 2D, model mm) on the page. */
async function place(page: Page, view: string, at: [number, number]) {
  const a = await drawing();
  const v = a.views.find((x) => x.id === view)!;
  const sheet: [number, number] = [v.at[0] + (at[0] - v.centre[0]) * v.scale, a.sheet[1] - (v.at[1] + (at[1] - v.centre[1]) * v.scale)];
  return page.evaluate(([x, y]) => {
    const svg = document.querySelector<SVGSVGElement>("[data-testid=drawing-window] .nl-drawing-paper svg")!;
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM()!);
    return { x: p.x, y: p.y };
  }, sheet);
}
const shot = async (page: Page, name: string) => { if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/${name}.png` }); };

test.afterEach(async () => {
  await on(async (c) => {
    const a = (await (c.call("niulang.drawing.get", { drawing: DRAWING }) as Promise<Answer & { drawing: { views: { id: string; kind: string; breakouts?: { id: string }[] }[] } }>).catch(() => undefined));
    if (!a) return;
    for (const v of a.drawing.views) for (const b of v.breakouts ?? []) await c.call("niulang.drawing.view", { drawing: DRAWING, remove: b.id });
    for (const v of [...a.drawing.views].reverse()) if (v.kind === "section" || v.kind === "detail") await c.call("niulang.drawing.view", { drawing: DRAWING, remove: v.id });
  });
});

for (const theme of ["light", "dark"] as const) test(`Niulang drawing: a section, a detail and a cut-away by hand (${theme})`, async ({ page }) => {
  test.setTimeout(240_000);
  await on(async (c) => {
    const items = JSON.stringify(await c.call("niulang.drawing.list", { item: "e2e-b43-n3" }).catch(() => []));
    if (items.includes(DRAWING)) return; // the second theme uses the same part
    await c.call("niulang.feature.add", { item: "e2e-b43-n3", itemTitle: "Section plate", feature: { feature: "pad", title: "Plate", sketch: plate, length: 10 } });
    await c.call("niulang.feature.add", { item: "e2e-b43-n3", feature: { feature: "pocket", title: "Through hole", sketch: round(-8, 4), type: "through-all", length: 10 } });
    await c.call("niulang.feature.add", { item: "e2e-b43-n3", feature: { feature: "pocket", title: "Blind hole", sketch: round(10, 3), length: 6 } });
  });
  await page.addInitScript((t) => localStorage.setItem("niulang.theme", t), theme);
  await page.goto("/?item=e2e-b43-n3");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.getByTestId("viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+O");
  const win = page.getByTestId("drawing-window"), info = page.getByTestId("drawing-info"), strip = page.getByTestId("drawing-strip");
  await expect(win.locator('[data-view="iso"]').first()).toBeAttached({ timeout: 60_000 });
  const max = page.getByTestId("drawing-window").locator("xpath=ancestor::*[contains(@class,'dv-groupview')]").getByRole("button", { name: /maximi[sz]e/i }).first();
  if (await max.isVisible().catch(() => false)) await max.click();
  await win.focus();

  // Section: C, the through hole in the top view, H for a level cut (it passes both holes).
  await page.keyboard.press("c");
  await expect(strip).toContainText("Section");
  const hole = await place(page, "top", [-8, 4]);
  await page.mouse.click(hole.x, hole.y);
  await expect(info).toContainText("Enter cuts there");
  await win.focus();
  await page.keyboard.press("h");
  await expect(info).toContainText("Added Section A-A", { timeout: 30_000 });
  await expect(win.locator("text", { hasText: /^SECTION A-A/ })).toHaveCount(1);
  const area = (await drawing()).views.find((v) => v.id === "section-a");
  expect(area?.scale).toBe((await drawing()).views.find((v) => v.id === "top")!.scale);

  // Detail: E (D is Draw everywhere), press on the blind hole's middle in the top view and drag; then + makes it one standard scale larger.
  await page.keyboard.press("Escape");
  await page.keyboard.press("e");
  const from = await place(page, "top", [10, 0]), to = await place(page, "top", [15, 0]);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, from.y, { steps: 3 });
  await page.mouse.move(to.x, to.y, { steps: 3 });
  await page.mouse.up();
  await expect(info).toContainText("Added Detail B", { timeout: 60_000 });
  const was = (await drawing()).views.find((v) => v.id === "detail-b")!.scale;
  await win.focus();
  await page.keyboard.press("+");
  await expect.poll(async () => (await drawing()).views.find((v) => v.id === "detail-b")!.scale, { timeout: 30_000 }).toBeGreaterThan(was);

  // Cut away: B, a loop round the through hole in the front view; the drag's own click is not its depth; Enter.
  await page.keyboard.press("Escape");
  await page.keyboard.press("b");
  const loop = await Promise.all(([[-15, 2], [-1, 2], [-1, 8], [-15, 8], [-15, 2.5]] as [number, number][]).map((p) => place(page, "front", p)));
  await page.mouse.move(loop[0]!.x, loop[0]!.y);
  await page.mouse.down();
  for (const p of loop.slice(1)) await page.mouse.move(p.x, p.y, { steps: 5 });
  await page.mouse.up();
  await expect(info).toContainText("Enter cuts to the part's middle");
  await expect(win.locator("[data-broken]")).toHaveCount(0);
  await win.focus();
  await page.keyboard.press("Enter");
  await expect(info).toContainText("Cut away to the part's middle", { timeout: 60_000 });
  await expect(win.locator("[data-broken]").first()).toBeAttached();
  await page.keyboard.press("Escape");
  await shot(page, `sheet-${theme}`);

  // Selected by its name: the strip is that view's; P writes the PDF; Delete removes the detail.
  await win.locator('text[data-name="detail-b"]').last().click({ timeout: 10_000 });
  await expect(strip).toContainText("Larger");
  await shot(page, `selected-${theme}`);
  await page.keyboard.press("p");
  await expect(info).toContainText(/Wrote .*\.pdf \(PDF/, { timeout: 30_000 });
  await win.focus();
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await drawing()).views.some((v) => v.id === "detail-b"), { timeout: 30_000 }).toBe(false);
});
