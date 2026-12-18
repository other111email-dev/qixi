/**
 * Niulang's library looks and works like Zhinü's (batch 18 item 2, Niulang D0134, Zhinü D0382): search, the
 * breadcrumb, Library · Category · Cell · View, then Inputs | Output | card filling the window's height, one
 * output pane (the 3D model first), splitters that drag (mouse and keyboard), remembered, double-click resets.
 * Written in the daytime of batch 18, run at the merge. ZHINU_SHOT=<file.png> writes the screenshot for the report.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5272 npx playwright test -c niulang/playwright.config.ts --workers=1 library-layout.spec.ts
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const ben: Actor = { kind: "human", id: "Ben" };

test.afterAll(async () => {
  // The layout is Ben's pref in the throwaway config: put it back for the other specs.
  const c = await connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never, 30_000, { app: "niulang" });
  await c.call("prefs.set" as never, { prefs: { library: { split: null, inputsWidth: null, cardWidth: null } } } as never).catch(() => undefined);
  c.close();
});

test("Niulang: the library has Category and View, search, one big 3D pane, and splitters", async ({ page }) => {
  await page.goto("/?item=ecc83-enclosure");
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  await page.locator("header.bar").getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (n: string) => lib.getByLabel(n, { exact: true });
  // Four columns in a row, as Zhinü's.
  const boxes = await Promise.all(["Library", "Category", "Cell", "View"].map(async (n) => (await col(n).boundingBox())!));
  for (const b of boxes) expect(Math.abs(b.y - boxes[0]!.y)).toBeLessThan(2);
  for (let i = 1; i < 4; i++) expect(boxes[i]!.x).toBeGreaterThan(boxes[i - 1]!.x);
  await expect(col("Library")).toContainText("stack order");
  for (const k of ["Screws", "Nuts", "Washers", "Standoffs"]) await expect(col("Category").locator(`[data-category="${k}"]`)).toBeVisible();

  // Search across libraries.
  await lib.getByLabel("Search the libraries").fill("socket head");
  await expect(col("Cell").locator('[data-cell="ISO4762"]')).toBeVisible();
  await lib.getByLabel("Search the libraries").fill("");
  // Screws › Socket head cap screw › M3 × 10.
  await col("Category").locator('[data-category="Screws"]').click();
  await expect(col("Cell").locator("[data-cell]")).toHaveCount(2);
  await col("Cell").locator('[data-cell="ISO4762"]').click();
  await expect(lib.getByLabel("Path")).toContainText("Standard hardware (built in) › Screws › Socket head cap screw › 3D model");
  await expect(col("View").locator('[data-view="model3d"]')).toContainText("✓");
  await expect(col("View").locator('[data-view="datasheet"]')).toContainText("–");
  await expect(col("View").locator('[data-view="sourcing"]')).toContainText("–");
  const inputs = lib.getByLabel("Inputs", { exact: true });
  await inputs.getByRole("group", { name: "Size" }).getByRole("button", { name: "M3", exact: true }).click();
  await inputs.getByLabel("Length", { exact: true }).selectOption("10");
  const preview = lib.locator('[data-recipe="iso4762-m3x10-a2-70"]');
  await expect(preview).toHaveAttribute("data-state", "ready", { timeout: 20_000 });
  // The preview fills the output panel: most of its width and height, and the panel reaches the window's foot.
  const out = (await lib.getByLabel("Output", { exact: true }).boundingBox())!, pv = (await preview.boundingBox())!, whole = (await lib.boundingBox())!;
  expect(pv.width).toBeGreaterThan(out.width - 40);
  expect(pv.height).toBeGreaterThan(out.height * 0.6);
  expect(whole.y + whole.height - (out.y + out.height)).toBeLessThan(30);
  await expect(lib.getByRole("button", { name: /^Place in/ })).toBeEnabled();
  if (process.env.ZHINU_SHOT) await lib.screenshot({ path: process.env.ZHINU_SHOT.replace(/\.png$/, "-niulang-library-layout.png") });

  // Another view replaces the 3D pane.
  await col("View").locator('[data-view="sourcing"]').click();
  await expect(lib.getByLabel("Sourcing")).toContainText("No sourcing");
  await col("View").locator('[data-view="model3d"]').click();
  await expect(preview).toHaveAttribute("data-state", "ready");

  // The splitter under the columns: drag it up → the output gets taller (saved in the prefs); double-click resets.
  // Maximised first: the library's tile under the 3D view is ~330 px high in this window, where the columns (120 px)
  // and the lower part (220 px) are both at their minimums and there is nothing to move.
  await page.locator(".dv-groupview", { has: lib }).getByRole("button", { name: "Maximise" }).click();
  await expect.poll(async () => (await lib.boundingBox())!.height).toBeGreaterThan(500);
  const split = lib.getByRole("separator", { name: "Resize the columns and the output" });
  const s = (await split.boundingBox())!;
  const before = (await lib.getByLabel("Output", { exact: true }).boundingBox())!.height;
  await page.mouse.move(s.x + s.width / 2, s.y + s.height / 2);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width / 2, s.y - 80, { steps: 5 });
  await page.mouse.up();
  const taller = (await lib.getByLabel("Output", { exact: true }).boundingBox())!.height;
  expect(taller).toBeGreaterThan(before + 50);
  // Keyboard: focus, arrow down twice → 32 px back.
  await split.focus();
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("ArrowDown");
  await expect.poll(async () => (await lib.getByLabel("Output", { exact: true }).boundingBox())!.height).toBeLessThan(taller - 20);
  // The card's splitter: drag left → the card is wider.
  const cardSplit = lib.getByRole("separator", { name: "Resize the card" });
  const cs = (await cardSplit.boundingBox())!, cardW = (await lib.getByLabel("Part info").boundingBox())!.width;
  await page.mouse.move(cs.x + cs.width / 2, cs.y + cs.height / 2);
  await page.mouse.down();
  await page.mouse.move(cs.x - 60, cs.y + cs.height / 2, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await lib.getByLabel("Part info").boundingBox())!.width).toBeGreaterThan(cardW + 40);
  await split.dblclick();
  await expect.poll(async () => Math.abs((await lib.getByLabel("Output", { exact: true }).boundingBox())!.height - before)).toBeLessThan(8);
});
