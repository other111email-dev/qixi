/**
 * Niulang's tools in the 3D view (batch 16 items 5 and 15; Niulang D0101–D0104, Zhinü D0352), on a 20 mm cube with a
 * Ø6 bore made through the commands:
 *  - The key strip under the view: words + keys for what you're doing; Hide ✕, back from the hotkey index.
 *  - Measure (M): the bore's rim to the middle of an edge → 10 mm, drawn in 3D and listed in the item's card; the rim alone
 *    (Enter) → Ø6; a flat face alone → the cube's size; Keep puts one on the item; an agent's shown one is labelled AI.
 *  - The face card shows information: a picked face's name, Rename, no edit buttons; Name… only with several faces.
 *  - Fillet (B): click two edges, 2, Enter → a fillet on those two edges by their faces' refs; a face → every edge around
 *    it; the fillet holds when the cube is made taller.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5303 npx playwright test -c niulang/playwright.config.ts --workers=1 tools.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
// The clicks on the 3D view were placed for a 3D window about 1000 px wide (its width at 1360 px before batch 34 d1
// opened the Files window at start); 1600 px gives it that room again, with Files open (batch 35 z1).
test.use({ viewport: { width: 1600, height: 820 } });

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<Call>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const hole = { title: "Hole", plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3 }] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const CAMERA = { position: [42, -64, 56], target: [0, 0, 8], up: [0, 0, 1], fov: 40 };

/** Where a model point is on the page (the dev server's test hook). */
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
async function openCube(page: Page, item: string) {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${item}`);
  await loaded(page);
  await page.getByRole("button", { name: "See through" }).click(); // solid
  await page.evaluate((c) => (window as unknown as { niulangTest: { setCamera(c: unknown): void } }).niulangTest.setCamera(c), CAMERA);
}
async function makeCube(item: string) {
  const ben = await session({ kind: "human", id: "Ben" });
  await ben.call("niulang.feature.add", { item, itemTitle: `Tools cube ${item}`, feature: { feature: "pad", title: "Block", sketch: square, length: 20 } });
  await ben.call("niulang.feature.add", { item, feature: { feature: "pocket", title: "Bore", type: "through-all", sketch: hole } });
  return ben;
}

test("Niulang: the key strip, Measure on M, Details shows information", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await makeCube("e2e-tools-measure");
  await openCube(page, "e2e-tools-measure");
  const strip = page.getByTestId("key-strip");
  for (const w of ["See through", "Draw", "Measure", "Fit view", "Keys and commands"]) await expect(strip).toContainText(w);
  for (const w of ["Look", "Pick faces"]) await expect(strip).not.toContainText(w); // one way of clicking (Niulang D0127)
  await expect(strip.getByRole("button", { name: /^Measure/ })).toContainText("M");
  await expect(page.locator(".nl-canvas .hint")).toHaveCount(0);

  // M, the bore's rim (its diameter at once), then with Shift the top's right edge: 10 mm from the axis.
  await page.keyboard.press("m");
  await expect(strip).toContainText("Clear measurements");
  await clickAt(page, [0, -3, 20]);
  await expect(page.getByTestId("measure-card")).toContainText("Ø6.00 mm circle"); // the first pick's card (batch 17 item 9.4)
  const mid = await at(page, [10, 0, 20]);
  await page.mouse.move(mid.x, mid.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.up("Shift");
  // The item's card lists them (Niulang D0109; the Details window went): open it from the item's name in Items.
  await page.getByTestId("item-header").click();
  const list = page.getByTestId("item-card").getByTestId("measurements");
  await expect(list).toContainText("10.00 mm between");
  await expect(page.getByTestId("dim").first()).toHaveText("10.00 mm");
  // The rim alone: its diameter; a flat face: its own size, and Enter the cube's, in its place.
  // (A Measure click closes the item card: the measure card takes the corner, batch 17 item 9.4; reopened below.)
  await clickAt(page, [3, 0, 20]);
  await expect(page.getByTestId("measure-card")).toContainText("Ø6.00 mm circle");
  await clickAt(page, [6, -6, 20]);
  await expect(page.getByTestId("measure-card")).toContainText("20.00 × 20.00 mm");
  await page.keyboard.press("Enter");
  await expect(page.getByTestId("measure-card")).toContainText("X 20.00 · Y 20.00 · Z 20.00 mm");
  await page.getByTestId("item-header").click();
  await expect(list).toContainText("is 20.00 × 20.00 × 20.00 mm (X × Y × Z)");
  await expect(page.getByTestId("dims")).toHaveAttribute("data-count", "2");
  if (process.env.NIULANG_SHOTS) await page.screenshot({ path: `${process.env.NIULANG_SHOTS}/measure.png` });
  // Keep the first: it's on the item, by Ben.
  await list.locator(".nl-measure", { hasText: "10.00 mm between" }).getByRole("button", { name: "Keep" }).click();
  await expect(list.locator('.nl-measure[data-writer="human"]')).toContainText("by Ben");
  // An agent shows the overall size: labelled AI, in the agent's colour.
  const agent = await session({ kind: "agent", id: "chat-e2e", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" });
  const body = ((await agent.call("niulang.item.get", { item: "e2e-tools-measure" })) as { bodies: { body: { id: string } }[] }).bodies[0]!.body.id;
  await agent.call("niulang.measure", { item: "e2e-tools-measure", a: { body }, show: true, label: "Overall size" });
  await expect(list.locator('.nl-measure[data-writer="agent"]')).toContainText("Overall size", { timeout: 15_000 });
  await expect(list.locator('.nl-measure[data-writer="agent"] .ai-tag')).toHaveText("AI");
  await expect(page.locator(".nl-dim.agent").first()).toBeVisible();
  // Esc leaves Measure.
  await page.keyboard.press("Escape");
  await expect(strip).not.toContainText("Clear measurements");

  // Details shows information: a clicked (selected) face, its name and Rename, no edit buttons, no Name… for one named face.
  await clickAt(page, [6, -6, 20]);
  const picked = page.getByTestId("face-card");
  await expect(picked).toContainText("Plane, facing +Z");
  await expect(picked.locator(".nl-ref").first().getByRole("button", { name: "Rename" })).toBeVisible();
  for (const name of ["Name…", "Fillet", "Chamfer", "Push/pull"]) await expect(picked.getByRole("button", { name })).toHaveCount(0);
  for (const w of ["Push/pull", "Move faces", "Rotate", "Delete face", "Fillet", "Chamfer"]) await expect(strip).toContainText(w);
  await expect(strip.getByRole("button", { name: /^Move faces/ })).toContainText("G");
  // Two faces: Name… (grouping) is there. (Esc closes the card; the selection stays.)
  await page.keyboard.press("Escape");
  const side = await at(page, [10, 0, 10]);
  await page.keyboard.down("Shift");
  await page.mouse.click(side.x, side.y);
  await page.keyboard.up("Shift");
  await expect(picked).toContainText("2 faces picked");
  await expect(picked.getByRole("button", { name: "Name these 2 faces…" })).toBeVisible();

  // Hide ✕ hides the strip; the hotkey index brings it back.
  await strip.getByRole("button", { name: "Hide the key strip" }).click();
  await expect(page.locator(".key-strip")).toHaveCount(0);
  await page.keyboard.press("Shift+?");
  await page.getByRole("dialog", { name: "Hotkeys" }).getByLabel("Show the key strip (words + keys under the 3D view)").check();
  await page.keyboard.press("Escape");
  await expect(page.locator(".key-strip")).toBeVisible();
  ben.close();
  agent.close();
});

test("Niulang: Fillet by clicking edges (B), a face's edges, and it holds when the cube grows", async ({ page }) => {
  test.setTimeout(240_000);
  const ben = await makeCube("e2e-tools-fillet");
  await openCube(page, "e2e-tools-fillet");
  const strip = page.getByTestId("key-strip");
  // B: the fillet tool. Hover lights the edge; click the top's right and front edges.
  await page.keyboard.press("b");
  await expect(strip).toContainText("Fillet");
  const right = await at(page, [10, 3, 20]);
  await page.mouse.move(right.x, right.y);
  await expect(page.getByTestId("hover-tip")).toContainText("Edge");
  await page.mouse.click(right.x, right.y);
  await clickAt(page, [3, -10, 20]);
  const row = page.getByTestId("tool-row");
  await expect(row).toContainText("2 picks");
  const radius = row.getByLabel("Radius (mm)");
  await radius.fill("2");
  await radius.press("Enter");
  const fillet = page.locator(".nl-feat", { hasText: "Fillet" }).first();
  await expect(fillet).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  type Tree = { features: { feature: { feature: string; title: string; edges?: unknown[] } ; status: { status: string } }[] };
  const tree = async () => (await ben.call("niulang.body.get", { item: "e2e-tools-fillet" })) as Tree;
  const fillets = (await tree()).features.filter((f) => f.feature.feature === "fillet");
  expect(fillets).toHaveLength(1);
  expect(fillets[0]!.feature.edges).toHaveLength(2);
  for (const e of fillets[0]!.feature.edges as { between?: string[] }[]) expect(e.between).toHaveLength(2);

  // The same tool on a face (the left side, x = −10, seen from the front): every edge around it.
  await page.keyboard.press("c");
  await clickAt(page, [-4, -10, 8]); // the front face, away from its edges
  await expect(row).toContainText("around");
  await row.getByLabel("Size (mm)").fill("0.5");
  await row.getByLabel("Size (mm)").press("Enter");
  await expect(page.locator(".nl-feat", { hasText: "Chamfer" }).first()).toHaveAttribute("data-status", "ok", { timeout: 60_000 });
  const chamfer = (await tree()).features.find((f) => f.feature.feature === "chamfer")!;
  expect(chamfer.feature.edges).toEqual([{ of: expect.stringContaining("side") }]);

  // Taller cube: the fillet stays on its edges (by refs), and still builds.
  const pad = (await tree()).features.find((f) => f.feature.feature === "pad")! as unknown as { feature: { id: string } };
  await ben.call("niulang.feature.edit", { feature: pad.feature.id, set: { length: 30 } });
  const after = await tree();
  const f2 = after.features.find((f) => f.feature.feature === "fillet")!;
  expect(f2.status.status).toBe("ok");
  expect(f2.feature.edges).toEqual(fillets[0]!.feature.edges);
  ben.close();
});
