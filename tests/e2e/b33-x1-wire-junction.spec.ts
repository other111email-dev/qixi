/**
 * Wires drawn in the schematic with W get KiCad's junction dots (batch 33 x1, c3): a wire drawn across the free
 * end of an earlier wire makes a T, and wire.add puts the dot there itself (KiCad 9.0.8 finishSegments), so the
 * T connects. Before, only the new wire's own ends were checked and the UI left a dot-less T.
 * Works in a new empty cell of the (throwaway) knowledge base; afterEach deletes its folder and opens the cell that
 * was open before.
 */
import { basename, dirname } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

let c: SessionClient | undefined;
let openBefore: string | undefined;
let made: string | undefined;
test.afterEach(async () => {
  if (openBefore) await c?.call("cell.open", { id: openBefore }).catch(() => undefined);
  if (c && made) await c.call("files.delete", { paths: [made], root: "kb", why: "b33-x1 spec cleanup", confirm: true }).catch(() => undefined);
  c?.close();
  c = undefined;
  openBefore = undefined;
  made = undefined;
});

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

/** Until the view stops moving (it may still pan after a wire lands), so a point in mm maps to the right pixel. */
async function steady(page: Page) {
  const canvas = page.locator("canvas.viewer").first();
  let last = "";
  await expect.poll(async () => {
    const now = (await canvas.getAttribute("data-view")) ?? "";
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [250] }).toBe(true);
}

/** Move there (the tools follow the pointer), let the view draw, then click. */
async function hoverClick(page: Page, mm: { x: number; y: number }, opts: { double?: boolean } = {}) {
  await steady(page);
  const p = await toPage(page, mm);
  await page.mouse.move(p.x, p.y, { steps: 4 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  if (opts.double) await page.mouse.dblclick(p.x, p.y);
  else await page.mouse.click(p.x, p.y);
}

test("W across the free end of an earlier wire: the T gets its dot and connects", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  const { designId } = await c.call("cell.create", { name: `x1 tee ${Date.now().toString(36)}` });
  await c.call("cell.open", { id: designId });
  let dir = (await c.call("files.list", {})).design!.dir;
  if (basename(dirname(dir)) === "views") dir = dirname(dirname(dir));
  made = dir;

  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app[data-design="${designId}"]`)).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  await canvas.click({ position: { x: 5, y: 5 } });
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const g = (v: number) => Math.round(Math.round(v / 1.27) * 1.27 * 1e4) / 1e4;
  const X0 = g((box.width / 2 - view.ox) / view.scale), Y0 = g((box.height / 2 - view.oy) / view.scale);
  const P = (dx: number, dy: number) => ({ x: g(X0 + dx), y: g(Y0 + dy) });
  const sheet = async () => Object.values((await c!.call("state.get", {}))!.project.sheets)[0]!;

  // A stub: from above down to P(0, 0), where it ends free.
  await page.keyboard.press("w");
  await hoverClick(page, P(0, -6.35));
  await hoverClick(page, P(0, 0));
  await hoverClick(page, P(0, 0), { double: true });
  await expect.poll(async () => (await sheet()).wires.length).toBe(1);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  expect((await sheet()).junctions).toEqual([]);

  // Then a wire straight across, through the stub's end.
  await page.keyboard.press("w");
  await hoverClick(page, P(-6.35, 0));
  await hoverClick(page, P(6.35, 0));
  await hoverClick(page, P(6.35, 0), { double: true });
  await expect.poll(async () => (await sheet()).wires.length).toBe(2);
  await page.keyboard.press("Escape");
  await page.keyboard.press("Escape");
  await expect.poll(async () => (await sheet()).junctions).toEqual([P(0, 0)]);
});
