/**
 * The layout on a phone (Ben, 2026-12-31: "2d layout zoom doesn't work"; "Layer side tab button to close is hidden in
 * Tools. Maybe a gesture like swipe to right can also close it?"), with real fingers on ecc83's layout:
 * two fingers zoom and never pick, box or move anything; one finger pans; a tap picks a part and a drag on it then moves it;
 * the layer list is away at first and goes with its × or a swipe to the right.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { goTo } from "./phone-menus.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));
test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("layout-phone");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});
type P = { x: number; y: number };
const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d");
const view = async (page: Page) => JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
async function screenOf(page: Page, mm: P) {
  const v = await view(page), box = (await canvas(page).boundingBox())!;
  return { x: box.x + (v.flip ? -mm.x : mm.x) * v.scale + v.ox, y: box.y + mm.y * v.scale + v.oy };
}

test("the layout under fingers: pinch, pan, tap, drag; the layer list closes by × or a swipe", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(110_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await goTo(page, "Layout");
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  const side = page.locator(".layout-side");
  await expect(side).toHaveCount(0);
  // A phone's layout opens in View (D0554); here a finger edits.
  const edit = async () => {
    await page.getByRole("button", { name: /^Tools/ }).first().tap();
    await page.getByRole("button", { name: "Edit", exact: true }).tap();
  };
  await edit();
  await page.getByRole("button", { name: /^Tools/ }).first().tap();

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: P[], timestamp?: number) => cdp.send("Input.dispatchTouchEvent", { type, ...(timestamp ? { timestamp } : {}), touchPoints: points.map((p, i) => ({ ...p, id: i + 1, radiusX: 2, radiusY: 2, force: 0.5 })) });
  const drag = async (a: P, b: P) => {
    await touch("touchStart", [a]);
    for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: a.x + ((b.x - a.x) * i) / 8, y: a.y + ((b.y - a.y) * i) / 8 }]);
    await touch("touchEnd", []);
  };
  const rev = async () => JSON.stringify((await me!.call("layout.get", {})).layout!.cells.find((c) => c.name.length)!.instances.map((i) => i.at)) + JSON.stringify((await me!.call("layout.get", {})).layout!.cells.map((c) => c.shapes.length + JSON.stringify(c.instances.map((i) => i.at))));

  // A pinch, begun with one finger that already moved: it zooms, nothing is picked or moved.
  const box = (await canvas(page).boundingBox())!, mid = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const was = await rev(), v0 = await view(page);
  await touch("touchStart", [{ x: mid.x - 30, y: mid.y }]);
  await touch("touchStart", [{ x: mid.x - 30, y: mid.y }, { x: mid.x + 30, y: mid.y }]);
  for (let i = 1; i <= 8; i++) await touch("touchMove", [{ x: mid.x - 30 - i * 8, y: mid.y }, { x: mid.x + 30 + i * 8, y: mid.y }]);
  await touch("touchEnd", []);
  await expect.poll(async () => (await view(page)).scale / v0.scale).toBeGreaterThan(2);
  expect(await rev()).toBe(was);
  await expect(page.locator(".layout-card")).toHaveCount(0);

  // One finger pans, also over parts.
  const v1 = await view(page);
  await drag(mid, { x: mid.x + 80, y: mid.y + 40 });
  await expect.poll(async () => Math.round((await view(page)).ox - v1.ox)).toBeGreaterThan(60);
  expect((await view(page)).scale).toBeCloseTo(v1.scale, 5);
  expect(await rev()).toBe(was);

  // A tap picks; a drag on what is picked moves it.
  const top = async () => { const l = (await me!.call("layout.get", {})).layout!; return l.cells.find((c) => c.name === l.top)!; };
  let part: { name: string; at: P } | undefined, at: P | undefined;
  for (const i of (await top()).instances) {
    const q = await screenOf(page, { x: i.at.x / 1e6, y: i.at.y / 1e6 });
    if (q.x > box.x + 60 && q.x < box.x + box.width - 60 && q.y > box.y + 120 && q.y < box.y + box.height - 160 && !i.locked) { (part = i), (at = q); break; }
  }
  expect(part, "a part in view").toBeTruthy();
  await touch("touchStart", [at!]);
  await touch("touchEnd", []);
  await expect(page.locator(".layout-card")).toBeVisible();
  const name = await page.locator(".layout-card").innerText();
  const picked = (await top()).instances.find((i) => name.includes(i.name));
  await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layout-phone-picked.png` });
  expect(picked, name).toBeTruthy();
  await drag(at!, { x: at!.x - 40, y: at!.y + 30 });
  await expect.poll(async () => (await top()).instances.find((i) => i.name === picked!.name)!.at.x).toBeLessThan(picked!.at.x);

  // The layer list: opened from Tools, closed by its ×, and by a swipe to the right.
  const open = async () => {
    await page.getByRole("button", { name: /^Tools/ }).first().tap();
    await page.getByRole("button", { name: "Layers", exact: true }).tap();
    await expect(side).toBeVisible();
  };
  await open();
  await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layout-phone-layers.png` });
  await side.getByRole("button", { name: "Close the layer list" }).tap();
  await expect(side).toHaveCount(0);
  await open();
  const s = (await side.boundingBox())!;
  await drag({ x: s.x + 40, y: s.y + 200 }, { x: s.x + 180, y: s.y + 210 });
  await expect(side).toHaveCount(0);

  // Route (the computer's Path) takes taps, one quickly after the other: each place that was tapped is where a piece ends.
  await page.reload();
  await goTo(page, "Layout");
  await expect(canvas(page)).toBeVisible({ timeout: 60_000 });
  await expect(page.getByRole("button", { name: "all nets routed" })).toBeVisible({ timeout: 30_000 });
  let seen = "";
  await expect.poll(async () => { const now = JSON.stringify(await view(page)), same = now === seen; seen = now; return same; }, { intervals: [500] }).toBe(true); // fitted
  const cu = (await top()).shapes.length, v = await view(page), c = (await canvas(page).boundingBox())!;
  await edit();
  await page.getByRole("button", { name: "Route", exact: true }).tap();
  // Within the valve's ring of pads, where the top has no copper.
  const mm = [{ x: 180, y: 385 }, { x: 180, y: 355 }, { x: 212, y: 355 }].map((q) => ({ x: (q.x - c.x - v.ox) / v.scale, y: (q.y - c.y - v.oy) / v.scale }));
  for (const q of mm) {
    const at = await screenOf(page, q);
    await touch("touchStart", [at]);
    await touch("touchEnd", []);
  }
  await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layout-phone-tapped.png` });
  const placed = async () => (await top()).shapes.slice(cu).flatMap((q) => (q.geom.type === "path" ? [{ x: q.geom.points.at(-1)!.x / 1e6, y: q.geom.points.at(-1)!.y / 1e6 }] : []));
  await expect.poll(async () => (await placed()).length, { timeout: 15_000 }).toBe(2);
  const ends = await placed();
  for (const i of [0, 1]) expect(Math.hypot(ends[i]!.x - mm[i + 1]!.x, ends[i]!.y - mm[i + 1]!.y)).toBeLessThan(1);
  await page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layout-phone-path.png` });
  // A tap, a via and another tap without waiting: the first on this layer, the via at its end, the second goes on from it on the next.
  const start = { shapes: (await top()).shapes.length, vias: (await top()).vias?.length ?? 0 };
  const back = [{ x: 212, y: 385 }, { x: 196, y: 385 }].map((q) => ({ x: (q.x - c.x - v.ox) / v.scale, y: (q.y - c.y - v.oy) / v.scale }));
  const tap = async (q: P) => { await touch("touchStart", [await screenOf(page, q)]); await touch("touchEnd", []); };
  await tap(back[0]!);
  await page.keyboard.press("v");
  await tap(back[1]!);
  await expect.poll(async () => { const t = await top(); return [t.shapes.length - start.shapes, (t.vias?.length ?? 0) - start.vias]; }, { timeout: 15_000 }).toEqual([2, 1]);
  const [one, two] = (await top()).shapes.slice(-2), hole = (await top()).vias!.at(-1)!.at;
  expect(one!.layer).not.toBe(two!.layer);
  if (one!.geom.type !== "path" || two!.geom.type !== "path") throw new Error("not tracks");
  expect([one!.geom.points.at(-1), two!.geom.points[0]]).toEqual([hole, hole]);
  // Two vias right after a tap: one hole, which goes through every layer, and the route is on the layer it came from.
  await tap({ x: (196 - c.x - v.ox) / v.scale, y: (401 - c.y - v.oy) / v.scale });
  await page.keyboard.press("v");
  await page.keyboard.press("v");
  await expect.poll(async () => { const t = await top(); return [t.shapes.length - start.shapes, (t.vias?.length ?? 0) - start.vias]; }, { timeout: 15_000 }).toEqual([3, 2]);
  // Esc while the via is on its way: the route stays stopped.
  await page.keyboard.press("v");
  await page.keyboard.press("Escape");
  await page.waitForTimeout(1500);
  const then = (await top()).shapes.length;
  await tap(back[0]!);
  await page.waitForTimeout(1500);
  expect((await top()).shapes.length).toBe(then);
  // Twice on one spot ends it: the next tap begins another, so nothing is drawn to it.
  const free = [{ x: 190, y: 365 }, { x: 203, y: 365 }, { x: 203, y: 377 }].map((q) => ({ x: (q.x - c.x - v.ox) / v.scale, y: (q.y - c.y - v.oy) / v.scale }));
  await page.keyboard.press("Escape");
  await tap(free[0]!);
  const spot = await screenOf(page, free[1]!);
  // With the times a finger has: a slow machine takes them later, and too far apart to be a double tap.
  const twice = (at: P) => { const t = Date.now() / 1000; return Promise.all((["touchStart", "touchEnd", "touchStart", "touchEnd"] as const).map((type, i) => touch(type, type === "touchStart" ? [at] : [], t + i * 0.05))); };
  await twice(spot);
  await expect.poll(async () => (await top()).shapes.length, { timeout: 15_000 }).toBe(then + 1);
  await page.waitForTimeout(1500);
  const ended = (await top()).shapes.length;
  await tap(free[2]!);
  await page.waitForTimeout(1500);
  expect((await top()).shapes.length).toBe(ended);
  // The same where there is no way to: it comes as far as it can, and ends.
  await page.keyboard.press("Escape");
  await tap(free[0]!);
  const pad = await screenOf(page, { x: (170 - c.x - v.ox) / v.scale, y: (338 - c.y - v.oy) / v.scale });
  await twice(pad);
  await expect.poll(async () => (await top()).shapes.length, { timeout: 15_000 }).toBe(ended + 1);
  await page.waitForTimeout(1000);
  await tap(free[1]!);
  await page.waitForTimeout(1500);
  expect((await top()).shapes.length).toBe(ended + 1);
});
