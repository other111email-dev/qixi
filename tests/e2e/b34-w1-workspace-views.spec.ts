/**
 * w1 (batch 34, Qixi Q0029): Zhinü's Workspace tree shows a cell's views only (mockup workspace-tree-batch-34.html
 * revision 2).
 *  - Under a cell: Schematic, …, then Add a view… (Make a symbol… and Start a layout… are its choices); no Checks,
 *    Interconnect, Outputs, Simulations, Faults, Notes or Whiteboards rows; view rows have no children.
 *  - The schematic window's row has Checks (ERC on and off) and Export… (batch 35 n1: it lists what was written).
 *  - A library cell can be added from Find a cell…: it shows with its views, a Zhinü view opens the Library view on it,
 *    and nothing in the library changes.
 * Everything the test makes in the (throwaway) knowledge base is deleted again, and the Workspace and Recent put back.
 * Screenshots go to $W1_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5860 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b34-w1-workspace-views.spec.ts --workers=1
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["W1_SHOTS"];
const LIB = `w1lib${Date.now().toString(36)}`;

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  // A cleanup that fails says so (batch 35 r1: it used to be swallowed, leaving cells in the e2e knowledge base unseen).
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b34-w1 spec cleanup", confirm: true }).catch((e: unknown) => console.warn(`b34-w1 cleanup: couldn't remove ${made.join(", ")}: ${(e as Error).message}`));
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function session() {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  return c;
}
async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
  await page.locator('[data-files-tab="workspace"]').click();
}
const tree = (page: Page) => page.getByRole("tree", { name: "Workspace" });
/** The rows under a Workspace cell (level 2), by the cell's name. */
const under = (page: Page, name: string) => tree(page).locator(`[role="none"]:has(> [role="treeitem"][aria-level="1"][aria-label^="${name}"])`).first();

test("a cell's rows are its views, then Add a view…; checks and outputs are in the schematic window's row", async ({ page }) => {
  const c = await session();
  const name = `w1-views-${Date.now().toString(36)}`;
  const { designId } = await c.call("cell.create", { name });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  await goto(page, designId);
  const rows = under(page, name);
  const views = rows.locator('[role="treeitem"][aria-level="2"]');
  await expect(views.first()).toBeVisible({ timeout: 20_000 });
  await expect(views.first()).toHaveAttribute("aria-label", /^Schematic/);
  const labels = await views.evaluateAll((els) => els.map((e) => e.getAttribute("aria-label") ?? ""));
  for (const gone of ["Checks", "Interconnect", "Outputs", "Simulations", "Faults", "Notes", "Whiteboards", "Make a symbol", "Start a layout"]) expect(labels.join("|")).not.toContain(gone);
  // No children: nothing at level 3, no fold arrows on views.
  await expect(rows.locator('[role="treeitem"][aria-level="3"]')).toHaveCount(0);
  for (const v of await views.all()) await expect(v).not.toHaveAttribute("aria-expanded", /.*/);
  // Add a view…: Symbol and Layout to start.
  const add = rows.getByTestId("tree-link-add-view");
  await expect(add).toHaveText("＋ Add a view…");
  await add.click();
  const menu = page.locator(".ctx-menu");
  await expect(menu.getByRole("menuitem", { name: "Symbol" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Layout" })).toBeVisible();
  if (SHOTS) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/zhinu-tree.png` });
  await page.keyboard.press("Escape");

  // The schematic window's row: Checks (the ERC on the sheet) and Export… (the outputs inside, batch 35 n1).
  const bar = page.locator(`.win-bar[data-cell="${designId}"][data-kind="schematic"]`).first();
  const checks = bar.getByTestId("view-bar-checks");
  await expect(checks).toHaveAttribute("aria-pressed", "false");
  await checks.click();
  await expect(checks).toHaveAttribute("aria-pressed", "true");
  await checks.click();
  await expect(checks).toHaveAttribute("aria-pressed", "false");
  await c.call("cell.open", { id: designId }).catch(() => undefined);
  // The outputs are in Export… since batch 35 n1 (D0516): the form lists the earlier exports and Show in Files.
  await bar.getByTestId("view-bar-export").click();
  const outs = page.getByRole("dialog", { name: "Export" });
  await expect(outs).toBeVisible();
  await expect(outs.getByTestId("export-earlier").getByRole("button", { name: "Show in Files" })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/zhinu-schematic-row.png` });
});

test("a library cell joins the Workspace from Find a cell…, with its views; the library isn't touched", async ({ page }) => {
  const c = await session();
  const { designId } = await c.call("cell.create", { name: `w1-lib-${Date.now().toString(36)}` });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  await c.call("libraries.create", { name: LIB, title: "w1 test parts" });
  made.push(`libraries/${LIB}`);
  const r = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
  await c.call("libraries.putCell", { library: LIB, cell: { ...r, name: "W1-LDR", role: "family", implements: [], description: "W1-LDR (test data for w1)", symbol: { ...r.symbol, libId: "W1:W1-LDR" }, views: {} } });
  const before = JSON.stringify((await c.call("libraries.cell", { library: LIB, cell: "W1-LDR" })).cell);
  const libNow = async () => JSON.stringify([(await c.call("libraries.list", {})).libraries.find((l) => l.name === LIB), (await c.call("libraries.cells", { library: LIB })).cells]);
  const listedBefore = await libNow();

  await goto(page, designId);
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  await find.fill("W1-LDR");
  const hit = page.locator('[role="listbox"][aria-label="Find a cell: matches"]').getByText("W1-LDR", { exact: true }).first();
  await expect(hit).toBeVisible({ timeout: 20_000 });
  await hit.click();
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.cells ?? []).toContain((await c.call("kb.cells", {})).cells.find((x) => x.dir.startsWith(`libraries/${LIB}/`))!.id);
  const cell = tree(page).getByRole("treeitem", { name: /^W1-LDR(,|$)/ }).first();
  await expect(cell).toBeVisible();
  await cell.getByRole("button", { name: "Unfold W1-LDR" }).click();
  const rows = under(page, "W1-LDR");
  await expect(rows.getByRole("treeitem", { name: /^Symbol/ })).toBeVisible({ timeout: 20_000 });
  if (SHOTS) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/zhinu-library-cell.png` });
  await rows.getByRole("treeitem", { name: /^Symbol/ }).click();
  await expect(page.getByLabel("Library view")).toBeVisible({ timeout: 20_000 });
  // Nothing in the library was written by adding it or opening its rows.
  expect(JSON.stringify((await c.call("libraries.cell", { library: LIB, cell: "W1-LDR" })).cell)).toBe(before);
  expect(await libNow()).toBe(listedBefore);
});
