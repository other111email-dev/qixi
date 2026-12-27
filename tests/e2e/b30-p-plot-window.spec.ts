/**
 * The calmer Plot window (batch 30 e7, D0501). Ben, 2026-12-08, trying the Plot window: Ctrl+scroll zoomed
 * Firefox instead of the plot; "difference dropdown is too much clutter"; one legend (the tree) with a colour
 * square to edit; mouse settings in Settings; zoom and pan buttons that name their gestures; Measure on M;
 * "can you make zoom and pan independent of each subwindow graph tile?"; Import instead of Open and Overlay.
 *
 * Checked here: Ctrl+wheel over a strip (its plot area or its axis) changes only that strip's y and is never the
 * page's; Shift+wheel on one strip leaves the other's x; no Overlay, Difference, line up edges, Legend toggle,
 * cursor table, strip-layout or Mouse controls; hover titles name the gestures; a colour square opens one style
 * card by kind and the view file records the colour and point; M, a drag between two points keeps a measurement
 * listed under Measurements; Import… adds a source whose columns load only when ticked, kept in the view file
 * and back after a reload; Settings has the Plot mouse rows.
 *
 * The e2e server's knowledge base is shared by every spec: this one writes only under its own folder and takes
 * it away at the end.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DIR = "projects/b30p-plot";

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

type Ranges = Record<string, { x: [number, number]; y: Record<string, [number, number]> }>;
const ranges = (plot: Locator): Promise<Ranges> =>
  plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number }> }> };
    return Object.fromEntries(Object.entries(box.zhinuPlots).map(([id, u]) => [id, { x: [u.scales.x!.min, u.scales.x!.max], y: Object.fromEntries(Object.entries(u.scales).filter(([k]) => k.includes("|")).map(([k, s]) => [k, [s.min, s.max]])) }]));
  }) as Promise<Ranges>;
const span = (r: [number, number]) => r[1] - r[0];
const maximise = (page: Page) => page.locator(".dv-groupview", { has: page.locator(".plot-panel") }).getByRole("button", { name: "Maximise" }).click();

test("one legend, Import with names first, per-strip zoom, Ctrl+wheel never the page's, Measure M, style cards by kind, Settings › Plot", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const kb = await kbOf(c);
  const dir = join(kb, DIR);
  // The gestures below are the defaults: start from them whatever an earlier spec left.
  await c.call("prefs.set", { prefs: { plotMouse: {} } });
  try {
    mkdirSync(join(dir, "captures"), { recursive: true });
    const t = Array.from({ length: 41 }, (_, i) => i * 5e-5);
    writeFileSync(join(dir, "captures/scope-a.csv"), ["time (s),CH1 [V],CH2 [A]", ...t.map((x) => `${x},${Math.sin(2 * Math.PI * 1000 * x).toFixed(5)},${(1e-3 * Math.cos(2 * Math.PI * 1000 * x)).toFixed(7)}`)].join("\n"));
    const cols = Array.from({ length: 12 }, (_, k) => `c${k + 1} [V]`);
    writeFileSync(join(dir, "bench-log.csv"), [`time (s),${cols.join(",")}`, ...t.map((x) => `${x},${cols.map((_, k) => (k + Math.sin(2 * Math.PI * 1000 * x)).toFixed(4)).join(",")}`)].join("\n"));
    const fileId = `disk:workspace:${DIR}/captures/scope-a.csv`;
    const viewFile = join(dir, "captures/scope-a.csv.view.json");
    const view = () => (existsSync(viewFile) ? (JSON.parse(readFileSync(viewFile, "utf8")) as { schemaVersion: number; styles: Record<string, { color?: string; marker?: string }>; sources?: { id: string; kind: string; ref: string }[]; measurements?: unknown[]; strips: { signals: string[] }[] }) : undefined);

    await page.goto("/?design=fixture/sim_rc");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
    const open = async () => {
      await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "scope-a.csv" } })), fileId);
      await expect(page.locator(".plot-panel")).toHaveAttribute("data-traces", "2", { timeout: 15_000 });
      await maximise(page);
    };
    await open();
    const plot = page.locator(".plot-panel");
    await expect(plot).toHaveAttribute("data-strips", "2");

    // The bar and the foot: what went, what stayed (D0501).
    for (const gone of ["Overlay…", "Difference…", "Legend", "Signals", "Mouse…", "By unit", "One each", "All in one", "Clear cursors"]) await expect(plot.getByRole("button", { name: gone, exact: true })).toHaveCount(0);
    await expect(plot.getByRole("combobox", { name: "Overlay another file" })).toHaveCount(0);
    await expect(plot.getByRole("combobox", { name: "Difference trace" })).toHaveCount(0);
    await expect(plot.getByText("line up edges")).toHaveCount(0);
    await expect(plot.getByRole("table", { name: "Cursor readout" })).toHaveCount(0);
    await expect(plot.getByRole("complementary", { name: "Legend", exact: true })).toHaveCount(0);
    await expect(plot.getByRole("button", { name: "Open…" })).toBeVisible(); // D0505: the shared Open… dialog replaced Import…
    await expect(plot.getByRole("button", { name: "Export…" })).toBeVisible();
    // Hovering a Zoom or Pan button names its gesture.
    const foot = plot.getByRole("toolbar", { name: "Plot" });
    const titles = async (group: string) => Promise.all(["X", "Y", "XY"].map(async (n) => (await foot.getByRole("group", { name: group }).getByRole("button", { name: n, exact: true }).getAttribute("title"))!));
    expect((await titles("Zoom lock")).map((s) => s.split(".")[0])).toEqual(["Shift+scroll", "Ctrl+scroll", "Scroll"]);
    expect((await titles("Pan lock")).map((s) => s.split(".")[0])).toEqual(["Shift+drag", "Ctrl+drag", "Right-drag"]);
    await expect(foot.getByRole("button", { name: /^Measure/ })).toHaveAttribute("aria-keyshortcuts", "M");

    // Ctrl+wheel: only that strip's y, never the page's zoom (over the plot area and over its y axis).
    await page.evaluate(() => {
      (window as unknown as { wheelSeen: boolean[] }).wheelSeen = [];
      window.addEventListener("wheel", (e) => e.ctrlKey && (window as unknown as { wheelSeen: boolean[] }).wheelSeen.push(e.defaultPrevented), { passive: true });
    });
    const dpr = await page.evaluate(() => devicePixelRatio);
    const strips = plot.locator(".plot-strip");
    const before = await ranges(plot);
    const o1 = (await strips.nth(0).locator(".u-over").boundingBox())!;
    await page.mouse.move(o1.x + o1.width / 2, o1.y + o1.height / 2);
    await page.keyboard.down("Control");
    await page.mouse.wheel(0, -300);
    await page.mouse.move(o1.x - 30, o1.y + o1.height / 2); // the y axis, beside the plot area
    await page.mouse.wheel(0, -300);
    // The chip row above the strip (outside the chart): nothing zooms, and neither does the page (review).
    const chips = (await strips.nth(0).locator(".plot-legend").boundingBox())!;
    await page.mouse.move(chips.x + chips.width - 40, chips.y + chips.height / 2);
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Control");
    await expect.poll(async () => span((await ranges(plot))["s1"]!.y["V|linear"]!)).toBeLessThan(span(before["s1"]!.y["V|linear"]!) * 0.8);
    let now = await ranges(plot);
    expect(now["s1"]!.x).toEqual(before["s1"]!.x);
    expect(now["s2"]).toEqual(before["s2"]);
    expect(await page.evaluate(() => (window as unknown as { wheelSeen: boolean[] }).wheelSeen)).toEqual([true, true, true]);
    expect(await page.evaluate(() => devicePixelRatio)).toBe(dpr);
    // Shift+wheel on the lower strip: its x only; the upper strip's x stays (each strip its own zoom).
    // The upper strip's y labels got longer with its zoom: the lower strip may sit below the window's fold now.
    // Batch 41 fx2: no retry here (fx1 had one). The misses were the Plot's own race (its earlier commit's view, drawn
    // late, put this strip's zoom back), fixed in plot-zoom-merge.ts; a retry would hide it coming back.
    await strips.nth(1).locator(".u-over").scrollIntoViewIfNeeded();
    const o2 = (await strips.nth(1).locator(".u-over").boundingBox())!;
    await page.mouse.move(o2.x + o2.width / 2, o2.y + o2.height / 2);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, -300);
    await page.keyboard.up("Shift");
    await expect.poll(async () => span((await ranges(plot))["s2"]!.x)).toBeLessThan(span(before["s2"]!.x) * 0.9);
    now = await ranges(plot);
    expect(now["s1"]!.x).toEqual(before["s1"]!.x);
    // F over the lower strip fits it alone.
    await plot.focus();
    await page.mouse.move(o2.x + o2.width / 2, o2.y + o2.height / 2);
    await page.keyboard.press("f");
    await expect.poll(async () => (await ranges(plot))["s2"]!.x).toEqual(before["s2"]!.x);
    expect(span((await ranges(plot))["s1"]!.y["V|linear"]!)).toBeLessThan(span(before["s1"]!.y["V|linear"]!) * 0.8);
    await page.mouse.move(5, 5);
    await plot.focus();
    await page.keyboard.press("f");
    await expect.poll(async () => (await ranges(plot))["s1"]!.y).toEqual(before["s1"]!.y);

    // One legend: the tree. The colour square opens one style card, by kind; the view file records it.
    const tree = plot.getByRole("tree", { name: "Signals" });
    await expect(tree).toContainText("scope-a.csv");
    await tree.getByRole("button", { name: "Colour and style of CH1" }).click();
    const card = plot.getByRole("dialog", { name: "Style of CH1" });
    await expect(card).toContainText("CH1 · samples");
    await expect(card.getByRole("group", { name: "Point" })).toBeVisible();
    await expect(card.getByRole("group", { name: "Line" })).toHaveCount(0);
    await card.getByRole("button", { name: "Colour #D55E00" }).click();
    await card.getByRole("button", { name: "Point cross" }).click();
    await card.getByRole("button", { name: "Join line" }).click();
    await expect.poll(() => view()?.styles["CH1"]).toEqual({ color: "#D55E00", marker: "cross", join: "line" });
    expect(view()?.schemaVersion).toBe(6); // the current plot view version (C: 4, D0503; N: 5, D0502; P: 6, D0505)
    // One card at a time. The card opens beside the square, so CH2's square below it is clickable (batch 32 review fix:
    // it used to open under CH1's square, over CH2's).
    await tree.getByRole("button", { name: "Colour and style of CH2" }).click();
    await expect(plot.locator(".plot-style-card")).toHaveCount(1);
    await expect(plot.getByRole("dialog", { name: "Style of CH2" })).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(plot.locator(".plot-style-card")).toHaveCount(0);

    // Measure (M): a drag from one point to another, kept and listed; the view file has it.
    await plot.focus();
    await page.keyboard.press("m");
    await expect(plot).toHaveAttribute("data-measuring", "1");
    const at = (i: number) => plot.evaluate((el, i) => {
      const u = (el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { data: number[][]; valToPos(v: number, k: string): number; over: HTMLElement }> }).zhinuPlots["s1"]!;
      const b = u.over.getBoundingClientRect();
      return { x: b.left + u.valToPos(u.data[0]![i]!, "x"), y: b.top + u.valToPos(u.data[1]![i]!, "V|linear") };
    }, i);
    const a = await at(5), b = await at(25);
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 4 });
    await page.mouse.move(b.x, b.y, { steps: 4 });
    await page.mouse.up();
    const kept = tree.getByRole("treeitem", { name: /^Δ 1/ });
    await expect(kept).toContainText("Δt 1ms");
    await expect.poll(() => view()?.measurements?.length).toBe(1);
    await plot.focus();
    await page.keyboard.press("Escape");
    await expect(plot).toHaveAttribute("data-measuring", "0");

    // Open… (D0505, the shared dialog): a 12-column log, names only until a column is ticked; kept in the view file as a source.
    await plot.getByRole("button", { name: "Open…" }).click();
    const dialog = page.getByRole("dialog", { name: "Open a run or file" });
    await dialog.getByRole("tab", { name: "Knowledge base" }).click();
    // Down to the spec's folder (folders with one child come as one row, compact folders).
    const fileRow = dialog.getByRole("option").filter({ hasText: "bench-log.csv" }).first();
    for (const step of DIR.split("/")) {
      if (await fileRow.isVisible().catch(() => false)) break;
      const row = dialog.getByRole("option").filter({ hasText: new RegExp(`(^|/)${step}(/|$)`) }).first();
      await row.waitFor({ timeout: 5_000 }).catch(() => undefined);
      if (await row.isVisible().catch(() => false)) await row.click();
    }
    await fileRow.click();
    const source = tree.locator(".sig-source", { hasText: "bench-log.csv" });
    await expect(source).toContainText("12 columns");
    await expect(source.getByText("not loaded")).toHaveCount(12);
    await expect(plot).toHaveAttribute("data-traces", "2");
    await tree.getByRole("checkbox", { name: "bench-log.csv:c3", exact: true }).check();
    await expect(plot).toHaveAttribute("data-traces", "3");
    await expect(source.getByText("not loaded")).toHaveCount(11);
    await expect.poll(() => view()?.sources).toEqual([{ id: "bench-log.csv", kind: "csv", ref: `disk:workspace:${DIR}/bench-log.csv`, label: "bench-log.csv" }]);
    await expect.poll(() => view()?.strips.flatMap((s) => s.signals)).toContain("bench-log.csv:c3");

    // Reopened: the source, its ticked column, the style and the measurement come back.
    await page.reload();
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
    // The window comes back with the layout, or is opened again; either way with the imported column.
    const back = page.locator(".plot-panel");
    await expect(back).toHaveAttribute("data-traces", "3", { timeout: 10_000 }).catch(async () => {
      await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "scope-a.csv" } })), fileId);
      await expect(back).toHaveAttribute("data-traces", "3", { timeout: 15_000 });
    });
    await expect(page.locator(".plot-panel").getByRole("tree", { name: "Signals" }).getByRole("treeitem", { name: /^Δ 1/ })).toBeVisible();

    // Settings › Plot: the mouse rows (moved from the window's bar).
    await page.locator(".bar").getByRole("button", { name: "Settings", exact: true }).click();
    await page.locator(".settings-nav").getByRole("tab", { name: "Plot", exact: true }).click();
    const wheel = page.getByLabel("Wheel does", { exact: true });
    await expect(wheel).toHaveValue("zoom");
    await expect(page.getByLabel("Drag does", { exact: true })).toHaveValue("box");
    await wheel.selectOption("zoomY");
    await expect.poll(async () => (await c.call("prefs.get", {})).plotMouse).toEqual({ wheel: "zoomY" });
    await page.getByRole("button", { name: "Defaults" }).click();
    await expect.poll(async () => (await c.call("prefs.get", {})).plotMouse).toEqual({});
  } finally {
    // Leave the plot mouse at the defaults for the specs after this one, even if it failed between the two prefs.
    await c.call("prefs.set", { prefs: { plotMouse: {} } }).catch(() => undefined);
    rmSync(dir, { recursive: true, force: true });
    c.close();
  }
});
