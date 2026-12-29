/**
 * w1 (batch 34, Qixi Q0029): Niulang's Workspace tree shows a cell's views only, the same rows as Zhinü's (mockup
 * workspace-tree-batch-34.html revision 2).
 *  - Under a part: 3D (and Drawing when it has one), then Add a view…; no Sketches, Drawings, Measurements or
 *    Whiteboards rows, no "Knowledge base" section; views have no children.
 *  - Add a view… → Drawing makes the part's drawing and opens its window; the row becomes Drawing.
 *  - A Zhinü view of a cell says "in Zhinü".
 * Screenshots go to $W1_SHOTS when set.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5860 npx playwright test -c niulang/playwright.config.ts --workers=1 b34-w1-workspace-views.spec.ts
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellRow, keepInWorkspace, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env["W1_SHOTS"];
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, { kind: "human", id: "Ben" } as never, WebSocket as never) as unknown as Promise<Call>;
const plane = { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] };
const plate = { title: "Plate 30 × 10", plane, elements: [
  { id: "bottom", type: "line", from: [-15, -5], to: [15, -5] }, { id: "right", type: "line", from: [15, -5], to: [15, 5] },
  { id: "top", type: "line", from: [15, 5], to: [-15, 5] }, { id: "left", type: "line", from: [-15, 5], to: [-15, -5] },
] };
const ITEM = "e2e-w1-plate";

test("a part's rows are its views; Add a view… makes a drawing; no whiteboards or knowledge base section", async ({ page }) => {
  test.setTimeout(180_000);
  const c = await session();
  await c.call("niulang.feature.add", { item: ITEM, itemTitle: "W1 plate", feature: { feature: "pad", title: "Plate", sketch: plate, length: 4 } });
  const items = (await c.call("niulang.items.list", {})) as { id: string; title: string; views?: string[] }[];
  // A cell with a Zhinü view to show "in Zhinü" (the fixture's board has its schematic), when there is one.
  const zh = items.find((i) => i.views?.some((v) => v === "schematic" || v === "symbol" || v === "layout"));
  c.close();
  await keepInWorkspace([ITEM, ...(zh ? [zh.id] : [])]);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto(`/?item=${ITEM}`);
  await expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
  const tree = await showWorkspace(page);
  await expect(cellRow(page, "W1 plate")).toBeVisible({ timeout: 30_000 });
  const under = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="W1 plate"])').first();
  const views = under.locator('[role="treeitem"][aria-level="2"]');
  // Its views, then 📖 Knowledge (Qixi Q0043, batch 38 b6: the cell's wiki, its own row, not a view).
  await expect(views).toHaveCount(2);
  await expect(views.first()).toHaveAttribute("aria-label", /^3D/);
  await expect(views.nth(1)).toHaveAttribute("aria-label", "Knowledge");
  await expect(tree).not.toContainText("Whiteboards");
  await expect(tree).not.toContainText("Knowledge base");
  await expect(tree).not.toContainText("Sketches");
  await expect(tree.locator('[role="treeitem"][aria-level="3"]')).toHaveCount(0);
  if (zh) await expect(tree.locator(`[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="${zh.title}"])`).first()).toContainText("in the main window");
  if (SHOTS) await page.locator(".nl-workspace").screenshot({ path: `${SHOTS}/niulang-tree.png` });

  // Add a view… → Drawing: the drawing window opens, and the row turns into Drawing.
  await under.getByTestId("tree-link-add-view").click();
  await page.locator(".ctx-menu").getByRole("menuitem", { name: "Drawing" }).click();
  await expect(page.getByTestId("drawing-window")).toBeVisible({ timeout: 60_000 });
  await expect(under.getByRole("treeitem", { name: /^Drawing/ })).toBeVisible({ timeout: 30_000 });
  // Add a view… stays: a whiteboard can still be added (Qixi Q0031, batch 35 t8), Drawing no longer offered.
  await under.getByTestId("tree-link-add-view").click();
  await expect(page.locator(".ctx-menu").getByRole("menuitem", { name: "Whiteboard" })).toBeVisible();
  await expect(page.locator(".ctx-menu").getByRole("menuitem", { name: "Drawing" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await expect(page.locator(".ctx-menu")).toHaveCount(0);
  if (SHOTS) await page.locator(".nl-workspace").screenshot({ path: `${SHOTS}/niulang-tree-drawing.png` });
});
