/**
 * Batch 32 g1: Ctrl+wheel over the Plot window, in Chromium and Firefox (D0501). Ben, 2026-12-10, in Firefox:
 * "ctrl mousewheel does not work to zoom vertically, instead ctrl mousewheel zooms the firefox browser page".
 *
 * The cause: the shell's own page zoom (packages/workbench/src/shell/window-zoom.ts, D0255) takes Ctrl+wheel on the
 * window in the capture phase, before the Plot sees it, and let through only events aimed at a <canvas>. uPlot lays
 * its `.u-over` div over the canvas, so every Ctrl+wheel over a strip zoomed the whole page (CSS zoom on <html>).
 * The b30 spec missed it: it checked `defaultPrevented` (the shell prevents too) and `devicePixelRatio` (CSS zoom
 * leaves it alone).
 *
 * Checked here, docked and maximised: Ctrl+wheel over a strip zooms only that strip's y; over the chips row, the
 * signals list, the top bar and the foot nothing zooms, and never the page (no CSS zoom, no browser zoom). The
 * "own zoom and pan · Fit F" pill can't be selected (user-select: none). Run by b32-g1-ctrl-wheel.spec.ts
 * (Chromium) and b32-g1-ctrl-wheel.firefox.spec.ts (Playwright's own Firefox).
 *
 * Restores in afterEach: the plot mouse prefs as they were, this spec's folder, the page zoom level it might have
 * changed, the Plot window un-maximised (review fix: even when the test stops before its end).
 */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Locator, type Page, type TestType } from "@playwright/test";
import { type Actor, connectSession, type FolderListing, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

type Ranges = Record<string, { x: [number, number]; y: Record<string, [number, number]> }>;
const ranges = (plot: Locator): Promise<Ranges> =>
  plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number }> }> };
    return Object.fromEntries(Object.entries(box.zhinuPlots).map(([id, u]) => [id, { x: [u.scales.x!.min, u.scales.x!.max], y: Object.fromEntries(Object.entries(u.scales).filter(([k]) => k.includes("|")).map(([k, s]) => [k, [s.min, s.max]])) }]));
  }) as Promise<Ranges>;
const span = (r: [number, number]) => r[1] - r[0];

async function kbOf(c: SessionClient): Promise<string> {
  for (let i = 0; i < 200; i++) {
    const l: FolderListing = await c.call("files.list", {});
    if (l.workspace) return l.workspace;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("No knowledge base");
}

/** What the page's zoom is now: the shell's CSS zoom and the browser's own (devicePixelRatio, the layout width). */
const pageZoom = (page: Page) => page.evaluate(() => ({ css: document.documentElement.style.zoom, dpr: devicePixelRatio, width: innerWidth }));

async function ctrlWheel(page: Page, at: Locator, dx = 0.5, dy = 0.5) {
  await at.scrollIntoViewIfNeeded();
  const b = (await at.boundingBox())!;
  await page.mouse.move(b.x + b.width * dx, b.y + b.height * dy);
  await page.keyboard.down("Control");
  await page.mouse.wheel(0, -300);
  await page.keyboard.up("Control");
}

export function ctrlWheelSpec(test: TestType<{ page: Page }, object>, dir: string) {
  let c: SessionClient | undefined;
  let folder: string | undefined;
  let mouseBefore: Prefs["plotMouse"] | undefined;
  let maximised = false;

  test.afterEach(async ({ page }) => {
    if (maximised) {
      const max = page.locator(".dv-groupview", { has: page.locator(".plot-panel") }).getByRole("button", { name: "Maximise" });
      if ((await max.getAttribute("aria-pressed").catch(() => null)) === "true") await max.click().catch(() => undefined);
    }
    // Put back what this spec may have changed: the prefs, its folder, the shell's page zoom (kept in localStorage).
    await page.evaluate(() => {
      for (const k of Object.keys(localStorage)) if (/-zoom-/.test(k)) localStorage.removeItem(k);
      document.documentElement.style.zoom = "";
    }).catch(() => undefined);
    await c?.call("prefs.set", { prefs: { plotMouse: mouseBefore ?? {} } }).catch(() => undefined);
    if (folder) rmSync(folder, { recursive: true, force: true });
    c?.close();
    c = undefined;
    folder = undefined;
    mouseBefore = undefined;
    maximised = false;
  });

  test("Ctrl+wheel zooms a strip's y only, never the page; the strip pill can't be selected", async ({ page }) => {
    c = await connectSession(RPC, ben, WebSocket as never);
    const kb = await kbOf(c);
    folder = join(kb, dir);
    mouseBefore = (await c.call("prefs.get", {})).plotMouse ?? {};
    await c.call("prefs.set", { prefs: { plotMouse: {} } });
    mkdirSync(join(folder, "captures"), { recursive: true });
    const t = Array.from({ length: 41 }, (_, i) => i * 5e-5);
    writeFileSync(join(folder, "captures/scope-a.csv"), ["time (s),CH1 [V],CH2 [A]", ...t.map((x) => `${x},${Math.sin(2 * Math.PI * 1000 * x).toFixed(5)},${(1e-3 * Math.cos(2 * Math.PI * 1000 * x)).toFixed(7)}`)].join("\n"));
    const fileId = `disk:workspace:${dir}/captures/scope-a.csv`;

    await page.goto("/?design=fixture/sim_rc");
    await expect(page.locator(".conn-live")).toBeVisible();
    await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
    await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "scope-a.csv" } })), fileId);
    const plot = page.locator(".plot-panel");
    await expect(plot).toHaveAttribute("data-traces", "2", { timeout: 15_000 });
    await expect(plot).toHaveAttribute("data-strips", "2");
    const zoom0 = await pageZoom(page);
    const strips = plot.locator(".plot-strip");

    const check = async (where: string) => {
      // Over strip 1's plot area: its y zooms in; its x and strip 2 stay.
      await expect.poll(async () => Object.keys(await ranges(plot)).length).toBe(2);
      const before = await ranges(plot);
      await ctrlWheel(page, strips.nth(0).locator(".u-over"));
      await expect.poll(async () => span((await ranges(plot))["s1"]!.y["V|linear"]!), { message: `${where}: strip 1's y` }).toBeLessThan(span(before["s1"]!.y["V|linear"]!) * 0.9);
      let now = await ranges(plot);
      expect(now["s1"]!.x, `${where}: strip 1's x`).toEqual(before["s1"]!.x);
      expect(now["s2"], `${where}: strip 2`).toEqual(before["s2"]);
      expect(await pageZoom(page), `${where}: page zoom after the strip`).toEqual(zoom0);
      // Over strip 2: its own y.
      const b2 = now["s2"]!;
      await ctrlWheel(page, strips.nth(1).locator(".u-over"));
      await expect.poll(async () => span(Object.values((await ranges(plot))["s2"]!.y)[0]!), { message: `${where}: strip 2's y` }).toBeLessThan(span(Object.values(b2.y)[0]!) * 0.9);
      expect(await pageZoom(page), `${where}: page zoom after strip 2`).toEqual(zoom0);
      // Elsewhere over the Plot window: nothing zooms, not the page either.
      now = await ranges(plot);
      for (const [name, el] of [
        ["the chips row", strips.nth(0).locator(".plot-strip-hint")],
        ["the signals list", plot.getByRole("complementary", { name: "Signals and legend" })],
        ["the top bar", plot.locator(".plot-bar")],
        ["the foot", plot.getByRole("toolbar", { name: "Plot" })],
      ] as const) {
        await ctrlWheel(page, el);
        expect(await pageZoom(page), `${where}: page zoom over ${name}`).toEqual(zoom0);
        expect(await ranges(plot), `${where}: plots after ${name}`).toEqual(now);
      }
    };

    await check("docked");
    await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
    maximised = true;
    await expect(page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" })).toHaveAttribute("aria-pressed", "true");
    await check("maximised");

    // The pill beside the chips is a hint, not text to select (Ben's screenshot showed it highlighted).
    expect(await strips.nth(0).locator(".plot-strip-hint").evaluate((e) => getComputedStyle(e).userSelect)).toBe("none");
    expect(await strips.nth(0).locator(".plot-legend").evaluate((e) => getComputedStyle(e).userSelect)).toBe("none");

    // The window goes back to the dock in afterEach (also when a check above fails).
  });
}
