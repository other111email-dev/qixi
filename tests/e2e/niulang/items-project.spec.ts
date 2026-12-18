/**
 * Items shows only the open item, the dropdown its project; named faces (batch 15 items 1 and 12; Niulang
 * D0077–D0079; since batch 16, Niulang D0109–D0111: "Named by you" in Items, the rest on the face cards).
 *  - A cube made through the command API, unrelated to the ECC83 demo: Items shows only its tree, with its sketches
 *    and Pad a sketch inside it; no ECC83 item anywhere in Items; the dropdown lists only the cube (and points at
 *    Files for the rest; since Niulang D0106 the rest is under All). The filter box filters within it.
 *  - The ECC83 project (its folder, Niulang D0116), kept in Ben's Workspace (Niulang 0228): the dropdown lists both assemblies, the board and the enclosures, no cube; Items shows only
 *    the open one.
 *  - "Named by you" lists only the names a person gave (the renamed top), not the cube's auto-named faces; a face's
 *    card says what uses it (the top: Bore, sketched on it, D0082); the enclosure still shows its named standoffs and
 *    lid face; a picked face's card shows its ref with Rename.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 items-project.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { openPicker, sectionIds } from "../design-picker.ts";
import { HAS_ECC83_BOARD, NO_ECC83_BOARD } from "../standalone.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const square = { title: "Rectangle 20 × 20", plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const hole = { title: "Hole", plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3 }] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
// The demo's five, plus real-server.ts's copies in the same project folder: "ecc83-loose" (the good assembly, for
// mates.spec) and "ecc83-enclosure-direct" (an enclosure in no assembly: in the project all the same, Niulang D0116).
const ECC83 = ["ecc83-enclosure", "ecc83-enclosure-bad", "ecc83-enclosure-direct", "ecc83-in-bad-enclosure", "ecc83-in-enclosure", "ecc83-loose", "ecc83-pp"];
// This project's entries: since batch 26 d14 the 3D window's cell pill search, its Workspace group with nothing typed
// (cell-find.spec.ts tests the rest).
const optionIds = async (page: Page) => { await openPicker(page, "Cell"); return sectionIds(page, "project", "Cell"); };
// Since batch 30 e3 (Niulang 0228) that Workspace group is Ben's kept cells plus the open one, not the open cell's
// project: the spec sets Ben's list for each step (other specs add theirs on the same server) and puts it back after.
async function keep(ids: string[]) {
  const c = await session({ kind: "human", id: "Ben" });
  try {
    const p = (await c.call("prefs.get", {})) as { workspace?: { niulang?: string[] } };
    await c.call("prefs.set", { prefs: { workspace: { niulang: ids } } });
    return p.workspace?.niulang;
  } finally {
    c.close();
  }
}
let saved: string[] | undefined;
test.beforeAll(async () => { saved = await keep([]); });
test.afterAll(async () => { await keep(saved ?? []); });

test("Niulang: Items shows only the open item, the dropdown its project, the names you gave", async ({ page }) => {
  test.skip(!HAS_ECC83_BOARD, NO_ECC83_BOARD);
  test.setTimeout(240_000);
  const ben = await session({ kind: "human", id: "Ben" });
  const add = (feature: unknown) => ben.call("niulang.feature.add", { item: "e2e-proj-cube", itemTitle: "Project demo cube", feature });
  await add({ feature: "pad", title: "Block", sketch: square, length: 20 });
  await add({ feature: "pocket", title: "Bore", type: "through-all", sketch: hole });
  await add({ feature: "fillet", title: "Round", radius: 2, edges: [{ between: ["ref-e2e-proj-cube-pad-1-side-left", "ref-e2e-proj-cube-pad-1-side-bottom"] }] });
  await ben.call("niulang.ref.rename", { ref: "ref-e2e-proj-cube-pad-1-end", name: "Top face" });
  ben.close();

  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-proj-cube");
  await loaded(page);
  // What is inside the open cell is the 3D window's feature pane since batch 25 L9 (Niulang 0218).
  const items = page.getByRole("complementary", { name: "Features" });
  const open = items.getByTestId("open-item");

  // Item 1, the cube: only its tree, its sketches and Pad a sketch inside it, nothing of the ECC83 demo.
  await expect(open).toHaveAttribute("data-item", "e2e-proj-cube");
  await expect(open.getByTestId("feature-tree")).toBeVisible();
  for (const t of ["Block", "Bore", "Round"]) await expect(open.locator(".nl-feat", { hasText: t })).toBeVisible();
  // The sketch is nested under Block, its one user (folded by default, Niulang D0111).
  await open.locator(".nl-feat", { hasText: "Block" }).getByRole("button", { name: "Unfold Block" }).click();
  await expect(open.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" })).toBeVisible();
  await expect(open.locator(".nl-in-item").getByRole("button", { name: "Pad a sketch…" })).toBeVisible();
  await expect(items).not.toContainText("ECC83");
  // The dropdown: the cube alone under This project; the rest under All (no more "Other items in Files", D0106).
  expect(await optionIds(page)).toEqual(["e2e-proj-cube"]);
  await page.keyboard.press("Escape"); // close it
  // The filter filters within the open item: sketches by title.
  await items.getByLabel("Filter the open cell's features, refs and sketches").fill("hole");
  await expect(open.locator(".nl-sk-item", { hasText: "Hole" })).toBeVisible();
  await expect(open.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" })).toHaveCount(0);
  await items.getByLabel("Filter the open cell's features, refs and sketches").fill("");

  // Named by you: the renamed top only, not the cube's auto-named faces (Niulang D0110).
  const named = items.getByTestId("named-by-you");
  await expect(named).toContainText("Top face");
  await expect(named).not.toContainText("Block side");
  // Its card: what uses it (Bore is sketched on it, D0082).
  await named.locator(".nl-trow", { hasText: "Top face" }).click();
  await expect(page.getByTestId("face-card").getByTestId("card-used-by")).toContainText("Bore (Pocket 1)");
  await page.keyboard.press("Escape");

  // A picked face in 3D: its card with its ref and Rename (off the bore, on the cube's top or a side).
  await page.getByRole("button", { name: "Fit view" }).click();
  const box = (await page.getByTestId("viewer").boundingBox())!;
  await page.mouse.click(box.x + box.width / 2 + box.width * 0.06, box.y + box.height / 2 + box.height * 0.06);
  const picked = page.getByTestId("face-card");
  await expect(picked).toContainText(/Plane, facing/);
  await expect(picked.locator(".nl-ref").first().getByRole("button", { name: "Rename" })).toBeVisible();

  // Item 1, the ECC83 project: both assemblies, the board, both enclosures; no cube. Items: only the open one.
  await keep(ECC83);
  await page.goto("/?item=ecc83-in-enclosure");
  await loaded(page);
  expect((await optionIds(page)).sort()).toEqual(ECC83);
  await page.keyboard.press("Escape");
  await expect(open).toHaveAttribute("data-item", "ecc83-in-enclosure");
  // The pane names its cell in the kind button's data-cell since batch 34 d1 (the name box went; batch 35 z1).
  await expect(page.getByTestId("item-header")).toHaveAttribute("data-cell", "ECC83 board in its enclosure");
  await expect(items).not.toContainText("ECC83 board in the bad enclosure");
  await expect(items).not.toContainText("Project demo cube");
  // Item 12, the enclosure: its named standoffs and lid face are still there.
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  for (const t of ["Standoff 1", "Standoff 2", "Lid inner face"]) await expect(items.getByTestId("named-by-you").locator(".nl-trow", { hasText: t }).first()).toBeVisible();
});
