/**
 * Batch 30 group W (Zhinü D0500): the Workspace in Zhinü.
 *  - e4: every Workspace cell has a ▸; a closed cell's tree is read from the knowledge base (`cell.outline`), never by
 *    opening it: its Schematic with its page count, its Whiteboards. The window's cell doesn't change; a click on its
 *    Schematic opens it. Twenty unfoldings open nothing (no `cell.open` from the page).
 *  - e5: Find a cell… lists Workspace, Recent, All and Actions with nothing typed; a window's pill too, and a pick from
 *    All there opens the cell in that window.
 *  - e6: adding a cell (Find a cell…, Add a cell…) only adds it: no window changes its cell, no "in Schematic" marker.
 * Screenshots go to $W_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5620 npx playwright test b30-w-workspace.spec.ts --workers=1
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["W_SHOTS"];
const LIST = '[role="listbox"][aria-label="Find a cell: matches"]';

async function prefs(patch: { workspace?: string[]; recent?: { id: string; at: string }[] }) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  // Zhinü's lists only: the server keeps the other apps'.
  await c.call("prefs.set", { prefs: { ...(patch.workspace ? { workspace: { cells: patch.workspace } } : {}), ...(patch.recent ? { recent: { zhinu: patch.recent } } : {}) } });
  c.close();
}
async function workspace(): Promise<string[]> {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const p = await c.call("prefs.get", {});
  c.close();
  return p.workspace?.cells ?? [];
}
async function open(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.schematic${byCell("data-cell", id)} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click();
}
// What this spec changes on the shared server is put back after it (review fix 8): Ben's Workspace and Recent, and the cell it makes.
let saved: { workspace?: string[]; recent?: { id: string; at: string }[] } = {};
const made: string[] = [];
test.beforeAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const p = await c.call("prefs.get", {});
  saved = { workspace: p.workspace?.cells ?? [], recent: p.recent?.zhinu ?? [] };
  c.close();
});
test.afterAll(async () => {
  await prefs(saved);
  if (!made.length) return;
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("files.delete", { paths: made, root: "kb", why: "b30-w spec cleanup", confirm: true }).catch(() => undefined);
  c.close();
});
const tree = (page: Page) => page.getByRole("tree", { name: "Workspace" });
/** The rows under a Workspace cell (its row and its tree), by the cell's name: not by order in the tree. */
const under = (page: Page, name: string) => tree(page).locator(`[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="${name}"])`).first();
const cellItem = (page: Page, name: string) => tree(page).getByRole("treeitem", { name: new RegExp(`^${name}(,|$)`) }).first();
/** The `cell.open` calls the page sends from now on. */
function countOpens(page: Page) {
  const n = { opens: 0 };
  page.on("websocket", (ws) => ws.on("framesent", (f) => { if (typeof f.payload === "string" && /"method":"(cell|design)\.open"/.test(f.payload)) n.opens++; }));
  return n;
}

test("e4: a closed cell expands from the knowledge base: Schematic with its pages, Whiteboards; its Schematic opens it", async ({ page }) => {
  await prefs({ workspace: ["fixture/rc_filter", "fixture/reused_sheet"] });
  const sent = countOpens(page);
  await open(page, "fixture/rc_filter");
  const before = sent.opens;
  const closed = cellItem(page, "reused_sheet");
  await expect(closed).toHaveAttribute("aria-expanded", "false");
  await closed.getByRole("button", { name: /^Unfold / }).click();
  await expect(closed).toHaveAttribute("aria-expanded", "true");
  const sch = under(page, "reused_sheet").getByRole("treeitem", { name: /^Schematic, .*3 pages/ });
  await expect(sch).toBeVisible({ timeout: 15_000 });
  // Views only since batch 34 w1 (Q0029): no Whiteboards row.
  await expect(under(page, "reused_sheet").getByRole("treeitem", { name: /^Whiteboards/ })).toHaveCount(0);
  // The window's cell didn't change, and nothing was opened.
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/rc_filter"));
  await expect(page.locator('.schematic:is([data-cell="fixture/reused_sheet"], [data-cell="reused_sheet"])')).toHaveCount(0);
  expect(sent.opens).toBe(before);
  // No marker says which window shows which cell.
  await expect(tree(page)).not.toContainText("in Schematic");
  if (SHOTS) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/e4-zhinu-closed-cell-expanded.png` });
  // Its Schematic opens it, in the window in front.
  await sch.click();
  await expect(page.locator('.schematic:is([data-cell="fixture/reused_sheet"], [data-cell="reused_sheet"])').first()).toBeVisible({ timeout: 30_000 });
});

test("e4: unfolding twenty cells loads no design", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const ids = (await c.call("cells.list", {})).map((d) => d.id).filter((id) => id.startsWith("fixture/")).slice(0, 20);
  c.close();
  expect(ids.length).toBeGreaterThan(5);
  await prefs({ workspace: ids });
  const sent = countOpens(page);
  await open(page, "fixture/rc_filter");
  const before = sent.opens;
  for (const id of ids.filter((x) => x !== "fixture/rc_filter")) {
    const row = tree(page).locator(`[role="treeitem"][aria-level="1"]`).filter({ hasText: new RegExp(`^.?${id.split("/").pop()}`) }).first();
    await row.getByRole("button", { name: /^Unfold / }).click();
  }
  await expect(tree(page).getByRole("treeitem", { name: /^Loading/ })).toHaveCount(0, { timeout: 30_000 });
  await page.waitForTimeout(500);
  expect(sent.opens).toBe(before);
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/rc_filter"));
});

test("e5: Find a cell… shows Workspace, Recent, All and Actions with nothing typed; the window pill's All opens there", async ({ page }) => {
  await prefs({ workspace: ["fixture/rc_filter"], recent: [{ id: "fixture/rc_filter", at: new Date().toISOString() }, { id: "fixture/buses", at: new Date(Date.now() - 61_000).toISOString() }] });
  await open(page, "fixture/rc_filter");
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  const list = page.locator(LIST);
  const groups = list.locator(".bar-drop-group");
  await expect(groups).toHaveText(["Workspace", "Recent", "All", "Actions", "Examples"]); // Examples last (Q0062)
  await expect(list.locator('[data-section="recent"]:is([data-value="fixture/buses"], [data-value="buses"])')).toContainText(/min ago|just now/);
  await expect(list.locator('[data-section="all"]').first()).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e5-zhinu-find-a-cell-empty.png` });
  // Typing: the same groups, filtered.
  await find.pressSequentially("buses");
  await expect(list.locator(".bar-drop-group")).toHaveText(["Recent", "Actions", "Examples"]); // the actions and examples stay whatever is typed
  await page.keyboard.press("Escape");
  // The window's pill: Recent and All too; a pick from All opens it in that window.
  await page.locator('.win-row[data-kind="schematic"]:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) .win-cell').click();
  const pill = page.locator('[role="listbox"][aria-label="Cells and pages"]');
  await expect(pill.locator(".bar-drop-group", { hasText: /^Recent$/ })).toHaveCount(1);
  await expect(pill.locator(".bar-drop-group", { hasText: /^All$/ })).toHaveCount(1);
  const target = pill.locator('[data-section="all"]:is([data-value="fixture/label_on_wire"], [data-value="label_on_wire"])');
  if (!(await target.isVisible())) await page.getByRole("combobox", { name: /Open a cell/ }).first().fill("label_on_wire");
  await pill.locator(':is([data-value="fixture/label_on_wire"], [data-value="label_on_wire"])').first().click();
  await expect(page.locator('.schematic:is([data-cell="fixture/label_on_wire"], [data-cell="label_on_wire"])').first()).toBeVisible({ timeout: 30_000 });
});

test("e6: adding a cell from Find a cell… only adds it; its Schematic row opens it. Add a cell… likewise", async ({ page }) => {
  await prefs({ workspace: ["fixture/rc_filter"] });
  await open(page, "fixture/rc_filter");
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  await find.pressSequentially("buses");
  await page.locator(`${LIST} :is([data-value="fixture/buses"], [data-value="buses"])`).click();
  await expect.poll(async () => (await workspace()).some((x) => cellIdRe("fixture/buses").test(x))).toBe(true);
  const added = cellItem(page, "buses");
  await expect(added).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/rc_filter"));
  await expect(page.locator('.schematic:is([data-cell="fixture/buses"], [data-cell="buses"])')).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e6-zhinu-added-not-opened.png` });
  // Its Schematic row opens it.
  await added.getByRole("button", { name: /^Unfold / }).click();
  await under(page, "buses").getByRole("treeitem", { name: /^Schematic/ }).click();
  await expect(page.locator('.schematic:is([data-cell="fixture/buses"], [data-cell="buses"])').first()).toBeVisible({ timeout: 30_000 });

  // Add a cell… with a new cell: made, in the Workspace, nothing opened.
  await open(page, "fixture/rc_filter");
  const tag = Date.now().toString(36).slice(-5);
  await page.getByTestId("tree-link-add-cell").click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await expect(form).toContainText("Joins the Workspace");
  await form.getByLabel("Cell name").fill(`W new ${tag}`);
  await form.getByLabel("Cell name").press("Enter");
  await expect(form).toHaveCount(0);
  await expect.poll(workspace).toContain(`w-new-${tag}`);
  made.push(`projects/w-new-${tag}`);
  await expect(cellItem(page, `W new ${tag}`)).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(500);
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/rc_filter"));
  await expect(page.locator(`.schematic[data-cell="w-new-${tag}"]`)).toHaveCount(0);
});
