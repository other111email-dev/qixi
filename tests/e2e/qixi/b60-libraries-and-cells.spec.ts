/**
 * Libraries and cells (Qixi Q0577, Q0578, Q0580): Get libraries takes each library by itself; a library's tags are a
 * filter that reaches inside a family, and only there where the library has some; a cell is under each of its categories; in Files a cell is
 * one 🧬 row that opens by its name and shows its files by its arrow.
 * Run: cd tests/e2e && QIXI_E2E_PORT=6012 npx playwright test -c qixi/playwright.config.ts b60-libraries-and-cells.spec.ts
 */
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { gzipSync } from "node:zlib";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { cellRow, showCellFiles } from "../cell-row.ts";
import { goTo } from "../phone-menus.ts";

const RPC = `ws://localhost:${process.env.QIXI_E2E_PORT ?? "5208"}/rpc`;
const FIX = join(import.meta.dirname, "../../../fixtures/shared-library");
const SHOTS = process.env.QIXI_SHOTS ?? "shots/batch-60-libraries";
const ben: Actor = { kind: "human", id: "Ben" };
const OHMS = "UNI-ROYAL-WxxF", AMP = "LM358DR2G";
let c: SessionClient, archive = "", kb = "", repo = "";

test.beforeEach(async () => {
  c = await connectSession(RPC, ben, WebSocket as never);
  archive = (await c.call("libraries.shared", {})).source.url;
  kb = join(dirname(archive), "Qixi Designs");
  repo = join(dirname(archive), "libraries-repo");
  mkdirSync(repo, { recursive: true });
  const git = (...a: string[]) => execFileSync("git", ["-C", repo, "-c", "user.name=t", "-c", "user.email=t", "-c", "commit.gpgsign=false", ...a], { maxBuffer: 1e8 });
  git("init", "-q");
  for (const d of ["parts", "jlc-parts"]) cpSync(join(FIX, d), join(repo, d), { recursive: true });
  git("add", "-A");
  git("commit", "-qm", "x");
  writeFileSync(archive, gzipSync(git("archive", "--prefix=qixi-library-main/", "HEAD")));
});
test.afterEach(async () => {
  await c.call("libraries.declineShared", {}).catch(() => undefined);
  c.close();
  for (const p of [archive, repo, join(kb, "libraries/shared"), join(kb, "libraries/jlc-parts"), join(kb, "_kb/shared-library.json"), join(kb, "_kb/jlc-parts-library.json")]) rmSync(p, { recursive: true, force: true });
});

async function both(page: Page, name: string) {
  for (const colorScheme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme });
    await page.waitForTimeout(150);
    await page.screenshot({ path: `${SHOTS}/${name}-${colorScheme}.png` });
  }
  await page.emulateMedia({ colorScheme: "light" });
}
const takeBoth = async () => {
  const commit = (await c.call("libraries.getShared", {})).state.libraries[0]!.offer!.commit;
  for (const library of ["jlc-parts", "shared"]) await c.call("libraries.getShared", { library, take: commit });
};
async function openLibrary(page: Page) {
  const { designId } = await c.call("cell.create", { name: `libraries-${Date.now().toString(36)}` });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await page.getByRole("button", { name: "Library", exact: true }).click();
  return page.getByLabel("Library view");
}

test("Get libraries: one look, each library taken by itself", async ({ page }) => {
  const lib = await openLibrary(page), panel = lib.getByLabel("Get libraries", { exact: true });
  await lib.getByRole("button", { name: "Get libraries…" }).click();
  const row = (name: string) => panel.locator("tr", { hasText: name });
  await expect(row("JLC parts")).toContainText("not here");
  await panel.getByRole("button", { name: "Look for changes" }).click();
  await expect(row("JLC parts")).toContainText("2 new", { timeout: 60_000 });
  await expect(row("Shared parts")).toContainText("1 new");
  await both(page, "1-get-libraries");
  await row("JLC parts").getByRole("button", { name: "Get…" }).click();
  await expect(panel.getByRole("region", { name: "Changes in JLC parts" })).toContainText(AMP);
  await panel.getByRole("button", { name: "Take 2 parts" }).click();
  await expect(row("JLC parts")).toContainText("2 parts, ", { timeout: 60_000 });
  await expect(row("Shared parts")).toContainText("not here");
  await expect(lib.locator('button[data-library="jlc-parts"]')).toBeVisible();
});

test("a library's tags filter part numbers, and only where it has some; the cells' list shows none; a cell is under each of its categories", async ({ page }) => {
  await takeBoth();
  const lib = await openLibrary(page);
  await lib.locator('button[data-library="jlc-parts"]').click();
  const filter = lib.getByRole("group", { name: "Tags", exact: true });
  await expect(filter).toContainText("Basic");
  await expect(lib.locator(`[data-cell="${OHMS}"]`)).toHaveText(OHMS);
  await lib.locator(`[data-cell="${OHMS}"]`).click();
  await both(page, "2-jlc-parts");
  const numbers = lib.getByRole("table", { name: "Part numbers" });
  await filter.getByRole("button", { name: /^Preferred/ }).click();
  await expect(lib.locator(`[data-cell="${AMP}"]`)).toHaveCount(0);
  await expect(lib).toContainText(/\d+ of 289 part numbers/);
  await expect(numbers.locator("tbody tr").first()).toContainText("Preferred");
  await expect(numbers).not.toContainText("Basic");
  await both(page, "3-preferred-in-a-family");
  await filter.getByRole("button", { name: /^Preferred/ }).click();

  for (const category of ["ICs", "Op amps"]) {
    await lib.getByRole("button", { name: new RegExp(`^${category}`) }).first().click();
    await expect(lib.locator(`[data-cell="${AMP}"]`)).toBeVisible();
    await expect(lib.locator(`[data-cell="${OHMS}"]`)).toHaveCount(0);
  }
  await lib.locator('button[data-library="shared"]').click();
  await expect(lib.locator(`[data-cell="LDR-EX1"]`)).toBeVisible();
  await expect(filter).toHaveCount(0);
});

test("the View column lists the cell's folders under views/; Datasheet is two links (Q0598, Q0585)", async ({ page }) => {
  await takeBoth();
  const lib = await openLibrary(page);
  await lib.locator('button[data-library="jlc-parts"]').click();
  await lib.locator(`[data-cell="${AMP}"]`).click();
  await page.locator(".dv-groupview", { has: lib }).getByRole("button", { name: "Maximise" }).click();
  const view = lib.getByLabel("View", { exact: true });
  await expect(view.getByRole("button")).toHaveText(["Symbol", "Layout", "Datasheet", "Knowledge"]);
  await both(page, "7-views-layout");
  await view.getByRole("button", { name: "Knowledge" }).click();
  await expect(page.locator(".wiki").first()).toContainText(AMP, { timeout: 30_000 });
  await both(page, "9-knowledge-window");
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.locator(".dv-groupview", { has: lib }).getByRole("button", { name: "Maximise" }).click();
  await view.getByRole("button", { name: /^Datasheet/ }).click();
  const links = lib.getByLabel("Datasheet links"), pdf = links.getByRole("link", { name: "Maker's PDF" });
  await expect(pdf).toHaveAttribute("target", "_blank");
  await expect(pdf).toHaveAttribute("href", /^https:/);
  await both(page, "8-datasheet-links");
  await links.getByRole("button", { name: "Open the datasheet" }).click();
  const sheet = page.locator(".wiki:visible", { has: page.locator(".wiki-title", { hasText: "Datasheet" }) });
  await expect(sheet).toContainText(AMP, { timeout: 30_000 });
  await both(page, "10-datasheet-window");
});

test("Files: a cell is one row; its name opens it, its arrow shows its files, and what was open stays open", async ({ page }) => {
  await c.call("cell.create", { name: "lone-cell" });
  const { designId } = await c.call("cell.create", { name: "nested-cell", project: "robot/boards" } as never);
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  if (!(await page.locator('[data-files-tab="files"]').isVisible())) await page.getByRole("button", { name: "Show files" }).click();
  await page.locator('[data-files-tab="files"]').click();
  const tree = page.locator(".explorer"), row = cellRow(tree, "nested-cell"), views = tree.locator('[data-path$="/nested-cell.cell/views"]');
  await expect(row).toHaveText(/🧬 nested-cell\.cell$/);
  await expect(row).toHaveClass(/tree-revealed/);
  await expect(cellRow(tree, "lone-cell")).toBeVisible();
  await expect(views).toHaveCount(0);
  await showCellFiles(tree, "nested-cell");
  await expect(views).toBeVisible();
  await both(page, "4-files");
  await page.reload();
  await expect(views).toBeVisible({ timeout: 30_000 });
  await cellRow(tree, "lone-cell").getByRole("button", { name: /🧬/ }).click();
  await expect(page.locator(".app")).toHaveAttribute("data-design", /lone-cell/, { timeout: 15_000 });
});

test("on a phone: the Library and Files windows fit its width", async ({ browser }) => {
  await takeBoth();
  const { designId } = await c.call("cell.create", { name: `phone-${Date.now().toString(36)}` });
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  const page = await context.newPage();
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".app")).toBeVisible({ timeout: 30_000 });
  await goTo(page, "Library");
  const lib = page.getByLabel("Library view");
  await lib.locator('button[data-library="jlc-parts"]').click();
  await expect(lib.getByRole("group", { name: "Tags", exact: true })).toBeVisible();
  await both(page, "5-phone-library");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await goTo(page, "Workspace and files");
  await page.locator('[data-files-tab="files"]').click();
  await expect(page.locator(".explorer .tree-cell.tree-revealed")).toBeVisible();
  await both(page, "6-phone-files");
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await context.close();
});
