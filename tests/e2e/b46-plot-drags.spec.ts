/**
 * The mouse on a plot (D0531), the same in the Plot, the big plot and the live strips: a left drag draws the zoom box and
 * goes there, a right or middle drag moves the range and keeps its width, a right click alone does nothing and opens no
 * menu. In the Plot, Shift and Ctrl keep a drag to one axis and the person's own mouse settings win.
 * The live part needs the Arduino AVR core for the build; it skips without it.
 */
import { byCell } from "./cell-id.ts";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { writeBinaryRaw } from "../../packages/server/src/plot-big.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "plot-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
type Range = [number, number];
const span = (r: Range) => r[1] - r[0];
type Box = { x: number; y: number; width: number; height: number };

async function open(page: Page, design: string) {
  // Daytime on the page: at night the companion's bubble can lie over a strip (plot-viewer.spec).
  const morning = new Date();
  morning.setHours(11, 0, 0, 0);
  await page.clock.install({ time: morning });
  await page.clock.resume();
  await page.goto(`/?design=${design}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".dv-groupview").first()).toBeVisible();
  // Whether the browser's own menu would have opened, for each time it was asked for.
  await page.evaluate(() => {
    const w = window as unknown as { menus: boolean[] };
    w.menus = [];
    window.addEventListener("contextmenu", (e) => w.menus.push(!e.defaultPrevented));
  });
}
const maximise = (page: Page, panel: string) => page.locator(".dv-groupview", { has: page.locator(panel) }).getByRole("button", { name: "Maximise" }).click();
const noMenu = async (page: Page) => {
  expect(await page.evaluate(() => (window as unknown as { menus: boolean[] }).menus.filter(Boolean))).toEqual([]);
  await expect(page.locator("[role=menu]:visible")).toHaveCount(0);
};
/** A drag between two places in a box, as shares of it; `during` before the button is let go. */
async function drag(page: Page, b: Box, from: [number, number], to: [number, number], button: "left" | "right" | "middle" = "left", during?: () => Promise<void>) {
  await page.mouse.move(b.x + b.width * from[0], b.y + b.height * from[1]);
  await page.mouse.down({ button });
  await page.mouse.move(b.x + b.width * to[0], b.y + b.height * to[1], { steps: 6 });
  await during?.();
  await page.mouse.up({ button });
}
/** What is the same in all three: `x` reads the range on screen, `b` is where the curves are. */
async function sameEverywhere(page: Page, panel: Locator, b: Box, x: () => Promise<Range>) {
  const box = panel.locator(".plot-boxzoom:visible");
  const start = await x();
  // Left: the box shows, and the range is the box's.
  await drag(page, b, [0.2, 0.3], [0.6, 0.7], "left", async () => void (await expect(box).toHaveCount(1)));
  await expect(box).toHaveCount(0);
  await expect.poll(async () => span(await x()) / span(start)).toBeCloseTo(0.4, 1);
  const zoomed = await x();
  expect((zoomed[0] - start[0]) / span(start)).toBeCloseTo(0.2, 1);
  // A few pixels zoom nothing.
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width / 2 + 2, b.y + b.height / 2 + 1);
  await page.mouse.up();
  await page.waitForTimeout(200);
  expect(span(await x())).toBeCloseTo(span(zoomed), 9);
  // Right and middle: to the left by a tenth is on in time by a tenth, no wider and no narrower.
  let now = await x();
  for (const button of ["right", "middle"] as const) {
    const before = now;
    await drag(page, b, [0.5, 0.5], [0.4, 0.5], button, async () => void (await expect(box).toHaveCount(0)));
    await expect.poll(async () => ((await x())[0] - before[0]) / span(before), button).toBeCloseTo(0.1, 1);
    now = await x();
    expect(span(now) / span(before), button).toBeCloseTo(1, 6);
  }
  // A right click that doesn't move does nothing.
  await page.mouse.click(b.x + b.width * 0.3, b.y + b.height / 2, { button: "right" });
  await page.waitForTimeout(200);
  expect(await x()).toEqual(now);
  await noMenu(page);
}
/** A drag the browser takes away (a touch becoming a scroll, a dialog) leaves no box and zooms nothing. */
async function cancelled(page: Page, panel: Locator, b: Box, x: () => Promise<Range>) {
  const before = await x();
  await drag(page, b, [0.2, 0.3], [0.6, 0.7], "left", async () => {
    await expect(panel.locator(".plot-boxzoom:visible")).toHaveCount(1);
    await panel.locator("canvas").first().dispatchEvent("pointercancel", { bubbles: true });
    await expect(panel.locator(".plot-boxzoom:visible")).toHaveCount(0);
  });
  await page.waitForTimeout(200);
  expect(await x()).toEqual(before);
}

test("the Plot: left, right and middle drags, one axis with Shift and Ctrl, the person's own settings", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never), bot = await connectSession(RPC, agent, WebSocket as never);
  await c.call("prefs.set", { prefs: { plotMouse: {} } });
  try {
    await open(page, "fixture/rc_filter");
    const t = Array.from({ length: 201 }, (_, i) => i * 1e-5);
    await bot.call("view.openTab", { tab: "plot", title: "Drags", data: { schemaVersion: 1, x: { name: "time", unit: "s", values: t }, traces: [{ name: "V(OUT)", unit: "V", y: t.map((v) => 3.3 * (1 - Math.exp(-v / 5e-4))) }] } });
    const plot = page.locator(".plot-panel");
    await expect(plot).toHaveAttribute("data-traces", "1");
    await maximise(page, ".plot-panel");
    const ranges = () => plot.evaluate((el) => {
      const u = (el.querySelector(".plot-box") as unknown as { zhinuPlot: { scales: Record<string, { min: number; max: number }> } }).zhinuPlot;
      const y = u.scales[Object.keys(u.scales).find((k) => k.includes("|"))!]!;
      return { x: [u.scales["x"]!.min, u.scales["x"]!.max] as Range, y: [y.min, y.max] as Range };
    });
    const x = async () => (await ranges()).x;
    const b = await settled(plot.locator(".u-over"));
    await sameEverywhere(page, plot, b, x);

    // Shift: along x only; Ctrl: along y only.
    for (const [key, moves, stays] of [["Shift", "x", "y"], ["Control", "y", "x"]] as const) {
      const before = await ranges();
      await page.keyboard.down(key);
      await drag(page, b, [0.5, 0.5], [0.4, 0.6]);
      await page.keyboard.up(key);
      await expect.poll(async () => (await ranges())[moves], key).not.toEqual(before[moves]);
      const after = await ranges();
      expect(after[stays], key).toEqual(before[stays]);
      expect(span(after[moves]) / span(before[moves]), key).toBeCloseTo(1, 6);
    }

    // The other way round, by the person's own settings.
    await c.call("prefs.set", { prefs: { plotMouse: { leftDrag: "pan", rightDrag: "box" } } });
    await expect.poll(async () => {
      // Each time anew: until the setting has come to the page, a drag still zooms.
      const before = await x();
      await drag(page, b, [0.5, 0.5], [0.45, 0.5]);
      const now = await x();
      return Math.abs(span(now) / span(before) - 1) < 1e-6 && now[0] !== before[0];
    }).toBe(true);
    const wide = span(await x());
    await drag(page, b, [0.3, 0.3], [0.6, 0.7], "right", async () => void (await expect(plot.locator(".plot-boxzoom:visible")).toHaveCount(1)));
    await expect.poll(async () => span(await x()) / wide).toBeCloseTo(0.3, 1);
    await noMenu(page);
  } finally {
    await c.call("prefs.set", { prefs: { plotMouse: {} } }).catch(() => undefined);
    bot.close();
    c.close();
  }
});

test("the big plot: left, right and middle drags", async ({ page }) => {
  test.setTimeout(120_000);
  const dir = mkdtempSync(join(tmpdir(), "zhinu-e2e-drags-"));
  try {
    // Just over the size that is summarised on the server (32 MB).
    await writeBinaryRaw(join(dir, "big.raw"), { x: { name: "time", type: "time" }, traces: [{ name: "v(/a)", type: "voltage" }], points: 2_200_000, row: (i, out) => ((out[0] = i * 1e-9), (out[1] = (i % 1000) / 1000)) });
    await open(page, "fixture/rc_filter");
    await page.evaluate((fileId) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", fileId, title: "big run" } })), `folder:${encodeURIComponent(dir)}:big.raw`);
    const big = page.locator(".plot-big");
    await expect(big).toHaveAttribute("data-ready", "1", { timeout: 60_000 });
    await maximise(page, ".plot-big");
    await expect(big).toHaveAttribute("data-x", /\d/);
    const x = async () => (await big.getAttribute("data-x"))!.split(" ").map(Number) as Range;
    const cb = await settled(big.locator("canvas"));
    // The curves' own area: the axes' numbers are left of and under it.
    const b = await areaOf(page, big, cb);
    await sameEverywhere(page, big, b, x);
    await cancelled(page, big, b, x);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** Its place once the window has its size: the same three times in a row. */
async function settled(l: Locator): Promise<Box> {
  let last = "", same = 0;
  await expect.poll(async () => {
    const now = JSON.stringify(await l.boundingBox());
    same = now === last && now !== "null" ? same + 1 : 0;
    last = now;
    return same;
  }, { intervals: [150] }).toBeGreaterThanOrEqual(2);
  return JSON.parse(last) as Box;
}

/** Where the curves are: the zoom box can't leave it, so one drawn from corner to corner is all of it (then taken away). */
async function areaOf(page: Page, panel: Locator, cb: Box): Promise<Box> {
  let b: Box | undefined;
  await drag(page, cb, [0.01, 0.01], [0.99, 0.99], "left", async () => {
    b = (await panel.locator(".plot-boxzoom:visible").boundingBox({ timeout: 5000 }))!;
    await panel.locator("canvas").first().dispatchEvent("pointercancel", { bubbles: true });
  });
  return b!;
}

test("the live strips: left, right and middle drags, and a click goes to that moment", async ({ page }) => {
  test.setTimeout(120_000);
  const c = await connectSession(RPC, ben, WebSocket as never);
  try {
    await c.call("cell.open", { id: "fixture/knob_dimmer" });
    const { programs, noBuild } = await c.call("code.list", {});
    test.skip(!!noBuild, "no Arduino AVR core here");
    if (!programs.length) await c.call("code.write", { program: "knob-dimmer", target: "uno", ref: "A1", main: "knob-dimmer.ino", files: { "knob-dimmer.ino": readFileSync(new URL("../../fixtures/firmware/knob-dimmer.ino", import.meta.url), "utf8") } });
    await c.call("code.build", { program: "knob-dimmer" });
    // A breakpoint another spec left on this server would stop the run.
    await c.call("code.breaks", { program: "knob-dimmer", file: "knob-dimmer.ino", lines: [] });
    await c.call("live.start", { program: "knob-dimmer" });
    await expect.poll(async () => (await c.call("live.state", {})).state!.reached, { timeout: 30_000 }).toBeGreaterThan(1);
    const { reached } = await c.call("live.do", { do: "pause" });
    await page.setViewportSize({ width: 1440, height: 900 });
    await open(page, "fixture/knob_dimmer");
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", title: "Plot: live run", follow: true } })));
    const live = page.locator(".live-plot");
    await expect(live.locator("canvas")).toHaveCount(3, { timeout: 30_000 });
    await maximise(page, ".live-plot");
    await live.getByRole("button", { name: "Whole run" }).click();
    const x = async () => (await live.getAttribute("data-x"))!.split(" ").map(Number) as Range;
    await expect.poll(x).toEqual([0, reached]);
    const t = async () => (await c.call("live.state", {})).state!.t;
    const at = await t();
    const strip = live.locator(".plot-strip").first();
    const b = await areaOf(page, strip, await settled(strip.locator("canvas")));
    await sameEverywhere(page, strip, b, x);
    await cancelled(page, strip, b, x);
    // None of it moved the run (the drag of a few pixels is a click, which does): a click goes there.
    expect(await t()).not.toBe(at);
    const r = await x();
    await page.mouse.click(b.x + b.width * 0.25, b.y + b.height / 2);
    await expect.poll(async () => ((await t()) - r[0]) / span(r)).toBeCloseTo(0.25, 1);
    const there = await t();
    await page.mouse.click(b.x + b.width * 0.75, b.y + b.height / 2, { button: "right" });
    await page.waitForTimeout(300);
    expect(await t()).toBe(there);
  } finally {
    await c.call("live.do", { do: "stop" }).catch(() => undefined);
    c.close();
  }
});
