/**
 * Wires follow live while dragging (e15, D0487): on a frame during the drag (button still down) the wires on
 * the dragged part's pins already end where its pins are, as drawn by core's dragPreview; after the drop the
 * server's wires are those same wires (one rule for both). The drop shows its result before the server answers.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, pinPoints, type Project, type SessionClient, type SheetDoc, unshareLibSymbols } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
/** The design's root page, with its library symbols (state.get sends them apart, D0197); other specs may add pages. */
async function sheet(c: SessionClient): Promise<SheetDoc> {
  const st = (await c.call("state.get", {}))!;
  const p = (st.libSymbols ? unshareLibSymbols(st.project, st.libSymbols) : st.project) as Project;
  return p.sheets[p.rootFile] as SheetDoc;
}
const seg = (w: [{ x: number; y: number }, { x: number; y: number }]) => `${w[0].x},${w[0].y}-${w[1].x},${w[1].y}`;

test("dragging a part: its wires follow on every frame, and the drop keeps exactly those wires", async ({ page }) => {
  const design = "fixture/rc_filter";
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  const c = await connectSession(RPC, ben, WebSocket as never);
  await expect.poll(async () => (await c.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  const b = (await canvas.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press("Home");
  const doc = await sheet(c);
  const key = (p: { x: number; y: number }) => `${p.x},${p.y}`;
  const attachedTo = (s: SheetDoc["symbols"][number]) => {
    const pins = pinPoints({ ...doc, symbols: [s], sheets: [] });
    return { pins, wires: doc.wires.filter((w) => pins.some((p) => key(p) === key(w.a) || key(p) === key(w.b))) };
  };
  // R1 if it's there (other specs edit this design in the same server): else the first part with wires on its pins.
  const r1 = doc.symbols.find((s) => s.annotations[0]?.reference === "R1" && attachedTo(s).wires.length) ?? doc.symbols.find((s) => attachedTo(s).wires.length)!;
  expect(r1, "a part with wires on its pins").toBeDefined();
  const { pins: pins0, wires: attached } = attachedTo(r1);
  expect(attached.length).toBeGreaterThan(0);

  const delta = { x: 5.08, y: -7.62 };
  const from = await toPage(page, r1.at);
  const to = await toPage(page, { x: r1.at.x + delta.x, y: r1.at.y + delta.y });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  // Halfway, button held: a frame's wires already reach the pins' new places.
  const half = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  await page.mouse.move(half.x, half.y, { steps: 4 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  const mid = JSON.parse((await canvas.getAttribute("data-drag-wires")) ?? "[]") as [{ x: number; y: number }, { x: number; y: number }][];
  expect(mid.length).toBeGreaterThanOrEqual(attached.length);
  const ends = new Set(mid.flat().map(key));
  // Not where the pins were: the part moved, the wires with it (no pin end is left behind at its old place).
  for (const p of pins0) expect(ends.has(key(p)), `a wire still ends at ${key(p)}`).toBe(false);
  // At the end of the drag: frame, then drop.
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(null))));
  const last = JSON.parse((await canvas.getAttribute("data-drag-wires")) ?? "[]") as [{ x: number; y: number }, { x: number; y: number }][];
  const pins1 = pins0.map((p) => key({ x: Math.round((p.x + delta.x) * 1e4) / 1e4, y: Math.round((p.y + delta.y) * 1e4) / 1e4 }));
  const lastEnds = new Set(last.flat().map(key));
  for (const p of pins1) expect(lastEnds.has(p), `no wire reaches the moved pin at ${p}`).toBe(true);
  await page.mouse.up();
  // The server's result has exactly the wires the last frame drew (core's dragPreview = objects.drag).
  await expect.poll(async () => (await sheet(c)).symbols.find((s) => s.uuid === r1.uuid)!.at, { timeout: 10_000 }).toEqual({ x: Math.round((r1.at.x + delta.x) * 1e4) / 1e4, y: Math.round((r1.at.y + delta.y) * 1e4) / 1e4 });
  const after = new Set((await sheet(c)).wires.map((w) => seg([w.a, w.b])));
  for (const w of last) expect(after.has(seg(w)), `the drop lost ${seg(w)}`).toBe(true);
  await c.call("undo", {}).catch(() => undefined);
  c.close();
});
