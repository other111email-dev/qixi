/**
 * Batch 30 group W (Niulang 0228): Niulang's Workspace is the person's.
 *  - e3: opened with nothing selected, it lists the person's cells (prefs.workspace.cells), never every cell; one with
 *    only a schematic is in it and opens in Zhinü (Qixi Q0084); opening a cell from it keeps the same list.
 *  - e5: Find a cell… lists Workspace, Recent, All and Actions with nothing typed, without Zhinü schematics; a pick from
 *    All in a 3D window's pill opens it there.
 *  - e6: a pick in the Workspace's Find a cell… only adds the cell.
 * Screenshots go to $W_SHOTS when set.
 * Run: cd tests/e2e && NIULANG_E2E_PORT=5621 npx playwright test -c niulang/playwright.config.ts --workers=1 b30-w.spec.ts
 */
import { expect, type Page, test } from "@playwright/test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { connectSession } from "@zhinu/core";
import { cellRow, showWorkspace } from "./workspace.ts";

const PORT = Number(process.env.NIULANG_E2E_PORT ?? 5203);
const SHOTS = process.env["W_SHOTS"];
const ben = { kind: "human", id: "Ben" } as const;
type Call = { call(m: string, p: unknown): Promise<unknown>; close(): void };
const session = () => connectSession(`ws://localhost:${PORT}/rpc`, ben, WebSocket as never) as unknown as Promise<Call>;
const LIST = '[role="listbox"][aria-label="Find a cell: matches"]';
const cells = (page: Page) => page.getByRole("tree", { name: "Workspace" }).locator('[role="treeitem"][aria-level="1"] .items-name');

let schematic = "";
let dir = "";
let saved: { workspace?: string[]; recent?: unknown[] } = {};
// Put back what this spec changes on the shared server (review fix 8): Ben's Niulang Workspace and Recent, the cell it wrote.
test.afterAll(async () => {
  if (dir) rmSync(join(dir, ".."), { recursive: true, force: true });
  const c = await session();
  await c.call("prefs.set", { prefs: { workspace: { cells: saved.workspace ?? [] }, recent: { niulang: saved.recent ?? [] } } });
  c.close();
});
test.beforeAll(async () => {
  const c = await session();
  const before = (await c.call("prefs.get", {})) as { workspace?: Record<string, string[]>; recent?: Record<string, unknown[]> };
  saved = { workspace: before.workspace?.cells ?? [], recent: before.recent?.["niulang"] ?? [] };
  // A Zhinü schematic in the same knowledge base (a board with no board file: Niulang can't open it).
  // A Zhinü schematic as it is on disk (a cell README and views/schematic/, like Ben's "test LED"), in the server's copy.
  const root = readFileSync(join(tmpdir(), `niulang-e2e-root-${PORT}`), "utf8").trim();
  dir = join(root, "projects", "w-zhinu", "w-zhinu-schematic");
  mkdirSync(join(dir, "views", "schematic"), { recursive: true });
  writeFileSync(join(dir, "README.md"), "---\nid: W zhinu schematic\nkind: cell\nschemaVersion: 3\ntitle: W zhinu schematic\n---\n\n# W zhinu schematic\n");
  writeFileSync(join(dir, "views", "schematic", "schematic.jsonl"), "");
  for (let i = 0; i < 50 && !schematic; i++) {
    const all = (await c.call("niulang.items.list", {})) as { id: string; title: string }[];
    schematic = all.find((x) => x.title === "W zhinu schematic")?.id ?? "";
    if (!schematic) await new Promise((r) => setTimeout(r, 200));
  }
  expect(schematic).not.toBe("");
  await c.call("prefs.set", { prefs: { workspace: { cells: ["ecc83-enclosure", schematic] }, recent: { niulang: [{ id: "ecc83-in-enclosure", at: new Date(Date.now() - 4 * 60_000).toISOString() }] } } });
  c.close();
});

test("e3: nothing open: the person's cells, not every cell; one only Zhinü opens is there too; opening one keeps the list", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/");
  await showWorkspace(page);
  await expect(cellRow(page, "ECC83 enclosure")).toBeVisible({ timeout: 30_000 });
  const c = await session();
  const all = (await c.call("niulang.items.list", {})) as { id: string; title: string; noBody?: true }[];
  c.close();
  expect(all.find((i) => i.id === schematic)?.noBody).toBe(true);
  // One list for both apps (Qixi Q0084): a cell that has only a schematic is in it, and opens in Zhinü.
  await expect(cellRow(page, "W zhinu schematic")).toBeVisible();
  const before = await cells(page).allInnerTexts();
  expect(before.length).toBeLessThan(all.length);
  if (SHOTS) await page.locator(".nl-workspace").screenshot({ path: `${SHOTS}/e3-niulang-workspace-nothing-open.png` });
  await cellRow(page, "ECC83 enclosure").click();
  await expect(page).toHaveURL(/item=ecc83-enclosure/, { timeout: 30_000 });
  await page.waitForTimeout(800);
  expect(await cells(page).allInnerTexts()).toEqual(before);
});

test("e5 / e6: Find a cell… lists Workspace, Recent, All, Actions with nothing typed; a pick only adds; the pill's All opens", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("niulang.theme", "light"));
  await page.goto("/?item=ecc83-enclosure");
  await expect(page).toHaveURL(/item=ecc83-enclosure/, { timeout: 30_000 });
  await showWorkspace(page);
  const find = page.getByRole("combobox", { name: "Find a cell" });
  await find.click();
  const list = page.locator(LIST);
  await expect(list.locator(".bar-drop-group")).toHaveText(["Workspace", "Recent", "All", "Actions", "Examples"]); // Examples last (Q0062)
  await expect(list.locator('[data-section="recent"][data-value="ecc83-in-enclosure"]')).toContainText(/just now|min ago/); // "just now" when a spec before this one opened it: the newest time is kept (checkRecent)
  await expect(list.locator(`[data-value="${schematic}"]`)).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/e5-niulang-find-a-cell-empty.png` });
  // A pick from All only joins the Workspace (e6): the 3D window keeps its cell.
  const pick = list.locator('[data-section="all"]').first();
  const id = (await pick.getAttribute("data-value"))!;
  await pick.click();
  await expect.poll(async () => {
    const c = await session();
    const p = (await c.call("prefs.get", {})) as { workspace?: Record<string, string[]> };
    c.close();
    return p.workspace?.cells ?? [];
  }).toContain(id);
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(/item=ecc83-enclosure/);
  // The 3D window's pill: a pick from All opens it in that window.
  await page.getByTestId("cell-pill").click();
  const pill = page.locator('[role="listbox"][aria-label="Open a cell in this window: matches"]');
  await expect(pill.locator(".bar-drop-group", { hasText: /^All$/ })).toHaveCount(1);
  const other = pill.locator('[data-section="all"]').first();
  const otherId = (await other.getAttribute("data-value"))!;
  await other.click();
  await expect(page).toHaveURL(new RegExp(`item=${otherId}`), { timeout: 30_000 });
});
