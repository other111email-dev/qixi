/**
 * The Plot stands on its own (batch 31 group P: f1–f5, D0505), built to the approved mockup
 * apps/zhinu/docs/mockups/plot-names-batch-31.html.
 *
 * Checked here:
 * - f2: rows with a V or I badge and their local names (no unit column); every row keeps its colour square, ticked
 *   or not, and the colour doesn't change when ticked; chips show the flat path (/IN) with a badge and no V(…);
 *   a double-click gives an Alias card; the chip then shows only the alias, the path on hover; the view file keeps it.
 * - f3: a 400 × 800 Plot with two strips of four chips: no chip over a strip's plot.
 * - f4: a Plot on a file doesn't change when the page opens another cell.
 * - f5 (with ngspice): a run's out.raw reads as its own cell's (sim_rc's R1, C1…) with another cell open.
 * - f1: the window is reported to the session (view.plots), and view.plot by its id reaches it, no second window.
 *
 * Restores what it changes: its folder in the knowledge base, the run folder it made, the page's viewport.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, kbPathOf, plotFileWhat, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "b31p-agent", model: "qwen3-coder-30b", provider: "ollama (local)", onBehalfOf: "Ben" };
const DIR = "projects/b31p-plot";
const SHOTS = "shots/batch-31/P-shots";

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

const cleanup: (() => void | Promise<void>)[] = [];
test.afterEach(async ({ page }) => {
  for (const f of cleanup.splice(0).reverse()) await f();
  await page.setViewportSize({ width: 1280, height: 800 });
});

async function daytime(page: Page) {
  // The companion sleeps at night and her bubble covers the strips: daytime on the page.
  const morning = new Date();
  morning.setHours(11, 0, 0, 0);
  await page.clock.install({ time: morning });
  await page.clock.resume();
}

const openPlot = (page: Page, kbFile: string, title: string) => page.evaluate(([kbFile, title]) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", kbFile, title } })), [kbFile, title] as const);

test("names with badges, colours that stay, Alias, chips above the strip at 400 px, the Plot keeps its file when the cell changes, agents find the window", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  cleanup.push(() => c.close());
  const kb = await kbOf(c);
  const dir = join(kb, DIR);
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir, { recursive: true });
  const t = Array.from({ length: 41 }, (_, i) => i * 5e-5);
  // Four voltages and four currents: two strips of four chips.
  const head = ["time (s)", "V(/IN) [V]", "V(/OUT) [V]", "V(/amp/FB) [V]", "V(/amp/INP) [V]", "I(R1) [A]", "I(R2) [A]", "I(R3) [A]", "I(V1) [A]"];
  writeFileSync(join(dir, "bench.csv"), [head.join(","), ...t.map((x) => [x, ...head.slice(1).map((_, k) => ((k < 4 ? 1 : 1e-3) * Math.sin(2 * Math.PI * 1000 * x + k)).toFixed(6))].join(","))].join("\n"));
  const path = `${DIR}/bench.csv`;
  const viewFile = join(dir, "bench.csv.view.json");

  await daytime(page);
  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  await openPlot(page, path, "bench.csv");
  const plot = page.locator(".plot-panel");
  await expect(plot).toHaveAttribute("data-traces", "8", { timeout: 15_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();

  // f2: badges and names; no unit column.
  const tree = plot.getByRole("tree", { name: "Signals" });
  const row = (name: string) => tree.locator(".sig-leaf", { has: page.locator(".tree-name", { hasText: new RegExp(`^${name.replace(/[/.]/g, "\\$&")}$`) }) });
  await expect(row("/IN").locator(".sig-badge")).toHaveText("V");
  await expect(row("/R1").locator(".sig-badge")).toHaveText("I");
  await expect(tree.locator(".sig-leaf .tree-size")).toHaveCount(0);
  // Every row has its colour square, ticked or not; ticking keeps the colour.
  const sq = row("/R3").locator(".sig-swatch");
  const before = await sq.evaluate((e) => getComputedStyle(e).backgroundColor);
  await row("/R3").getByRole("checkbox").uncheck();
  await expect(sq).toHaveClass(/unticked/);
  expect(await sq.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(before);
  await row("/R3").getByRole("checkbox").check();
  expect(await sq.evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(before);

  // Chips: flat path with a badge, no V(…).
  const chip = plot.locator('.plot-chip[data-signal="V(/amp/FB)"]');
  await expect(chip.locator(".plot-path")).toHaveText("/amp/FB");
  await expect(chip).not.toContainText("V(");
  await expect(chip.locator(".sig-badge")).toHaveText("V");
  await page.screenshot({ path: `${SHOTS}/1-tree-and-chips.png` });

  // Alias: a double-click, the word "Alias", the chip shows only the alias, the path on hover; kept in the view file.
  await chip.dblclick();
  const card = plot.getByRole("dialog", { name: "Alias of /amp/FB" });
  await expect(card).toBeVisible();
  await card.getByRole("textbox", { name: "Alias" }).fill("feedback");
  await page.screenshot({ path: `${SHOTS}/2-alias-card.png` });
  await card.getByRole("button", { name: "Set" }).click();
  await expect(chip.locator(".plot-alias")).toHaveText("feedback");
  await expect(chip).not.toContainText("/amp/FB");
  await expect(chip).toHaveAttribute("title", /^feedback\n\/amp\/FB\n/);
  await expect.poll(() => (existsSync(viewFile) ? (JSON.parse(readFileSync(viewFile, "utf8")) as { schemaVersion: number; aliases?: Record<string, string> }) : undefined), { timeout: 10_000 }).toMatchObject({ schemaVersion: 7, aliases: { "V(/amp/FB)": "feedback" } });

  // f1: the window is reported; view.plot by its id reaches it, no second window opens.
  const bot = await connectSession(RPC, agent, WebSocket as never);
  cleanup.push(() => bot.close());
  await plot.click({ position: { x: 5, y: 5 } });
  await expect.poll(async () => (await bot.call("view.plots", {})).windows.find((w) => w.file === `disk:workspace:${path}`)?.focused, { timeout: 10_000 }).toBe(true);
  const win = (await bot.call("view.plots", {})).windows.find((w) => w.file === `disk:workspace:${path}`)!;
  await row("/V1").getByRole("checkbox").uncheck();
  const shown = Number(await plot.getAttribute("data-shown"));
  expect((await bot.call("view.plot", { window: win.id, ops: [{ op: "add", signal: "I(V1)" }] })).delivered).toBeGreaterThan(0);
  await expect(plot).toHaveAttribute("data-shown", String(shown + 1));
  await expect(page.locator(".plot-panel")).toHaveCount(1);

  // f4: the page opens another cell; the Plot stays as it was.
  const treeText = await tree.innerText();
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: "fixture/rc_filter" } })));
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await expect(plot).toHaveAttribute("data-traces", "8");
  expect(await plot.getByRole("tree", { name: "Signals" }).innerText()).toBe(treeText);
  await expect(plot.getByText("isn't in the cell any more")).toHaveCount(0);

  // f3: 400 × 800, two strips of four chips: no chip over a strip's plot.
  // The Plot fills the area, maximised while the page is still wide (batch 41 fx8): opening rc_filter above brought
  // the schematic forward, which leaves the dock's maximise, and at 400 px a window under 270 px hides its Maximise
  // (style.css, .dock-max). Clicking it after the resize raced the dock's re-layout: when the re-layout came first,
  // the click (no timeout of its own) waited out the test's 60 s.
  const max = page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" });
  await expect(max).toBeVisible();
  if ((await max.getAttribute("aria-pressed")) !== "true") await max.click();
  await expect(max).toHaveAttribute("aria-pressed", "true");
  await page.setViewportSize({ width: 400, height: 800 });
  // The window in front fills a page this narrow: there is no title and no Maximise any more (Qixi Q0126).
  await expect(page.locator(".phone-foot")).toBeVisible();
  await expect(plot).toBeVisible();
  await expect(plot).toHaveAttribute("data-strips", "2");
  const overlaps = await plot.evaluate((el) => {
    const out: string[] = [];
    for (const s of el.querySelectorAll(".plot-strip")) {
      const chart = s.querySelector(".plot-chart")!.getBoundingClientRect();
      for (const ch of s.querySelectorAll(".plot-chip")) {
        const b = ch.getBoundingClientRect();
        if (b.bottom > chart.top + 0.5 && b.top < chart.bottom && b.right > chart.left && b.left < chart.right) out.push(ch.getAttribute("data-signal")!);
      }
      if (chart.height < 100) out.push(`squeezed ${chart.height}`);
    }
    return out;
  });
  expect(overlaps).toEqual([]);
  await plot.screenshot({ path: `${SHOTS}/3-narrow-400px.png` });
});

test("f5: a run's out.raw reads as its own cell's, whatever cell is open", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  cleanup.push(() => c.close());
  await c.call("cell.open", { id: "fixture/sim_rc" });
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  const kb = await kbOf(c);
  await c.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true });
  const f = await c.call("plot.runFile", { run: "latest" });
  const path = kbPathOf(f.file);
  test.skip(!path, "this server keeps runs in memory only (no knowledge base folder for sim_rc)");
  const runDir = plotFileWhat(path!).runDir ?? path!.slice(0, path!.lastIndexOf("/"));
  cleanup.push(() => rmSync(join(kb, runDir), { recursive: true, force: true }));

  await daytime(page);
  // Another cell open on the page.
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await openPlot(page, path!, f.label ?? "run");
  const plot = page.locator(".plot-panel");
  await expect(plot).not.toHaveAttribute("data-traces", "0", { timeout: 15_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
  const tree = plot.getByRole("tree", { name: "Signals" });
  // sim_rc's own names: R1 as one row with an I badge, its nets by their local names; no "Other signals".
  await expect(tree.locator(".sig-leaf", { has: page.locator(".tree-name", { hasText: /^R1$/ }) }).locator(".sig-badge")).toHaveText("I");
  await expect(tree.locator(".sig-leaf", { has: page.locator(".tree-name", { hasText: /^OUT$/ }) }).locator(".sig-badge")).toHaveText("V");
  await expect(tree).not.toContainText("Other signals");
  await expect(tree).toContainText(f.label ?? "");
  await page.screenshot({ path: `${SHOTS}/4-run-own-cell.png` });
});

test("a family (the Simulation window's Plot all, D0504): every point's file is a source with the same signals shown", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  cleanup.push(() => c.close());
  const kb = await kbOf(c);
  const dir = join(kb, `${DIR}-family`);
  cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
  mkdirSync(dir, { recursive: true });
  const t = Array.from({ length: 21 }, (_, i) => i * 1e-4);
  for (const k of [1, 2, 3]) writeFileSync(join(dir, `p${k}.csv`), ["time (s),V(/OUT) [V]", ...t.map((x) => `${x},${(k * Math.sin(2 * Math.PI * 1000 * x)).toFixed(5)}`)].join("\n"));
  const id = (k: number) => `disk:workspace:${DIR}-family/p${k}.csv`;
  await daytime(page);
  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  await page.evaluate((ids) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId: ids[0], family: ids.slice(1), title: "Plot all" } })), [id(1), id(2), id(3)]);
  const plot = page.locator(".plot-panel");
  await expect(plot).toHaveAttribute("data-shown", "3", { timeout: 15_000 });
  await expect(plot.locator(".plot-chip")).toHaveCount(3);
});

test("review fix 1: a saved view's source kept as a file of the open cell (before v6) is read against the view's own cell, and written back by path", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  cleanup.push(() => c.close());
  await c.call("cell.open", { id: "fixture/sim_rc" });
  test.skip(!(await c.call("sim.status", {})).available, "ngspice isn't installed");
  const kb = await kbOf(c);
  const a = (await c.call("sim.run", { analysis: { kind: "tran", stop: "5m" }, saveAll: true })).run;
  const b = (await c.call("sim.run", { analysis: { kind: "tran", stop: "2m" }, saveAll: true })).run;
  const pathA = kbPathOf((await c.call("plot.runFile", { run: a.uuid })).file);
  test.skip(!pathA || !b.dir, "this server keeps runs in memory only");
  for (const r of [a, b]) {
    const p = kbPathOf((await c.call("plot.runFile", { run: r.uuid })).file);
    if (p) cleanup.push(() => rmSync(join(kb, plotFileWhat(p).runDir ?? p.slice(0, p.lastIndexOf("/"))), { recursive: true, force: true }));
  }
  // A view as batch 30 kept it: the second run added as a file of "the open cell".
  const viewPath = join(kb, pathA!.replace(/out\.raw$/, "plot-view.json"));
  writeFileSync(viewPath, JSON.stringify({ schemaVersion: 5, layout: "unit", strips: [{ id: "s1", signals: ["V(/OUT)", "b:V(/OUT)"] }], styles: {}, sources: [{ id: "b", kind: "raw", ref: `disk:design:${b.dir}/out.raw`, label: "second run" }] }));

  await daytime(page);
  // Another cell open on the page.
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  await openPlot(page, pathA!, "run a");
  const plot = page.locator(".plot-panel");
  await expect(plot.locator('.plot-chip[data-signal="b:V(/OUT)"]')).not.toHaveClass(/loading/, { timeout: 15_000 });
  await expect(plot.getByRole("tree", { name: "Signals" })).not.toContainText("can't read");
  // Written back with its knowledge base path.
  await expect.poll(() => (JSON.parse(readFileSync(viewPath, "utf8")) as { sources?: { ref: string }[] }).sources?.[0]?.ref, { timeout: 10_000 }).toMatch(/^disk:workspace:.*out\.raw$/);
});
