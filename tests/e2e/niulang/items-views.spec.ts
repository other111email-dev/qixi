/**
 * Niulang's workspace and the feature pane (batch 25 L9 and c16, Niulang 0218, 0219; before: batch 24's Items views,
 * Niulang D0215).
 *  - The Files window is open at first (batch 34 d1); the Files button opens one window with two tabs, Workspace and Files; closed and opened again, both are back, on
 *    the tab last used. No Workspace / Items button on the bar.
 *  - The workspace is the shared tree (Zhinü's look): each cell a row of its own with its views under it (Q0029;
 *    rewritten in batch 35 z1), name only, the kind on hover. A click opens the cell in 3D (also with the 3D window
 *    closed). Whiteboards are a cell view since batch 35 t8 (Q0031): its specs test them.
 *  - Right-click: New assembly… / Add to <assembly> on a part, Add a part… on an assembly.
 *  - The feature pane is in the 3D window, on its left: the open cell's features; it collapses to a thin strip,
 *    remembered after a reload. The chat's bar shows "Chat", not the cell.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5240 npx playwright test -c niulang/playwright.config.ts items-views --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { cellMenu, cellRow, keepInWorkspace, openFilesWindow, setWorkspace, showWorkspace } from "./workspace.ts";

const loaded = async (page: Page) => expect(page.getByTestId("viewer")).not.toHaveAttribute("data-loaded", "0", { timeout: 60_000 });
const light = (page: Page) => page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
// The ECC83 assembly in Ben's Workspace (batch 30 e3: the Workspace is the person's list, not the open cell's project).
let wsBefore: string[] | undefined;
test.beforeEach(async () => void (wsBefore = await keepInWorkspace(["ecc83-in-enclosure"])));
test.afterEach(async () => {
  if (wsBefore) await setWorkspace(wsBefore).catch(() => undefined);
  wsBefore = undefined;
});

test("Files: one window, Workspace and Files tabs; closed and opened again, both back on the last tab; no Workspace button", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const bar = page.locator("header.bar");
  // 3D is back in the bar since batch 26 d14 (a new 3D window); Workspace, Items and Whiteboards aren't.
  for (const name of ["Workspace", "Items", "Whiteboards"]) await expect(bar.getByRole("button", { name, exact: true })).toHaveCount(0);
  const tabs = page.getByRole("tablist", { name: "Workspace and Files" });
  // Open at first, as in Zhinü (batch 34 d1/t5).
  await expect(tabs).toBeVisible();
  await openFilesWindow(page);
  await expect(tabs.getByRole("tab")).toHaveText(["Workspace", "Files"]);
  // One dock window holds both (they can't be dragged apart).
  await expect(page.locator(".dv-groupview", { has: tabs }).locator(".dv-tab")).toHaveCount(1);
  await tabs.getByRole("tab", { name: "Workspace" }).click();
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeVisible();
  // Close it with the window's Close, then Files on the bar: both tabs, on Workspace (the last used).
  await page.locator(".dv-groupview", { has: tabs }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(tabs).toHaveCount(0);
  await bar.getByRole("button", { name: "Show files", exact: true }).click();
  await expect(tabs.getByRole("tab")).toHaveText(["Workspace", "Files"]);
  await expect(tabs.getByRole("tab", { name: "Workspace" })).toHaveAttribute("aria-selected", "true");
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeVisible();
  // Files: the knowledge base's files, in the same window.
  await tabs.getByRole("tab", { name: "Files" }).click();
  await expect(page.locator(".nl-explorer")).toContainText("Knowledge base");
  await expect(page.getByRole("tree", { name: "Workspace" })).toBeHidden();
  // Remembered across a reload.
  await page.reload();
  await openFilesWindow(page);
  await expect(page.getByRole("tablist", { name: "Workspace and Files" }).getByRole("tab", { name: "Files" })).toHaveAttribute("aria-selected", "true");
});

// Rewritten in batch 35 z1: since batch 34 w1 (Qixi Q0029) every Workspace cell is a row of its own with its views
// under it; an assembly's parts aren't nested under it any more (its assembly window lists them).
test("the workspace: each cell a row of its own, name only, kind on hover, its views under it; a click opens the cell in 3D", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const tree = await showWorkspace(page);
  const asm = cellRow(page, "ECC83 board in its enclosure");
  await expect(asm).toHaveAttribute("title", /^Assembly · /);
  await expect(asm).toHaveAttribute("aria-level", "1");
  // The open cell is a top-level row too (marked), not under its assembly; rows under a cell are its views only.
  await expect(tree.locator(".items-row.on")).toContainText("ECC83 enclosure");
  await expect(tree.locator('[role="treeitem"][aria-level="2"]', { hasText: "ECC83 enclosure" })).toHaveCount(0);
  const asmViews = tree.locator('[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="ECC83 board in its enclosure"])').first().locator('[role="treeitem"][aria-level="2"]');
  const labels = (await asmViews.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""))).join("|");
  for (const gone of ["ECC83 enclosure", "Sketches", "Drawings", "Measurements", "Whiteboards"]) expect(labels).not.toContain(gone);
  // No feature, sketch or button rows in the workspace: those are the 3D window's.
  await expect(tree.locator(".nl-feat")).toHaveCount(0);
  await expect(page.getByRole("tabpanel", { name: "Workspace" }).getByRole("button", { name: /Pad a sketch|New assembly/ })).toHaveCount(0);
  // Close the 3D window; a click on the assembly opens it in 3D again, on that cell.
  const view = page.locator(".dv-groupview", { has: page.getByTestId("viewer") });
  await view.getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.getByTestId("viewer")).toHaveCount(0);
  await asm.click();
  await expect(page.getByTestId("viewer")).toBeVisible();
  await expect(page).toHaveURL(/item=ecc83-in-enclosure/);
  await loaded(page);
  await expect(page.getByTestId("item-header")).toHaveAttribute("data-cell", "ECC83 board in its enclosure");
  // For the report (WS_SHOTS=<dir>): the workspace window, light and dark, beside Zhinü's (files-window.spec.ts).
  if (process.env["WS_SHOTS"]) {
    const win = page.locator(".dv-groupview", { has: page.getByRole("tablist", { name: "Workspace and Files" }) });
    for (const theme of ["light", "dark"] as const) {
      await page.locator("header.bar").getByRole("combobox", { name: "Theme" }).selectOption(theme);
      await showWorkspace(page);
      await win.screenshot({ path: `${process.env["WS_SHOTS"]}/niulang-workspace-${theme}.png` });
      await page.screenshot({ path: `${process.env["WS_SHOTS"]}/niulang-window-${theme}.png` });
    }
  }
});

test("the workspace's right-click: New assembly… on a part, Add a part… on an assembly, Add to <assembly>", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await showWorkspace(page);
  await cellRow(page, "ECC83 enclosure").click({ button: "right" });
  const menu = page.getByRole("menu");
  await expect(menu.getByRole("menuitem")).toContainText(["Open in 3D", "New assembly…"]);
  await expect(menu.getByRole("menuitem", { name: "Add to ECC83 board in its enclosure" })).toBeVisible();
  await menu.getByRole("menuitem", { name: "New assembly…" }).click();
  const form = page.getByRole("form", { name: "New assembly" });
  await expect(form.getByRole("button", { name: "ECC83 enclosure", exact: true })).toHaveAttribute("aria-pressed", "true");
  await form.getByRole("button", { name: "Close" }).click();
  await cellRow(page, "ECC83 board in its enclosure").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Add a part…" }).click();
  const add = page.getByRole("form", { name: "Add a part" });
  await expect(add).toContainText("Add a part to ECC83 board in its enclosure");
  await add.getByRole("button", { name: "Close" }).click();
});

// "Whiteboards: the open cell's under it, the knowledge base's at the bottom" was removed in batch 35 z1: batch 34 w1
// took every Whiteboards row and the Knowledge base section out of the tree (Q0029; b34-w1-workspace-views checks they
// are gone), and batch 35 t8 makes a whiteboard a view of a cell with no knowledge base whiteboards (Q0031) and owns
// its tests.

test("the feature pane: in the 3D window on its left, the open cell's features; collapses to a strip, remembered", async ({ page }) => {
  await light(page);
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  const view = page.locator(".dv-groupview", { has: page.getByTestId("viewer") });
  const pane = view.getByRole("complementary", { name: "Features" });
  await expect(pane.getByTestId("item-header")).toHaveAttribute("data-cell", "ECC83 enclosure");
  await expect(pane.getByTestId("named-by-you")).toContainText("Standoff 1");
  // On the view's left.
  const [pb, vb] = [(await pane.boundingBox())!, (await page.getByTestId("viewer").boundingBox())!];
  expect(pb.x + pb.width).toBeLessThanOrEqual(vb.x + 1);
  await pane.getByRole("button", { name: "Hide the features" }).click();
  await expect(view.getByRole("button", { name: "Show the features" })).toBeVisible();
  await expect(view.getByTestId("item-header")).toHaveCount(0);
  await page.reload();
  await loaded(page);
  await expect(page.getByRole("button", { name: "Show the features" })).toBeVisible();
  await page.getByRole("button", { name: "Show the features" }).click();
  await expect(page.getByTestId("item-header")).toHaveAttribute("data-cell", "ECC83 enclosure");
  // The chat's bar: "Chat", not the cell (L9: no cell, no "Now on:").
  await expect(page.locator(".dv-tab .chat-tab")).not.toContainText("ECC83");
  await expect(page.locator(".chat-tab-where")).toHaveCount(0);
});

/**
 * New part… and New assembly… (the dropdown's actions until batch 26 d14): New part is Add a cell's New → Part (Pad a
 * sketch with the name in it); New assembly… is a Workspace cell's right-click.
 */
async function newCell(page: Page, kind: "new-part" | "new-assembly") {
  if (kind === "new-assembly") return cellMenu(page, "ECC83 enclosure", "New assembly…");
  const tree = await showWorkspace(page);
  await tree.getByRole("button", { name: "Add a cell…" }).click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await form.getByLabel("Name", { exact: true }).fill("Fresh part");
  await form.getByRole("button", { name: "Create" }).click();
}

test("review fixes: New part… with the pane collapsed; New assembly… with Files closed; New assembly… after Add a part…", async ({ page }) => {
  await light(page);
  await page.addInitScript(() => localStorage.setItem("niulang.featurePane.3d", "closed"));
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  // The pane starts collapsed; New part… opens it on Pad a sketch's form (the form isn't remounted on the way).
  await expect(page.getByRole("button", { name: "Show the features" })).toBeVisible();
  await newCell(page, "new-part");
  const pad = page.getByRole("form", { name: "Pad a sketch" });
  await expect(pad).toBeVisible();
  // Collapse and expand: the half-filled form is still there.
  const field = pad.locator("input").first();
  await field.fill("77");
  await page.getByRole("button", { name: "Hide the features" }).click();
  await page.getByRole("button", { name: "Show the features" }).click();
  await expect(page.getByRole("form", { name: "Pad a sketch" }).locator("input").first()).toHaveValue("77");

  // New assembly… (a cell's right-click in the Workspace): the form under the workspace.
  await page.goto("/?item=ecc83-enclosure");
  await loaded(page);
  await newCell(page, "new-assembly");
  const form = page.getByRole("form", { name: "New assembly" });
  await expect(form).toBeVisible();
  await form.getByRole("button", { name: "Close" }).click();

  // Add a part… on an assembly, then New assembly…: that assembly can be picked again.
  await cellRow(page, "ECC83 board in its enclosure").click({ button: "right" });
  await page.getByRole("menu").getByRole("menuitem", { name: "Add a part…" }).click();
  await page.getByRole("form", { name: "Add a part" }).getByRole("button", { name: "Close" }).click();
  await newCell(page, "new-assembly");
  await expect(form.getByRole("button", { name: "ECC83 board in its enclosure", exact: true })).toBeVisible();
  await form.getByRole("button", { name: "Close" }).click();
});
