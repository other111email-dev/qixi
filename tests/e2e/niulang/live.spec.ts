/**
 * Windows follow outside changes, and one open item for every window (batch 14 items 1 and 5; Niulang D0052–D0054).
 *  - An agent makes a part through the command API while the page is open: it appears in Items within seconds,
 *    lit as new, with no reload. The agent constrains its sketch: the badge goes from "16 free" to fewer, alone.
 *  - Ben's screenshot case: open the ECC83 enclosure, pick the demo cube in Items → 3D and Details are the cube's
 *    (its feature tree with the pad and pocket proposals, ✓ / ✕); back to the enclosure → it comes back; the same
 *    through the top bar's dropdown and through `?item=`.
 * Written in the daytime (no Playwright runs then); the coordinator runs it with the night's e2e.
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 live.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { pickDesign } from "../design-picker.ts";
import { cellRow, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const agent = { kind: "agent", id: "e2e-agent", model: "claude-opus-5-5", provider: "e2e (not an AI)", onBehalfOf: "Ben" };
// A 20 mm square with no constraints (16 free), as the chat made the demo cube's.
const square = { title: "Rectangle 20 × 20", elements: [
  { id: "bottom", type: "line", from: [-10, -10], to: [10, -10] }, { id: "right", type: "line", from: [10, -10], to: [10, 10] },
  { id: "top", type: "line", from: [10, 10], to: [-10, 10] }, { id: "left", type: "line", from: [-10, 10], to: [-10, -10] },
] };
const hole = { title: "Hole", plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [{ id: "c", type: "circle", center: [0, 0], radius: 3 }] };
const loaded = (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });

test("Niulang: an agent's new part appears without reload, and its sketch badge follows the agent's constraints", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await page.locator('[data-files-tab="files"]').click();
  const g = await session(agent);
  await g.call("niulang.feature.add", { item: "e2e-live-cube", itemTitle: "Live demo cube", feature: { feature: "pad", sketch: square, length: 20 }, reason: "a demo part" });
  // No reload: the workspace lists it within seconds under "New in the knowledge base", marked new (it isn't the open
  // cell's project, so that's the only place it shows besides Files; Niulang D0077, batch 25 L9).
  // The Files window open on its Files tab (it starts open since batch 34 d1): the Files button counts it (batch 25
  // review), and opens on the workspace.
  await expect(page.getByTestId("files-badge")).toHaveText("1", { timeout: 5_000 });
  const tree = await showWorkspace(page);
  await expect(page.getByTestId("files-badge")).toHaveCount(0);
  const row = cellRow(page, "Live demo cube");
  await expect(row).toBeVisible({ timeout: 5_000 });
  await expect(row).toContainText("new");
  await expect(tree).toContainText("New in the knowledge base");

  // Open it; its sketch badge says 16 free. The agent constrains it; the badge changes without a click.
  await row.click();
  // Its sketch is nested under the pad that uses it (folded by default, Niulang D0111): unfold it.
  await page.locator(".nl-feat .nl-fold").first().click();
  const badge = page.locator(".nl-sk-item", { hasText: "Rectangle 20 × 20" }).locator(".badge");
  await expect(badge).toHaveText("16 free", { timeout: 30_000 });
  const sketches = (await g.call("niulang.sketch.list", { item: "e2e-live-cube" })) as { id: string; title: string }[];
  const id = sketches.find((s) => s.title.startsWith("Rectangle"))!.id;
  await g.call("niulang.sketch.edit", { sketch: id, ops: ["bottom.end right.start", "right.end top.start", "top.end left.start", "left.end bottom.start"].map((p) => ({ op: "constrain", constraint: { type: "coincident", refs: p.split(" ") } })) });
  await expect(badge).not.toHaveText("16 free", { timeout: 5_000 });
  await expect(badge).toHaveText("8 free");

  // A feature the agent adds to the open part shows in the tree as a proposal, and in 3D, without a reload.
  await g.call("niulang.feature.add", { item: "e2e-live-cube", feature: { feature: "pocket", sketch: hole, type: "through-all" }, reason: "the hole" });
  await expect(page.locator(".nl-feat", { hasText: "Pocket" })).toBeVisible({ timeout: 10_000 });
  g.close();
});

test("Niulang: picking an item switches 3D, Items' header and the feature tree, through the dropdown and the URL", async ({ page }) => {
  test.setTimeout(240_000);
  const g = await session(agent);
  await g.call("niulang.feature.add", { item: "e2e-switch-cube", itemTitle: "Switch demo cube", feature: { feature: "pad", sketch: square, length: 20 }, reason: "a demo part" });
  await g.call("niulang.feature.add", { item: "e2e-switch-cube", feature: { feature: "pocket", sketch: hole, type: "through-all" }, reason: "the hole" });
  g.close();
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  // The Details window went (Niulang D0109): the cell pill names the open cell (the pane's name box went, batch 34 d1).
  const head = page.getByTestId("item-header");
  await expect(head).toHaveAttribute("data-cell", "ECC83 enclosure");
  await expect(page.locator(".nl-tools .chip", { hasText: "lid" })).toBeVisible();

  const isCube = async () => {
    await expect(head).toHaveAttribute("data-cell", "Switch demo cube", { timeout: 30_000 });
    // 3D: the cube's one body, not the enclosure's base and lid (no chips for one body).
    await expect(page.locator(".nl-tools .chip", { hasText: "lid" })).toHaveCount(0);
    await expect.poll(() => page.evaluate(() => (window as unknown as { niulangTest: { model(): { id: string } } }).niulangTest.model()?.id), { timeout: 30_000 }).toBe("e2e-switch-cube");
    // The feature tree: pad and pocket, both the agent's proposals with ✓ / ✕ (batch 14 item 5).
    for (const t of ["Pad", "Pocket"]) {
      const r = page.locator(".nl-feat", { hasText: t });
      await expect(r).toBeVisible();
      await expect(r.getByRole("button", { name: /keep|✓/i })).toBeVisible();
      await expect(r.getByRole("button", { name: /drop|✕/i })).toBeVisible();
    }
  };
  const isEnclosure = async () => {
    await expect(head).toHaveAttribute("data-cell", "ECC83 enclosure", { timeout: 30_000 });
    await expect(page.locator(".nl-tools .chip", { hasText: "lid" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId("named-by-you")).toContainText("Standoff 1");
  };

  // The dropdown: within the enclosure's project (batch 15 item 1, Niulang D0077), the assembly, then back.
  await pickDesign(page, "ecc83-in-enclosure", "Cell");
  await expect(head).toHaveAttribute("data-cell", "ECC83 board in its enclosure", { timeout: 30_000 });
  await expect(page).toHaveURL(/item=ecc83-in-enclosure/);
  await pickDesign(page, "ecc83-enclosure", "Cell");
  await isEnclosure();
  // The URL (the cube is another project: not in the dropdown, in Files), and Back.
  await page.goto("/?item=e2e-switch-cube");
  await isCube();
  await page.goBack();
  await isEnclosure();
  // An item that isn't there: every window says so instead of showing the last one.
  await page.goto("/?item=no-such-item");
  await expect(page.getByTestId("view-note")).toContainText('no cell "no-such-item"');
  await expect(page.getByTestId("open-item")).toContainText('no cell "no-such-item"');
});
