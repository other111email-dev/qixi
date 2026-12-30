/**
 * Measures opening a big design (D0197, D0204, D0205): the KiCad `vme-wren` demo (about 1,900 parts, 70 MB board).
 * Opt in, it's heavy: ZHINU_E2E_BIG=1, one worker, under scripts/safe-run.sh, e.g.
 *   ZHINU_E2E_BIG=1 ZHINU_E2E_PORT=5203 ZHINU_E2E_SKIP_PREVIEW=1 scripts/safe-run.sh npx playwright test 'big-design\.spec' --workers=1
 * Prints the biggest WebSocket messages, the page's JS heap peak while opening (CDP), and the time from
 * opening the Board viewer to the design's own board showing (twice: the second on a fresh page, which the
 * server's board cache, D0205, should make quick).
 */
import { existsSync, writeFileSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { openBoardViewer } from "./open-window.ts";

const DEMO = "/usr/share/kicad/demos/vme-wren/vme-wren.kicad_sch";
test.skip(process.env.ZHINU_E2E_BIG !== "1" || !existsSync(DEMO), "opt in with ZHINU_E2E_BIG=1 (needs KiCad's vme-wren demo)");
test.setTimeout(240_000);

async function measure(page: Page) {
  const frames: { at: number; size: number; head: string }[] = [];
  page.on("websocket", (ws) => ws.on("framereceived", (f) => {
    const t = typeof f.payload === "string" ? f.payload : f.payload.toString();
    if (t.length > 100_000) frames.push({ at: Date.now(), size: t.length, head: t.slice(0, 120) });
  }));
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("Performance.enable");
  let peak = 0;
  const heap = async () => {
    const { metrics } = await cdp.send("Performance.getMetrics");
    const used = metrics.find((m) => m.name === "JSHeapUsedSize")?.value ?? 0;
    peak = Math.max(peak, used);
    return used;
  };
  const timer = setInterval(() => void heap().catch(() => {}), 250);
  return { frames, peak: () => peak, heap, stop: () => clearInterval(timer) };
}

const mb = (n: number) => `${(n / 1e6).toFixed(1)} MB`;

/** Click the Board viewer and wait for the design's own board: total ms, and ms until the board message arrived. */
async function openBoard(page: Page, frames: { at: number; head: string }[]): Promise<string> {
  const t0 = Date.now();
  await openBoardViewer(page);
  const status = page.locator(".board-panel .board-status");
  await expect(status).toContainText(/\b1[0-9]{3} parts/, { timeout: 120_000 });
  const total = Date.now() - t0;
  const msg = frames.find((f) => f.head.includes('"board":{') && f.at >= t0 - 60_000);
  // The zone fills follow (batch-6 B).
  await expect(status).not.toContainText("loading copper pours", { timeout: 120_000 });
  return `${total} ms (board message after ${msg ? msg.at - t0 : "?"} ms), copper pours after ${Date.now() - t0} ms`;
}

test("open vme-wren: state size, page heap, first Board view", { tag: "@perf" }, async ({ page }) => {
  const m = await measure(page);
  const t0 = Date.now();
  await page.goto("/?design=demo/vme-wren");
  await expect(page.locator('.app:is([data-design="demo/vme-wren"], [data-design="vme-wren"])')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 120_000 });
  await expect.poll(() => m.frames.some((f) => f.head.includes('"project"')), { timeout: 120_000 }).toBe(true);
  const opened = Date.now() - t0;
  await page.waitForTimeout(3000); // let it settle (netlist, render)
  const openPeak = m.peak();
  const settled = await m.heap();
  const state = m.frames.find((f) => f.head.includes('"project"'));
  console.log(`open: ${opened} ms; state.get ${state ? mb(state.size) : "?"}; page heap peak ${mb(openPeak)}, settled ${mb(settled)}`);
  const board1 = await openBoard(page, m.frames);
  await page.waitForTimeout(1000);
  const boardPeak = m.peak();
  m.stop();
  console.log(`first Board view ${board1}; heap peak with board ${mb(boardPeak)}`);
  // A second window on the same design: the server has the board already (or in its cache).
  const page2 = await page.context().newPage();
  const m2 = { frames: [] as { at: number; head: string }[], stop: () => {} }; // not observed: Playwright copying 41 MB frames over CDP slows the page
  await page2.goto("/?design=demo/vme-wren");
  await expect(page2.locator('.app:is([data-design="demo/vme-wren"], [data-design="vme-wren"])')).toBeVisible({ timeout: 120_000 });
  await page2.waitForTimeout(5000); // the schematic settled: what's left is the board's own cost in the page
  // ZHINU_E2E_BIG_PROFILE=<file>: a CPU profile of the page while it shows the board (open it in Chrome's DevTools).
  const prof = process.env.ZHINU_E2E_BIG_PROFILE ? await page2.context().newCDPSession(page2) : undefined;
  if (prof) await prof.send("Profiler.enable").then(() => prof.send("Profiler.start"));
  const board2 = await openBoard(page2, m2.frames);
  if (prof) writeFileSync(process.env.ZHINU_E2E_BIG_PROFILE!, JSON.stringify((await prof.send("Profiler.stop")).profile));
  m2.stop();
  const lines = [
    `open: ${opened} ms; state.get ${state ? mb(state.size) : "?"}; page heap peak ${mb(openPeak)}, settled ${mb(settled)}`,
    `first Board view: ${board1} (heap peak with board ${mb(boardPeak)}); second window: ${board2}`,
    `big messages: ${m.frames.map((f) => `${mb(f.size)} ${f.head.replace(/[^\w":{},.-]/g, "").slice(0, 60)}`).join(" | ")}`,
  ];
  console.log(lines.join("\n"));
  test.info().annotations.push({ type: "measure", description: lines.join("\n") });
  await page2.close();
});
