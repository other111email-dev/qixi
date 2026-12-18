/**
 * Batch 29 group L, f1 (D0496), in the browser:
 * - vme-wren (KiCad's big demo, 133 zone fills): the layout window draws before connectivity is done, the page answers
 *   while it works, and "N nets unrouted" follows (timed; skips when the demo isn't installed);
 * - on the cell's own layout (ecc83, placed by schematic): no ratsnest by default; Shift+N shows it and hides it; find a
 *   command and the Layers panel's Ratsnest row turn it on too; a picked part and a part being moved show their nets.
 */
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83, KICAD_DEMOS } from "./demos.ts";
import { openBoardViewer, openLayoutChecks, runCommand } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = "shots/batch-29/L-shots";
const shot = (page: Page, name: string) => page.screenshot({ path: `${SHOTS}/${name}.png` });

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

const ratLines = async (page: Page) => Number(await page.locator(".layout-editor").getAttribute("data-rat-lines"));

test("vme-wren: the layout window draws at once; connectivity follows in the background", { tag: "@perf" }, async ({ page }) => {
  // The original file, not the links folder (the server's KICAD_DEMOS_DIR may be the links).
  test.skip(!existsSync("/usr/share/kicad/demos/vme-wren/vme-wren.kicad_pcb") && !existsSync(`${KICAD_DEMOS}/vme-wren`), "vme-wren demo not installed");
  test.setTimeout(420_000);
  await page.goto("/?design=demo%2Fvme-wren");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 120_000 });
  const t0 = Date.now();
  await openBoardViewer(page);
  const canvas = page.locator(".layout-editor canvas.board-2d");
  // The server reads the board and its fills (a worker, cached); then the window draws.
  await expect(canvas).toHaveAttribute("data-view", /scale/, { timeout: 240_000 });
  const drawn = Date.now() - t0;
  const status = page.locator(".board-status [data-ratsnest]");
  const computingAtDraw = (await status.getAttribute("data-ratsnest")) === "computing";
  // The page answers while connectivity runs (before f1 the main thread was blocked for over 4 minutes).
  const p0 = Date.now();
  await page.evaluate(() => 1);
  const answer = Date.now() - p0;
  await shot(page, "vme-wren-drawn");
  await expect(page.locator(".board-status [data-unrouted]")).toBeVisible({ timeout: 300_000 });
  const done = Date.now() - t0;
  const first = (await page.locator(".board-status [data-unrouted]").textContent())?.trim();
  await shot(page, "vme-wren-unrouted");
  // The copper pours come after the board (a worker on the server); connectivity follows them again.
  await expect(page.locator(".board-status")).not.toContainText("loading copper pours", { timeout: 300_000 });
  const fills = Date.now() - t0;
  await expect(page.locator(".board-status [data-unrouted]")).toBeVisible({ timeout: 300_000 });
  const p1 = Date.now();
  await page.evaluate(() => 1);
  const answer2 = Date.now() - p1;
  const final = Date.now() - t0;
  const text = (await page.locator(".board-status [data-unrouted]").textContent())?.trim();
  await shot(page, "vme-wren-with-fills");
  mkdirSync(SHOTS, { recursive: true });
  writeFileSync(`${SHOTS}/vme-wren-timing.json`, JSON.stringify({ drawnMs: drawn, computingAtDraw, pageAnswerMs: answer, firstConnectivityMs: done, firstStatus: first, fillsLoadedMs: fills, pageAnswerAfterFillsMs: answer2, finalConnectivityMs: final, status: text }, null, 2));
  console.log(`vme-wren: drawn after ${drawn} ms (computing: ${computingAtDraw}), page answered in ${answer} ms, "${first}" after ${done} ms; fills in after ${fills} ms, "${text}" after ${final} ms`);
  expect(answer).toBeLessThan(5_000);
  // Budgets (a dev server under safe-run's 2-core cap; most of the draw time is the server reading the 70 MB board):
  // before f1 the page never drew and stopped answering for over 4 minutes.
  expect(drawn).toBeLessThan(120_000);
  expect(final).toBeLessThan(180_000);
  // No ratsnest by default here either.
  expect(await ratLines(page)).toBe(0);
});

test("own layout: no ratsnest by default; Shift+N, find a command and the Layers row show it; picked and moved parts show their nets", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  const DESIGN = ecc83("ratsnest");
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const start = page.locator(".board-start");
  await expect(start).toBeVisible({ timeout: 30_000 });
  await start.getByRole("button", { name: "place by schematic" }).click();
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await me!.call("layout.get", {})).layout?.cells.length ?? 0).toBeGreaterThan(5);

  // "N nets unrouted" once the background connectivity is in; no lines drawn.
  const unrouted = page.locator(".board-status [data-unrouted]");
  await expect(unrouted).toContainText(/\d+ nets? unrouted/, { timeout: 60_000 });
  await expect(editor).toHaveAttribute("data-rat-lines", "0");
  await expect(page.getByRole("region", { name: "Layers" }).locator("[data-ratsnest-row]")).toHaveAttribute("data-ratsnest-row", "off");
  await shot(page, "ecc83-off-by-default");

  // Shift+N: on, then off.
  await editor.locator("canvas.board-2d").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+N");
  await expect.poll(() => ratLines(page)).toBeGreaterThan(0);
  await expect(page.locator("[data-ratsnest-row]")).toHaveAttribute("data-ratsnest-row", "on");
  await shot(page, "ecc83-shift-n");
  await page.keyboard.press("Shift+N");
  await expect.poll(() => ratLines(page)).toBe(0);

  // Find a command: "connection lines".
  await runCommand(page, "Ratsnest: show / hide the connection lines");
  await expect.poll(() => ratLines(page)).toBeGreaterThan(0);
  // The Layers row turns it off again.
  await page.locator("[data-ratsnest-row]").getByRole("button", { name: /ratsnest/i }).click();
  await expect.poll(() => ratLines(page)).toBe(0);

  // A picked part shows its own nets' lines.
  const s = await me.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  const part = top.instances.find((i) => (i.pcb?.nets ?? []).filter(Boolean).length >= 2)!;
  const screen = async (mm: { x: number; y: number }) => {
    const c = editor.locator("canvas.board-2d");
    const view = JSON.parse((await c.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
    const box = (await c.boundingBox())!;
    return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
  };
  // Room to pick: the layout window maximised, the board fitted (the parts sit beside the outline).
  await page.locator(".dv-groupview", { has: page.locator(".board-panel") }).getByRole("button", { name: "Maximise" }).click();
  await editor.locator("canvas.board-2d").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Escape");
  await page.keyboard.press("f");
  // Wait until the window and view stay the same (still fitting, a click misses; as board-text.spec.ts does).
  const c = editor.locator("canvas.board-2d");
  let last = "";
  await expect.poll(async () => {
    const now = JSON.stringify([await c.boundingBox(), await c.getAttribute("data-view")]);
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [400], timeout: 20_000 }).toBe(true);
  const at = await screen({ x: part.at.x / 1e6, y: part.at.y / 1e6 });
  await page.mouse.click(at.x, at.y);
  await expect(page.locator(".layout-cards")).toContainText(part.name, { timeout: 10_000 });
  await expect.poll(() => ratLines(page)).toBeGreaterThan(0);
  const picked = await ratLines(page);
  await shot(page, "ecc83-picked-part");
  await page.keyboard.press("Escape");
  await expect.poll(() => ratLines(page)).toBe(0);

  // A part being moved: its nets' lines follow the drag.
  await page.mouse.move(at.x, at.y);
  await page.mouse.down();
  await page.mouse.move(at.x + 30, at.y + 20, { steps: 5 });
  await expect.poll(() => ratLines(page)).toBeGreaterThan(0);
  await shot(page, "ecc83-moving-part");
  await page.mouse.up();
  expect(picked).toBeGreaterThan(0);
});

test("Shift+N in the Checks card still steps back a finding; the ratsnest stays as it was (batch 29 review)", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  const DESIGN = ecc83("ratsnest");
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  await openLayoutChecks(page);
  const pane = page.locator(".check-pane");
  await pane.focus();
  await page.keyboard.press("Control+Alt+c");
  await expect(pane.locator(".row").first()).toBeVisible({ timeout: 60_000 });
  await pane.locator(".row").first().click();
  const sel = pane.locator(".row.sel");
  await expect(sel).toHaveCount(1);
  const first = await sel.getAttribute("title");
  await page.keyboard.press("n");
  await expect.poll(() => sel.getAttribute("title")).not.toBe(first);
  await page.keyboard.press("Shift+N");
  await expect.poll(() => sel.getAttribute("title")).toBe(first);
  await expect(page.locator("[data-ratsnest-row]")).toHaveAttribute("data-ratsnest-row", "off");
  await shot(page, "checks-shift-n-steps-back");
});
