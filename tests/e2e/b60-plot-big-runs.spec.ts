/**
 * Runs of some tens of MB (D0587): as ngspice's text, 95 signals wide, opened alone and added to another. The page's
 * main thread is watched (the browser's own "longtask" entries: every task over 50 ms) while the run opens, a signal is
 * ticked, and the wheel zooms.
 * ZHINU_E2E_LOG=1 prints what was measured.
 */
import { closeSync, mkdirSync, openSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
/** Who opens windows for the person: what the page obeys. */
const agent: Actor = { kind: "agent", id: "plot-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const SIGNALS = 94;
/** The longest the page may stand still: about what a person begins to notice as a hitch. */
const STILL_MS = 200;

/** A transient as Qixi's own runs write it: a 3.3 V pulse train on every third signal, sines on the others. */
function writeRun(path: string, points: number, stop: number) {
  mkdirSync(dirname(path), { recursive: true });
  const fd = openSync(path, "w");
  writeSync(fd, [`Title: made for a test`, "Date: -", "Plotname: Transient Analysis", "Flags: real", `No. Variables: ${SIGNALS + 1}`, `No. Points: ${points}`, "Variables:", "\t0\ttime\ttime", ...Array.from({ length: SIGNALS }, (_, k) => `\t${k + 1}\tv(/n${k + 1})\tvoltage`), "Values:", ""].join("\n"));
  let rows: string[] = [];
  for (let i = 0; i < points; i++) {
    const t = (i * stop) / (points - 1), v = [` ${i}\t${t.toExponential(15)}`];
    for (let k = 0; k < SIGNALS; k++) v.push(`\t${(k % 3 ? Math.sin(t * 6283 * (1 + k / 10)) : i % 40 < 20 ? 3.3 : 0).toExponential(15)}`);
    rows.push(v.join("\n"), "\n");
    if (rows.length > 1000 || i === points - 1) (writeSync(fd, `${rows.join("\n")}\n`), (rows = []));
  }
  closeSync(fd);
}

/** The long tasks since the last call, and what has passed. */
const watch = (page: Page) => page.evaluate(() => {
  const w = window as unknown as { __long: number[]; __since: number };
  w.__long = [];
  w.__since = performance.now();
  new PerformanceObserver((l) => l.getEntries().forEach((e) => w.__long.push(Math.round(e.duration)))).observe({ type: "longtask" });
});
const longest = async (page: Page, what: string) => {
  await page.waitForTimeout(400); // what the last frame set off
  const r = await page.evaluate(() => {
    const w = window as unknown as { __long: number[]; __since: number }, out = { long: w.__long, ms: Math.round(performance.now() - w.__since) };
    w.__long = [];
    w.__since = performance.now();
    return out;
  });
  if (process.env["ZHINU_E2E_LOG"]) console.log(`${what}: ${r.ms} ms in all, tasks over 50 ms: ${r.long.join(", ") || "none"}`);
  return Math.max(0, ...r.long);
};

test("a run of 58 MB opens alone and beside another without the page standing still @perf", async ({ page }) => {
  test.setTimeout(240_000);
  const c = await connectSession(RPC, ben, WebSocket as never), bot = await connectSession(RPC, agent, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_rc" });
  const { kb } = await c.call("files.openPlaces", {});
  const runs = "projects/big-runs/divider/views/simulation/runs", at = (n: number) => `${runs}/2027-01-01_10-0${n}-00/points/1/tran/out.raw`;
  try {
    writeRun(join(kb, at(1)), 4_923, 0.002);
    writeRun(join(kb, at(2)), 26_200, 0.01);
    await page.goto("/?design=fixture/sim_rc");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
    await expect(page.locator(".dv-groupview").first()).toBeVisible();
    const plot = page.locator(".plot-panel");
    const open = async (n: number) => {
      await bot.call("view.openTab", { tab: "plot", kbFile: at(n), title: `Run ${n}` });
      await expect(plot).toHaveCount(1);
      await expect(plot).not.toHaveAttribute("data-traces", "0", { timeout: 60_000 });
      await expect(plot.locator(".plot-chip.loading")).toHaveCount(0, { timeout: 60_000 });
      await expect(plot.locator(".uplot").first()).toBeVisible();
    };
    // The window's own code and a first drawing are not what is measured.
    await bot.call("view.openTab", { tab: "plot", title: "First", data: { schemaVersion: 1, x: { name: "time", unit: "s", values: [0, 1] }, traces: [{ name: "V(/a)", unit: "V", y: [0, 1] }] } });
    await expect(plot.locator(".uplot")).toBeVisible({ timeout: 30_000 });
    await page.locator(".dv-tab", { hasText: "First" }).getByRole("button").first().click();
    await expect(plot).toHaveCount(0);
    await page.waitForTimeout(1000);
    await watch(page);

    await open(2);
    const alone = await longest(page, "58 MB alone");
    await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
    await longest(page, "maximise");
    const tree = plot.getByRole("tree", { name: "Signals" });
    await tree.getByRole("checkbox", { name: "V(/n40)" }).check();
    await expect(plot.locator('.plot-chip[data-signal="V(/n40)"]:not(.loading)')).toBeVisible();
    const tick = await longest(page, "a signal ticked");
    const wheel = async () => {
      const b = (await plot.locator(".u-over").first().boundingBox())!;
      await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
      for (let i = 0; i < 12; i++) {
        await page.mouse.wheel(0, i < 8 ? -120 : 120);
        await page.waitForTimeout(30);
      }
    };
    await wheel();
    const zoom = await longest(page, "zoomed");
    await page.locator(".dv-tab", { hasText: "Run 2" }).getByRole("button").first().click();
    await expect(plot).toHaveCount(0);

    // The smaller one, with the big one added to it and two of its signals ticked.
    await open(1);
    const small = await longest(page, "11 MB alone");
    await bot.call("view.plot", { title: "Run 1", ops: [{ op: "source.add", source: { id: "big", kind: "raw", ref: `disk:workspace:${at(2)}`, label: "the big one" } }] });
    await expect(tree.getByRole("button", { name: "Collapse the big one" })).toBeVisible();
    await expect(tree.getByRole("checkbox", { name: "big:V(/n1)", exact: true })).toBeVisible({ timeout: 60_000 });
    const added = await longest(page, "58 MB added");
    await tree.getByRole("checkbox", { name: "big:V(/n1)", exact: true }).check();
    await tree.getByRole("checkbox", { name: "big:V(/n2)", exact: true }).check();
    await expect(plot.locator('.plot-chip[data-signal="big:V(/n2)"]:not(.loading)')).toBeVisible({ timeout: 60_000 });
    await expect(plot.locator(".plot-chip.loading")).toHaveCount(0);
    const both = await longest(page, "two of its signals ticked");
    await wheel();
    const zoomBoth = await longest(page, "both zoomed");
    for (const [what, ms] of Object.entries({ alone, tick, zoom, small, added, both, zoomBoth })) expect.soft(ms, `${what}: the longest the page stood still`).toBeLessThan(STILL_MS);
  } finally {
    c.close();
    bot.close();
    rmSync(join(kb, "projects/big-runs"), { recursive: true, force: true });
  }
});

test("a run of 200,000 points added to another: a pulse of one sample is seen zoomed out, every sample zoomed in", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never), bot = await connectSession(RPC, agent, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_rc" });
  const { kb } = await c.call("files.openPlaces", {});
  const at = (n: number) => `projects/long-runs/divider/views/simulation/runs/2027-01-01_11-0${n}-00/points/1/tran/out.raw`;
  const N = 200_000, PULSE = 123_457, STEP = 1e-8;
  const write = (path: string, points: number, step: number) => {
    mkdirSync(dirname(path), { recursive: true });
    const v = new Float64Array(2 * points);
    for (let i = 0; i < points; i++) (v[2 * i] = i * step), (v[2 * i + 1] = i === PULSE ? 9 : Math.sin(i / 50));
    const head = ["Title: made for a test", "Date: -", "Plotname: Transient Analysis", "Flags: real", "No. Variables: 2", `No. Points: ${points}`, "Variables:", "\t0\ttime\ttime", "\t1\tv(/a)\tvoltage", "Binary:", ""].join("\n");
    writeFileSync(path, Buffer.concat([Buffer.from(head), Buffer.from(v.buffer)]));
  };
  try {
    write(join(kb, at(1)), 500, (N * STEP) / 500);
    write(join(kb, at(2)), N, STEP);
    await page.goto("/?design=fixture/sim_rc");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator(".dv-groupview").first()).toBeVisible();
    const plot = page.locator(".plot-panel");
    await bot.call("view.openTab", { tab: "plot", kbFile: at(1), title: "Short" });
    await expect(plot.locator(".uplot").first()).toBeVisible({ timeout: 30_000 });
    await bot.call("view.plot", { title: "Short", ops: [{ op: "source.add", source: { id: "long", kind: "raw", ref: `disk:workspace:${at(2)}`, label: "the long one" } }] });
    await plot.getByRole("tree", { name: "Signals" }).getByRole("checkbox", { name: "long:V(/a)", exact: true }).check();
    await expect(plot.locator('.plot-chip[data-signal="long:V(/a)"]:not(.loading)')).toBeVisible({ timeout: 30_000 });
    /** What the chart holds of the long run's signal between two times. */
    const held = (from: number, to: number) => page.evaluate(([from, to]) => {
      const u = (document.querySelector(".plot-box") as unknown as { zhinuPlot: { data: (number | null)[][] } }).zhinuPlot, ys = u.data.at(-1)!, xs = u.data[0]!;
      const out = xs.flatMap((x, i) => (x! >= from! && x! <= to! && ys[i] !== null && ys[i] !== undefined ? [[x!, ys[i]!]] : []));
      return { n: out.length, top: Math.max(...out.map((p) => p[1]!)), at: out.find((p) => p[1] === 9)?.[0] };
    }, [from, to]);
    await expect.poll(async () => (await held(0, 1)).at).toBeCloseTo(PULSE * STEP, 12);
    expect((await held(0, 1)).n).toBeLessThan(5000);
    const from = 123_000 * STEP, to = 124_000 * STEP;
    expect((await held(from, to)).n).toBeLessThan(100);
    await bot.call("view.plot", { title: "Short", ops: [{ op: "zoom", x: { min: from, max: to } }] });
    await expect.poll(async () => (await held(from, to)).n, { timeout: 15_000 }).toBeGreaterThanOrEqual(999);
    expect((await held(from, to)).at).toBeCloseTo(PULSE * STEP, 12);
    // Back out: still there.
    await bot.call("view.plot", { title: "Short", ops: [{ op: "zoom", x: null, y: null }] });
    await expect.poll(async () => (await held(0, 1)).at).toBeCloseTo(PULSE * STEP, 12);
  } finally {
    c.close();
    bot.close();
    rmSync(join(kb, "projects/long-runs"), { recursive: true, force: true });
  }
});
