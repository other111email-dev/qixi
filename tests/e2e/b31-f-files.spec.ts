/**
 * Batch 31 group F (Qixi Q0017): Files.
 *  - f4: the shared Open… dialog (Files › right-click empty space › Open a run or file…): Recent runs shows a run by
 *    what it is with its path under it; typing filters; Enter opens; This computer takes a typed path.
 *  - f7: a single-child chain is one row in the dialog; in Files, opening its first folder opens the chain.
 *  - f9: a knowledge.jsonl and a history .jsonl open as a readable Preview; Source shows the lines.
 *  - f10: `projects` has no Delete; a folder of two cells asks for its name; Enter cancels; Undo brings it back.
 *  - f11: Collapse all / Expand all on a folder; Expand all stops at 500 rows with a note.
 * Everything it writes is in its own folders of the throwaway knowledge base, removed in afterEach.
 * Screenshots go to $F_SHOTS when set.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5720 npx playwright test b31-f-files.spec.ts --workers=1
 */
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["F_SHOTS"];
const MINE = ["projects/b31f-run", "projects/b31f-two", "projects/b31f-many", "projects/b31f-k"];

let kb = "";
test.beforeAll(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const l = await c.call("files.list", {});
  kb = l.kb?.dir ?? l.workspace ?? "";
  c.close();
  expect(kb).not.toBe("");
});
const put = (rel: string, text = "x\n") => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
/** Prefs a test changed, put back in afterEach (the knowledge base is shared with other specs). */
let prefsBefore: Prefs | undefined;
async function setPrefs(prefs: Prefs) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore ??= await c.call("prefs.get", {});
  await c.call("prefs.set", { prefs });
  c.close();
}
// What this spec made goes again (and what it deleted, if a test stopped before Undo, isn't left in the trash's way).
test.afterEach(async () => {
  for (const m of MINE) rmSync(join(kb, m), { recursive: true, force: true });
  if (prefsBefore) {
    const c = await connectSession(RPC, ben, WebSocket as never);
    await c.call("prefs.set", { prefs: { markdownView: prefsBefore.markdownView ?? "preview" } });
    c.close();
    prefsBefore = undefined;
  }
});

async function openFiles(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  if (!(await page.locator('[data-files-tab="files"]').isVisible())) await page.getByRole("button", { name: "Show files" }).click();
  await page.locator('[data-files-tab="files"]').click();
  await expect(page.locator(".explorer")).toBeVisible();
}
/** A folder row by its knowledge-base path (compact rows by their last folder). */
const dirRow = (page: Page, path: string) => page.locator(`.explorer .tree-dir[data-path$="/${path}"]`).first();
async function openDir(page: Page, path: string) {
  const parts = path.split("/");
  for (let i = 1; i <= parts.length; i++) {
    const row = dirRow(page, parts.slice(0, i).join("/"));
    // The rows inside a folder come a moment after it opens: wait for this one, or for a compact row that holds it.
    await expect.poll(async () => {
      for (let j = i; j <= parts.length; j++) if (await dirRow(page, parts.slice(0, j).join("/")).count()) return true;
      return false;
    }).toBe(true);
    if (!(await row.count())) continue; // inside a compact row
    // A cell's files are shown by its arrow (Qixi Q0578); a click on its name opens the cell.
    const arrow = row.locator(".tree-arrow"), opens = (await arrow.count()) ? arrow : row;
    if ((await opens.getAttribute("aria-expanded")) === "false") await opens.click();
  }
}

test("f4 / f7: Open… lists a run by what it is, filters as you type, Enter opens; This computer takes a path", async ({ page }) => {
  put("projects/b31f-run/b31f-run.cell/views/schematic/schematic.jsonl", "");
  put("projects/b31f-run/b31f-run.cell/views/simulation/runs/2026-12-09_04-31-20/run.json", JSON.stringify({ tests: ["tran"], at: "2026-12-09T04:31:20.000Z", by: "Ben", points: 1 }));
  put("projects/b31f-run/b31f-run.cell/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.csv", "time,v\n0,0\n1,1\n");
  await openFiles(page);
  await page.locator(".explorer .explorer-blank").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Open a run or file…/ }).click();
  const dlg = page.getByRole("dialog", { name: "Open a run or file" });
  await expect(dlg.getByRole("tab", { name: "Recent runs" })).toHaveAttribute("aria-selected", "true");
  // Other specs' runs may be in the shared knowledge base: filter by this spec's cell.
  await dlg.getByRole("textbox", { name: "Filter" }).fill("b31f-run");
  const row = dlg.locator(".open-row", { hasText: "tran · 04:31 · b31f-run" });
  await expect(row).toBeVisible({ timeout: 15_000 });
  await expect(row).toContainText("projects/b31f-run/b31f-run.cell/views/simulation/runs/2026-12-09_04-31-20/points/1/tran/out.csv");
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "open-recent-runs.png") });
  await dlg.getByRole("textbox", { name: "Filter" }).fill("zzz-nothing");
  await expect(dlg).toContainText("Nothing matches.");
  // The Knowledge base place: the run folder's one point is one row (compact folders, f7).
  // Each listing is waited for before typing (a filter typed while one loads is kept).
  await dlg.getByRole("tab", { name: "Knowledge base" }).click();
  await expect(dlg.locator(".open-where")).toHaveText(/Knowledge base$/);
  await dlg.getByRole("textbox", { name: "Filter" }).fill("projects");
  await expect(dlg.locator(".open-row", { hasText: "projects" }).first()).toHaveClass(/\bat\b/);
  await page.keyboard.press("Enter");
  await expect(dlg.locator(".open-where")).toContainText("Knowledge base / projects");
  await dlg.getByRole("textbox", { name: "Filter" }).fill("b31f-run");
  await expect(dlg.locator(".open-row", { hasText: "b31f-run" }).first()).toHaveClass(/\bat\b/);
  await page.keyboard.press("Enter");
  // projects/b31f-run holds only its cell, so Enter went on into b31f-run/b31f-run.cell/views (f7).
  await expect(dlg.locator(".open-where")).toContainText("projects/b31f-run/b31f-run.cell/views");
  // simulation holds only runs, runs only the one run: one row.
  await expect(dlg.locator(".open-row", { hasText: "simulation/runs/2026-12-09_04-31-20/" })).toBeVisible();
  // This computer: a typed path goes there.
  await dlg.getByRole("tab", { name: "This computer" }).click();
  await expect(dlg.locator(".open-where")).not.toContainText("Knowledge base");
  await dlg.getByRole("textbox", { name: "Filter" }).fill(join(kb, "projects"));
  await page.keyboard.press("Enter");
  await expect(dlg.locator(".open-where")).toContainText(join(kb, "projects"));
  // Other specs' cells may be in projects/: filter by this one.
  await dlg.getByRole("textbox", { name: "Filter" }).fill("b31f-run");
  await expect(dlg.locator(".open-row", { hasText: "b31f-run/" })).toBeVisible();
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "open-this-computer.png") });
  // Back to Recent runs: Enter opens the highlighted run's file.
  await dlg.getByRole("tab", { name: "Recent runs" }).click();
  await dlg.getByRole("textbox", { name: "Filter" }).fill("tran b31f");
  await page.keyboard.press("Enter");
  await expect(dlg).toHaveCount(0);
  await expect(page.locator(".dv-tab", { hasText: "out.csv" }).first()).toBeVisible({ timeout: 15_000 });
});

test("f9: knowledge and history .jsonl open as a readable Preview; Source shows the lines", async ({ page }) => {
  const prov = { by: "claude-opus-5-5", for: "Ben", at: "2026-11-19T01:55:12.534Z" };
  put("projects/b31f-k/b31f-k.cell/knowledge/knowledge.jsonl", [
    { kind: "knowledge", schemaVersion: 1 },
    { id: "a", kind: "role", about: [{ subject: "part:1", alias: "C2" }], text: "Decouples Y1's supply.", prov },
  ].map((x) => JSON.stringify(x)).join("\n") + "\n");
  put("projects/b31f-k/b31f-k.cell/views/schematic/history/2026-12.jsonl", JSON.stringify({ id: "h1", at: "2026-12-09T04:29:00Z", by: { id: "Ben", kind: "human" }, changes: [{ text: "placed Device:R" }] }) + "\n");
  // Preview is the shared Markdown preference; another spec may have left it at Source (put back in afterEach).
  await setPrefs({ markdownView: "preview" });
  await openFiles(page);
  await openDir(page, "projects/b31f-k/b31f-k.cell/knowledge");
  await page.locator('.explorer .tree-file[data-path$="/b31f-k/b31f-k.cell/knowledge/knowledge.jsonl"]').click();
  // Other files may be open in other tabs: this file's view by its text.
  const view = page.locator(".md-view", { hasText: "Decouples Y1's supply." });
  await expect(view.getByRole("heading", { name: "C2" })).toBeVisible({ timeout: 15_000 });
  await expect(view).toContainText("Decouples Y1's supply.");
  await expect(view).toContainText("claude-opus-5-5 for Ben · 2026-11-19 01:55 · unverified");
  if (SHOTS) await page.screenshot({ path: join(SHOTS, "jsonl-knowledge-preview.png") });
  await view.getByRole("button", { name: "Source", exact: true }).click();
  await expect(page.locator(".code", { hasText: '"text":"Decouples Y1' })).toBeVisible();
  await page.locator('button:text-is("Preview"):visible').click();
  await expect(view).toBeVisible();
  await openDir(page, "projects/b31f-k/b31f-k.cell/views/schematic/history");
  await page.locator('.explorer .tree-file[data-path$="/b31f-k/b31f-k.cell/views/schematic/history/2026-12.jsonl"]').click();
  const hist = page.locator(".md-view", { hasText: "placed Device:R" });
  await expect(hist).toBeVisible({ timeout: 15_000 });
  await expect(hist.getByRole("heading", { name: "2026-12-09" })).toBeVisible();
});

test("f10: projects can't be deleted; two cells ask for the name; Enter cancels; Undo brings it back", async ({ page }) => {
  for (const c of ["c1", "c2"]) put(`projects/b31f-two/${c}.cell/views/schematic/schematic.jsonl`, "");
  await openFiles(page);
  await dirRow(page, "projects").click({ button: "right" });
  await expect(page.getByRole("menuitem", { name: "Collapse all" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: /^Delete folder/ })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await openDir(page, "projects");
  await dirRow(page, "projects/b31f-two").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete folder… (Del)" }).click();
  const dlg = page.getByRole("alertdialog", { name: "Delete b31f-two" });
  await expect(dlg).toContainText("2 cells, 2 files");
  await expect(dlg.getByRole("button", { name: "Cancel" })).toBeFocused();
  await expect(dlg.getByRole("button", { name: "Delete", exact: true })).toBeDisabled();
  if (SHOTS) await dlg.screenshot({ path: join(SHOTS, "delete-dialog.png") });
  // Enter cancels (Cancel is the default).
  await page.keyboard.press("Enter");
  await expect(dlg).toHaveCount(0);
  expect(existsSync(join(kb, "projects/b31f-two"))).toBe(true);
  // Again, with the name typed.
  await dirRow(page, "projects/b31f-two").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Delete folder… (Del)" }).click();
  await dlg.getByRole("textbox").fill("b31f-two");
  await dlg.getByRole("button", { name: "Delete", exact: true }).click();
  await expect.poll(() => existsSync(join(kb, "projects/b31f-two"))).toBe(false);
  const undo = page.locator(".delete-undo");
  await expect(undo).toContainText("b31f-two is in the trash");
  await undo.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => existsSync(join(kb, "projects/b31f-two/c1.cell/views/schematic/schematic.jsonl"))).toBe(true);
});

test("f11: Collapse all and Expand all below a folder; Expand all stops at 500 rows", async ({ page }) => {
  // 30 folders of 20 files: 630 rows when all open.
  for (let i = 0; i < 30; i++) for (let j = 0; j < 20; j++) put(`projects/b31f-many/d${String(i).padStart(2, "0")}/f${j}.txt`);
  put("projects/b31f-run/a/b/c/one.txt");
  put("projects/b31f-run/a/two.txt");
  await openFiles(page);
  await openDir(page, "projects");
  await dirRow(page, "projects/b31f-many").click({ button: "right" });
  await page.getByRole("menuitem", { name: /^Expand all/ }).click();
  await expect(page.locator(".explorer .tree-note")).toContainText("Stopped at 500 rows");
  const open = await page.locator('.explorer .tree-dir[aria-expanded="true"][data-path*="/projects/b31f-many/"]').count();
  expect(open).toBeGreaterThan(5);
  expect(open).toBeLessThan(30);
  if (SHOTS) await page.locator(".explorer").screenshot({ path: join(SHOTS, "expand-all-cap.png") });
  await dirRow(page, "projects/b31f-many").click({ button: "right" });
  await page.getByRole("menuitem", { name: "Collapse all" }).click();
  await expect(dirRow(page, "projects/b31f-many")).toHaveAttribute("aria-expanded", "false");
  await dirRow(page, "projects/b31f-many").click();
  await expect(page.locator('.explorer .tree-dir[aria-expanded="true"][data-path*="/projects/b31f-many/"]')).toHaveCount(0);
  // f7: opening b (it holds only c) descends into c: one click to the files.
  // projects/b31f-run holds only a: one click opens both.
  await dirRow(page, "projects/b31f-run").click();
  await expect(dirRow(page, "projects/b31f-run/a")).toHaveAttribute("aria-expanded", "true");
  await dirRow(page, "projects/b31f-run/a/b").click();
  await expect(dirRow(page, "projects/b31f-run/a/b/c")).toHaveAttribute("aria-expanded", "true");
  await expect(page.locator(".explorer .tree-file", { hasText: "one.txt" })).toBeVisible();
  // Alt+click on an open ▸: Collapse all; again: Expand all.
  await dirRow(page, "projects/b31f-run").click({ modifiers: ["Alt"] });
  await expect(page.locator(".explorer .tree-file", { hasText: "one.txt" })).toHaveCount(0);
  await dirRow(page, "projects/b31f-run").click({ modifiers: ["Alt"] });
  await expect(page.locator(".explorer .tree-file", { hasText: "one.txt" })).toBeVisible();
});
