/**
 * Ink over the views (D0074) in a real browser: draw a circle round a part
 * with the mouse, check the overlay and what it means in words, undo and redo
 * it, attach it to the chat; one finger draws while two fingers pan (touch,
 * through Chromium's touch emulation); and ink on the board.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, describeInk, findSymbols, type Overlay, type Project, type SessionClient, symbolBox } from "@zhinu/core";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = () => connectSession(RPC, ben, WebSocket as never);
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const inkOf = (p: Project) => Object.values(p.overlays).filter((o): o is Overlay => o.kind === "ink");

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const watcher = await session();
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}

type View = { scale: number; ox: number; oy: number };
const viewOf = async (page: Page) => JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!) as View;
async function toPage(page: Page, p: { x: number; y: number }) {
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  const v = await viewOf(page);
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}
/** Points of a loop round a centre (page px), a bit more than one turn, as a hand draws it. */
const loop = (c: { x: number; y: number }, r: number, n = 40) => Array.from({ length: n + 1 }, (_, i) => ({ x: c.x + r * Math.cos((i / n) * 2.1 * Math.PI), y: c.y + r * 0.8 * Math.sin((i / n) * 2.1 * Math.PI) }));

async function drawWithMouse(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
  await page.mouse.up();
}

test("ink on the schematic: circle a part with the mouse, in words, undo/redo, show the chat, touch", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });

  // R1's middle on the page, and a loop round it.
  const project = await state(c);
  const hit = findSymbols(project, "R1")[0]!;
  const doc = project.sheets[hit.file]!;
  const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
  const mid = await toPage(page, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });
  const corner = await toPage(page, b.max);
  const r = Math.max(Math.abs(corner.x - mid.x), Math.abs(corner.y - mid.y)) * 1.6 + 8;

  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  await expect(page.getByRole("toolbar", { name: "Ink" })).toBeVisible();
  await drawWithMouse(page, loop(mid, r));

  // One ink overlay, on this sheet, saved with the design, and it reads as "circled R1".
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  let ink = inkOf(await state(c));
  expect(ink[0]).toMatchObject({ lifetime: "persisted", ink: { space: { type: "sheet", path: hit.path } } });
  const after = await state(c);
  const d = describeInk(after, ink, computeNetlist(after));
  expect(d.text).toBe("On the top sheet: circled R1.");
  expect(d.anchors).toEqual([{ type: "symbol", id: hit.id, path: hit.path }]);

  // Undo / redo are the ink's own while drawing.
  await page.keyboard.press("Control+z");
  await expect.poll(async () => inkOf(await state(c)).length).toBe(0);
  await page.keyboard.press("Control+y");
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  ink = inkOf(await state(c));

  // Show the chat: a picture and the words wait above the chat input.
  await page.getByRole("button", { name: "Show the chat", exact: true }).click();
  const attached = page.getByLabel("Attached to your next message");
  await expect(attached).toBeVisible();
  await expect(attached.locator("img")).toHaveAttribute("src", /^data:image\/png;base64,/);
  await expect(attached.locator("figure")).toHaveAttribute("title", "On the top sheet: circled R1.");

  // Touch: two fingers pan the schematic (no ink), one finger draws.
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 5 });
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: { x: number; y: number }[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ x: p.x, y: p.y, id: i + 1, radiusX: 2, radiusY: 2, force: 0.5 })) });
  const before = await viewOf(page);
  // Both fingers well inside the schematic window, whatever its size.
  const cv = (await page.locator("canvas.viewer").first().boundingBox())!;
  const a = { x: cv.x + cv.width * 0.3, y: cv.y + cv.height * 0.8 }, b2 = { x: cv.x + cv.width * 0.55, y: cv.y + cv.height * 0.8 };
  await touch("touchStart", [a]);
  await touch("touchMove", [a, b2]);
  for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: a.x + i * 6, y: a.y + i * 4 }, { x: b2.x + i * 6, y: b2.y + i * 4 }]);
  await touch("touchEnd", []);
  await expect.poll(async () => (await viewOf(page)).ox).not.toBe(before.ox);
  expect(inkOf(await state(c))).toHaveLength(1);
  const f = { x: mid.x - r - 60, y: mid.y };
  await touch("touchStart", [f]);
  for (let i = 1; i <= 10; i++) await touch("touchMove", [{ x: f.x + i * 3, y: f.y + i * 5 }]);
  await touch("touchEnd", []);
  await expect.poll(async () => inkOf(await state(c)).length).toBe(2);
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: false });

  // Done: saved ink is still drawn on the schematic (and the ink toolbar goes).
  await page.keyboard.press("Escape");
  await expect(page.getByRole("toolbar", { name: "Ink" })).toHaveCount(0);
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  c.close();
});

test("undo right after drawing, before the stroke is back from a slow server, takes it off the server too", async ({ page }) => {
  // Everything the server sends this page arrives 1.5 s late, as on a busy machine: Ctrl+Z comes before the stroke is back.
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => void setTimeout(() => ws.send(m), 1500));
    ws.onMessage((m) => server.send(m));
  });
  await open(page, "fixture/rc_filter");
  const c = await session();
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  const project = await state(c);
  const hit = findSymbols(project, "R1")[0]!;
  const doc = project.sheets[hit.file]!;
  const b = symbolBox(doc, doc.symbols.find((s) => s.uuid === hit.id)!);
  const mid = await toPage(page, { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 });

  await page.getByRole("button", { name: "Draw", exact: true }).first().click();
  await expect(page.getByRole("toolbar", { name: "Ink" })).toBeVisible();
  await drawWithMouse(page, loop(mid, 40));
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1); // on the server; the page doesn't know yet
  await page.keyboard.press("Control+z");
  await expect.poll(async () => inkOf(await state(c)).length).toBe(0);
  // And it stays gone once the page has caught up.
  await page.waitForTimeout(2000);
  expect(inkOf(await state(c))).toHaveLength(0);
  await page.keyboard.press("Escape");
  c.close();
});

test("ink on the board: circle a footprint, in words", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  await openBoardViewer(page);
  const panel = page.locator(".board-panel");
  // The design may already have a board (an earlier test attaches one, D0071); else the example board.
  const example = panel.getByRole("button", { name: "show the example board" });
  // Wait for one or the other: isVisible() doesn't wait, and the hint shows only once the cell is known to have no
  // board (the blank sketch board is up meanwhile, so "a board" alone doesn't count). In a full run that check can
  // still be on its way here.
  const hasBoard = () => page.evaluate(() => { const s = (window as unknown as { zhinuBoard: { get(): { board?: unknown; from?: string } } }).zhinuBoard.get(); return s.board !== undefined && s.from !== "sketch"; });
  await expect.poll(async () => (await example.isVisible()) || (await hasBoard()), { timeout: 30_000 }).toBe(true);
  if (!(await hasBoard())) await example.click();
  await page.locator(".dv-groupview", { has: panel }).getByRole("button", { name: "Maximise" }).click();
  await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/);
  // It says so before the window has grown too: measure only once the view stands still (joint run 7 of batch 47 circled an empty spot).
  let view = "";
  await expect.poll(async () => { const was = view; view = `${await page.locator("canvas.board-2d").getAttribute("data-view")} ${JSON.stringify(await page.locator("canvas.board-2d").boundingBox())}`; return view === was; }, { intervals: [400] }).toBe(true);

  const screenOf = (key: string) => page.evaluate((k) => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } } }).zhinuBoard.screenOf({ pad: k }), key);
  const p1 = await screenOf("R1.1"), p2 = await screenOf("R1.2");
  const mid = { x: (p1.x + p2.x) / 2, y: (p1.y + p2.y) / 2 };
  // Round R1 only, in board terms: the layout's side panel (batch 28 e3) leaves the board smaller on screen, so a fixed
  // pixel margin reached J1 and C1.
  const r = Math.hypot(p1.x - p2.x, p1.y - p2.y) * 0.9 + 4;
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await drawWithMouse(page, loop(mid, r));
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  const ink = inkOf(await state(c));
  expect(ink[0]!.ink!.space).toEqual({ type: "board", side: "top" });
  const board = (await page.evaluate(() => (window as unknown as { zhinuBoard: { get(): { board: unknown } } }).zhinuBoard.get().board)) as Parameters<typeof describeInk>[3];
  const project = await state(c);
  expect(describeInk(project, ink, computeNetlist(project), board).text).toMatch(/^On the board \(top side\): circled R1\b/);
  await page.keyboard.press("Escape");
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  c.close();
});
