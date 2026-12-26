/**
 * Measures dragging a part on the schematic (e15, D0487): the time per pointer move until the frame is
 * painted, while dragging, and the time from letting go until a frame shows the result (then until the
 * server's answer is drawn). On KiCad's ecc83 demo, vme-wren's biggest page, and a generated 2,000-part page
 * (tests/e2e/drag-perf/gen-page.ts). Opt in, it's heavy and its numbers want a quiet machine:
 *   S=$(mktemp -d); for x in /usr/share/kicad/demos/*; do ln -s "$x" "$S/"; done; node tests/e2e/drag-perf/gen-page.ts "$S"
 *   cd tests/e2e && KICAD_DEMOS_DIR="$S" ZHINU_E2E_DRAGPERF=1 ZHINU_E2E_PORT=5370 ZHINU_E2E_SKIP_PREVIEW=1 \
 *     ZHINU_SAFE_MEM=6G ../../scripts/safe-run.sh npx playwright test 'drag-perf\.spec' --workers=1
 * Prints one line per design and zoom; ZHINU_E2E_DRAGPERF_OUT=<file> also writes them as JSON.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { appendFileSync, existsSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, pinPoints, type Project, type SheetDoc } from "@zhinu/core";
import { KICAD_DEMOS } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(process.env.ZHINU_E2E_DRAGPERF !== "1", "opt in with ZHINU_E2E_DRAGPERF=1");
test.setTimeout(300_000);

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

const quantile = (xs: number[], q: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(q * s.length))]! : NaN;
};

/** A part with wires on its pins (the most wires), on the sheet with the most parts (or the root's). */
function pickPart(project: Project, wantRef?: string) {
  const sheets = Object.entries(project.sheets) as [string, SheetDoc][];
  sheets.sort((a, b) => b[1].symbols.length - a[1].symbols.length);
  const [file, doc] = sheets[0]!;
  const key = (p: { x: number; y: number }) => `${p.x.toFixed(3)},${p.y.toFixed(3)}`;
  const ends = new Map<string, number>();
  for (const w of doc.wires) for (const p of [w.a, w.b]) ends.set(key(p), (ends.get(key(p)) ?? 0) + 1);
  let best: { s: SheetDoc["symbols"][number]; n: number } | undefined;
  for (const s of doc.symbols) {
    if (s.libId.startsWith("power:")) continue;
    if (wantRef && s.annotations[0]?.reference !== wantRef) continue;
    const n = pinPoints({ ...doc, symbols: [s], sheets: [] }).reduce((k, p) => k + (ends.get(key(p)) ?? 0), 0);
    if (!best || n > best.n) best = { s, n };
  }
  return { file, doc, part: best!.s, wires: best!.n };
}

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
const frame = (page: Page) => page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));

/** One drag of `steps` pointer moves, each waited until painted; then the drop. */
async function dragOnce(page: Page, at: { x: number; y: number }, steps: number, label: string, canvasSel = "canvas.viewer", where: (page: Page, p: { x: number; y: number }) => Promise<{ x: number; y: number }> = toPage) {
  const from = await where(page, at);
  await page.mouse.move(from.x, from.y);
  await frame(page);
  // In-page recorder: paint intervals, draw times of the main canvas (data-frame-ms), and the drop.
  await page.evaluate((sel) => {
    const w = window as unknown as Record<string, unknown>;
    const cv = document.querySelector(sel) as HTMLCanvasElement;
    const rec = { raf: [] as number[], draws: [] as number[], lives: [] as number[], up: 0, on: true };
    w.__drag = rec;
    const loop = (t: number) => {
      rec.raf.push(t);
      if (rec.on) requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
    new MutationObserver((ms) => {
      for (const m of ms) if (m.attributeName === "data-frame-ms") rec.draws.push(Number(cv.dataset.frameMs));
      else if (m.attributeName === "data-live-ms") rec.lives.push(Number(cv.dataset.liveMs));
    }).observe(cv, { attributes: true, attributeFilter: ["data-frame-ms", "data-live-ms"] });
    window.addEventListener("pointerup", () => (rec.up = performance.now()), { capture: true, once: true });
  }, canvasSel);
  // The same moves with no button down (hovering): what the test's own round trip and the hover path cost.
  const hover: number[] = [];
  for (let i = 1; i <= 10; i++) {
    const t = performance.now();
    await page.mouse.move(from.x + i * 3, from.y - i * 2);
    await frame(page);
    hover.push(performance.now() - t);
  }
  await page.mouse.move(from.x, from.y);
  await frame(page);
  const prof = process.env.ZHINU_E2E_DRAGPERF_PROFILE ? await page.context().newCDPSession(page) : undefined;
  if (prof) await prof.send("Profiler.enable").then(() => prof.send("Profiler.setSamplingInterval", { interval: 200 })).then(() => prof.send("Profiler.start"));
  const t0 = Date.now();
  const per: number[] = [];
  await page.mouse.down();
  for (let i = 1; i <= steps; i++) {
    const t = performance.now();
    // Up and to the right, about 1.5 grid steps a move at the zoom shown, so the delta changes on every move.
    await page.mouse.move(from.x + i * 3, from.y - i * 2);
    await frame(page);
    per.push(performance.now() - t);
  }
  const dragMs = Date.now() - t0;
  await page.mouse.up();
  // Until a frame showing the result (the scene changed) and until the server's own answer is drawn.
  const drop = await page.evaluate(async (sel) => {
    const rec = (window as unknown as { __drag: { up: number; on: boolean; raf: number[]; draws: number[] } }).__drag;
    const cv = document.querySelector(sel) as HTMLCanvasElement;
    const t = Date.now();
    while (Number(cv.dataset.sceneAt ?? 0) < rec.up && Date.now() - t < 60_000) await new Promise((r) => setTimeout(r, 2));
    const shown = Number(cv.dataset.sceneAt) - rec.up;
    while (Number(cv.dataset.confirmedAt ?? cv.dataset.sceneAt ?? 0) < rec.up && Date.now() - t < 60_000) await new Promise((r) => setTimeout(r, 2));
    const confirmed = Number(cv.dataset.confirmedAt ?? cv.dataset.sceneAt) - rec.up;
    rec.on = false;
    return { shown, confirmed };
  }, canvasSel);
  if (prof) writeFileSync(join(process.env.ZHINU_E2E_DRAGPERF_PROFILE!, `${label.replace(/\W+/g, "-")}.cpuprofile`), JSON.stringify((await prof.send("Profiler.stop")).profile));
  const rec = await page.evaluate(() => (window as unknown as { __drag: { raf: number[]; draws: number[]; lives: number[] } }).__drag);
  const gaps = rec.raf.slice(1).map((t, i) => t - rec.raf[i]!);
  const line = {
    label,
    steps,
    hoverMedianMs: +quantile(hover, 0.5).toFixed(1),
    movePaintMedianMs: +quantile(per, 0.5).toFixed(1),
    movePaintP95Ms: +quantile(per, 0.95).toFixed(1),
    fps: +(1000 / quantile(per, 0.5)).toFixed(0),
    longestGapMs: +Math.max(...gaps).toFixed(1),
    drawMedianMs: +quantile(rec.draws.filter((x) => x > 0), 0.5).toFixed(1),
    fullDraws: rec.draws.length,
    livePaints: rec.lives.length,
    liveMedianMs: rec.lives.length ? +quantile(rec.lives, 0.5).toFixed(2) : null,
    dragTotalMs: dragMs,
    dropShownMs: +drop.shown.toFixed(1),
    dropConfirmedMs: +drop.confirmed.toFixed(1),
    load: (await import("node:os")).loadavg().map((x) => x.toFixed(1)).join(" "),
  };
  console.log(JSON.stringify(line));
  if (process.env.ZHINU_E2E_DRAGPERF_OUT) appendFileSync(process.env.ZHINU_E2E_DRAGPERF_OUT, JSON.stringify(line) + "\n");
  return line;
}

/** The baseline cost of one "move, wait for a paint" round trip from the test (nothing dragged). */
async function idle(page: Page) {
  const per: number[] = [];
  for (let i = 0; i < 30; i++) {
    const t = performance.now();
    await frame(page);
    per.push(performance.now() - t);
  }
  console.log(JSON.stringify({ label: "idle round trip", medianMs: +quantile(per, 0.5).toFixed(1) }));
}

for (const [design, ref] of [["demo/ecc83", undefined], ["demo/vme-wren", undefined], ["demo/big2000", "R1025"]] as const) {
  test(`drag on ${design}`, { tag: "@perf" }, async ({ page }) => {
    const dir = join(process.env.KICAD_DEMOS_DIR ?? KICAD_DEMOS, design.slice(5));
    test.skip(!existsSync(dir), `${dir} not there`);
    await page.goto(`/?design=${encodeURIComponent(design)}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 120_000 });
    const c = await connectSession(RPC, ben, WebSocket as never);
    await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 120_000 }).toMatch(cellIdRe(design));
    await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 120_000 });
    const project = (await c.call("state.get", {}))!.project;
    const { part, wires, doc } = pickPart(project, ref);
    console.log(`${design}: ${doc.symbols.length} parts, ${doc.wires.length} wires on the page; dragging ${part.annotations[0]?.reference} (${wires} wire ends on its pins)`);
    // Show that page (as the review panel does), then measure fitted to the page and zoomed in on the part.
    await page.evaluate((a) => window.dispatchEvent(new CustomEvent("zhinu-show", { detail: a })), { type: "symbol", id: part.uuid, path: part.annotations[0]?.path });
    await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
    await page.waitForTimeout(1500);
    await idle(page);
    const box = (await page.locator("canvas.viewer").first().boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.keyboard.press("Home");
    await page.waitForTimeout(800);
    let at = (await c.call("state.get", {}))!.project.sheets;
    const where = () => Object.values(at).flatMap((d) => d.symbols).find((s) => s.uuid === part.uuid)!.at;
    await dragOnce(page, where(), 40, `${design} fitted`);
    await page.waitForTimeout(1500);
    // Zoomed in on the part (as Find / the review panel leave it).
    at = (await c.call("state.get", {}))!.project.sheets;
    await page.evaluate((a) => window.dispatchEvent(new CustomEvent("zhinu-show", { detail: a })), { type: "symbol", id: part.uuid, path: part.annotations[0]?.path });
    await page.waitForTimeout(1500);
    await dragOnce(page, where(), 40, `${design} zoomed`);
    await page.waitForTimeout(1500);
    c.close();
  });
}

/** Board mm → page px on the layout editor's 2D canvas (as layout-editor.spec.ts). */
async function boardScreen(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

// The layout's 2D drag (e15: "the same for the layout's 2D drag if it has the same shape"), on each demo's own board.
for (const [design, name] of [["demo/ecc83", "U1"], ["demo/vme-wren", "IC60"]] as const) {
  test(`layout drag on ${design}`, { tag: "@perf" }, async ({ page }) => {
    const dir = join(process.env.KICAD_DEMOS_DIR ?? KICAD_DEMOS, design.slice(5));
    test.skip(!existsSync(dir), `${dir} not there`);
    const c = await connectSession(RPC, ben, WebSocket as never, 60_000);
    await c.call("cell.open", { id: design });
    if (!(await c.call("layout.get", {})).layout) await c.call("layout.start", { from: "board" });
    await page.goto(`/?design=${encodeURIComponent(design)}`);
    await expect(page.locator(".conn-live")).toBeVisible({ timeout: 120_000 });
    await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 120_000 });
    await openBoardViewer(page);
    const editor = page.locator(".layout-editor");
    // vme-wren's 1,508-part layout didn't finish loading in the editor on 2026-12-05 (a load problem, not the drag's): say so, measure the rest.
    const loaded = await editor.waitFor({ timeout: 120_000 }).then(() => true, () => false);
    if (!loaded) {
      console.log(JSON.stringify({ label: `${design} layout`, note: "the layout editor did not finish loading in 120 s" }));
      c.close();
      return;
    }
    const canvas = editor.locator("canvas.board-2d");
    await expect(canvas).toHaveAttribute("data-view", /scale/);
    await page.waitForTimeout(3000);
    const s = await c.call("layout.get", {});
    const top = s.layout!.cells.find((x) => x.name === s.layout!.top)!;
    const inst = top.instances.find((i) => i.name === name) ?? top.instances[Math.floor(top.instances.length / 2)]!;
    console.log(`${design} layout: ${top.instances.length} parts; dragging ${inst.name}`);
    await idle(page);
    await dragOnce(page, { x: inst.at.x / 1e6, y: inst.at.y / 1e6 }, 40, `${design} layout`, ".layout-editor canvas.board-2d", boardScreen);
    await page.waitForTimeout(1500);
    c.close();
  });
}
