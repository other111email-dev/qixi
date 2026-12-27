/**
 * Batch 35 n3 (D0518): right-click a part, pin or net › Mark ▸ with Find's markers, on the schematic and the layout.
 * Ben, 2026-12-12: "let's generalize n3 to rightclick component or pin or net and can mark with highlight, probe,
 * circle, etc just like in find tool", "keep personal and lasts only while cell is open".
 *   - Schematic: R2 › Mark ▸ Highlight, a wire's net › Mark ▸ Circle: two marks, each its own colour, as pills and a
 *     "Marks 2" chip; the layout outlines R2's pads in the highlight's colour.
 *   - Layout: right-click pad R2.2 › Ask about / Mark ▸ Arrow: a pin mark, drawn on the layout and the sheet.
 *   - Marks 3 › Clear all takes every mark away, from both. Nothing is ever written into the cell (its overlays stay).
 * On its own ecc83 copy (`demo/ecc83-marks`). Screenshots go to $N3_SHOTS when set (tests/e2e/shots/batch-35/n3-shots/).
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b35-n3-marks.spec.ts
 */
import { cellIdNow } from "./cell-id.ts";
import { existsSync, mkdirSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";

const SHOTS = process.env.N3_SHOTS;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");
const DESIGN = ecc83("marks");
const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

type BoardMark = { id: string; style: string; x: number; y: number };
type SchMark = { id?: string; kind: string };
const boardLit = (page: Page) => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { highlight: string[] } } }).zhinuBoard.get().highlight);
const boardMarks = (page: Page) => page.evaluate(() => ((((globalThis as { zhinuBoardMarks?: Record<string, unknown> }).zhinuBoardMarks ?? {})["2d"] ?? []) as BoardMark[]).filter((m) => m.id.startsWith("pill:")));
const schMarks = (page: Page) => page.evaluate(() => ((globalThis as { zhinuSchematicMarks?: unknown }).zhinuSchematicMarks ?? []) as SchMark[]);
const canvas = (page: Page) => page.locator(".schematic canvas.viewer").first();
const schBar = (page: Page) => page.locator('.win-bar[data-kind="schematic"]').first();
const shot = async (page: Page, name: string) => {
  if (!SHOTS) return;
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
};

async function toPage(page: Page, p: { x: number; y: number }) {
  const box = (await canvas(page).boundingBox())!;
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

/** Right-click at a page point, then Mark ▸ <choice>. */
async function mark(page: Page, at: { x: number; y: number }, choice: string) {
  await page.mouse.click(at.x, at.y, { button: "right" });
  const entry = page.getByRole("menuitem", { name: "Mark", exact: true });
  await expect(entry, `the menu: ${await page.locator(".ask-menu").allInnerTexts().catch(() => [])}`).toBeVisible();
  await entry.hover();
  await page.getByRole("menu", { name: "Mark" }).getByRole("menuitem", { name: choice, exact: true }).click();
  await expect(page.locator(".ask-menu")).toHaveCount(0);
}

let overlaysBefore = -1;
test.afterEach(async ({ page }) => {
  // Leave nothing behind: the marks are the page's, and the cell's overlays are as they were.
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    const st = await c.call("state.get", {});
    if (overlaysBefore >= 0 && st && st.designId === (await cellIdNow(DESIGN))) expect(Object.keys(st.project.overlays).length).toBe(overlaysBefore);
  } finally {
    c.close();
  }
});

test("n3: Mark ▸ from right-click on the schematic and the layout; Marks N › Clear all; never saved in the cell", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(150_000);
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
  const c = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toBe(await cellIdNow(DESIGN));
  const st = (await c.call("state.get", {}))!;
  overlaysBefore = Object.keys(st.project.overlays).length;
  const doc = Object.values(st.project.sheets).find((d) => d.symbols.some((s) => s.annotations[0]?.reference === "R2"))!;
  const r2 = doc.symbols.find((s) => s.annotations[0]?.reference === "R2")!;
  // A long wire away from R2: its middle is the net.
  const wire = [...doc.wires].sort((a, b) => Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y) - Math.hypot(a.b.x - a.a.x, a.b.y - a.a.y)).find((w) => Math.hypot((w.a.x + w.b.x) / 2 - r2.at.x, (w.a.y + w.b.y) / 2 - r2.at.y) > 15)!;
  c.close();
  // The cell's layout in a window beside the sheet (before marking, so the sheet's size stays put).
  await openBoardViewer(page);
  await expect(page.locator(".board-panel")).toBeVisible({ timeout: 20_000 });
  await canvas(page).click({ position: { x: 5, y: 5 } });

  // Fix C: the submenu by keys. → opens it at its first entry, ↓ moves, Escape closes only the submenu, then the menu.
  const r2At = await toPage(page, r2.at);
  await page.mouse.click(r2At.x, r2At.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Mark", exact: true }).focus();
  await page.keyboard.press("ArrowRight");
  const sub = page.getByRole("menu", { name: "Mark" });
  await expect(sub.getByRole("menuitem", { name: "Highlight", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(sub.getByRole("menuitem", { name: "Probe (red)", exact: true })).toBeFocused();
  await page.keyboard.press("ArrowUp");
  await page.keyboard.press("ArrowUp");
  await expect(sub.getByRole("menuitem", { name: "Note…", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(sub).toHaveCount(0);
  await expect(page.locator(".ask-menu")).toHaveCount(1);
  await expect(page.getByRole("menuitem", { name: "Mark", exact: true })).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".ask-menu")).toHaveCount(0);
  await canvas(page).click({ position: { x: 5, y: 5 } });

  // Schematic: R2 › Mark ▸ Highlight.
  await mark(page, await toPage(page, r2.at), "Highlight");
  const pills = schBar(page).locator(".win-pill[data-mark]");
  await expect(pills).toHaveCount(1);
  await expect(pills.first()).toContainText("R2");
  await expect(pills.first()).toHaveAttribute("data-marker", "highlight");
  await expect(schBar(page).getByRole("button", { name: "Marks 1" })).toBeVisible();

  // A wire › Mark ▸ Circle: a second mark, its own colour (R2's card closed first: it may cover the wire).
  await page.keyboard.press("Escape");
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await mark(page, await toPage(page, { x: (wire.a.x + wire.b.x) / 2, y: (wire.a.y + wire.b.y) / 2 }), "Circle");
  await expect(pills).toHaveCount(2);
  await expect(pills.nth(1)).toHaveAttribute("data-marker", "circle");
  const colours = await pills.evaluateAll((els) => els.map((e) => (e as HTMLElement).style.getPropertyValue("--pill")));
  expect(new Set(colours).size).toBe(2);
  await expect.poll(async () => (await schMarks(page)).filter((m) => m.kind === "ring").length).toBeGreaterThanOrEqual(1);
  await shot(page, "schematic-two-marks");

  // The layout: R2's highlight outlines its pads, in its colour.
  await expect.poll(() => page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board?: unknown } } }).zhinuBoard.get().board !== undefined), { timeout: 20_000 }).toBe(true);
  const two = page.locator(".board-panel").getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  await expect.poll(async () => (await boardMarks(page)).filter((m) => m.style === "pad").length, { timeout: 15_000 }).toBeGreaterThanOrEqual(2);

  // Layout: right-click pad R2.2 › the menu has Ask about and Mark ▸; Mark ▸ Arrow.
  const pad = await page.evaluate(() => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf({ pad: "R2.2" }));
  expect(pad).toBeTruthy();
  await page.mouse.click(pad!.x, pad!.y, { button: "right" });
  await expect(page.getByRole("menuitem", { name: "Ask about R2 pin 2" })).toBeVisible();
  await page.keyboard.press("Escape");
  await mark(page, pad!, "Arrow");
  await expect(pills).toHaveCount(3);
  await expect(pills.nth(2)).toContainText("R2 pin 2");
  await expect.poll(async () => (await boardMarks(page)).filter((m) => m.style === "arrow").length).toBe(1);
  // …and on the sheet (the reverse way: marked on the layout, shown on the schematic).
  await expect.poll(async () => (await schMarks(page)).filter((m) => m.kind === "arrow").length).toBeGreaterThanOrEqual(1);
  await shot(page, "layout-and-sheet-three-marks");

  // The layout's pads are lit (viewer highlight) while there are marks…
  // (Polled a while: the schematic link's selection sync used to set the highlight to the sheet's selection, none,
  // ~100 ms after each mark, so the pads went plain; seen in the core-only pass, batch 35 fix K.)
  const litR2 = async () => (await boardLit(page)).some((k) => k.startsWith("R2"));
  await page.waitForTimeout(500);
  expect(await litR2()).toBe(true);
  // A click on the empty sheet (the selection goes to none, and the link sends it) leaves them lit.
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await page.waitForTimeout(500);
  expect(await litR2()).toBe(true);
  // Marks 3 › the list, then Clear all.
  await schBar(page).getByRole("button", { name: "Marks 3" }).click();
  const list = page.getByRole("group", { name: "Marks" });
  await expect(list.locator(".marks-row")).toHaveCount(3);
  await shot(page, "marks-list");
  await list.getByRole("button", { name: "Clear all" }).click();
  await expect(pills).toHaveCount(0);
  await expect(schBar(page).getByRole("button", { name: /^Marks/ })).toHaveCount(0);
  await expect.poll(async () => (await boardMarks(page)).length).toBe(0);
  // …and plain again once they're gone (fix C: the highlight used to stay).
  await expect.poll(() => boardLit(page)).toEqual([]);

  // Fix C: a black probe on a net leaves its pads plain on the layout (as on the sheet, D0067), and its pill keeps a
  // visible rim in dark theme.
  await mark(page, await toPage(page, { x: (wire.a.x + wire.b.x) / 2, y: (wire.a.y + wire.b.y) / 2 }), "Probe (black)");
  await expect(pills).toHaveCount(1);
  await expect(pills.first()).toHaveAttribute("data-black", "");
  await page.waitForTimeout(300);
  expect(await boardLit(page)).toEqual([]);
  const rim = await pills.first().evaluate((el) => {
    const root = document.documentElement, was = root.dataset.theme;
    root.dataset.theme = "dark";
    const c = getComputedStyle(el).borderTopColor;
    if (was === undefined) delete root.dataset.theme;
    else root.dataset.theme = was;
    return c;
  });
  expect(rim).not.toBe("rgb(31, 41, 55)");
  await schBar(page).getByRole("button", { name: "Marks 1" }).click();
  await page.getByRole("group", { name: "Marks" }).getByRole("button", { name: "Clear all" }).click();
  await expect(pills).toHaveCount(0);

  // Never written into the cell.
  const c2 = await connectSession(RPC, ben, WebSocket as never);
  expect(Object.keys((await c2.call("state.get", {}))!.project.overlays).length).toBe(overlaysBefore);
  c2.close();
});
