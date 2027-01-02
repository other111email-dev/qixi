/**
 * Highlight net (D0586). Ben, 2027-01-01: "took me a while to find where uart_to_mcu and uart_to_pc connected to since it
 * was on right side of stm32 symbol / net highlight would make instant". The button, then a click on a wire, a label's
 * text and a power symbol: the whole net lit and its pieces joined; another net; a click on nothing; Esc. With a mouse and
 * with fingers; nothing in the cell changes. Screenshots go to $ZHINU_SHOTS when set.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { expectCell } from "./cell-id.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
let me: SessionClient;
let cell = "";

/** A ground drawn for this test: its pin at the top, three bars under it. */
const bar = (x: number, y: number) => ({ kind: "polyline", pts: [{ x: -x, y }, { x, y }], unit: 0, bodyStyle: 1, width: 0 });
const ground = {
  libId: "test:GND", fields: { Reference: "#PWR", Value: "GND" }, power: "global", unitCount: 1,
  pins: [{ number: "1", name: "GND", type: "power_in", at: { x: 0, y: 0 }, angle: 270, length: 0, hidden: false, unit: 1, bodyStyle: 1 }],
  graphics: [bar(1.27, -1.27), bar(0.76, -1.78), bar(0.25, -2.29), { kind: "polyline", pts: [{ x: 0, y: 0 }, { x: 0, y: -1.27 }], unit: 0, bodyStyle: 1, width: 0 }],
};

const canvas = (page: Page) => page.locator(".schematic canvas.viewer").first();
const button = (page: Page) => page.getByTestId("highlight-net").first();
const drawn = async (page: Page) => JSON.parse((await canvas(page).getAttribute("data-net-lines")) || "null") as { net: string; pieces: number; links: { from: { x: number; y: number }; to: { x: number; y: number } }[] } | null;
const shot = (page: Page, name: string) => (process.env["ZHINU_SHOTS"] ? page.screenshot({ path: `${process.env["ZHINU_SHOTS"]}/net-highlight-${name}.png` }) : undefined);
async function toPage(page: Page, x: number, y: number) {
  const b = (await canvas(page).boundingBox())!, v = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: b.x + x * v.scale + v.ox, y: b.y + y * v.scale + v.oy };
}
/** How many dots of the drawing near a sheet point are in the highlight's colour. */
const bluish = async (page: Page, x: number, y: number) => {
  const at = await toPage(page, x, y), b = (await canvas(page).boundingBox())!;
  return canvas(page).evaluate((el, p) => {
    const c = el as HTMLCanvasElement, k = c.width / c.clientWidth, d = c.getContext("2d")!.getImageData((p.x - 8) * k, (p.y - 8) * k, 16 * k, 16 * k).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 4) if (d[i + 2]! > 150 && d[i + 2]! - d[i]! > 80) n++;
    return n;
  }, { x: at.x - b.x, y: at.y - b.y });
};

test.beforeEach(async ({ page }) => {
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  cell = (await me.call("cell.create", { name: `net-light-${Date.now().toString(36)}` })).designId;
  await me.call("cell.open", { id: cell });
  const sheet = (await me.call("state.get", {}))!.project.rootFile;
  const wire = (a: [number, number], b: [number, number]) => ({ type: "wire.add", args: { sheet, a: { x: a[0], y: a[1] }, b: { x: b[0], y: b[1] } } });
  const label = (text: string, x: number, y: number, kind = "local") => ({ type: "label.add", args: { sheet, kind, text, at: { x, y } } });
  await me.call("dispatch", { commands: [
    wire([25.4, 50.8], [50.8, 50.8]), label("uart_to_mcu", 25.4, 50.8),
    wire([152.4, 101.6], [177.8, 101.6]), label("uart_to_mcu", 152.4, 101.6),
    wire([25.4, 101.6], [50.8, 101.6]), label("uart_to_pc", 25.4, 101.6),
    wire([152.4, 50.8], [177.8, 50.8]), label("uart_to_pc", 152.4, 50.8),
  ] as never });
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live").first()).toBeAttached({ timeout: 60_000 }); // hidden on a phone
  await expectCell(page, cell, 60_000);
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/, { timeout: 20_000 });
});
test.afterEach(() => me?.close());

test("a click lights the net and joins its pieces; another net; empty space; Esc; the key; nothing changes", async ({ page }) => {
  test.setTimeout(120_000);
  const sheet = (await me.call("state.get", {}))!.project.rootFile;
  for (const at of [{ x: 76.2, y: 127 }, { x: 127, y: 127 }]) await me.call("dispatch", { commands: { type: "symbol.place", args: { sheet, libSymbol: ground, at } } as never });
  const before = JSON.stringify((await me.call("state.get", {}))!.project.sheets);
  await canvas(page).click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("f");
  await page.waitForTimeout(300);
  expect(await bluish(page, 165, 101.6)).toBe(0);

  const click = async (x: number, y: number) => {
    const p = await toPage(page, x, y);
    await page.mouse.click(p.x, p.y);
  };
  await button(page).click();
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByTestId("net-line")).toContainText("Click a wire");

  // A wire: the far piece is lit too, and one line goes from piece to piece.
  await click(40, 50.8);
  await expect.poll(async () => (await drawn(page))?.net).toMatch(/uart_to_mcu$/);
  let d = (await drawn(page))!;
  expect(d.pieces).toBe(2);
  expect(d.links).toEqual([{ from: { x: 50.8, y: 50.8 }, to: { x: 152.4, y: 101.6 } }]);
  await expect(page.getByTestId("net-line")).toContainText("2 pieces here");
  expect(await bluish(page, 165, 101.6)).toBeGreaterThan(10);
  expect(await bluish(page, 165, 50.8)).toBe(0);
  await shot(page, "wire");
  if (process.env["ZHINU_SHOTS"]) await button(page).locator("xpath=..").screenshot({ path: `${process.env["ZHINU_SHOTS"]}/net-highlight-toolbar.png` });

  // The end of another label's text.
  await click(33, 100.9);
  await expect.poll(async () => (await drawn(page))?.net).toMatch(/uart_to_pc$/);
  expect(await bluish(page, 165, 50.8)).toBeGreaterThan(10);
  expect(await bluish(page, 165, 101.6)).toBe(0);

  // A power symbol: the other one is joined.
  await click(76.2, 128.5);
  await expect.poll(async () => (await drawn(page))?.net).toBe("GND");
  d = (await drawn(page))!;
  expect(d.links).toEqual([{ from: { x: 76.2, y: 127 }, to: { x: 127, y: 127 } }]);

  // A drag on a wire picks nothing up.
  const from = await toPage(page, 40, 50.8);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + 40, from.y + 20, { steps: 4 });
  await page.mouse.up();

  // Nothing there: dark, and still on. Then Esc ends it.
  await click(100, 80);
  await expect.poll(() => drawn(page)).toBeNull();
  await expect(button(page)).toHaveAttribute("aria-pressed", "true");
  await click(40, 50.8);
  await expect.poll(async () => (await drawn(page))?.links.length).toBe(1);
  await page.keyboard.press("Escape");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  await expect(page.getByTestId("net-line")).toHaveCount(0);
  await expect.poll(() => drawn(page)).toBeNull();
  expect(await bluish(page, 165, 101.6)).toBe(0);

  // A wire selected already: the button lights its net at once; again, and it is off.
  await click(40, 50.8);
  await button(page).click();
  await expect.poll(async () => (await drawn(page))?.net).toMatch(/uart_to_mcu$/);
  await button(page).click();
  await expect.poll(() => drawn(page)).toBeNull();

  // KiCad's key: the net under the pointer.
  const pc = await toPage(page, 165, 50.8);
  await page.mouse.move(pc.x, pc.y);
  await page.keyboard.press("`");
  await expect.poll(async () => (await drawn(page))?.net).toMatch(/uart_to_pc$/);
  // Another tool takes over.
  await page.keyboard.press("w");
  await expect(button(page)).toHaveAttribute("aria-pressed", "false");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");

  expect(JSON.stringify((await me.call("state.get", {}))!.project.sheets)).toBe(before);
});

test.describe("with fingers", () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true });
  test("the button in Tools, a tap lights and joins, × ends it", async ({ page }) => {
    await page.getByRole("button", { name: /^Tools: / }).tap();
    await button(page).tap();
    await expect(page.getByTestId("net-line")).toContainText("Click a wire");
    const p = await toPage(page, 165, 101.6);
    await page.touchscreen.tap(p.x, p.y + 7); // a finger's width off
    await expect.poll(async () => (await drawn(page))?.links.length).toBe(1);
    expect((await drawn(page))!.net).toMatch(/uart_to_mcu$/);
    await shot(page, "phone");
    await page.getByRole("button", { name: "Stop highlighting" }).tap();
    await expect(page.getByTestId("net-line")).toHaveCount(0);
    await expect.poll(() => drawn(page)).toBeNull();
  });
});
