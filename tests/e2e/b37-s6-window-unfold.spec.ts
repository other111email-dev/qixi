/**
 * Batch 37 s6 (Q0034 amended): a window the app folded into a tab unfolds back to where it was when room comes back; a
 * folded tab the person moved stays where they put it; minimum heights fold and unfold windows stacked top to bottom.
 * Zhinü. Nothing is stored beyond the viewport, which each test puts back.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5840 npx playwright test --workers=1 b37-s6-window-unfold.spec.ts
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { addKicadOriginal, resetExplorerRoots } from "./explorer-roots.ts";
import { addonsOn, offReason } from "./features.ts";
import { expectFit, foldedTab } from "./window-fit.ts";

test.skip(!addonsOn("faults"), offReason("faults"));

const SHOTS = "shots/batch-37/s6-shots";

async function open(page: Page, width: number, height = 820) {
  await page.setViewportSize({ width, height });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
}
const panel = (page: Page, detail: string) => page.evaluate((d) => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: d })), detail);

/** Files, Schematic, Chat, Faults, Settings: five windows (the Files window's Workspace / Files are one dock tab, D0462). */
async function five(page: Page) {
  for (const d of ["faults", "settings"]) await panel(page, d);
  await expect(page.locator(".dv-tab")).toHaveCount(5);
}

/** Each window's tab titles, left to right (top to bottom within a column). */
const windows = (page: Page) =>
  page.locator(".dv-groupview").evaluateAll((els) =>
    els
      .map((e) => ({ r: e.getBoundingClientRect(), tabs: [...e.querySelectorAll(".dv-tab")].map((t) => (t.textContent ?? "").trim()).join("+") }))
      .sort((a, b) => a.r.left - b.r.left || a.r.top - b.r.top)
      .map((x) => x.tabs),
  );

/** The window holding `title`'s tab. */
const windowOf = (page: Page, title: RegExp) => page.locator(".dv-groupview").filter({ has: page.locator(".dv-tab", { hasText: title }) });

test.afterEach(async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 800 });
  await resetExplorerRoots();
});

test("at 1280 px five windows: one folds; close one, the folded one comes back where it was", async ({ page }) => {
  // Where each window sits when there's room for all five.
  await open(page, 1920);
  await five(page);
  await page.waitForTimeout(300);
  const wide = await windows(page);
  expect(wide).toHaveLength(5);
  // Narrower: one folds into its neighbour, marked as the app's fold.
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expectFit(page);
  const tab = await foldedTab(page);
  const title = ((await tab.textContent()) ?? "").trim();
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(1);
  await page.screenshot({ path: `${SHOTS}/zhinu-1280-folded.png` });
  // Close Settings (unless Settings is the folded one: then Faults). Room comes back; it unfolds to its old place.
  const closing = /Settings/.test(title) ? /Faults/ : /Settings/;
  await windowOf(page, closing).getByRole("button", { name: "Close", exact: true }).click();
  await expect(page.locator(".dv-tab")).toHaveCount(4);
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
  for (const g of await page.locator(".dv-groupview").all()) await expect(g.locator(".dv-tab")).toHaveCount(1);
  const gone = wide.find((t) => closing.test(t))!;
  expect(await windows(page)).toEqual(wide.filter((t) => t !== gone));
  await expectFit(page);
  await page.screenshot({ path: `${SHOTS}/zhinu-1280-closed-one-unfolded.png` });
});

test("widening the app window unfolds it too", async ({ page }) => {
  await open(page, 1280);
  await five(page);
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await page.setViewportSize({ width: 1920, height: 820 });
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
  await expectFit(page);
});

test("slow frames: the fold still follows the app window's new size (batch 38 fixE2E)", async ({ page }) => {
  // A busy machine (the two-worker run) draws late: dockview takes the new size a frame or two after the resize event,
  // which here is held back 150 ms, after the fit's own 40 ms timer. The fit must follow the dock's size, not only
  // the resize event (with only that, the first test above missed its fold in batch 38's full run).
  await open(page, 1920);
  await five(page);
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  await page.evaluate(() => {
    const raf = window.requestAnimationFrame.bind(window);
    window.requestAnimationFrame = (cb) => {
      setTimeout(() => raf(cb), 150);
      return 0;
    };
  });
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(page.locator(".dv-groupview")).toHaveCount(4);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(1);
  await page.setViewportSize({ width: 1920, height: 820 });
  await expect(page.locator(".dv-groupview")).toHaveCount(5);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
});

test("a tab a person made stays a tab when room comes back; only the app's fold unfolds", async ({ page }) => {
  // Zhinü only lets a person make tabs of schematic sheets (D0079, D0080): a second sheet opened as a tab.
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  await page.setViewportSize({ width: 1280, height: 820 });
  await page.goto("/?design=demo/complex_hierarchy");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="demo/complex_hierarchy"], [data-design="complex_hierarchy"])')).toBeVisible({ timeout: 15_000 });
  await addKicadOriginal(page);
  const sheet = page.locator(".tree-file", { hasText: "ampli_ht.kicad_sch" });
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as schematic: ampli_ht_horizontal" }).click();
  const schematic = page.locator(".dv-groupview", { has: page.locator(".schematic") });
  await expect(schematic).toHaveCount(1);
  await expect(schematic.locator(".dv-tab")).toHaveCount(2);
  const tabs = await windows(page);
  // Faults and Settings: one window too many at 1280 px, the app folds one.
  for (const d of ["faults", "settings"]) await panel(page, d);
  await expect(page.locator(".dv-tab")).toHaveCount(6);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(1);
  await expectFit(page);
  // Close Settings and Faults: the app's fold (if either wasn't it) comes back; the person's sheet tabs stay tabs.
  for (const t of [/Settings/, /Faults/]) {
    const w = windowOf(page, t);
    if ((await w.count()) && (await w.locator(".dv-tab").count()) === 1) await w.getByRole("button", { name: "Close", exact: true }).click();
  }
  await page.setViewportSize({ width: 1920, height: 820 });
  await page.waitForTimeout(400);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
  await expect(schematic.first().locator(".dv-tab")).toHaveCount(2);
  for (const t of tabs) expect(await windows(page)).toContain(t);
  await page.screenshot({ path: `${SHOTS}/zhinu-person-tabs-stay.png` });
});

test("minimum heights: a window stacked below folds when the app window is low, and comes back below when it's tall", async ({ page }) => {
  await open(page, 1280, 820);
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-board-open", { detail: "board" })));
  // The layout opens below the schematic: two windows stacked.
  const groups = page.locator(".dv-groupview");
  await expect(page.locator(".dv-tab")).toHaveCount(4);
  await expect(groups).toHaveCount(4);
  const minH = await page.locator("[data-min-height]").first().getAttribute("data-min-height");
  expect(Number(minH)).toBeGreaterThan(0);
  await page.setViewportSize({ width: 1280, height: 360 });
  await expect(groups).toHaveCount(3);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(1);
  await page.screenshot({ path: `${SHOTS}/zhinu-low-folded.png` });
  await page.setViewportSize({ width: 1280, height: 820 });
  await expect(groups).toHaveCount(4);
  await expect(page.locator(".dv-groupview[data-folded]")).toHaveCount(0);
  // Every window at least its minimum height again.
  const under = await page.locator("[data-min-height]").evaluateAll((els) =>
    els.filter((e) => (e as HTMLElement).offsetParent !== null && e.getBoundingClientRect().height + 1 < Number((e as HTMLElement).dataset["minHeight"])).length,
  );
  expect(under).toBe(0);
  await page.screenshot({ path: `${SHOTS}/zhinu-tall-unfolded.png` });
});

test("a window asked for before the page has heard which add-ons are on opens once it has, and isn't said to be off", async ({ page }) => {
  // The answer to features.list held back, as by a busy server (batch 46 item 1: on GitHub's machine Faults never came).
  const ids = new Set<number>(), answers: (() => void)[] = [];
  let hold = true;
  const read = (m: string | Buffer) => { try { return JSON.parse(String(m)) as { id?: number; method?: string }; } catch { return {}; } };
  await page.routeWebSocket(/\/rpc$/, (ws) => {
    const server = ws.connectToServer();
    ws.onMessage((m) => {
      const r = read(m);
      if (r.method === "features.list" && r.id !== undefined) ids.add(r.id);
      server.send(m);
    });
    server.onMessage((m) => {
      const { id } = read(m);
      if (hold && id !== undefined && ids.has(id)) answers.push(() => ws.send(m));
      else ws.send(m);
    });
  });
  await open(page, 1920);
  await panel(page, "faults");
  await expect.poll(() => answers.length).toBeGreaterThan(0);
  await expect(page.getByText("is an add-on that is off")).toHaveCount(0);
  await expect(page.locator(".dv-tab", { hasText: "Faults" })).toHaveCount(0);
  hold = false;
  for (const send of answers.splice(0)) send();
  await expect(page.locator(".dv-tab", { hasText: "Faults" })).toHaveCount(1);
  await expect(page.getByText("is an add-on that is off")).toHaveCount(0);
});
