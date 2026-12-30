/**
 * Batch 25 group B (Zhinü D0456, D0457, D0458): a cell per window, its path and search in the window's purple bar
 * (no white row), find with pills shared by the windows on a cell, a found pin marked as the pin, Value / Move / Drag off
 * the key strip, drag keeps wires and Ctrl+drag leaves them. Checked through the live session where it can be.
 */
import { byCell, cellIdNow, cellIdRe, expectCell } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn } from "./features.ts";
import { restoreWorkspaceAfter } from "./zhinu-workspace.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = (actor: Actor = ben) => connectSession(RPC, actor, WebSocket as never);
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;

// The first test adds rc_filter to the Workspace; put it back after the file (batch 31 X review fix 5).
restoreWorkspaceAfter();

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expectCell(page, design, 30_000);
  await expect(page.locator(`.schematic${byCell("data-cell", await cellIdNow(design))} canvas.viewer`).first()).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
}

/** The bar of the schematic window on this cell. */
const barOf = (page: Page, cell: string) => page.locator(`.win-bar[data-kind="schematic"]${byCell("data-cell", cell)}`);
const schematicOf = (page: Page, cell: string) => page.locator(`.schematic${byCell("data-cell", cell)}`);

async function toPage(page: Page, cell: string, p: { x: number; y: number }) {
  const canvas = schematicOf(page, cell).locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

test("L7: Schematic opens an empty window whose title is the search; two cells side by side; the page follows the focused one", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  await open(page, "demo/ecc83");
  const ecc = await cellIdNow("demo/ecc83"); // nothing here edits it, so it keeps this id
  // No cell pill on the top bar; Schematic and Layout buttons instead.
  await expect(page.locator('button[aria-haspopup="listbox"][aria-label="Cell"]')).toHaveCount(0);
  // Layout is an add-on (D0127): without it there is no Layout button.
  await expect(page.getByRole("button", { name: "Layout", exact: true })).toHaveCount(addonsOn("layout") ? 1 : 0);
  await page.locator('button.icon[aria-label="Schematic"]').click();
  const search = page.getByRole("combobox", { name: "Open a cell or page in this window" });
  await expect(search).toBeFocused();
  // Workspace first, then All (rc_filter may be in the Workspace already from another spec); picking from All opens it
  // here and adds it to the Workspace.
  await search.pressSequentially("rc filt");
  const list = page.locator('[role="listbox"][aria-label="Cells and pages"]');
  const row = list.locator(':is([data-value="fixture/rc_filter"], [data-value="rc_filter"])');
  await expect(row).toHaveAttribute("data-section", /^(all|workspace|recent)$/);
  const section = await row.getAttribute("data-section");
  await page.keyboard.press("Enter");
  await expect(schematicOf(page, "fixture/rc_filter").locator("canvas.viewer")).toHaveAttribute("data-view", /scale/, { timeout: 30_000 });
  if (section === "recent") {
    // An earlier spec opened rc_filter and put its Workspace back (restoreWorkspaceAfter), so rc_filter is Recent: a Recent
    // pick opens it and leaves the Workspace as it is (batch 30 e5, D0500). Add it the person's way, with Find a cell.
    await page.getByRole("tab", { name: "Workspace" }).or(page.locator(".dv-tab", { hasText: "Workspace" })).first().click();
    await expect(page.locator(".items").getByText("rc_filter", { exact: true })).toHaveCount(0);
    const find = page.getByRole("combobox", { name: "Find a cell" });
    await find.click();
    await find.fill("rc_filter");
    await page.locator('[role="listbox"][aria-label="Find a cell: matches"] :is([data-value="fixture/rc_filter"], [data-value="rc_filter"])').click();
  }
  // The first window kept its cell.
  await expect(schematicOf(page, ecc)).toHaveCount(1);
  // Focus follows: Simulate, the chat and the Workspace use the cell of the window last used.
  await schematicOf(page, "fixture/rc_filter").locator("canvas.viewer").click({ position: { x: 8, y: 8 } });
  await expect(page.locator(".app")).toHaveAttribute("data-design", cellIdRe("fixture/rc_filter"), { timeout: 15_000 });
  await schematicOf(page, ecc).locator("canvas.viewer").click({ position: { x: 8, y: 8 } });
  await expect(page.locator(".app")).toHaveAttribute("data-design", ecc, { timeout: 15_000 });
  // The Workspace holds both cells, by name; the title is the hover text (batch 27 e24).
  await page.getByRole("tab", { name: "Workspace" }).or(page.locator(".dv-tab", { hasText: "Workspace" })).first().click();
  await expect(page.locator(".items").getByText("rc_filter", { exact: true }).first()).toBeVisible();
  // The chat's bar names no cell.
  await expect(page.locator(".chat-tab")).not.toContainText("·");
  // The search lists the Workspace's cells with nothing typed, and the old menu's actions.
  await barOf(page, ecc).locator(".win-now").click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  await expect(list.locator('[data-section="workspace"]:is([data-value="fixture/rc_filter"], [data-value="rc_filter"])')).toHaveCount(1);
  await expect(list.locator('[data-value="__add__"]')).toHaveCount(1);
  await page.keyboard.press("Escape");
  await expect(list).toHaveCount(0);
});

test("L7: the title search finds pages: \"sheet 2\" and the path goes up by its links", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  await open(page, "demo/complex_hierarchy");
  const bar = barOf(page, "demo/complex_hierarchy");
  const top = await schematicOf(page, "demo/complex_hierarchy").getAttribute("data-path");
  await bar.locator(".win-now").click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  await page.keyboard.type("sheet 2");
  const row = page.locator('[role="listbox"][aria-label="Cells and pages"] [data-section="page"]').first();
  await expect(row).toBeVisible();
  await page.keyboard.press("Enter");
  await expect(schematicOf(page, "demo/complex_hierarchy")).not.toHaveAttribute("data-path", top!);
  // The pill names the page; its list (nothing typed) has the pages above it, page 1 among them (batch 26 d17, D0470).
  await expect(bar.locator(".win-cell-page")).toContainText("page 2");
  await bar.locator(".win-now").click();
  await page.locator(`[role="listbox"][aria-label="Cells and pages"] :is([data-value="page:demo/complex_hierarchy:${top}"], [data-value="page:complex_hierarchy:${top}"])`).click();
  await expect(schematicOf(page, "demo/complex_hierarchy")).toHaveAttribute("data-path", top!);
});

test("c11, d7: the old toolbar stays gone (the white row is the pill and find); F fits like Home", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await expect(page.locator(".schematic .toolbar")).toHaveCount(0);
  await expect(barOf(page, "fixture/rc_filter").locator(".win-cell-name")).toHaveText("rc_filter");
  const canvas = schematicOf(page, "fixture/rc_filter").locator("canvas.viewer");
  // The opening view may still settle (or be the view kept from an earlier visit), so fit with Home first: F is checked
  // against Home's fit.
  await canvas.click({ position: { x: 6, y: 6 } });
  await page.keyboard.press("Home");
  let fitted: string | null = null;
  await expect.poll(async () => {
    const v = await canvas.getAttribute("data-view");
    const same = v === fitted;
    fitted = v;
    return same;
  }, { intervals: [300] }).toBe(true);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.wheel(0, -600);
  await expect(canvas).not.toHaveAttribute("data-view", fitted!);
  await canvas.click({ position: { x: 6, y: 6 } });
  await page.keyboard.press("f");
  await expect(canvas).toHaveAttribute("data-view", fitted!);
});

test("c12, c17: find a pin → a pill, the pin itself selected; the pill's form; pills shared by the windows on the cell", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const bar = barOf(page, "fixture/rc_filter");
  // Ctrl+F focuses the front window's find.
  await schematicOf(page, "fixture/rc_filter").locator("canvas.viewer").click({ position: { x: 6, y: 6 } });
  await page.keyboard.press("Control+f");
  const find = bar.getByRole("textbox", { name: "Find a part, pin or net in this cell" });
  await expect(find).toBeFocused();
  await find.fill("R1.1");
  await page.keyboard.press("Enter");
  await expect(bar.locator(".win-pill")).toHaveCount(1);
  await expect(bar.locator(".win-pill")).toContainText("R1 pin 1");
  // c17: the pin is selected (its card), not the whole part.
  await expect(page.locator(".pin-card").first()).toContainText("R1.1");
  // The pill's form: marker, colour, label, where it shows.
  await bar.locator(".win-pill-text").click();
  const form = page.getByRole("dialog", { name: "How R1 pin 1 shows" });
  await form.getByRole("button", { name: "Circle" }).click();
  await expect(form.getByRole("button", { name: "Circle" })).toHaveAttribute("aria-pressed", "true");
  await expect(bar.locator(".win-pill")).toHaveAttribute("data-marker", "circle");
  await page.keyboard.press("Escape");
  await page.locator(".schematic canvas.viewer").first().click({ position: { x: 6, y: 6 } });
  await expect(form).toHaveCount(0);
  // A second window on the same cell shows the same pills.
  await page.locator('button.icon[aria-label="Schematic"]').click();
  await expect(page.getByRole("combobox", { name: "Open a cell or page in this window" })).toBeFocused();
  await page.keyboard.type("rc_filter");
  await page.locator('[role="listbox"][aria-label="Cells and pages"] :is([data-value="fixture/rc_filter"], [data-value="rc_filter"])').first().click();
  await expect(barOf(page, "fixture/rc_filter")).toHaveCount(2);
  await expect(barOf(page, "fixture/rc_filter").nth(1).locator(".win-pill")).toContainText("R1 pin 1");
  // × removes it everywhere.
  // A narrow window folds its find to ⌕ and a count; pills are the cell's, so take any window where the pill shows (the
  // layout's, a wide schematic's), or unfold one.
  const remove = page.getByRole("button", { name: "Remove R1 pin 1" }).filter({ visible: true });
  if (!(await remove.count())) await bar.locator(".win-find-icon").filter({ visible: true }).first().click();
  await remove.first().click();
  await expect(page.locator(".win-pill")).toHaveCount(0);
});

test("c9, c10: Value, Move and Drag off the strip; drag keeps wires, Ctrl+drag leaves them", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const strip = page.getByRole("toolbar", { name: "Keys for Schematic" });
  await expect(strip).toContainText("Rotate");
  for (const gone of ["Value", "Move", "Drag"]) await expect(strip.getByRole("button", { name: new RegExp(`^${gone}\\b`) })).toHaveCount(0);
  const c = await session();
  const sym = async () => Object.values((await state(c)).sheets).flatMap((d) => d.symbols).find((s) => s.fields.Reference === "R1")!;
  const wires = async () => JSON.stringify(Object.values((await state(c)).sheets).flatMap((d) => d.wires.map((w) => [w.a, w.b])));
  const r1 = await sym();
  // Compared in 100 nm, schematic.jsonl's unit (D0482): R1 may sit where an earlier spec left it (session-map moves it to
  // 103.81 + 2.54 = 106.35000000000001; saved and opened again, the file makes that 106.35), and r1.at.x + 5.08 then
  // differs in the last bit from the moved part (106.35 + 5.08 = 111.42999999999999, the part at 111.43).
  const iu = (p: { x: number; y: number }) => ({ x: Math.round(p.x * 1e4), y: Math.round(p.y * 1e4) });
  const moved = iu({ x: r1.at.x + 5.08, y: r1.at.y + 5.08 });
  const before = await wires();
  // Ctrl+drag starting on the part: it moves, the wires stay.
  const from = await toPage(page, "fixture/rc_filter", r1.at);
  const to = await toPage(page, "fixture/rc_filter", { x: r1.at.x + 5.08, y: r1.at.y + 5.08 });
  await page.keyboard.down("Control");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => iu((await sym()).at)).toEqual(moved);
  expect(await wires()).toBe(before);
  // Ctrl+click (no move) still toggles the part in the selection rather than moving it.
  const at = await toPage(page, "fixture/rc_filter", (await sym()).at);
  await page.keyboard.down("Control");
  await page.mouse.click(at.x, at.y);
  await page.keyboard.up("Control");
  expect(iu((await sym()).at)).toEqual(moved);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => iu((await sym()).at)).toEqual(iu(r1.at));
  c.close();
});
