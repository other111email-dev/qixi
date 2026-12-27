/**
 * Batch 36 f3 (batch 35's left-out e2e): a stroke across two OS windows (Qixi Q0030: one Draw canvas per OS window).
 * Driven in the browser, not the desktop app: Playwright's mouse belongs to one page (one OS window), so no input
 * device can carry one drag from one OS window into another there either, and the desktop app's windows are the same
 * pages. So "across" is what a person gets: the stroke drawn to one window's edge, then on in the next window.
 *   1. Two browser windows on one session, the same cell: a stroke in each, the first to its window's right edge, the
 *      second on from the second window's left edge. Two marks, each kept whole by its own window's canvas (never
 *      joined), and each window has both (ink is the session's).
 *   2. A popped-out window (the schematic popped out: a real second OS window of the same page) takes ink (batch 37 s7,
 *      D0107 amended; before, it had no Draw canvas): its own Draw canvas and tools, D works there, a stroke over its
 *      sheet is kept in sheet mm (it pans and zooms with the sheet), and the agent's get_ink reads it.
 * Uses rc_filter (as b35-t9-draw-across); afterEach removes every stroke it made.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5820 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b36-f3-draw-two-os-windows.spec.ts
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type Overlay, type Project, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const DESIGN = "fixture/rc_filter";
let c: SessionClient;
const inkOf = async () => Object.values(((await c.call("state.get", {}))!.project as Project).overlays).filter((o): o is Overlay => o.kind === "ink");
const acrossOf = async () => (await c.call("kb.ink.across.list", {})).across;
/** Every mark kept: one-place ink overlays and strokes across places, by id. */
const marks = async () => [...(await inkOf()).map((o) => ({ id: o.uuid, across: false })), ...(await acrossOf()).map((a) => ({ id: a.id, across: true }))];
const clearAll = async () => {
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  const ids = (await acrossOf()).map((a) => a.id);
  if (ids.length) await c.call("kb.ink.across.remove", { ids });
};

test.beforeEach(async () => {
  c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
});
// What this spec changes: ink on rc_filter and strokes across windows.
test.afterEach(async () => {
  await clearAll().catch(() => undefined);
  c.close();
});

async function open(page: Page) {
  await page.goto(`/?design=${DESIGN}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", DESIGN)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}
async function drawWithMouse(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
  await page.mouse.up();
}
const line = (a: { x: number; y: number }, b: { x: number; y: number }, n = 33) => Array.from({ length: n }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / (n - 1), y: a.y + ((b.y - a.y) * i) / (n - 1) }));
const drawButton = (page: Page) => page.locator("header.bar").getByRole("button", { name: "Draw", exact: true });
/** What the window's ink layer shows of strokes across places ("<id>:whole" / "<id>:<pieces>"). */
const shownIn = (page: Page) => page.locator(".uink").getAttribute("data-across");

test("two browser windows on one session: a stroke to one window's edge and on in the other is two marks, each whole, both in each window", async ({ page, browser }) => {
  await open(page);
  await clearAll();
  // A second OS window on the same session: its own browser window (context), the same cell.
  const ctx2 = await browser.newContext({ viewport: page.viewportSize()! });
  const page2 = await ctx2.newPage();
  try {
    await open(page2);
    const vw = page.viewportSize()!.width;
    const sch = (await page.locator("canvas.viewer").first().boundingBox())!;
    const y = sch.y + sch.height * 0.5;

    // Window 1: from the middle of the sheet to the window's right edge.
    await drawButton(page).click();
    const first = line({ x: sch.x + sch.width * 0.5, y }, { x: vw - 1, y });
    await drawWithMouse(page, first);
    await expect.poll(async () => (await marks()).length, { timeout: 15_000 }).toBe(1);
    const [m1] = await marks();
    // Kept whole up to the edge: across places, the whole stroke; in one place, its one stroke.
    if (m1!.across) expect((await acrossOf())[0]!.stroke!.points.length).toBe(first.length);
    await page.getByRole("button", { name: "Done" }).click();

    // Window 2: on from its left edge to the middle of the sheet.
    const sch2 = (await page2.locator("canvas.viewer").first().boundingBox())!;
    await drawButton(page2).click();
    const second = line({ x: 1, y }, { x: sch2.x + sch2.width * 0.5, y });
    await drawWithMouse(page2, second);
    await expect.poll(async () => (await marks()).length, { timeout: 15_000 }).toBe(2);
    await page2.getByRole("button", { name: "Done" }).click();

    // Two marks, never joined: one per OS window's canvas, the first unchanged by the second.
    const both = await marks();
    expect(new Set(both.map((m) => m.id)).size).toBe(2);
    expect(both.some((m) => m.id === m1!.id)).toBe(true);
    for (const a of await acrossOf()) expect(a.stroke!.points.length === first.length || a.stroke!.points.length === second.length).toBe(true);

    // Each window has both: the strokes across places in its ink layer, the one-place ones in the cell's ink.
    const acrossIds = (await acrossOf()).map((a) => a.id);
    for (const p of [page, page2]) {
      await expect.poll(async () => { const shown = (await shownIn(p)) ?? ""; return acrossIds.every((id) => shown.includes(id)); }, { timeout: 10_000 }).toBe(true);
    }
  } finally {
    await ctx2.close();
  }
});

test("a popped-out window takes ink (batch 37 s7): its own Draw canvas, the stroke kept on the sheet, get_ink reads it", async ({ page }) => {
  await open(page);
  await clearAll();
  // Pop the schematic out (as windows.spec.ts): a second OS window of the same page.
  const schWin = page.locator(".dv-groupview", { has: page.locator(".schematic") });
  const popOut = schWin.getByRole("button", { name: "Pop out", exact: true });
  await popOut.hover();
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  const popup = page.waitForEvent("popup");
  await popOut.click();
  const pop = await popup;
  try {
    const popCanvas = pop.locator("canvas.viewer").first();
    await expect(popCanvas).toHaveAttribute("data-view", /scale/, { timeout: 15_000 });
    // The pop-out has an ink layer of its own; D pressed there turns Draw on (in every window), with its own tools.
    await expect(pop.locator('.uink[data-window="popout"]')).toHaveCount(1);
    await popCanvas.click({ position: { x: 5, y: 5 } });
    await pop.keyboard.press("d");
    await expect(pop.locator('.uink[data-window="popout"] .ink-surface')).toHaveCount(1);
    await expect(pop.locator(".uink .ink-tools").getByRole("button", { name: "Done" })).toBeVisible();
    await expect(page.locator('.uink[data-window="main"] .ink-surface')).toHaveCount(1);
    // A drag over the sheet in the pop-out is kept: one ink mark, on the sheet, in sheet mm.
    const box = (await popCanvas.boundingBox())!;
    const y = box.y + box.height / 2;
    await drawWithMouse(pop, line({ x: box.x + box.width * 0.3, y }, { x: box.x + box.width * 0.7, y }));
    await expect.poll(async () => (await inkOf()).length, { timeout: 15_000 }).toBe(1);
    expect(await acrossOf()).toHaveLength(0);
    const [o] = await inkOf();
    expect(o!.ink!.space.type).toBe("sheet");
    // Anchored to the sheet, not to the window: its points are the sheet's mm, so they don't move when the window does.
    const before = o!.ink!.strokes[0]!.points.map((q) => [q.x, q.y]);
    await pop.setViewportSize({ width: Math.round(box.width * 0.8) + 40, height: 700 }).catch(() => undefined);
    const after = (await inkOf())[0]!.ink!.strokes[0]!.points.map((q) => [q.x, q.y]);
    expect(after).toEqual(before);
    // The pop-out shows it while drawing (its own surface draws the sheet's ink).
    await expect.poll(() => pop.locator('.uink[data-window="popout"] canvas').count()).toBeGreaterThan(0);
    // The report's picture of it (only when asked: S7_SHOTS=<folder>).
    if (process.env["S7_SHOTS"]) await pop.screenshot({ path: `${process.env["S7_SHOTS"]}/popout-drawing.png` });
    // The agent reads it with get_ink, as any other ink.
    const ctx = { call: (m: never, p: never) => c.call(m, p), project: async () => (await c.call("state.get", {}))!.project as Project } as unknown as ToolContext;
    const got = await runTool("get_ink", {}, ctx);
    expect(got.isError ?? false).toBe(false);
    expect(got.text).toContain(o!.uuid);
    await pop.locator(".uink .ink-tools").getByRole("button", { name: "Done" }).click();
    await expect(pop.locator(".uink .ink-surface")).toHaveCount(0);
  } finally {
    // Dock it back (closing its window docks it, D0168).
    if (!pop.isClosed()) await pop.close({ runBeforeUnload: true });
    await expect.poll(() => pop.isClosed()).toBe(true);
  }
  // Docked again: the main window still has its one ink layer and the stroke is still there.
  await expect(page.locator(".uink")).toHaveCount(1);
  expect(await inkOf()).toHaveLength(1);
});
