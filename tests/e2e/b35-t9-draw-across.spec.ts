/**
 * Draw is one canvas (Qixi Q0030, batch 35 t9). Ben, 2026-12-12: "can you make drawing just one huge canvas, user can
 * draw anywhere, not cutoffs. and internally engine can process what windows are open, are touched by the ink".
 *
 * A stroke from the schematic over the gap into the Chat window: stored once (one file in chat/ink/, both places
 * as anchors in order, no ink overlay per place), shown whole (the bit over the gap too); once the Chat window
 * moves (its divider dragged), each window shows its own piece, and it is still one stroke. Undo takes it back whole.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5820 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b35-t9-draw-across.spec.ts
 */
import { cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, type Overlay, type Project, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env.ZHINU_SHOTS;
let c: SessionClient;
const inkOf = async () => Object.values(((await c.call("state.get", {}))!.project as Project).overlays).filter((o): o is Overlay => o.kind === "ink");
const acrossOf = async () => (await c.call("kb.ink.across.list", {})).across;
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

async function drawWithMouse(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
  await page.mouse.up();
}

/** The colour of the ink layer's canvas (or the drawing surface) at a screen point: alpha > 0 where a stroke is drawn. */
const inkAlphaAt = (page: Page, p: { x: number; y: number }) =>
  page.evaluate(({ x, y }) => {
    const cv = [...document.querySelectorAll<HTMLCanvasElement>(".uink canvas")].find((e) => e.width > 0);
    if (!cv) return -1;
    const r = cv.getBoundingClientRect(), k = cv.width / r.width;
    let best = 0;
    // A few px round the point: the stroke is 3 px wide.
    for (let dx = -3; dx <= 3; dx++) for (let dy = -6; dy <= 6; dy++) best = Math.max(best, cv.getContext("2d")!.getImageData(Math.round((x - r.left + dx) * k), Math.round((y - r.top + dy) * k), 1, 1).data[3]!);
    return best;
  }, p);

test("a stroke across two windows is stored once, shown whole, then split when one window moves", async ({ page }) => {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await clearAll();

  // The Chat window beside the schematic (a window with no coordinates of its own: its piece is kept in its px). The
  // layout viewer isn't used: rc_filter's board is a board sketch, where Draw's strokes are the sketch's (D0077).
  const sch = (await page.locator("canvas.viewer").first().boundingBox())!;
  const brd = (await page.getByRole("region", { name: "Chat" }).boundingBox())!;
  const sideBySide = brd.x >= sch.x + sch.width;
  expect(sideBySide || brd.y >= sch.y + sch.height).toBe(true);

  // Straight across, from the middle of the schematic to the middle of the chat, over the windows' edges.
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  const a = { x: sch.x + sch.width * 0.5, y: sch.y + sch.height * 0.5 }, b = { x: brd.x + brd.width * 0.5, y: brd.y + brd.height * 0.5 };
  const pts = Array.from({ length: 49 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 48, y: a.y + ((b.y - a.y) * i) / 48 }));
  await drawWithMouse(page, pts);

  // Stored once: one stroke across places, the sheet then the chat window, no ink overlay in either place.
  await expect.poll(async () => (await acrossOf()).length, { timeout: 15_000 }).toBe(1);
  const [st] = await acrossOf();
  expect(st!.by).toBe("Ben");
  expect(st!.stroke!.points.length).toBe(pts.length);
  expect(st!.anchors.map((x) => x.space.type)).toEqual(["sheet", "panel"]);
  expect(st!.anchors[1]!.space).toMatchObject({ panel: "chat" });
  expect(st!.anchors.every((x) => x.drawnAt && x.scale)).toBe(true);
  expect(st!.items.some((x) => cellIdRe("fixture/rc_filter").test(x))).toBe(true);
  expect(await inkOf()).toHaveLength(0);

  // Shown whole: one stroke, also over the gap between the two windows (cut off there before Q0030).
  const uink = page.locator(".uink");
  await expect(uink).toHaveAttribute("data-across", `${st!.id}:whole`);
  await page.getByRole("button", { name: "Done" }).click();
  await expect(uink).toHaveAttribute("data-across", `${st!.id}:whole`);
  const gapX = sideBySide ? (sch.x + sch.width + brd.x) / 2 : undefined;
  const gap = gapX !== undefined ? pts.reduce((best, p) => (Math.abs(p.x - gapX) < Math.abs(best.x - gapX) ? p : best)) : undefined;
  if (gap) await expect.poll(() => inkAlphaAt(page, gap)).toBeGreaterThan(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/t9-whole.png` });

  // The chat window moves: its divider dragged. Each window shows its own piece; still one stroke stored.
  // The divider between the two windows' groups.
  const g1 = (await page.locator(".dv-groupview", { has: page.locator("canvas.viewer") }).first().boundingBox())!;
  const g2 = brd; // the Chat region is its group
  const sash = sideBySide ? { x: (g1.x + g1.width + g2.x) / 2, y: g2.y + g2.height / 2 } : { x: g2.x + g2.width / 2, y: (g1.y + g1.height + g2.y) / 2 };
  await page.mouse.move(sash.x, sash.y);
  await page.mouse.down();
  await page.mouse.move(sash.x + (sideBySide ? 120 : 0), sash.y + (sideBySide ? 0 : 80), { steps: 8 });
  await page.mouse.up();
  await expect(uink).toHaveAttribute("data-across", `${st!.id}:2`, { timeout: 10_000 });
  // The chat's piece moved with its window: a point of the stroke in the chat is drawn where the window took it.
  const moved = (await page.getByRole("region", { name: "Chat" }).boundingBox())!;
  const inChat = pts.find((p) => (sideBySide ? p.x > brd.x + 30 : p.y > brd.y + 30))!;
  const there = { x: inChat.x + (moved.x - brd.x), y: inChat.y + (moved.y - brd.y) };
  expect(Math.hypot(there.x - inChat.x, there.y - inChat.y)).toBeGreaterThan(40);
  await expect.poll(() => inkAlphaAt(page, there)).toBeGreaterThan(0);
  expect(await acrossOf()).toHaveLength(1);
  expect(await inkOf()).toHaveLength(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/t9-split.png` });

  // One mark: Undo takes the whole stroke back, Redo brings it back with its id.
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await page.getByRole("button", { name: "Undo ink" }).click();
  await expect.poll(async () => (await acrossOf()).length).toBe(0);
  await expect(uink).toHaveAttribute("data-across", "");
  await page.getByRole("button", { name: "Redo ink" }).click();
  await expect.poll(async () => (await acrossOf()).map((x) => x.id)).toEqual([st!.id]);
  await page.getByRole("button", { name: "Done" }).click();
});
