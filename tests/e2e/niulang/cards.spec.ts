/**
 * Cards at the click (batch 16 item 16, Niulang D0109) and Items as one calm list (item 18, D0110–D0112), on parts made
 * through the commands:
 *  - Click a face: its card in the view's top-right corner (D0126) (name, "Plane, facing +Z · 20 × 20 mm", used by, Ask); click an edge: its card (straight,
 *    20 mm, 90° convex, its two faces); Esc closes; empty space: the item's card. No Details window or button.
 *  - A face split by a later feature: "Split into 2 pieces", Pieces lists both, each opens its own card.
 *  - Items: purpose name + quiet type name ("Block · Pad 1"); a sketch used by one feature nests under it (folded by
 *    default); a sketch used by two pockets has a home row and a link under each; clicking a link selects the home;
 *    selecting a feature lights its neighbours one hop away; renaming keeps "· Pad 1".
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5312 npx playwright test -c niulang/playwright.config.ts --workers=1 cards.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const rect = (title: string, x0: number, y0: number, x1: number, y1: number, z = 0) => ({ title, plane: { origin: [0, 0, z], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "b", type: "line", from: [x0, y0], to: [x1, y0] }, { id: "r", type: "line", from: [x1, y0], to: [x1, y1] },
  { id: "t", type: "line", from: [x1, y1], to: [x0, y1] }, { id: "l", type: "line", from: [x0, y1], to: [x0, y0] },
] });
const holes = { title: "Two holes", plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "a", type: "circle", center: [-5, 5], radius: 1.5 }, { id: "c", type: "circle", center: [5, 5], radius: 1.5 }] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };

async function at(page: Page, p: [number, number, number]) {
  const box = (await page.getByTestId("viewer").boundingBox())!;
  const xy = await page.evaluate((q) => (window as unknown as { niulangTest: { project(p: number[]): { x: number; y: number } } }).niulangTest.project(q), p);
  return { x: box.x + xy.x, y: box.y + xy.y };
}
async function clickAt(page: Page, p: [number, number, number]) {
  const q = await at(page, p);
  await page.mouse.move(q.x, q.y);
  await page.mouse.click(q.x, q.y);
}
async function open(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);
}
const row = (page: Page, title: string) => page.getByTestId("feature-tree").locator(".nl-feat", { hasText: title });

test("Niulang: face, edge and item cards in the corner; a split face's pieces", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-cards-block";
  await ben.call("niulang.feature.add", { item, itemTitle: "Cards block", feature: { feature: "pad", title: "Block", sketch: rect("Rectangle 20 × 20", -10, -10, 10, 10), length: 20 } });
  await open(page, item);
  await expect(page.getByRole("button", { name: "Details" })).toHaveCount(0);
  await expect(page.getByRole("complementary", { name: "Details" })).toHaveCount(0);

  // The top face: its card in the view's top-right corner, clear of the face (Niulang D0126).
  await clickAt(page, [3, -3, 20]);
  const face = page.getByTestId("face-card");
  await expect(face).toBeVisible();
  const view = (await page.getByTestId("viewer").boundingBox())!, cb = (await face.boundingBox())!;
  expect(Math.abs(view.x + view.width - 8 - (cb.x + cb.width))).toBeLessThan(2);
  expect(Math.abs(view.y + 8 - cb.y)).toBeLessThan(2);
  const centre = await at(page, [0, 0, 20]);
  expect(centre.x >= cb.x && centre.x <= cb.x + cb.width && centre.y >= cb.y && centre.y <= cb.y + cb.height).toBe(false);
  await expect(face).toContainText("Plane, facing +Z · 20 × 20 mm · 400 mm²");
  await expect(face.getByRole("button", { name: "Ask about this face" })).toBeVisible();
  await expect(face.getByRole("button", { name: "Rename" })).toBeVisible();
  for (const name of ["Fillet", "Chamfer", "Measure", "Push/pull"]) await expect(face.getByRole("button", { name })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(face).toHaveCount(0);

  // The top's right edge: straight, 20 mm, 90° convex, between two named faces.
  await clickAt(page, [10, 0, 20]);
  const edge = page.getByTestId("edge-card");
  await expect(edge).toContainText("Straight · 20 mm · 90° convex");
  await expect(edge.getByTestId("card-title")).toContainText(/^Edge: .+ \| .+$/);
  await expect(edge.getByRole("button", { name: "Ask about this edge" })).toBeVisible();
  // Its faces are links to their cards.
  await edge.locator(".info-line .link").first().click();
  await expect(page.getByTestId("face-card")).toBeVisible();
  await page.keyboard.press("Escape");

  // Empty space: the item's card; Ask offline answers in the chat from what's known.
  const box = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.click(box.x + 20, box.y + box.height - 30);
  const card = page.getByTestId("item-card");
  await expect(card).toContainText("part · 1 feature");
  await expect(card.getByTestId("details-item")).toHaveText("Cards block");
  await card.getByRole("button", { name: "Ask about Cards block" }).click();
  await expect(page.locator(".chat")).toContainText("no model chosen");
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // A groove splits the right face in two: "Split into 2 pieces", each piece its own card.
  // A groove down the right side, top to bottom: the right face is two pieces now (one solid still).
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Slot", type: "through-all", sketch: rect("Slot profile", 8, -1, 12, 1, 20) } });
  await expect(row(page, "Slot")).toBeVisible({ timeout: 60_000 });
  await loaded(page);
  // The row is there before the cut body is drawn: a click that comes too early picks a face of the old one.
  await expect(async () => {
    await clickAt(page, [10, -5, 10]);
    await expect(face).toContainText("Split into 2 pieces", { timeout: 1500 });
  }).toPass({ timeout: 60_000 });
  // Over the tree only what is so: the rectangles' free values. Nothing uses the split face, and its pieces are one plane: the card says it (batch 49).
  await expect(page.getByTestId("item-status")).toHaveText("2 sketches aren't fully constrained");
  await face.getByRole("button", { name: "Pieces 2" }).click();
  await expect(face.getByTestId("piece")).toHaveCount(2);
  await face.getByTestId("piece").nth(1).click();
  await expect(page.getByTestId("face-card").getByRole("button", { name: "Name this piece…" })).toBeVisible();
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/cards.png` });
  await page.keyboard.press("Escape");

  // A name a person gave, on a face that is gone: said over the tree (a cap covers the top exactly).
  const top = ((await ben.call("niulang.item.get", { item })) as { bodies: { refs: { id: string; name: string }[] }[] }).bodies.flatMap((b) => b.refs).find((r) => r.name === "Block end face")!;
  await ben.call("niulang.ref.rename", { ref: top.id, name: "Work surface" });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pad", title: "Cap", sketch: rect("Cap profile", -10, -10, 10, 10, 20), length: 5 } });
  await expect(page.getByTestId("item-status")).toContainText("1 name lost", { timeout: 60_000 });
  ben.close();
});

test("Niulang: Items as one list: type names, nested and linked sketches, folds, one hop", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const item = "e2e-cards-items";
  const a = (await ben.call("niulang.feature.add", { item, itemTitle: "Items block", feature: { feature: "pad", title: "Block", sketch: rect("Base", -10, -10, 10, 10), length: 20 } })) as { features: { feature: { id: string } }[] };
  const p1 = (await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Shallow", sketch: holes, length: 2 } })) as { features: { feature: { id: string; sketch?: string } }[] };
  const sketchId = p1.features.at(-1)!.feature.sketch!;
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Deep", sketch: sketchId, length: 8 } });
  void a;
  await open(page, item);
  const tree = page.getByTestId("feature-tree");
  await expect(page.getByTestId("item-kind")).toHaveText("part · 3 features");
  // Purpose name, then the type name in quiet text.
  await expect(row(page, "Block")).toContainText("Block · Pad 1");
  await expect(row(page, "Shallow")).toContainText("Shallow · Pocket 1");
  await expect(row(page, "Deep")).toContainText("Deep · Pocket 2");
  // No References list, no body row (one body), no rollback mark (not rolled back).
  await expect(tree).not.toContainText("References");
  await expect(tree.locator(".nl-bodyrow")).toHaveCount(0);
  await expect(page.getByRole("slider", { name: /Rollback mark/ })).toHaveCount(0);

  // "Base" is used by Block alone: nested under it, folded by default.
  await expect(tree.getByTestId("sketch-nested")).toHaveCount(0);
  await row(page, "Block").getByRole("button", { name: "Unfold Block" }).click();
  await expect(tree.getByTestId("sketch-nested")).toHaveText(/Base/);
  // "Two holes" is used by both pockets: one home row, a link under each.
  await expect(tree.getByTestId("sketch-home")).toHaveCount(1);
  await expect(tree.getByTestId("sketch-home")).toContainText("Two holes");
  await row(page, "Shallow").getByRole("button", { name: "Unfold Shallow" }).click();
  await row(page, "Deep").getByRole("button", { name: "Unfold Deep" }).click();
  await expect(tree.getByTestId("sketch-link")).toHaveCount(2);
  await expect(tree.getByTestId("sketch-link").first()).toContainText("↗ Two holes · link");
  await expect(tree.getByTestId("sketch-link").first().locator(".badge")).toHaveCount(0);
  // Folding is remembered: reload, Block is still unfolded.
  await page.reload();
  await loaded(page);
  await expect(tree.getByTestId("sketch-nested")).toBeVisible();

  // Selecting Deep lights what it depends on (its sketch, what it cuts) and the card opens.
  await row(page, "Deep").click();
  await expect(page.getByTestId("feature-card")).toContainText("Deep");
  await expect(tree.getByTestId("sketch-home")).toHaveClass(/ dep/);
  await expect(page.getByTestId("hop-legend")).toBeVisible();
  // Clicking a link selects the home row.
  await tree.getByTestId("sketch-link").first().hover();
  await expect(tree.getByTestId("sketch-home")).toHaveClass(/ lit/);
  await page.keyboard.press("Escape"); // the feature card
  await row(page, "Block").dblclick();

  // Renamed, the row still says "· Pad 1".
  await ben.call("niulang.feature.rename", { feature: a.features[0]!.feature.id, title: "Lid seat" });
  await expect(row(page, "Lid seat")).toContainText("Lid seat · Pad 1", { timeout: 30_000 });
  ben.close();
});

test("Niulang: an assembly's Parts and Mates; double-click edits a part in place, Esc steps out", async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto("/?item=ecc83-in-enclosure");
  await loaded(page);
  const t = page.getByTestId("assembly-tree");
  await expect(page.getByTestId("item-kind")).toContainText(/^assembly · 2 parts · \d+ mates$/);
  await expect(t).toContainText("Parts");
  await expect(t).toContainText("Mates");
  await expect(t.locator("[data-instance]").first()).toContainText(/board|part/);
  const part = t.locator("[data-instance]", { hasText: "part" }).first();
  await part.dblclick();
  await expect(page.getByTestId("breadcrumb")).toContainText("›");
  await page.keyboard.press("Escape");
  await expect(page.getByTestId("breadcrumb")).toHaveCount(0);
  // The item's card (from the header) has the fit, checked when the assembly opened.
  await page.getByTestId("item-header").click();
  await expect(page.getByTestId("item-card").getByTestId("fit")).toContainText(/Fits|Doesn't fit/, { timeout: 30_000 });
});
