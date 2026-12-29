/**
 * Batch 26 group F (Zhinü D0471): Files shows only the knowledge base by default, even for a person whose saved list is
 * D0156's old default (d8); Find a cell… at the Workspace's top and the Add a cell form (d9); the grid background,
 * off by default, per view in Settings › Display (d15). Mockup M1 §1 mark 4 and §2.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = () => connectSession(RPC, ben, WebSocket as never);
restoreWorkspaceAfter();

async function open(page: Page, id = "fixture/rc_filter") {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 30_000 });
}
async function workspaceTab(page: Page) {
  await page.locator('[data-files-tab="workspace"]').click();
  return page.getByRole("textbox", { name: "Find a cell" }).or(page.getByRole("combobox", { name: "Find a cell" })).first();
}

test.afterAll(async () => {
  const c = await session();
  await c.call("explorer.roots.set", { roots: null });
  c.close();
});

test("d8: a saved list that is D0156's old default shows the knowledge base alone, unfolded", async ({ page }) => {
  const c = await session();
  // What an older Zhinü wrote for Ben: the project, the knowledge base (then "workspace"), the KiCad original.
  const r = await c.call("explorer.roots.set", { roots: { schemaVersion: 2, roots: [{ kind: "product" }, { kind: "workspace" }, { kind: "source" }] } as never });
  expect(r.person?.roots).toEqual([{ kind: "kb" }]);
  c.close();
  await open(page);
  await page.locator('[data-files-tab="files"]').click();
  const roots = page.locator(".explorer .tree-root");
  await expect(roots).toHaveCount(1);
  await expect(roots.first()).toHaveText(/Knowledge base$/);
  await expect(roots.first()).toHaveAttribute("aria-expanded", "true");
  // Its folders start folded (not every folder of the knowledge base open at once).
  const libraries = page.locator('.tree-group[data-root="kb"] .tree-dir:not(.tree-root)', { hasText: /^. libraries$/ });
  await expect(libraries).toBeVisible();
  await expect(libraries).toHaveAttribute("aria-expanded", "false");
});

test("d9, e3, batch 30 e5 / e6: Find a cell… lists Workspace, Recent, All and Actions on a click; a pick only joins the Workspace", async ({ page }) => {
  // A Workspace of its own (put back after the file, restoreWorkspaceAfter): earlier specs' cells would fill the list.
  const c = await session();
  await c.call("prefs.set", { prefs: { workspace: { cells: ["fixture/rc_filter"] } } });
  c.close();
  await open(page);
  const find = await workspaceTab(page);
  await expect(find).toHaveAttribute("placeholder", "Find a cell…");
  // A click lists the Workspace, Recent, All and the actions before anything is typed (batch 30 e5, D0500, amending
  // Q0003's Workspace-only list; no Create "…" yet); the tree isn't filtered.
  await find.click();
  const list = page.locator('[role="listbox"][aria-label="Find a cell: matches"]');
  await expect(list.locator('[data-section="workspace"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toBeVisible();
  await expect(list.locator(".bar-drop-group", { hasText: /^All$/ })).toHaveCount(1);
  await expect(list.locator('[data-section="all"]').first()).toBeVisible();
  await expect(list.locator('[data-value="__add__"]')).toHaveText("Add a cell…");
  await expect(list.locator('[data-value="__create__"]')).toHaveCount(0);
  await find.pressSequentially("reused");
  await expect(list.locator(':is([data-value="fixture/reused_sheet"], [data-value="reused_sheet"])')).toBeVisible();
  await expect(list.locator(".bar-drop-group", { hasText: "Actions" })).toHaveCount(1);
  await expect(list.locator('[data-value="__create__"]')).toHaveText('Create "reused"…');
  await expect(list.locator('[data-value="__add__"]')).toHaveText("Add a cell…");
  // Words only in the list (no emoji outside trees).
  expect(await list.innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
  await list.locator(':is([data-value="fixture/reused_sheet"], [data-value="reused_sheet"])').click();
  // It joined the Workspace, and no window changed its cell (batch 30 e6).
  await expect.poll(async () => {
    const c = await session();
    const p = await c.call("prefs.get", {});
    c.close();
    return (p.workspace?.cells ?? []).some((x) => cellIdRe("fixture/reused_sheet").test(x));
  }).toBe(true);
  await expect(page.getByRole("tree", { name: "Workspace" }).getByRole("treeitem", { name: /^reused_sheet/ })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.locator('.schematic:is([data-cell="fixture/reused_sheet"], [data-cell="reused_sheet"])')).toHaveCount(0);
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible();
});

test("a project picked before the list of projects arrives stays picked (batch 46)", async ({ page }) => {
  // The list's answer is held until the person has picked.
  let id: unknown;
  let release = () => {};
  let arrived = () => {};
  const held = new Promise<void>((r) => (arrived = r));
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const q = JSON.parse(String(m)) as { id?: unknown; method?: string };
      if (q.method === "projects.list") id = q.id;
      server.send(m);
    });
    server.onMessage((m) => {
      const a = JSON.parse(String(m)) as { id?: unknown };
      if (id === undefined || a.id !== id) return ws.send(m);
      release = () => ws.send(m);
      arrived();
    });
  });
  // The open cell is in a project, so the late list has one to fill in.
  const c = await session();
  const made = await c.call("cell.create", { name: "Late home", project: "late-home", open: false });
  c.close();
  await open(page, made.designId);
  const find = await workspaceTab(page);
  await find.click();
  await find.pressSequentially("Late list");
  await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-value="__create__"]').click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await held;
  await form.getByLabel("Project").selectOption({ label: "(none)" });
  release();
  await expect(form.getByLabel("Project").locator('option[value="late-home"]')).toHaveCount(1); // the list is in
  await expect(form.locator(".add-cell-path")).toHaveText("Saved as projects/late-list/late-list/");
});

test("d9: Create \"<typed>\"… opens the Add a cell form with the name filled in; Enter creates the cell (into the Workspace only, batch 30 e6); Add a cell… opens it too", async ({ page }) => {
  await open(page);
  const find = await workspaceTab(page);
  await find.click();
  // Its own name, so the spec runs again on the same server (--repeat-each).
  const tag = Date.now().toString(36).slice(-5);
  await find.pressSequentially(`E2E form cell ${tag}`);
  await page.locator('[role="listbox"][aria-label="Find a cell: matches"] [data-value="__create__"]').click();
  const form = page.getByRole("form", { name: "Add a cell" });
  await expect(form).toBeVisible();
  // The three ways in, New chosen; the name filled in; words only.
  for (const w of ["New", "Import from another tool", "Open a KiCad file"]) await expect(form.getByRole("radio", { name: w, exact: true })).toBeVisible();
  await expect(form.getByRole("radio", { name: "New", exact: true })).toHaveAttribute("aria-checked", "true");
  await expect(form.getByLabel("Cell name")).toHaveValue(`E2E form cell ${tag}`);
  await expect(form.getByRole("radio", { name: "PCB" })).toHaveAttribute("aria-checked", "true");
  await expect(form.getByRole("button", { name: "Create" })).toBeEnabled();
  expect(await form.innerText()).not.toMatch(/\p{Extended_Pictographic}/u);
  // Where it's saved: a slug of the name, as M1 §2 draws it ("projects/ecc83-preamp/tube-preamp/"); the name stays as typed.
  await form.getByLabel("Project").selectOption({ label: "(none)" });
  await expect(form.locator(".add-cell-path")).toHaveText(`Saved as projects/e2e-form-cell-${tag}/e2e-form-cell-${tag}/`);
  await form.getByLabel("Cell name").press("Enter");
  await expect(form).toHaveCount(0);
  // Made and in the Workspace; nothing opened it (batch 30 e6, D0500).
  const c = await session();
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.cells ?? []).toContain(`e2e-form-cell-${tag}`);
  const cells = await c.call("cells.list", {});
  c.close();
  expect(cells.find((d) => d.id === `e2e-form-cell-${tag}`)?.label).toBe(`E2E form cell ${tag}`);
  await expect(page.locator(`.schematic[data-cell="e2e-form-cell-${tag}"]`)).toHaveCount(0);
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible();
  // The purple link under the Workspace's cells opens the same form; Esc closes it.
  await page.locator('[data-files-tab="workspace"]').click();
  await page.getByTestId("tree-link-add-cell").click();
  await expect(form).toBeVisible();
  await expect(form.getByLabel("Cell name")).toHaveValue("");
  await expect(form.getByRole("button", { name: "Create" })).toBeDisabled();
  await form.getByRole("radio", { name: "Import from another tool" }).click();
  await expect(form.getByRole("button", { name: "Choose files…" })).toBeEnabled();
  await page.keyboard.press("Escape");
  await expect(form).toHaveCount(0);
});

test("d15: no grid by default; Settings › Display turns it on per view", async ({ page }) => {
  await open(page);
  const c = await session();
  // Off by default (a fresh config folder: no choice made).
  expect((await c.call("prefs.get", {})).gridBackground ?? {}).not.toMatchObject({ schematic: true });
  const panel = page.getByLabel("Zhinü settings", { exact: true });
  if (!(await panel.isVisible())) await page.getByRole("button", { name: "Settings", exact: true }).click();
  await panel.getByRole("tab", { name: /^Display/ }).click();
  const group = panel.getByRole("group", { name: "Grid background" });
  const schematic = group.getByRole("button", { name: "Schematic" }), layout = group.getByRole("button", { name: "2D layout" });
  await expect(schematic).toHaveAttribute("aria-pressed", "false");
  await expect(layout).toHaveAttribute("aria-pressed", "false");
  await schematic.click();
  await expect(schematic).toHaveAttribute("aria-pressed", "true");
  await expect.poll(async () => (await c.call("prefs.get", {})).gridBackground).toMatchObject({ schematic: true });
  await layout.click();
  await expect.poll(async () => (await c.call("prefs.get", {})).gridBackground).toEqual({ schematic: true, layout: true });
  await schematic.click();
  await expect.poll(async () => (await c.call("prefs.get", {})).gridBackground).toEqual({ schematic: false, layout: true });
  await layout.click();
  await expect.poll(async () => (await c.call("prefs.get", {})).gridBackground).toEqual({ schematic: false, layout: false });
  c.close();
});

/** A page of fixture/reused_sheet other than its top page (it places one sub-sheet twice). */
async function secondPage() {
  const c = await session();
  const r = await c.call("cell.pages", { id: "fixture/reused_sheet" });
  c.close();
  const p = r.pages.find((x) => (x.number ?? 1) > 1)!;
  expect(p).toBeTruthy();
  return p;
}
async function pickPage(page: Page, path: string, number: number) {
  const find = await workspaceTab(page);
  await find.click();
  // The cell's words alone list the cell, not its pages (D0469): say the page, as a person would ("reused p2").
  await find.fill(`reused p${number}`);
  const row = page.locator(`[role="listbox"][aria-label="Find a cell: matches"] :is([data-value="page:fixture/reused_sheet:${path}"], [data-value="page:reused_sheet:${path}"])`);
  // A window that has just loaded its cell may take the focus once; the list shows again when the field has it.
  await expect(async () => {
    if (!(await row.isVisible())) {
      // FindACell's blur timer can close the list while the field keeps the focus (a quick blur and refocus, e.g. a window
      // finishing its load): blur, let the timer run, focus again. Reported to D (WindowBar.tsx is D's now).
      await find.blur();
      await page.waitForTimeout(250);
      await find.focus();
    }
    await expect(row).toBeVisible({ timeout: 1000 });
  }).toPass({ timeout: 10_000 });
  await row.click();
}

test("d9: a page picked in Find a cell shows in a window already on its cell (review 1)", async ({ page }) => {
  const p = await secondPage();
  await open(page, "fixture/reused_sheet");
  const win = page.locator('.schematic:is([data-cell="fixture/reused_sheet"], [data-cell="reused_sheet"])').first();
  await expect(win.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  const top = await win.getAttribute("data-path");
  const topNumber = 1;
  expect(top).not.toBe(p.path);
  await pickPage(page, p.path, p.number ?? 2);
  await expect(win).toHaveAttribute("data-path", p.path);
  // Asked for again after moving away: shown again.
  await pickPage(page, top!, topNumber);
  await expect(win).toHaveAttribute("data-path", top!);
  await pickPage(page, p.path, p.number ?? 2);
  await expect(win).toHaveAttribute("data-path", p.path);
});

test("d9: a page picked in Find a cell opens on that page in a window on another cell (review 1)", async ({ page }) => {
  const p = await secondPage();
  // In the Workspace, so its pages are listed (other cells' pages come from the session).
  const c = await session();
  const ws = (await c.call("prefs.get", {})).workspace?.cells ?? [];
  if (!ws.some((x) => cellIdRe("fixture/reused_sheet").test(x))) await c.call("prefs.set", { prefs: { workspace: { cells: [...ws, "fixture/reused_sheet"] } } });
  c.close();
  await open(page, "fixture/rc_filter");
  await expect(page.locator('.schematic:is([data-cell="fixture/rc_filter"], [data-cell="rc_filter"]) canvas.viewer').first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  await pickPage(page, p.path, p.number ?? 2);
  const win = page.locator('.schematic:is([data-cell="fixture/reused_sheet"], [data-cell="reused_sheet"])').first();
  await expect(win).toHaveAttribute("data-path", p.path, { timeout: 30_000 });
});

test("d9: the Add a cell form is a modal dialog: focus inside on every way, Tab stays in, Esc closes, focus goes back (review 4)", async ({ page }) => {
  await open(page);
  await page.locator('[data-files-tab="workspace"]').click();
  const link = page.getByTestId("tree-link-add-cell");
  await link.click();
  const dialog = page.getByRole("dialog", { name: "Add a cell" });
  await expect(dialog).toHaveAttribute("aria-modal", "true");
  const inside = () => dialog.evaluate((d) => d.contains(d.ownerDocument.activeElement));
  await expect.poll(inside).toBe(true);
  await expect(dialog.getByLabel("Cell name")).toBeFocused();
  for (const way of ["Import from another tool", "Open a KiCad file"]) {
    await dialog.getByRole("radio", { name: way }).click();
    await expect.poll(inside).toBe(true);
    // Enter does what the way's button says (the button has the focus); Tab never leaves the dialog.
    for (let i = 0; i < 12; i++) {
      await page.keyboard.press("Tab");
      expect(await inside()).toBe(true);
    }
    await page.keyboard.press("Shift+Tab");
    expect(await inside()).toBe(true);
  }
  await page.keyboard.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(link).toBeFocused();
});
