/**
 * The Plot window (D0464): samples drawn as dots and functions as lines;
 * round exact ticks, SI or scientific per plot; the wheel zooms both axes,
 * Shift+wheel X only, Ctrl+wheel Y only; Measure (M, D0501): a click on a dot,
 * Ctrl+click a second (Δx, Δy), kept under Measurements; the signal tree is the
 * legend (sweep parameters beside each trace, D0501); Export CSV then Open… it
 * gives the same traces back. And millions of points: 20 traces × 10 million samples
 * from a binary raw file, summarised on the server, pan / zoom quick, close
 * instant.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, siFormat } from "@zhinu/core";
import { writeBinaryRaw } from "../../packages/server/src/plot-big.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "plot-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

type U = { scales: Record<string, { min: number; max: number }>; series: { label: string; points: { show: (u: unknown, i: number, i0: number, i1: number) => boolean } }[]; valToPos(v: number, k: string): number; bbox: { left: number; top: number } };
const ranges = (plot: Locator) =>
  plot.evaluate((el) => {
    const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: U }).zhinuPlot;
    const y = Object.keys(u.scales).find((k) => k.includes("|"))!;
    return { x: [u.scales.x!.min, u.scales.x!.max] as [number, number], y: [u.scales[y]!.min, u.scales[y]!.max] as [number, number] };
  });
const span = (r: [number, number]) => r[1] - r[0];

async function open(page: Page) {
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  // The windows are up: an agent's view.openTab goes to the dock, and one sent before it exists has nowhere to open
  // (live alone isn't enough: batch 38 fixE2E, the standalone run's slower start lost the Plot tab).
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".dv-groupview").first()).toBeVisible();
}
const maximise = (page: Page, panel: string) => page.locator(".dv-groupview", { has: page.locator(panel) }).getByRole("button", { name: "Maximise" }).click();

test("dots and lines, round ticks, wheel + Shift / Ctrl, two dots and keep, grouped legend with sweep columns, Export then Open", async ({ page }) => {
  await open(page);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const t = Array.from({ length: 21 }, (_, i) => i * 1e-4); // 0 … 2 ms
  await bot.call("view.openTab", {
    tab: "plot", title: "Sweep", data: {
      schemaVersion: 1, x: { name: "time", unit: "s", values: t },
      traces: [
        { name: "V(/amp/OUT)", unit: "V", y: t.map((x) => 1.8 * (1 - Math.exp(-x / 5e-4))), params: { vdd: 1.8 } },
        { name: "V(/amp/OUT) (2)", unit: "V", y: t.map((x) => 3.3 * (1 - Math.exp(-x / 5e-4))), params: { vdd: 3.3 } },
        { name: "fit", unit: "V", y: t.map((x) => 2 * (1 - Math.exp(-x / 5e-4))), kind: "function" },
      ],
    },
  });
  bot.close();
  const plot = page.locator(".plot-panel");
  await expect(plot).toHaveAttribute("data-traces", "3");
  await maximise(page, ".plot-panel");
  // All in one strip: the layout op (D0501: an agent's op, no longer a bar button).
  const bot2 = await connectSession(RPC, agent, WebSocket as never);
  await bot2.call("view.plot", { title: "Sweep", ops: [{ op: "layout", layout: "single" }] });
  bot2.close();
  await expect(plot).toHaveAttribute("data-strips", "1");

  // Samples as dots, the function as a line.
  const points = await plot.evaluate((el) => {
    const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: U }).zhinuPlot;
    return u.series.slice(1).map((s, i) => [s.label, s.points.show(u, i + 1, 0, 20) === true]);
  });
  expect(points).toEqual([["/amp/OUT (V)", true], ["/amp/OUT (2) (V)", true], ["fit (V)", false]]); // flat paths (D0505)

  // Round ticks with SI prefixes; the x axis is fitted out to ticks.
  const xTicks = () => plot.evaluate((el) => ((el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: { axes: { _values: string[] }[] } }).zhinuPlot.axes[0]!._values ?? []).filter(Boolean));
  await expect.poll(async () => (await xTicks()).join(" ")).toContain("ms");
  for (const l of await xTicks()) expect(l).toMatch(/^-?\d+(\.\d{1,2})? [mµ]?s$/);
  expect((await ranges(plot)).x).toEqual([0, 0.002]);
  // Units in the bottom toolbar (M3 mark 10): SI or ×10ⁿ.
  await plot.getByRole("toolbar", { name: "Plot" }).getByLabel("Units").selectOption("sci");
  await expect.poll(async () => (await xTicks()).join(" ")).toContain("×10⁻³ s");
  await plot.getByRole("toolbar", { name: "Plot" }).getByLabel("Units").selectOption("si");
  await expect.poll(async () => (await xTicks()).join(" ")).toContain("ms");

  // Wheel: both axes; Shift: X only; Ctrl: Y only.
  const over = plot.locator(".u-over");
  const b = (await over.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  let r0 = await ranges(plot);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => span((await ranges(plot)).x)).toBeLessThan(span(r0.x) * 0.95);
  expect(span((await ranges(plot)).y)).toBeLessThan(span(r0.y) * 0.95);
  r0 = await ranges(plot);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Shift");
  await expect.poll(async () => span((await ranges(plot)).x)).toBeLessThan(span(r0.x) * 0.95);
  expect((await ranges(plot)).y).toEqual(r0.y);
  r0 = await ranges(plot);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -200);
  await page.keyboard.up("Control");
  await expect.poll(async () => span((await ranges(plot)).y)).toBeLessThan(span(r0.y) * 0.95);
  expect((await ranges(plot)).x).toEqual(r0.x);
  // F fits (M3 mark 10), with the Plot window focused.
  await plot.focus();
  await page.keyboard.press("f");
  await expect.poll(async () => (await ranges(plot)).x).toEqual([0, 0.002]);

  // Measure (M): click a dot, Ctrl+click a second: kept at once, its own values (D0501, replacing the cursors).
  const at = (x: number, y: number) => plot.evaluate((el, [x, y]) => {
    const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlot: U }).zhinuPlot;
    const k = Object.keys(u.scales).find((s) => s.includes("|"))!;
    return { x: u.valToPos(x!, "x"), y: u.valToPos(y!, k) };
  }, [x, y]);
  const y5 = 1.8 * (1 - Math.exp(-5e-4 / 5e-4)), y15 = 1.8 * (1 - Math.exp(-15e-4 / 5e-4));
  await plot.focus();
  await page.keyboard.press("m");
  await expect(plot).toHaveAttribute("data-measuring", "1");
  const p1 = await at(5e-4, y5);
  await over.click({ position: { x: p1.x + 2, y: p1.y + 2 } });
  const p2 = await at(15e-4, y15);
  await over.click({ position: { x: p2.x + 2, y: p2.y - 2 }, modifiers: ["Control"] });
  const tree = plot.getByRole("tree", { name: "Signals" });
  const kept = tree.getByRole("treeitem", { name: /^Δ 1/ });
  await expect(kept).toContainText("Δt 1ms");
  await expect(kept).toContainText(`ΔV ${siFormat(y15 - y5, 4)}V`); // the data's own values
  // Delete removes the selected measurement.
  await plot.focus();
  await page.keyboard.press("Delete");
  await expect(tree.getByRole("treeitem", { name: /^Δ 1/ })).toHaveCount(0);
  await page.keyboard.press("Escape");

  // The tree is the legend (D0501): a sweep parameter beside each trace; a chip click hides a trace.
  await expect(tree.getByRole("treeitem", { name: /V\(\/amp\/OUT\) \(2\)/ })).toContainText("vdd=3.3");
  const fitChip = plot.locator('.plot-chip[data-signal="fit"]');
  await fitChip.click();
  await expect(fitChip).toHaveClass(/hidden/);

  // Export CSV, then Open… it (D0505, the shared dialog, from This computer): the same traces, kinds and parameters.
  const [download] = await Promise.all([page.waitForEvent("download"), plot.getByRole("button", { name: "Export…" }).click()]);
  const csv = readFileSync((await download.path())!, "utf8");
  expect(csv).toMatch(/^# Sweep/);
  expect(csv).toContain("# kind: fit = function");
  expect(csv).toContain("# params: /amp/OUT (2) = vdd=3.3");
  // Columns are paths from the simulated cell (D0502).
  expect(csv).toContain("time (s),/amp/OUT (V),/amp/OUT (2) (V),fit (V)");
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-sweep-"));
  try {
    writeFileSync(join(dir, "sweep.csv"), csv);
    await plot.getByRole("button", { name: "Open…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open a run or file" });
    await dialog.getByRole("tab", { name: "This computer" }).click();
    await dialog.getByLabel("Filter").fill(dir);
    await dialog.getByLabel("Filter").press("Enter");
    await dialog.getByRole("option").filter({ hasText: "sweep.csv" }).click();
    const source = tree.locator(".sig-source", { hasText: "sweep.csv" });
    await expect(source).toContainText("not loaded");
    for (const n of ["/amp/OUT", "/amp/OUT (2)", "fit"]) {
      const box = tree.getByRole("checkbox", { name: `sweep.csv:${n}`, exact: true });
      if (!(await box.isChecked())) await box.check();
    }
    await expect(plot).toHaveAttribute("data-traces", "6");
    await expect(source).toContainText("continuous");
    await expect(source.getByText("samples")).toHaveCount(2);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("20 traces × 10 million samples: summarised on the server, pan / zoom quick, close instant", { tag: "@perf" }, async ({ page }) => {
  test.setTimeout(600_000);
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-big-"));
  try {
    const N = 10_000_000, T = 20;
    // 21 × 8 bytes × 10 M = 1.7 GB on disk, written in 4 MB chunks (never whole in memory).
    await writeBinaryRaw(join(dir, "big.raw"), {
      x: { name: "time", type: "time" },
      traces: Array.from({ length: T }, (_, k) => ({ name: `v(/ch${k})`, type: "voltage" })),
      points: N,
      row: (i, out) => {
        out[0] = i * 1e-9;
        for (let k = 0; k < T; k++) out[k + 1] = ((i * (k + 1)) % 1000) / 1000 + k;
        if (i === 7_654_321) out[3] = 99; // one sample on trace 2 that must survive every summary
      },
    });
    await open(page);
    await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "big run" } })), `folder:${encodeURIComponent(dir)}:big.raw`);
    const big = page.locator(".plot-big");
    await expect(big).toBeVisible({ timeout: 20_000 });
    await expect(big).toHaveAttribute("data-ready", "1", { timeout: 240_000 });
    await expect(big).toHaveAttribute("data-mode", "summary", { timeout: 20_000 });
    await expect(big).toContainText("10,000,000 points × 20 traces");
    expect(Number(await big.getAttribute("data-columns"))).toBeLessThanOrEqual(4000);
    // The spike is in trace 2's range.
    await expect(big.getByRole("complementary", { name: "Legend" }).locator("tr", { hasText: "V(/ch2)" })).toContainText("99");

    // Zoom in ten times, then pan: each view answers quickly (pixels × traces, not samples).
    await maximise(page, ".plot-big");
    const canvas = big.locator("canvas");
    await canvas.hover({ position: { x: 300, y: 150 } });
    const cb = (await canvas.boundingBox())!;
    const times: number[] = [];
    for (let i = 0; i < 14; i++) {
      const before = await big.getAttribute("data-view-ms");
      const t0 = Date.now();
      await page.keyboard.down("Shift");
      await page.mouse.wheel(0, -400);
      await page.keyboard.up("Shift");
      await expect.poll(async () => (await big.getAttribute("data-view-ms")) !== before || Date.now() - t0 > 400, { timeout: 10_000 }).toBe(true);
      times.push(Date.now() - t0);
    }
    // Pan: a right-drag; the zoom box: a drag (D0531).
    const x0 = await big.getAttribute("data-x");
    await page.mouse.down({ button: "right" });
    await page.mouse.move(cb.x + 200, cb.y + 150, { steps: 8 });
    await page.mouse.up({ button: "right" });
    await expect.poll(() => big.getAttribute("data-x")).not.toBe(x0);
    const x1 = await big.getAttribute("data-x");
    await page.mouse.down();
    await page.mouse.move(cb.x + 300, cb.y + 200, { steps: 8 });
    await expect(big.locator(".plot-boxzoom")).toBeVisible();
    await page.mouse.up();
    await expect(big.locator(".plot-boxzoom")).toHaveCount(0);
    await expect.poll(() => big.getAttribute("data-x")).not.toBe(x1);
    await canvas.hover({ position: { x: 300, y: 150 } });
    times.sort((a, b) => a - b);
    expect(times[Math.floor(times.length / 2)]!, `view times ${times.join(", ")} ms`).toBeLessThan(1000);
    expect(times.at(-1)!).toBeLessThan(5000);
    // Zoomed in far enough, the real samples come back as dots.
    for (let i = 0; i < 60 && (await big.getAttribute("data-mode")) !== "samples"; i++) {
      const before = await big.getAttribute("data-view-ms");
      const t1 = Date.now();
      await page.keyboard.down("Shift");
      await page.mouse.wheel(0, -600);
      await page.keyboard.up("Shift");
      await expect.poll(async () => (await big.getAttribute("data-view-ms")) !== before || Date.now() - t1 > 400, { timeout: 10_000 }).toBe(true);
    }
    await expect(big).toHaveAttribute("data-mode", "samples");

    // Close: instant, and the server lets go of it.
    const t0 = Date.now();
    await page.locator(".dv-groupview", { has: big }).getByRole("button", { name: "Close", exact: true }).click();
    await expect(big).toHaveCount(0);
    expect(Date.now() - t0).toBeLessThan(2000);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
