/**
 * The Plot tab as a waveform viewer (D0123) in a real browser: a simulation
 * run's plot opens with its signal browser (the design hierarchy), ticked
 * signals land in strips by unit, a chip drags to another strip, Ctrl+wheel
 * zooms Y only, a right-drag box-zooms X on that strip only (D0501: each strip
 * its own zoom), a custom mouse binding is honoured, and the view is kept
 * beside the run's file (D0505: a Plot shows a run by its file). Skipped without ngspice.
 */
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, kbPathOf, plotViewPathFor, type PlotView, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

/** A run's out.raw in the knowledge base (D0505: a Plot shows a run by its file) and its kept view. */
async function runFileOf(c: SessionClient, uuid: string): Promise<string> {
  const p = kbPathOf((await c.call("plot.runFile", { run: uuid })).file);
  if (!p) throw new Error("the run has no file in the knowledge base");
  return p;
}
const viewOf = async (c: SessionClient, path: string): Promise<PlotView | undefined> => c.call("files.read", { root: "kb", path: plotViewPathFor(path) }).then((r) => JSON.parse(r.text) as PlotView, () => undefined);

type Ranges = Record<string, { x: [number, number]; y: Record<string, [number, number]> }>;
/** Every strip's x and y ranges, from the uPlots the tab exposes for tests. */
const ranges = (plot: Locator): Promise<Ranges> =>
  plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number }> }> };
    return Object.fromEntries(
      Object.entries(box.zhinuPlots).map(([id, u]) => [id, { x: [u.scales.x!.min, u.scales.x!.max], y: Object.fromEntries(Object.entries(u.scales).filter(([k]) => k.includes("|")).map(([k, s]) => [k, [s.min, s.max]])) }]),
    );
  }) as Promise<Ranges>;
const span = (r: [number, number]) => r[1] - r[0];

async function overOf(page: Page, strip: Locator) {
  const b = (await strip.locator(".u-over").boundingBox())!;
  return { ...b, cx: b.x + b.width / 2, cy: b.y + b.height / 2 };
}

test("signal browser, strips by unit, drag between strips, Y zoom, box zoom, a custom binding", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_rc" });
  const status = await c.call("sim.status", {});
  test.skip(!status.available, "ngspice isn't installed");
  // Daytime on the page: at night the companion sleeps and her "It's late" bubble covers the strips' drags.
  const morning = new Date();
  morning.setHours(11, 0, 0, 0);
  await page.clock.install({ time: morning });
  await page.clock.resume();
  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app[data-design="fixture/sim_rc"]')).toBeVisible({ timeout: 15_000 });

  // The gestures below are the defaults (D0501): start from them whatever an earlier spec left, and leave them so.
  await c.call("prefs.set", { prefs: { plotMouse: {} } });
  try {
    const { run } = await c.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true });
    // Start from nothing shown, then open the run's plot in the person's view (by its file, D0505).
    const file = await runFileOf(c, run.uuid);
    await c.call("files.writePlotView", { root: "kb", path: file, ops: [{ op: "clear" }] });
    await c.call("view.openTab", { tab: "plot", kbFile: file, title: "RC transient" });
    const plot = page.locator(".plot-panel");
    await expect(plot).toHaveAttribute("data-strips", "0");
    await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();

    // The browser follows the run's own cell (D0505): its nets and parts, one tree.
    const tree = plot.getByRole("tree", { name: "Signals" });
    await expect(tree.locator(".sig-leaf .tree-name", { hasText: /^OUT$/ })).toHaveCount(1);
    await tree.getByRole("checkbox", { name: "V(/OUT)" }).check();
    await tree.getByRole("checkbox", { name: "I(R1)" }).check();
    await tree.getByRole("checkbox", { name: "V(/IN)" }).check();
    // Strips by unit: volts together, amps in their own.
    await expect(plot).toHaveAttribute("data-strips", "2");
    const strips = plot.locator(".plot-strip");
    await expect(strips.nth(0).locator(".plot-chip")).toHaveText([/\/OUT/, /\/IN/]); // flat names on chips (D0505)
    await expect(strips.nth(1).locator(".plot-chip")).toHaveText([/\/R1/]);
    // A picture of the tab for reviews (not checked; test-results/ is ignored by git).
    await plot.screenshot({ path: "test-results/plot-viewer.png" });
    // Search narrows the tree.
    await plot.getByLabel("Search signals").fill("r1");
    await expect(tree.getByRole("checkbox")).toHaveCount(1);
    await plot.getByLabel("Search signals").fill("");

    // Drag V(/IN) into the current strip (any strip takes any signal; its unit gets its own axis).
    await strips.nth(0).locator('.plot-chip[data-signal="V(/IN)"]').dragTo(strips.nth(1).locator(".plot-chart"));
    await expect(strips.nth(1).locator(".plot-chip")).toHaveText([/\/R1/, /\/IN/]);
    await expect.poll(async () => Object.keys((await ranges(plot))["s2"]?.y ?? {}).sort()).toEqual(["A|linear", "V|linear"]);
    // And back with the layout op (D0501: an agent's op, no longer bar buttons): one strip per signal, then by unit again.
    // The window's own view is saved first (400 ms after its last change); an op from elsewhere applies to what is stored.
    await expect.poll(async () => (await viewOf(c, file))?.strips.map((s) => s.signals)).toEqual([["V(/OUT)"], ["I(R1)", "V(/IN)"]]);
    await c.call("view.plot", { ops: [{ op: "layout", layout: "each" }] });
    await expect(plot).toHaveAttribute("data-strips", "3");
    await c.call("view.plot", { ops: [{ op: "layout", layout: "unit" }] });
    await expect(plot).toHaveAttribute("data-strips", "2");

    // Ctrl+wheel: Y only, on that strip.
    const before = await ranges(plot);
    const top = await overOf(page, strips.nth(0));
    await page.mouse.move(top.cx, top.cy);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => span((await ranges(plot))["s1"]!.y["V|linear"]!)).toBeLessThan(span(before["s1"]!.y["V|linear"]!) * 0.95);
    let now = await ranges(plot);
    expect(now["s1"]!.x).toEqual(before["s1"]!.x);
    expect(now["s2"]!.y).toEqual(before["s2"]!.y);

    // With the X lock (the lock starts at XY since D0464), a right-drag box-zooms X (D0501), on that strip only. At night (23:00–06:00 by default) the
    // companion's "It's late" bubble sits over the lower strip, where the drag starts: put it away first.
    const late = page.locator(".companion-bubble").getByRole("button", { name: "Dismiss" });
    if (await late.isVisible()) await late.click();
    const xLock = plot.getByRole("group", { name: "Zoom lock" }).getByRole("button", { name: "X", exact: true });
    await xLock.click();
    await expect(xLock).toHaveAttribute("aria-pressed", "true");
    const low = await overOf(page, strips.nth(1));
    await page.mouse.move(low.x + low.width * 0.2, low.cy);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(low.x + low.width * 0.5, low.cy + 10, { steps: 5 });
    await page.mouse.up({ button: "right" });
    await expect.poll(async () => span((await ranges(plot))["s2"]!.x)).toBeLessThan(span(before["s2"]!.x) * 0.5);
    now = await ranges(plot);
    // Each strip its own x (D0501): the top strip kept its range.
    expect(now["s1"]!.x).toEqual(before["s1"]!.x);
    // The X box zoom is saved first (400 ms after the change), so its echo can't land on the XY box below.
    await expect.poll(async () => (await viewOf(c, file))?.strips[1]?.x?.max).toBeCloseTo(now["s2"]!.x[1], 9);
    // XY lock: the box zooms Y too.
    const xy = plot.getByRole("group", { name: "Zoom lock" }).getByRole("button", { name: "XY" });
    await xy.click();
    // The strips read the lock when the mouse goes down: drag only once the panel shows XY.
    await expect(xy).toHaveAttribute("aria-pressed", "true");
    const yBefore = span(now["s2"]!.y["A|linear"]!);
    await page.mouse.move(low.x + low.width * 0.3, low.y + low.height * 0.3);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(low.x + low.width * 0.6, low.y + low.height * 0.6, { steps: 5 });
    await page.mouse.up({ button: "right" });
    await expect.poll(async () => span((await ranges(plot))["s2"]!.y["A|linear"]!)).toBeLessThan(yBefore * 0.6);
    await plot.getByRole("button", { name: /^Fit/ }).click();
    const xOnly = plot.getByRole("group", { name: "Zoom lock" }).getByRole("button", { name: "X", exact: true });
    await xOnly.click();
    await expect(xOnly).toHaveAttribute("aria-pressed", "true");
    await expect.poll(async () => (await ranges(plot))["s1"]!.x).toEqual(before["s1"]!.x);

    // A custom binding (Settings › Plot since D0501; the page itself is in b30-p-plot-window.spec): the plain wheel zooms Y.
    await c.call("prefs.set", { prefs: { plotMouse: { wheel: "zoomY" } } });
    const b2 = await ranges(plot);
    const top2 = await overOf(page, strips.nth(0));
    await page.mouse.move(top2.cx, top2.cy);
    await page.mouse.wheel(0, -300);
    await expect.poll(async () => span((await ranges(plot))["s1"]!.y["V|linear"]!)).toBeLessThan(span(b2["s1"]!.y["V|linear"]!) * 0.95);
    expect((await ranges(plot))["s1"]!.x).toEqual(b2["s1"]!.x);
    await c.call("prefs.set", { prefs: { plotMouse: {} } });

    // Kept beside the run's file (D0505): strips and the zoom come back from it.
    await expect.poll(async () => (await viewOf(c, file))?.strips.map((s) => s.signals)).toEqual([["V(/OUT)", "V(/IN)"], ["I(R1)"]]);
  } finally {
    await c.call("prefs.set", { prefs: { plotMouse: {} } }).catch(() => undefined);
    c.close();
  }
});

test("a slow server's late echo of an earlier zoom doesn't undo the zoom made since", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/sim_rc" });
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  // Everything the server sends this page arrives 1.5 s late (in order), as on a busy machine.
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    server.onMessage((m) => void setTimeout(() => ws.send(m), 1500));
    ws.onMessage((m) => server.send(m));
  });
  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator('.app[data-design="fixture/sim_rc"]')).toBeVisible({ timeout: 15_000 });
  const { run } = await c.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true });
  const file = await runFileOf(c, run.uuid);
  await c.call("files.writePlotView", { root: "kb", path: file, ops: [{ op: "clear" }, { op: "add", signal: "V(/OUT)" }] });
  await c.call("view.openTab", { tab: "plot", kbFile: file, title: "RC late echo" });
  const plot = page.locator(".plot-panel");
  // Every message is 1.5 s late, and the window reads its file in a few steps (D0505: names, deck, raw, view).
  await expect(plot).toHaveAttribute("data-strips", "1", { timeout: 30_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
  const strip = plot.locator(".plot-strip").first();
  const full = await ranges(plot);
  const id = Object.keys(full)[0]!;

  // A Ctrl+wheel (Y), saved; while its echo is still on the way, a box zoom (X; a right-drag since D0501).
  const o = await overOf(page, strip);
  await page.mouse.move(o.cx, o.cy);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
  await page.waitForTimeout(800); // the wheel's view is sent (300 + 400 ms); its echo is 1.5 s out, so it lands after the box zoom is sent
  await page.mouse.move(o.x + o.width * 0.2, o.cy);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(o.x + o.width * 0.5, o.cy + 10, { steps: 5 });
  await page.mouse.up({ button: "right" });
  await expect.poll(async () => span((await ranges(plot))[id]!.x)).toBeLessThan(span(full[id]!.x) * 0.5);
  // Until both echoes are back, the X zoom never jumps back to the full range.
  for (let t = 0; t < 50; t++) {
    expect(span((await ranges(plot))[id]!.x), `${t * 75} ms after the box zoom`).toBeLessThan(span(full[id]!.x) * 0.5);
    await page.waitForTimeout(75);
  }
  c.close();
});
