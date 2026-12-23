/**
 * Batch 14 items 8 and 9 (Niulang D0055, D0056): an under-constrained sketch always draws.
 * The demo cube's rectangle ("16 free", made by an agent) opened blank, grid too: the window was 0 × 0 at the
 * first fit, so the zoom was 0. Here rectangles at 16, 4 and 0 free, made through the command API, each open from
 * Items and draw: a usable zoom, the grid, four lines of real length on screen, coloured by freedom; on its plane
 * in 3D; and the window refits when it's resized (until the person zooms). Then the demo-cube steps replayed:
 * the agent's rectangle left free (as it was), then completed to 0 free by the tool.
 * Run (the coordinator, at night): cd tests/e2e && NIULANG_E2E_PORT=5270 npx playwright test -c niulang/playwright.config.ts --workers=1 sketch-free.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pageSettled } from "./settled.ts";
import { openFilesWindow } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Client = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const ben = () => connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as Promise<Client>;

const LINES = [
  { op: "add", infer: false, element: { id: "bottom", type: "line", from: [0, 0], to: [20, 0] } },
  { op: "add", infer: false, element: { id: "right", type: "line", from: [20, 0], to: [20, 20] } },
  { op: "add", infer: false, element: { id: "top", type: "line", from: [20, 20], to: [0, 20] } },
  { op: "add", infer: false, element: { id: "left", type: "line", from: [0, 20], to: [0, 0] } },
];
const SHAPE = [
  ...["bottom.end right.start", "right.end top.start", "top.end left.start", "left.end bottom.start"].map((p) => ({ op: "constrain", constraint: { type: "coincident", refs: p.split(" ") } })),
  { op: "constrain", constraint: { type: "horizontal", refs: ["bottom"] } },
  { op: "constrain", constraint: { type: "horizontal", refs: ["top"] } },
  { op: "constrain", constraint: { type: "vertical", refs: ["left"] } },
  { op: "constrain", constraint: { type: "vertical", refs: ["right"] } },
];
const DIMS = [
  { op: "constrain", constraint: { type: "distance", refs: ["bottom"], value: 20 } },
  { op: "constrain", constraint: { type: "distance", refs: ["right"], value: 20 } },
  { op: "constrain", constraint: { type: "coincident", refs: ["bottom.start", "origin"] } },
];

/** The sketcher draws: a usable zoom, grid lines, and each element as a line of real length on screen. */
async function draws(page: Page, freedom: "free" | "full") {
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible();
  const svg = sk.locator("svg");
  await expect.poll(() => svg.evaluate((el) => Number(el.dataset.scale))).toBeGreaterThan(0.5);
  await expect.poll(() => svg.locator(".nl-sk-grid line").count()).toBeGreaterThan(4);
  const els = svg.locator("line.nl-sk-el");
  await expect(els).toHaveCount(4);
  for (const l of await els.all()) {
    const len = await l.evaluate((e) => Math.hypot(Number(e.getAttribute("x2")) - Number(e.getAttribute("x1")), Number(e.getAttribute("y2")) - Number(e.getAttribute("y1"))));
    expect(len).toBeGreaterThan(20); // 20 mm at a usable zoom: not collapsed to a point
    await expect(l).toHaveClass(new RegExp(`\\b${freedom}\\b`));
  }
}

test.describe("Niulang: under-constrained sketches draw (batch 14 item 8)", () => {
  for (const free of [16, 4, 0] as const) {
    test(`a rectangle with ${free} free opens from Items, draws in 2D and on its plane in 3D, and pads`, async ({ page }, info) => {
      test.setTimeout(120_000);
      // Its own cell per repeat (batch 41 fx6: `--repeat-each` on one server found "element id bottom is used already").
      const item = `e2e-free-${free}${info.repeatEachIndex ? `-r${info.repeatEachIndex}` : ""}`, id = `${item}-sk`;
      const c = await ben();
      // No night for the companion (equal hours): after 23:00 her bedtime bubble covered the Pad button (batch 19).
      await c.call("prefs.set" as never, { prefs: { companion: { nightFrom: 0, nightTo: 0 } } } as never);
      const ops = free === 16 ? LINES : free === 4 ? [...LINES, ...SHAPE] : [...LINES, ...SHAPE, ...DIMS];
      const e = (await c.call("niulang.sketch.edit", { sketch: id, item, title: `Rectangle ${free} free`, support: { kind: "datum", plane: "XY" }, ops })) as { report: { dof: number } };
      expect(e.report.dof).toBe(free);
      await page.goto(`/?item=${item}`);
      // The sketch rows come with sketch.list, which waits for the 3D view to be drawn (batch 41 v1; fx6).
      await pageSettled(page);
      const row = page.locator(".nl-sk-item", { hasText: `Rectangle ${free} free` });
      await expect(row).toContainText(free ? `${free} free` : "fully constrained");
      await row.click();
      await draws(page, free ? "free" : "full");
      await expect(page.getByTestId("sketch-badge")).toHaveText(free ? `${free} free` : "Fully constrained");
      if (free) await expect(page.getByTestId("sketch-free")).toBeVisible();
      // On its plane in the 3D view while it's open.
      await expect.poll(() => page.evaluate((x) => (window as unknown as { niulangTest: { sketchLines(id: string): number } }).niulangTest.sketchLines(x), id)).toBe(4);
      // It pads, free or not.
      await page.getByTestId("sketcher").getByLabel("Pad length (mm)").fill("5");
      await page.getByTestId("sketcher").getByRole("button", { name: "Pad", exact: true }).click();
      await expect(page.getByTestId("sketch-pad")).toContainText("volume 2000");
      c.close();
    });
  }

  test("the window refits when resized (maximised) until the person zooms", async ({ page }) => {
    const c = await ben();
    await c.call("niulang.sketch.edit", { sketch: "e2e-free-fit-sk", item: "e2e-free-fit", title: "Fit me", ops: LINES });
    await page.goto("/?item=e2e-free-fit");
    // The Files window open, as at the start before batch 25 L9: the sketch's window then grows when maximised.
    await openFilesWindow(page);
    await page.locator(".nl-sk-item", { hasText: "Fit me" }).click();
    const sk = page.getByTestId("sketcher"), svg = sk.locator("svg");
    await draws(page, "free");
    const before = Number(await svg.evaluate((el) => el.dataset.scale));
    await page.locator(".dv-groupview", { has: sk }).getByRole("button", { name: "Maximise" }).click();
    await expect.poll(() => svg.evaluate((el) => Number(el.dataset.scale))).toBeGreaterThan(before);
    // The person zooms: no more refits.
    const box = (await svg.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.wheel(0, 300);
    await page.waitForTimeout(200);
    const zoomed = Number(await svg.evaluate((el) => el.dataset.scale));
    await page.locator(".dv-groupview", { has: sk }).getByRole("button", { name: /Restore|Maximise/ }).click();
    await page.waitForTimeout(400);
    expect(Number(await svg.evaluate((el) => el.dataset.scale))).toBe(zoomed);
    // F fits again.
    await svg.click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("f");
    await expect.poll(() => svg.evaluate((el) => Number(el.dataset.scale))).not.toBe(zoomed);
    c.close();
  });

  test("the demo-cube steps replayed: the agent's free rectangle draws, and the tool completes it to 0 free", async ({ page }) => {
    test.setTimeout(120_000);
    const agent = (await connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "agent", id: "e2e-chat", model: "claude-opus-5-5", provider: "anthropic", onBehalfOf: "Ben" }, WebSocket as never)) as unknown as Client;
    // As it was (before item 9): the rectangle with no constraints, then the pad.
    await agent.call("niulang.sketch.edit", { sketch: "e2e-demo-cube-sk", item: "e2e-demo-cube", itemTitle: "Demo cube", title: "Rectangle 20 × 20", ops: LINES });
    await page.goto("/?item=e2e-demo-cube");
    await page.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" }).click();
    await draws(page, "free");
    await expect(page.getByTestId("sketch-badge")).toHaveText("16 free");
    // Now with item 9: the agent constrains it the plain way (what niulang_sketch_edit sends). The open sketcher and
    // Items follow without a reload (niulang-live's kbChanged → rev, Niulang D0052), and it still draws.
    await agent.call("niulang.sketch.edit", { sketch: "e2e-demo-cube-sk", ops: [...SHAPE, ...DIMS] });
    await expect(page.getByTestId("sketch-badge")).toHaveText("Fully constrained", { timeout: 5_000 });
    await draws(page, "full");
    // The feature pane is in the 3D window, behind the sketcher's tab (batch 25 L9): 3D to the front to read it.
    await page.getByRole("tab", { name: "3D", exact: true }).click();
    await expect(page.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" })).toContainText("fully constrained");
    await page.reload();
    await page.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" }).click();
    await draws(page, "full");
    agent.close();
  });
});

test("a spline sketch (Niulang D0153) opens in the sketcher and draws, curve and control polygon, and on its plane in 3D", async ({ page }) => {
  const c = await ben();
  await c.call("prefs.set" as never, { prefs: { companion: { nightFrom: 0, nightTo: 0 } } } as never);
  const ops = [
    { op: "add", element: { id: "base", type: "line", from: [10, 0], to: [-10, 0] } },
    { op: "add", element: { id: "arch", type: "spline", from: [-10, 0], poles: [[-5, 8], [5, 8]], to: [10, 0] } },
  ];
  await c.call("niulang.sketch.edit", { sketch: "e2e-spline-sk", item: "e2e-spline", title: "Arch", ops, fullyConstrain: false });
  await page.goto("/?item=e2e-spline");
  await page.locator(".nl-sk-item", { hasText: "Arch" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk.locator('[data-element="arch"]')).toBeVisible();
  await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: { sketchLines(id: string): number } }).niulangTest.sketchLines("e2e-spline-sk"))).toBe(2);
  c.close();
});
