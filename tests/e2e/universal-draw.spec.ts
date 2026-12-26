/**
 * One Draw for the whole app (D0107): the top bar's Draw and its hotkey toggle draw mode from
 * anywhere; one stroke drawn across the schematic and the board (two windows side by side)
 * is kept once with both places as anchors (Qixi Q0030, batch 35 t9; it was one piece per place),
 * and Show the chat attaches it as one mark with both places in order. Also a PDF-free window (the chat) takes ink.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { connectSession, findSymbols, type Overlay, type Project, type SessionClient, symbolBox } from "@zhinu/core";
import { existsSync } from "node:fs";
import { ecc83 } from "./demos.ts";
import { addonsOn } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const session = () => connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const inkOf = (p: Project) => Object.values(p.overlays).filter((o): o is Overlay => o.kind === "ink");
/** Strokes across places, each kept once (Qixi Q0030). */
const acrossOf = async (c: SessionClient) => (await c.call("kb.ink.across.list", {})).across;
const clearAcross = async (c: SessionClient) => { const ids = (await acrossOf(c)).map((a) => a.id); if (ids.length) await c.call("kb.ink.across.remove", { ids }); };
const SHOTS = process.env.ZHINU_SHOTS;
/**
 * The stroke across the schematic and the board needs a cell with a layout: its own ecc83 copy (demos.ts). rc_filter
 * had "show the example board" until batch 34; its layout window now says "No layout of its own yet: place by
 * schematic", and placing would write a board into the shared fixture (batch 35 fixT).
 */
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_pcb");
const BOARD_CELL = ecc83("universal-draw");
/** The strokes across places there before a test (the rest are this test's, removed in afterEach). */
let acrossBefore: string[] | undefined;
test.afterEach(async () => {
  if (!acrossBefore) return;
  const c = await session();
  try {
    const ids = (await acrossOf(c)).map((a) => a.id).filter((id) => !acrossBefore!.includes(id));
    if (ids.length) await c.call("kb.ink.across.remove", { ids });
    if ((await c.call("state.get", {}))?.designId === BOARD_CELL) await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  } finally {
    c.close();
    acrossBefore = undefined;
  }
});

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}

async function drawWithMouse(page: Page, pts: { x: number; y: number }[]) {
  await page.mouse.move(pts[0]!.x, pts[0]!.y);
  await page.mouse.down();
  for (const p of pts.slice(1)) await page.mouse.move(p.x, p.y);
  await page.mouse.up();
}

test("the top bar's Draw and its hotkey turn draw mode on and off from any window", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const draw = page.locator("header.bar").getByRole("button", { name: "Draw", exact: true });
  const bar = page.getByRole("toolbar", { name: "Ink" });
  // No Draw buttons in the views any more: one in the top bar.
  await expect(page.getByRole("button", { name: "Draw", exact: true })).toHaveCount(1);
  await draw.click();
  await expect(bar).toBeVisible();
  await expect(draw).toHaveAttribute("aria-pressed", "true");
  await bar.getByRole("button", { name: "Done" }).click();
  await expect(bar).toHaveCount(0);

  // The hotkey (Ctrl+Alt+P by default), with the focus in another window (the files list); Esc leaves.
  await page.locator(".explorer, [aria-label='Show files']").first().click();
  await page.keyboard.press("Control+Alt+p");
  await expect(bar).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(bar).toHaveCount(0);
  await page.keyboard.press("Control+Alt+p");
  await expect(bar).toBeVisible();
  await page.keyboard.press("Control+Alt+p");
  await expect(bar).toHaveCount(0);
  // D toggles it too (item 11), but never while typing: in the chat box it's just a letter.
  await page.keyboard.press("d");
  await expect(bar).toBeVisible();
  await page.keyboard.press("d");
  await expect(bar).toHaveCount(0);
  const box = page.getByRole("textbox", { name: /message/i }).first();
  if (await box.count()) {
    await box.click();
    await page.keyboard.type("d");
    await expect(bar).toHaveCount(0);
    await expect(box).toHaveValue(/d$/);
    await box.fill("");
  }
});

test("one stroke across the schematic and the board: kept once with both places, and the chat gets it as one mark", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.skip(!addonsOn("layout"), "layout add-on off");
  test.setTimeout(120_000);
  const c = await session();
  acrossBefore = (await acrossOf(c)).map((a) => a.id);
  await open(page, BOARD_CELL);
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(BOARD_CELL));
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  await clearAcross(c);
  await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith("zhinu.ink.shown.")).forEach((k) => localStorage.removeItem(k)));

  // The board beside the schematic: the copy's own layout (not the blank sketch board shown while it loads).
  await openBoardViewer(page);
  const hasBoard = () => page.evaluate(() => { const s = (window as unknown as { zhinuBoard: { get(): { board?: unknown; from?: string } } }).zhinuBoard.get(); return s.board !== undefined && s.from !== "sketch"; });
  await expect.poll(hasBoard, { timeout: 30_000 }).toBe(true);
  const two = page.locator(".board-panel").getByRole("button", { name: "2D", exact: true });
  if (await two.isVisible()) await two.click();
  await expect(page.locator("canvas.board-2d")).toHaveAttribute("data-view", /scale/);
  const sch = (await page.locator("canvas.viewer").first().boundingBox())!;
  const brd = (await page.locator("canvas.board-2d").boundingBox())!;
  // Two windows, side by side or one above the other.
  expect(brd.x >= sch.x + sch.width || brd.y >= sch.y + sch.height || sch.x >= brd.x + brd.width || sch.y >= brd.y + brd.height).toBe(true);

  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  // A wavy stroke from the middle of the schematic to the middle of the board.
  const a = { x: sch.x + sch.width * 0.5, y: sch.y + sch.height * 0.5 }, b = { x: brd.x + brd.width * 0.5, y: brd.y + brd.height * 0.5 };
  const pts = Array.from({ length: 41 }, (_, i) => ({ x: a.x + ((b.x - a.x) * i) / 40, y: a.y + ((b.y - a.y) * i) / 40 + 12 * Math.sin(i / 3) }));
  await drawWithMouse(page, pts);

  // Kept once (Q0030): one stroke, the sheet then the board as its anchors, no piece kept per place.
  await expect.poll(async () => (await acrossOf(c)).length).toBe(1);
  expect(inkOf(await state(c))).toHaveLength(0);
  const [wavy] = await acrossOf(c);
  expect(wavy!.anchors.map((x) => x.space.type)).toEqual(["sheet", "board"]);
  expect(wavy!.anchors.map((x) => x.piece.id)).toEqual([`${wavy!.id}.1`, `${wavy!.id}.2`]);

  // Circle R1 on the schematic, then an arrow from it on the schematic to R1 on the board.
  const project = await state(c);
  const hit = findSymbols(project, "R1")[0]!;
  const doc = project.sheets[hit.file]!;
  const box = symbolBox(doc, doc.symbols.find((x) => x.uuid === hit.id)!);
  const v = JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const r1 = { x: sch.x + ((box.min.x + box.max.x) / 2) * v.scale + v.ox, y: sch.y + ((box.min.y + box.max.y) / 2) * v.scale + v.oy };
  const rad = Math.max((box.max.x - box.min.x) * v.scale, (box.max.y - box.min.y) * v.scale) * 0.9 + 10;
  await drawWithMouse(page, Array.from({ length: 41 }, (_, i) => ({ x: r1.x + rad * Math.cos((i / 40) * 2.1 * Math.PI), y: r1.y + rad * 0.8 * Math.sin((i / 40) * 2.1 * Math.PI) })));
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  const pad = await page.evaluate(() => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } } }).zhinuBoard.screenOf({ pad: "R1.1" }));
  const bar = page.getByRole("toolbar", { name: "Ink" });
  await bar.getByRole("button", { name: /Shapes|Rectangle|Line|Arrow|Ellipse|Step/ }).click();
  await page.getByRole("menuitemradio", { name: "Arrow" }).click();
  await drawWithMouse(page, [{ x: r1.x, y: r1.y + rad }, { x: (r1.x + pad.x) / 2, y: (r1.y + rad + pad.y) / 2 }, pad]);
  await expect.poll(async () => (await acrossOf(c)).length).toBe(2);
  await bar.getByRole("button", { name: "Pen", exact: true }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/universal-draw-two-panes.png` });

  // Show the chat: the circle on the sheet, and each stroke across the windows as one mark, its places in order;
  // each with a picture (the strokes across are shown whole: nothing moved).
  await page.getByRole("button", { name: "Show the chat", exact: true }).click();
  const attached = page.getByLabel("Attached to your next message");
  await expect(attached.locator("figure")).toHaveCount(3);
  await expect(attached.locator("img")).toHaveCount(3);
  const titles = await attached.locator("figure").evaluateAll((fs) => fs.map((f) => f.getAttribute("title") ?? ""));
  expect(titles.find((t) => /^On the top sheet: /.test(t))).toMatch(/circled R1/);
  const across = titles.filter((t) => /drawn across 2 places, in order: 1\. the top sheet.*; 2\. the board \(top side\)/.test(t));
  expect(across).toHaveLength(2);
  expect(across.filter((t) => t.startsWith("One arrow by Ben"))).toHaveLength(1);
  console.log(titles.join("\n"));
  // Pictures are crops round the ink, not the whole window.
  const size = await attached.locator("img").first().evaluate((img: HTMLImageElement) => new Promise<{ w: number; h: number }>((r) => (img.complete ? r({ w: img.naturalWidth, h: img.naturalHeight }) : (img.onload = () => r({ w: img.naturalWidth, h: img.naturalHeight })))));
  expect(Math.max(size.w, size.h)).toBeLessThanOrEqual(1600);
  if (SHOTS) {
    await page.keyboard.press("Escape");
    await page.getByLabel("Attached to your next message").screenshot({ path: `${SHOTS}/universal-draw-chat-strip.png` });
    await page.locator(".dv-groupview", { has: page.getByLabel("Attached to your next message") }).screenshot({ path: `${SHOTS}/universal-draw-chat.png` });
    await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  }

  // Shown once: nothing new, so Show the chat again attaches what's on screen, without doubling up.
  await page.getByRole("button", { name: "Show the chat", exact: true }).click();
  await expect(attached.locator("figure")).toHaveCount(3);

  // A stroke over the chat window (no coordinates of its own): kept for the visit, in that window's px.
  const chat = (await page.locator(".dv-groupview", { has: page.getByLabel("Attached to your next message") }).boundingBox())!;
  const m = { x: chat.x + chat.width / 2, y: chat.y + chat.height / 3 };
  await drawWithMouse(page, [m, { x: m.x + 30, y: m.y + 5 }, { x: m.x + 60, y: m.y + 2 }]);
  await expect.poll(async () => inkOf(await state(c)).length).toBe(2);
  const win = inkOf(await state(c)).find((o) => o.ink!.space.type === "panel")!;
  expect(win).toMatchObject({ lifetime: "session", anchor: { type: "screen", panel: "chat" }, ink: { space: { type: "panel", panel: "chat", view: "chat" } } });
  // Only the new place goes to the chat now.
  await page.getByRole("button", { name: "Show the chat", exact: true }).click();
  await expect(attached.locator("figure")).toHaveCount(4);
  await expect(attached.locator("figure").last()).toHaveAttribute("title", /^On the Chat window: /);

  // Undo is per stroke, newest first: the chat-window stroke, then the arrow across both windows, whole.
  await page.keyboard.press("Control+z");
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await acrossOf(c)).length).toBe(1);
  await page.keyboard.press("Control+y");
  await expect.poll(async () => (await acrossOf(c)).length).toBe(2);
  await page.keyboard.press("Escape");
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  await clearAcross(c);
  c.close();
});

test("ink on a datasheet page stays on its words and is described by them", async ({ page }) => {
  const c = await session();
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.addInitScript((dir) => localStorage.setItem("zhinu-folders", JSON.stringify([dir])), join(import.meta.dirname, "../../fixtures/workbench"));
  await open(page, "fixture/rc_filter");
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  await page.locator(".explorer .tree-file", { hasText: "sample-datasheet.pdf" }).click();
  const pdf = page.locator(".pdf-panel");
  await expect(pdf).toHaveAttribute("data-pages", "2", { timeout: 20_000 });
  await page.locator(".dv-groupview", { has: pdf }).getByRole("button", { name: "Maximise" }).click();
  const title = pdf.locator(".textLayer span", { hasText: "ZX100 Dual Op-Amp" }).first();
  await expect(title).toBeVisible();
  const t = (await title.boundingBox())!;

  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  const c0 = { x: t.x + t.width / 2, y: t.y + t.height / 2 }, rx = t.width / 2 + 14, ry = t.height / 2 + 12;
  await drawWithMouse(page, Array.from({ length: 41 }, (_, i) => ({ x: c0.x + rx * Math.cos((i / 40) * 2.1 * Math.PI), y: c0.y + ry * Math.sin((i / 40) * 2.1 * Math.PI) })));
  await expect.poll(async () => inkOf(await state(c)).length).toBe(1);
  const o = inkOf(await state(c))[0]!;
  expect(o).toMatchObject({ lifetime: "persisted", anchor: { type: "page", page: 1 }, ink: { space: { type: "pdf", page: 1, name: "sample-datasheet.pdf" } } });

  // It follows the page when the PDF zooms: still round the title.
  await page.getByRole("button", { name: "Done" }).click();
  await pdf.getByRole("button", { name: "Zoom in" }).click();
  await page.locator("header.bar").getByRole("button", { name: "Draw", exact: true }).click();
  await page.getByRole("button", { name: "Show the chat", exact: true }).click();
  const fig = page.getByLabel("Attached to your next message").locator("figure");
  await expect(fig).toHaveCount(1);
  await expect(fig).toHaveAttribute("title", /^On page 1 of sample-datasheet\.pdf: circled "[^"]*ZX100 Dual Op-Amp[^"]*" near the top/);
  await page.keyboard.press("Escape");
  await c.call("dispatch", { commands: { type: "overlay.clear", args: { kind: "ink" } } as never });
  c.close();
});
