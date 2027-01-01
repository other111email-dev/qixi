/**
 * The layer list's width on a 360 px phone (Ben, 2026-12-31: "make able to drag to narrow the layer select side tab";
 * D0553), with real fingers on ecc83's layout: slim at first, wider and back by a drag, closed when dragged to the edge,
 * as wide as before when opened again, and buttons and scrolling go on working.
 */
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { goTo } from "./phone-menus.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));
test.use({ viewport: { width: 360, height: 640 }, hasTouch: true, isMobile: true });

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("layer-list-width");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});
type P = { x: number; y: number };

test("the layer list: slim at first, as wide as a finger makes it, closed at the edge", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(110_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const openLayout = async () => {
    await goTo(page, "Layout");
    await expect(page.locator(".layout-editor canvas.board-2d")).toBeVisible({ timeout: 60_000 });
    await page.getByRole("button", { name: /^Tools/ }).first().tap();
    await page.getByRole("button", { name: "Layers", exact: true }).tap();
    await expect(side).toBeVisible();
  };
  const side = page.locator(".layout-side"), list = side.locator(".layout-layer-list");
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 30_000 });
  await openLayout();

  const cdp = await page.context().newCDPSession(page);
  const touch = (type: "touchStart" | "touchMove" | "touchEnd", points: P[]) => cdp.send("Input.dispatchTouchEvent", { type, touchPoints: points.map((p, i) => ({ ...p, id: i + 1, radiusX: 2, radiusY: 2, force: 0.5 })) });
  const drag = async (a: P, b: P) => {
    await touch("touchStart", [a]);
    for (let i = 1; i <= 10; i++) await touch("touchMove", [{ x: a.x + ((b.x - a.x) * i) / 10, y: a.y + ((b.y - a.y) * i) / 10 }]);
    await touch("touchEnd", []);
  };
  const box = async () => (await side.boundingBox())!;
  const shot = (name: string) => page.screenshot({ path: `${process.env["ZHINU_SHOTS"] ?? "shots"}/layer-list-${name}.png` });
  const silk = side.locator('[data-layer="F.SilkS"]'), eye = silk.locator(".layout-eye");

  // Slim at first: the full names, cut off at the edge after about six letters (no "…"), and no heads or keys.
  const name = silk.locator(".layout-layer-name"), all = "F.Silkscreen";
  /** How much of the name shows, in characters. */
  const shows = () => name.evaluate((n) => {
    const r = document.createRange(), t = n.firstChild!, right = n.getBoundingClientRect().right;
    let i = 0;
    for (; i < t.textContent!.length; i++) { r.setStart(t, i); r.setEnd(t, i + 1); if (r.getBoundingClientRect().right > right + 0.5) break; }
    return i;
  });
  const first = await box();
  expect(first.width).toBe(136);
  expect(first.x + first.width).toBeLessThanOrEqual(360);
  await expect(name).toHaveText(all);
  await expect(name).toHaveCSS("text-overflow", "clip");
  const few = await shows();
  expect(few).toBeGreaterThanOrEqual(6);
  expect(few).toBeLessThanOrEqual(7);
  await expect(side.getByRole("button", { name: "Show F.Silkscreen", exact: true })).toHaveCount(1);
  const heads = side.locator(".layout-layer-head, .layout-layer-key, .layout-tech");
  await expect(heads).toHaveCount(0);
  const button = (await eye.boundingBox())!, slimRow = (await silk.boundingBox())!.height;
  expect(button.width).toBeGreaterThanOrEqual(34);
  expect(button.height).toBeGreaterThanOrEqual(26);

  // A button still toggles its layer, and only that.
  await eye.tap();
  await expect(eye).toHaveAttribute("aria-pressed", "false");
  await eye.tap();
  await expect(eye).toHaveAttribute("aria-pressed", "true");

  // Up and down scrolls and leaves the width alone.
  const at = { x: first.x + 60, y: first.y + first.height - 60 };
  await drag(at, { x: at.x + 6, y: at.y - 200 });
  await expect.poll(() => side.evaluate((n) => n.scrollTop)).toBeGreaterThan(80);
  expect((await box()).width).toBe(136);
  await side.evaluate((n) => n.scrollTo(0, 0));
  await shot("slim");

  // Dragged wider from a button: full names and heads, and the button wasn't pressed.
  await silk.scrollIntoViewIfNeeded();
  const b = (await eye.boundingBox())!, on = { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  await drag(on, { x: on.x - 134, y: on.y + 10 });
  await expect(side.locator(".layout-layer-head")).toBeVisible();
  expect(await shows()).toBe(all.length);
  await expect(eye).toHaveAttribute("aria-pressed", "true");
  expect((await box()).width).toBe(270);
  expect(slimRow).toBeGreaterThanOrEqual((await silk.boundingBox())!.height);
  await shot("wide");

  // As wide as it goes, some of the board stays; a narrower window takes from it too.
  let s = await box();
  await drag({ x: s.x - 6, y: s.y + 200 }, { x: 5, y: s.y + 200 }); // the edge, a little beside it
  expect((await box()).width).toBe(304);
  await page.setViewportSize({ width: 280, height: 640 });
  await expect.poll(async () => (await box()).x).toBeGreaterThanOrEqual(55);
  await expect(heads).toHaveCount(0);
  await page.setViewportSize({ width: 360, height: 640 });
  await expect(side.locator(".layout-layer-head")).toBeVisible();

  // Back to slim by its edge, never narrower than a whole row once let go.
  s = await box();
  await drag({ x: s.x - 6, y: s.y + 200 }, { x: s.x + 184, y: s.y + 200 });
  await expect(heads).toHaveCount(0);
  expect((await box()).width).toBe(136);

  // A little wider uncovers a little more; then to the edge: closed. Opened again, also after a reload, it is as wide as before.
  s = await box();
  await drag({ x: s.x + 50, y: s.y + 200 }, { x: s.x + 20, y: s.y + 200 });
  expect((await box()).width).toBe(166);
  await expect(name).toHaveText(all);
  expect(await shows()).toBeGreaterThan(few);
  s = await box();
  // Quick, as a finger swipes, and a few times: the browser took such a swipe for a scroll, and the next tap, on Tools, pressed nothing.
  for (const steps of [10, 4, 20, 10]) {
    const a = { x: s.x + 20, y: s.y + 200 };
    await Promise.all([touch("touchStart", [a]), ...Array.from({ length: steps }, (_, i) => touch("touchMove", [{ x: a.x + ((355 - a.x) * (i + 1)) / steps, y: a.y + (5 * (i + 1)) / steps }])), touch("touchEnd", [])]);
    await expect(side).toHaveCount(0);
    await page.getByRole("button", { name: /^Tools/ }).first().tap();
    await page.getByRole("button", { name: "Layers", exact: true }).tap({ timeout: 10_000 });
    await expect(side).toBeVisible();
  }
  expect((await box()).width).toBe(166);
  await page.reload();
  await openLayout();
  expect((await box()).width).toBe(166);
  await expect(list).toBeVisible();
});
