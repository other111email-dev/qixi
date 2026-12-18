/**
 * Batch 26 group C (Niulang 0221, 0223): no top-bar cell dropdown; Find a cell… and Add a cell… in the Workspace; each
 * 3D window has a white row with its cell pill; the 3D button opens a second 3D window, and two windows show two cells,
 * each with its own feature pane (N3); the pane folds away in a narrow window (d5b) and for a one-entry cell (d6); the
 * trees have their icons (d10).
 * Run: cd tests/e2e && npx playwright test -c niulang/playwright.config.ts --workers=1 cell-find.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { cellRow, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const session = (actor: Record<string, string>) => connectSession(`ws://localhost:${PORT}/rpc`, actor as never, WebSocket as never) as unknown as Promise<{ call(m: string, p: unknown): Promise<unknown>; close(): void }>;
const block = (w: number) => ({ title: `Rectangle ${w}`, plane: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, elements: [
  { id: "bottom", type: "line", from: [0, 0], to: [w, 0] }, { id: "right", type: "line", from: [w, 0], to: [w, 10] },
  { id: "top", type: "line", from: [w, 10], to: [0, 10] }, { id: "left", type: "line", from: [0, 10], to: [0, 0] },
] });
const opened = (page: Page, id: string) => expect(page).toHaveURL(new RegExp(`item=${id}`), { timeout: 30_000 });
const win = (page: Page, slot: number) => page.locator(`[data-testid="view-window"][data-slot="${slot}"]`);
const pane = (page: Page, slot: number) => win(page, slot).getByTestId("feature-pane");

test.beforeAll(async () => {
  const ben = await session({ kind: "human", id: "Ben" });
  // Once per server (a worker restarted after a failure runs this again).
  const have = (await ben.call("niulang.items.list", {})) as { id: string }[];
  if (have.some((i) => i.id === "e2e-find-three")) return ben.close();
  // One entry (a single pad): d6.
  await ben.call("niulang.feature.add", { item: "e2e-find-one", itemTitle: "Find one block", feature: { feature: "pad", title: "Body", sketch: block(30), length: 2 } });
  // Three entries, with a fillet (a drawn icon, d10).
  const add = (feature: unknown) => ben.call("niulang.feature.add", { item: "e2e-find-three", itemTitle: "Find three block", feature });
  await add({ feature: "pad", title: "Body", sketch: block(20), length: 20 });
  await add({ feature: "pad", title: "Second", sketch: { ...block(10), plane: { origin: [0, 0, 20], normal: [0, 0, 1], xDir: [1, 0, 0] } }, length: 5 });
  await add({ feature: "fillet", title: "Round", radius: 1, edges: [{ between: ["ref-e2e-find-three-pad-1-side-left", "ref-e2e-find-three-pad-1-side-bottom"] }] });
  // One entry (d6): an assembly of one part, no mates.
  await ben.call("niulang.assembly.create", { title: "Find one assembly", id: "e2e-find-asm", parts: [{ item: "e2e-find-one" }] });
  ben.close();
});

test("no cell dropdown in the bar; Find a cell… adds a cell to the Workspace (batch 30 e6), its row opens it; Create \"…\"… fills Add a cell", async ({ page }) => {
  test.setTimeout(180_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  // The bar: Files, the name, 3D, Draw, Library; no "Open a cell… ▾".
  const bar = page.locator("header.bar");
  await expect(bar.getByTestId("new-3d")).toHaveText("3D");
  await expect(page.locator('button[aria-haspopup="listbox"][aria-label="Cell"]')).toHaveCount(0);
  // The 3D window's white row: its cell as a pill.
  await expect(win(page, 0).getByTestId("cell-pill")).toContainText("Find three block");

  const tree = await showWorkspace(page);
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await expect(find).toHaveAttribute("placeholder", "Find a cell…");
  await find.fill("find one block");
  const list = page.locator('[role="listbox"][aria-label="Find a cell: matches"]');
  await expect(list.locator('[role="option"][data-value="e2e-find-one"]')).toBeVisible();
  await expect(list.locator('[data-section="actions"]')).toHaveText([`Create "find one block"…`, "Add a cell…"]);
  await page.keyboard.press("Enter");
  // It joins the Workspace; the 3D window keeps its cell (batch 30 e6, Niulang 0228).
  await expect(cellRow(page, "Find one block")).toBeVisible();
  await page.waitForTimeout(500);
  await expect(win(page, 0).getByTestId("cell-pill")).toContainText("Find three block");
  // A click on its row opens it.
  await cellRow(page, "Find one block").click();
  await opened(page, "e2e-find-one");
  await expect(win(page, 0).getByTestId("cell-pill")).toContainText("Find one block");

  // Create "…"…: the Add a cell form with the name in it.
  await find.fill("Tube bracket");
  await list.locator('[data-value="create"]').click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("Tube bracket");
  for (const w of ["New", "Import a STEP file"]) await expect(form.getByRole("radio", { name: w, exact: true })).toBeVisible();
  for (const k of ["Part", "Assembly", "Sheet-metal part"]) await expect(form.getByRole("radio", { name: k, exact: true })).toBeVisible();
  // An assembly: made and in the Workspace, not opened (batch 30 e6).
  await form.getByRole("radio", { name: "Assembly", exact: true }).click();
  await form.getByRole("button", { name: "Create" }).click();
  await expect(form).toHaveCount(0);
  await expect(cellRow(page, "Tube bracket")).toBeVisible();
  await expect(win(page, 0).getByTestId("cell-pill")).toContainText("Find one block");
  // The purple link under the cells opens the form empty; Esc closes it.
  await tree.getByRole("button", { name: "Add a cell…" }).click();
  await expect(form.getByLabel("Name", { exact: true })).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("the 3D button: a second 3D window on a second cell, each with its own feature pane (N3)", async ({ page }) => {
  test.setTimeout(180_000);
  await page.setViewportSize({ width: 1800, height: 900 });
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  await expect(pane(page, 0).getByTestId("open-item")).toHaveAttribute("data-item", "e2e-find-three");

  // 3D: a new, empty window with its search focused.
  await page.getByTestId("new-3d").click();
  const box = win(page, 1).getByRole("combobox", { name: "Open a cell in this window" });
  await expect(box).toBeFocused();
  await page.keyboard.type("find one block");
  await page.keyboard.press("Enter");
  await expect(win(page, 1)).toHaveAttribute("data-cell", "e2e-find-one");
  await expect(win(page, 1).getByTestId("cell-pill")).toContainText("Find one block");
  // The first window still shows its own cell and features.
  await expect(win(page, 0)).toHaveAttribute("data-cell", "e2e-find-three");
  await expect(pane(page, 0).getByTestId("open-item")).toHaveAttribute("data-item", "e2e-find-three");
  await expect(pane(page, 1).getByTestId("open-item")).toHaveAttribute("data-item", "e2e-find-one");
  // The second is in front; a click in the first brings it to the front, and the Workspace follows it.
  await expect(win(page, 1)).toHaveAttribute("data-front", "true");
  await win(page, 0).getByTestId("cell-row").click();
  await expect(win(page, 0)).toHaveAttribute("data-front", "true");
  await expect(win(page, 1)).toHaveAttribute("data-front", "false");

  // Both panes open (a part being modelled keeps its pane, even with one pad).
  await expect(pane(page, 0)).toHaveAttribute("data-open", "true");
  await expect(pane(page, 1)).toHaveAttribute("data-open", "true");
  // d6: a one-entry cell (an assembly of one part) opens with its pane folded; the › strip opens it.
  await win(page, 1).getByTestId("cell-pill").click();
  await page.keyboard.type("find one assembly");
  await page.keyboard.press("Enter");
  await expect(win(page, 1)).toHaveAttribute("data-cell", "e2e-find-asm");
  await expect(pane(page, 1)).toHaveAttribute("data-open", "false");
  await pane(page, 1).getByRole("button", { name: "Show the features" }).click();
  await expect(pane(page, 1)).toHaveAttribute("data-open", "true");

  // Closing the second window and pressing 3D again gives an empty window, not the old cell.
  await page.locator(".dv-groupview").filter({ has: win(page, 1) }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(win(page, 1)).toHaveCount(0);
  await expect(win(page, 0)).toHaveAttribute("data-front", "true");
  await page.getByTestId("new-3d").click();
  await expect(win(page, 1)).toHaveAttribute("data-cell", "");
  await expect(win(page, 1).getByRole("combobox", { name: "Open a cell in this window" })).toBeFocused();
});

test("d5b: the feature pane folds away in a narrow 3D window and comes back when wider", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.setViewportSize({ width: 760, height: 800 });
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  const w = await win(page, 0).evaluate((el) => el.clientWidth);
  expect(w).toBeLessThan(500);
  await expect(pane(page, 0)).toHaveAttribute("data-open", "false");
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(pane(page, 0)).toHaveAttribute("data-open", "true");
  // Folded by the person, it stays folded when wider.
  await pane(page, 0).getByRole("button", { name: "Hide the features" }).click();
  await page.setViewportSize({ width: 760, height: 800 });
  await page.setViewportSize({ width: 1600, height: 900 });
  await expect(pane(page, 0)).toHaveAttribute("data-open", "false");
});

test("d10: icons in the Workspace and the feature tree, words elsewhere", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 900 });
  await page.addInitScript(() => { localStorage.setItem("niulang.theme", "light"); localStorage.setItem("niulang.featurePane.3d", "open"); });
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  await showWorkspace(page);
  await expect(cellRow(page, "Find three block").locator(".items-ic")).toHaveText("🧊");
  const tree = pane(page, 0).getByTestId("feature-tree");
  await expect(tree.locator(".nl-feat", { hasText: "Body" }).first().locator(".nl-ic")).toHaveText("🧱");
  await expect(tree.locator(".nl-feat", { hasText: "Round" }).locator('.nl-ic svg[aria-label="fillet"]')).toBeVisible();
  // Words only in the bar.
  await expect(page.locator("header.bar").getByTestId("new-3d")).toHaveText("3D");
});

test("batch 31 f6: a new, empty 3D window's search closes on Esc and a click elsewhere; its pill opens it again, Esc gives it the focus", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  await page.getByTestId("new-3d").click();
  const box = win(page, 1).getByRole("combobox", { name: "Open a cell in this window" });
  await expect(box).toBeFocused();
  // Esc: the search closes, the pill ("No cell open") is back and has the focus.
  await page.keyboard.press("Escape");
  await expect(box).toHaveCount(0);
  const pill = win(page, 1).getByTestId("cell-pill");
  await expect(pill).toContainText("No cell open");
  await expect(pill).toBeFocused();
  // The pill opens it again; a click elsewhere (the other window's row) closes it.
  await pill.click();
  await expect(box).toBeFocused();
  await win(page, 0).getByTestId("cell-row").click();
  await expect(box).toHaveCount(0);
  await expect(pill).toContainText("No cell open");
  // Review fix 2: Close beside the field (the pill's second click) closes it and gives the pill the focus.
  await pill.click();
  await expect(box).toBeFocused();
  await win(page, 1).getByTestId("cell-search-close").click();
  await expect(box).toHaveCount(0);
  await expect(pill).toBeFocused();
  // Leave one 3D window, as the page started (the layout is the page's; nothing on the server changed).
  await page.locator(".dv-groupview").filter({ has: win(page, 1) }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(win(page, 1)).toHaveCount(0);
});

test("batch 31 f6 review fix 1: a new 3D window's search that lost the focus without a click still closes on a click elsewhere", async ({ page }) => {
  test.setTimeout(120_000);
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=e2e-find-three");
  await opened(page, "e2e-find-three");
  await page.getByTestId("new-3d").click();
  const box = win(page, 1).getByRole("combobox", { name: "Open a cell in this window" });
  await expect(box).toBeFocused();
  // The focus leaves the field with no click (as the dock can take it), and the next click comes within the first moments.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await win(page, 0).getByTestId("cell-row").click();
  await expect(box).toHaveCount(0);
  await expect(win(page, 1).getByTestId("cell-pill")).toContainText("No cell open");
  await page.locator(".dv-groupview").filter({ has: win(page, 1) }).getByRole("button", { name: "Close", exact: true }).click();
  await expect(win(page, 1)).toHaveCount(0);
});
