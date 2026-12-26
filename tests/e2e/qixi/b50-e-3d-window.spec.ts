/**
 * Batch 50 item 3 (Qixi Q0089): Niulang's 3D window in Zhinü's window frame. It opens on the open cell and follows it, a
 * form open on the cell before is put away, a sketch is edited and undone from the window in front, keys go to that
 * window, it pops out and closes clean, and with Niulang's add-on off there is none.
 * Run: cd tests/e2e && QIXI_E2E_PORT=5407 npx playwright test -c qixi/playwright.config.ts --workers=1 b50-e-3d-window.spec
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pickDesign } from "../design-picker.ts";

const PORT = process.env.QIXI_E2E_PORT ?? "5208";
type Client = { call(m: string, p: unknown): Promise<any>; close(): void }; // eslint-disable-line @typescript-eslint/no-explicit-any
const ben = () => connectSession<never>(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" }, WebSocket as never) as unknown as Promise<Client>;

const square = { plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const block = (c: Client, item: string, title: string, length: number) => c.call("niulang.feature.add", { item, itemTitle: title, feature: { feature: "pad", title: "Block", sketch: square, length } });
/** Every feature of a part, as text: the same before and after is "nothing changed". */
const features = async (c: Client, item: string) => JSON.stringify(Object.values((await c.call("niulang.open", { item })).trees as Record<string, { features?: unknown }>).map((t) => t.features ?? t));

/** The strip under the 3D window while its Measure tool is on. */
const measuring = (page: Page) => page.getByRole("toolbar", { name: "Keys for Measure" });
const win = (page: Page) => page.getByTestId("view-window");
const open3d = async (page: Page, detail: object = {}) => {
  await page.evaluate((d) => void window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: d })), detail);
  await expect(win(page).first()).toBeVisible({ timeout: 60_000 });
};
const loaded = (page: Page) => expect(page.getByTestId("viewer").first()).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
/** The page's cell: a schematic of its own and a block in 3D (the fixture's cells have no schematic to open in Zhinü). */
const PAGE = "e2e-e-page";
// New ones on each run, so a second run on the same server starts from the same place.
const RUN = Date.now().toString(36).slice(-4);
const [PLATE, OTHER, EMPTY] = [`e2e-e-plate-${RUN}`, `e2e-e-other-${RUN}`, `e2e-e-no-3d-${RUN}`];
const HOLE = `${PLATE}-hole`;
const pageCell = async (c: Client) => {
  if ((await c.call("cells.list", {})).some((d: { id: string }) => d.id === PAGE)) return;
  await c.call("cell.create", { name: PAGE, project: "ecc83-pp", open: false });
  await block(c, PAGE, PAGE, 4);
};
const start = async (page: Page, cell: string) => {
  await page.goto(`/?design=${cell}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
};
/** The dock tab of a window, clicked: it is the one in front. */
const front = (page: Page, title: string) => page.locator(".dv-tab", { hasText: title }).first().click();

test("the 3D window loads when first opened, shows the open cell and follows it; closed, it is gone", async ({ page }) => {
  test.setTimeout(180_000);
  const niulang: string[] = [];
  page.on("request", (r) => { if (/\/apps\/niulang\/src\/|\/three(\.|\/|_)/.test(r.url())) niulang.push(r.url()); });
  const c = await ben();
  await pageCell(c);
  await c.call("cell.create", { name: EMPTY, project: "ecc83-pp", open: false });
  await start(page, PAGE);
  await expect(page.locator(".app")).toHaveAttribute("data-design", PAGE);
  // Nothing of Niulang's on the first screen.
  expect(niulang).toEqual([]);

  await open3d(page);
  expect(niulang.length).toBeGreaterThan(0);
  const pill = win(page).first().getByTestId("cell-pill");
  await expect(pill).toContainText(PAGE);
  await expect(win(page).getByTestId("feature-pane")).toBeVisible();
  // Its own colours, not the page's.
  const accent = (sel: string) => page.locator(sel).first().evaluate((e) => getComputedStyle(e).getPropertyValue("--accent").trim());
  expect(await accent('[data-testid="viewer"]')).not.toBe(await accent(".app"));

  // Another cell in the schematic's title: the 3D follows. It has no 3D yet, and says so with a way to begin.
  const schematic = page.locator('.win-bar[data-kind="schematic"]').first();
  await schematic.locator(".win-now").click();
  await page.getByPlaceholder(/^Open a cell or page/).fill(EMPTY);
  await page.locator(`[role="option"][data-value="${EMPTY}"]`).first().click();
  await expect(page.locator(".app")).toHaveAttribute("data-design", EMPTY, { timeout: 30_000 });
  await expect(pill).toContainText(EMPTY, { timeout: 30_000 });
  await expect(win(page).getByTestId("view-note")).toContainText("has no body yet");
  await expect(win(page).getByRole("button", { name: "Pad a sketch…" })).toBeVisible();

  // One picked in the 3D window's own title takes the page along.
  await pickDesign(page, PAGE);
  await expect(page.locator(".app")).toHaveAttribute("data-design", PAGE, { timeout: 30_000 });
  await expect(pill).toContainText(PAGE, { timeout: 30_000 });

  // A cell outside the knowledge base: nothing of the one before stays to be edited under its name.
  await expect(win(page).getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 30_000 });
  await schematic.locator(".win-now").click();
  await page.getByPlaceholder(/^Open a cell or page/).fill("fixture/buses");
  await page.locator('[role="option"][data-value="fixture/buses"]').first().click();
  await expect(win(page).getByTestId("view-note")).toContainText("is not a cell of the knowledge base", { timeout: 30_000 });
  await expect(win(page).getByTestId("feature-tree")).toHaveCount(0);
  await expect(win(page).getByRole("button", { name: "Pad a sketch…" })).toHaveCount(0);
  await pickDesign(page, PAGE);
  await expect(page.locator(".app")).toHaveAttribute("data-design", PAGE, { timeout: 30_000 });

  // A second window, on its own cell, stays there while the page moves on, until told to follow.
  await open3d(page, { cell: "ecc83-enclosure" });
  await expect(win(page)).toHaveCount(2);
  const own = win(page).filter({ has: page.getByTestId("cell-follow") });
  await expect(own.getByTestId("cell-pill")).toContainText("ECC83 enclosure");
  await expect(own.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await own.getByTestId("cell-follow").click();
  await expect(win(page).getByTestId("cell-follow")).toHaveCount(0);
  for (const n of [0, 1]) await expect(win(page).nth(n).getByTestId("cell-pill")).toContainText(PAGE);

  for (let n = 2; n; n--) {
    await page.locator(".dv-groupview", { has: win(page) }).last().getByRole("button", { name: "Close", exact: true }).click();
    await expect(win(page)).toHaveCount(n - 1);
  }
  c.close();
});

test("a sketch is edited beside the 3D and undone with Ctrl+Z; only that part changes, and a form doesn't follow to another cell", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await ben();
  await pageCell(c);
  await block(c, PLATE, "E2E plate", 5);
  await block(c, OTHER, "E2E other", 8);
  await c.call("niulang.sketch.edit", { sketch: HOLE, item: PLATE, title: "Hole", ops: [{ op: "add", infer: false, element: { id: "h", type: "circle", center: [2, 2], radius: 1.5 } }] });
  const other = await features(c, OTHER);
  const elements = async () => ((await c.call("niulang.sketch.get", { sketch: HOLE })).sketch.elements as unknown[]).length;

  await start(page, PAGE);
  await open3d(page, { cell: PLATE });
  await loaded(page);
  await page.locator(".nl-sk-item", { hasText: "Hole" }).click();
  const sk = page.getByTestId("sketcher");
  await expect(sk).toBeVisible({ timeout: 30_000 });
  expect(await elements()).toBe(1);

  // L and two clicks: a line. Its letter is the sketch's, not the 3D window's nor the schematic's.
  const canvas = sk.locator(".nl-sketch-canvas");
  await canvas.focus();
  await page.keyboard.press("l");
  // The window's size has settled: the place of a point (mm) is read from the canvas' view.
  const scale = () => sk.locator("svg").evaluate((el) => el.dataset.scale);
  await expect.poll(async () => { const a = await scale(); await page.waitForTimeout(300); return a === (await scale()); }, { timeout: 10_000 }).toBe(true);
  for (const [x, y] of [[0, 1], [0, 3]] as const) {
    const box = (await sk.locator("svg").boundingBox())!;
    const v = await sk.locator("svg").evaluate((el) => ({ s: Number(el.dataset.scale), cx: Number(el.dataset.cx), cy: Number(el.dataset.cy) }));
    await page.mouse.click(box.x + box.width / 2 + (x - v.cx) * v.s, box.y + box.height / 2 - (y - v.cy) * v.s);
  }
  await page.keyboard.press("Escape");
  await expect.poll(elements, { timeout: 30_000 }).toBeGreaterThan(1);
  const drawn = await elements();

  // Another person's newer change elsewhere isn't what this window's undo takes.
  await c.call("niulang.feature.add", { item: OTHER, feature: { feature: "pad", title: "Boss", sketch: square, length: 12 } });
  const otherNow = await features(c, OTHER);
  expect(otherNow).not.toBe(other);
  await page.keyboard.press("Control+z");
  await expect(page.getByText(/^Undid: /)).toBeVisible();
  await expect.poll(elements).toBeLessThan(drawn);
  expect(await features(c, OTHER)).toBe(otherNow);

  // A form open on this part, then another cell in the window: the form is put away, with words, and nothing is saved.
  const plate = await features(c, PLATE);
  await front(page, "3D");
  await page.locator('.nl-embed [data-testid="viewer"]').first().click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("m");
  await expect(measuring(page)).toBeVisible();
  await win(page).first().getByTestId("cell-follow").click();
  await expect(page.getByText(/The 3D window left E2E plate/)).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "Keys for Measure" })).toHaveCount(0);
  expect(await features(c, PLATE)).toBe(plate);
  c.close();
});

test("keys go to the window in front, and nothing typed in a field is a key", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await ben();
  await pageCell(c);
  c.close();
  await start(page, PAGE);
  await open3d(page, { cell: "ecc83-enclosure" });
  await loaded(page);
  const tool = measuring(page);
  // In front: M measures in 3D, W starts no wire in the schematic behind it.
  await front(page, "3D");
  await page.keyboard.press("w");
  await expect(page.locator(".app")).not.toContainText("Click where the wire starts");
  await page.keyboard.press("m");
  await expect(tool).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(tool).toHaveCount(0);
  // Typed in the pane's filter: letters, not keys.
  const filter = win(page).getByPlaceholder("Filter…");
  await filter.click();
  await page.keyboard.type("mam");
  await expect(filter).toHaveValue("mam");
  await expect(tool).toHaveCount(0);
  // The schematic in front: M is not the 3D's any more, and the strip shows the schematic's keys.
  await front(page, "Schematic");
  await page.keyboard.press("m");
  await expect(tool).toHaveCount(0);
});

test("popped out it draws again, docked or closed it leaves nothing; with Niulang off there is no 3D window", async ({ page, context }) => {
  test.setTimeout(180_000);
  const c = await ben();
  try {
    await pageCell(c);
    await start(page, PAGE);
    await open3d(page, { cell: "ecc83-enclosure" });
    await loaded(page);
    const [out] = await Promise.all([context.waitForEvent("page"), page.locator(".dv-groupview", { has: win(page) }).getByRole("button", { name: "Pop out" }).click()]);
    await expect(out.getByTestId("view-window")).toBeVisible({ timeout: 30_000 });
    await expect(out.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
    await expect(out.locator('[data-testid="viewer"] canvas').first()).toBeVisible();
    await out.keyboard.press("m");
    await expect(measuring(out)).toBeVisible();
    await out.close();
    // Back in the page, or closed: either way one after asking again, and it draws.
    await open3d(page, { cell: "ecc83-enclosure" });
    await expect(win(page)).toHaveCount(1);
    await loaded(page);

    await c.call("features.set", { id: "niulang", on: false });
    await expect(win(page)).toHaveCount(0);
    await page.evaluate(() => void window.dispatchEvent(new CustomEvent("zhinu-3d", { detail: {} })));
    await expect(page.getByText("3D is Niulang's, an add-on that is off")).toBeVisible();
    await expect(win(page)).toHaveCount(0);
  } finally {
    await c.call("features.set", { id: "niulang", on: true }).catch(() => undefined);
    c.close();
  }
});

test("a stroke over the 3D window is kept with the cell it shows, not with the open schematic", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await ben();
  await pageCell(c);
  const strokes = async () => ((await c.call("kb.ink.list", { marks: true })).spaces as { space: string }[]).filter((x) => x.space.includes("ecc83-enclosure")).length;
  await start(page, PAGE);
  await open3d(page, { cell: "ecc83-enclosure" });
  await loaded(page);
  const before = await strokes();
  await front(page, "3D");
  await page.keyboard.press("d");
  const box = (await page.getByTestId("viewer").first().boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5, { steps: 8 });
  await page.mouse.up();
  await expect.poll(strokes, { timeout: 15_000 }).toBe(before + 1);
  // Ctrl+Z while drawing is the ink's.
  await page.keyboard.press("Control+z");
  await expect.poll(strokes, { timeout: 15_000 }).toBe(before);
  c.close();
});
