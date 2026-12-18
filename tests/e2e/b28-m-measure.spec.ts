/**
 * Batch 28 group M (e11, D0495), in the browser, on KiCad's ecc83 demo as the cell's own layout:
 * - a drag shows the quick ruler and its card (distance, Δx, Δy that agree: the 4.300 / −4.500 screenshot), and leaves
 *   nothing on release;
 * - click, click keeps a measurement between two pads: stored, its label at the middle of the line, still there after a
 *   reload; Select picks it by its line and the selection card shows its value and ends; it follows when a part moves,
 *   with a new value; Delete removes it;
 * - in view only, Measure still keeps one (it isn't a change to the board).
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("measure");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

const shot = (page: Page, name: string) => page.locator(".board-panel").first().screenshot({ path: `shots/batch-28/M-shots/${name}.png` }).catch(() => undefined);
const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d").first();

async function screenOf(page: Page, nm: { x: number; y: number }) {
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas(page).boundingBox())!;
  const mm = { x: nm.x / 1e6, y: nm.y / 1e6 };
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}
const kept = async () => (await me!.call("layout.measure.get", {})).measurements;
const labels = async (page: Page) => JSON.parse((await canvas(page).getAttribute("data-measure-labels")) ?? "[]") as { id: string; box: { x: number; y: number; w: number; h: number }; mid: { x: number; y: number } }[];
/** "1.234 mm" → 1.234 */
const mmOf = (t: string) => Number(/(-?[\d.]+) mm/.exec(t)?.[1]);

test("M: drag = quick ruler, click click = kept; label mid-line; select, follow, Delete; view only keeps", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  await me.call("layout.measure.remove", { all: true });
  // Two parts near each other with pads: R? to its nearest neighbour.
  const db = (await me.call("layout.get", {})).layout!;
  const top = db.cells.find((c) => c.name === db.top)!;
  const padded = top.instances.filter((i) => (db.cells.find((c) => c.name === i.cell)?.pads?.length ?? 0) >= 2);
  const r = padded.find((i) => /^R\d/.test(i.name)) ?? padded[0]!;
  const other = padded.filter((i) => i.name !== r.name).sort((a, b) => Math.hypot(a.at.x - r.at.x, a.at.y - r.at.y) - Math.hypot(b.at.x - r.at.x, b.at.y - r.at.y))[0]!;
  const padOf = (name: string) => db.cells.find((c) => c.name === top.instances.find((i) => i.name === name)!.cell)!.pads![0]!.number;
  const q = await me.call("layout.measure", { a: `${r.name}.${padOf(r.name)}`, b: `${other.name}.${padOf(other.name)}` });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  await expect(page.locator(".layout-editor")).toBeVisible({ timeout: 60_000 });
  // Close in on the two parts so the pads are well apart on screen.
  // (It said so but didn't: at the fitted ~4 px/mm of a narrow panel, a pad's neighbour is a few px away and the
  // ruler snapped to it, batch 30 full run.) One wheel step in at their midpoint, then wait for the view to settle.
  await canvas(page).click({ position: { x: 10, y: 10 } });
  {
    const a = await screenOf(page, q.from), b = await screenOf(page, q.to);
    await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2);
    const before = await canvas(page).getAttribute("data-view");
    await page.mouse.wheel(0, -400);
    await expect(canvas(page)).not.toHaveAttribute("data-view", before!);
    let last = "";
    await expect.poll(async () => {
      const v = (await canvas(page).getAttribute("data-view")) ?? "";
      const same = v === last;
      last = v;
      return same;
    }).toBe(true);
  }
  await page.keyboard.press("m");
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "measure");
  const card = page.getByTestId("measure-card");
  await expect(card).toBeVisible();

  // A drag: the quick ruler and its numbers, gone on release.
  const A = await screenOf(page, q.from), B = await screenOf(page, q.to);
  await page.mouse.move(A.x, A.y);
  await page.mouse.down();
  await page.mouse.move((A.x + B.x) / 2, (A.y + B.y) / 2, { steps: 4 });
  await page.mouse.move(B.x, B.y, { steps: 4 });
  const value = mmOf((await card.getByTestId("measure-value").textContent())!);
  expect(value).toBeCloseTo(q.numbers.distance / 1e6, 3);
  const dx = Number(/Δx (-?[\d.]+)/.exec((await card.textContent())!)?.[1]), dy = Number(/Δy (-?[\d.]+)/.exec((await card.textContent())!)?.[1]);
  expect(Math.hypot(dx, dy)).toBeCloseTo(value, 2);
  await expect(card).toContainText(`${r.name} pad`);
  await shot(page, "drag-quick-ruler");
  await page.mouse.up();
  expect(await kept()).toEqual([]);
  await expect(card.getByTestId("measure-value")).toHaveText("Measure");

  // Click, click: kept, between the two pads, label at the middle of the line.
  await page.mouse.click(A.x, A.y);
  await expect(card).toContainText(`From ${r.name} pad`);
  await page.mouse.click(B.x, B.y);
  await expect.poll(async () => (await kept()).length).toBe(1);
  const m = (await kept())[0]!;
  expect(m.between).toEqual([`${r.name} pad ${padOf(r.name)}`, `${other.name} pad ${padOf(other.name)}`]);
  expect(m.numbers.distance).toBeCloseTo(q.numbers.distance, -1);
  await expect.poll(async () => (await labels(page)).length).toBe(1);
  const [l] = await labels(page);
  const c = { x: l!.box.x + l!.box.w / 2, y: l!.box.y + l!.box.h / 2 };
  const d = (p: { x: number; y: number }) => Math.hypot(p.x - c.x, p.y - c.y);
  expect(d(l!.mid)).toBeLessThan(Math.min(d(A), d(B)));
  expect(l!.box.h).toBeGreaterThanOrEqual(18); // 14 px text on its pill
  await shot(page, "kept-measurement");

  // After a reload it's still there.
  await page.reload();
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  // The layout window comes back with the page; open one only if it didn't.
  await expect(page.locator(".layout-editor").first()).toBeVisible({ timeout: 20_000 }).catch(() => openBoardViewer(page));
  await expect(page.locator(".layout-editor")).toHaveCount(1);
  await expect.poll(async () => (await labels(page)).length, { timeout: 30_000 }).toBe(1);

  // Select picks it by its line: the selection card shows the value and both ends.
  const A2 = await screenOf(page, m.from), B2 = await screenOf(page, m.to);
  await canvas(page).click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("s");
  await page.mouse.click(A2.x + (B2.x - A2.x) * 0.3, A2.y + (B2.y - A2.y) * 0.3);
  const sel = page.locator(".layout-card");
  await expect(sel).toContainText("Measurement 1");
  await expect(sel).toContainText("Δx");
  await expect(sel).toContainText(`From ${r.name} pad`);
  await expect(sel).toContainText("By Ben");
  await shot(page, "selected-measurement-card");

  // It follows a part that moves, with a new value.
  await me.call("layout.edit", { ops: [{ op: "move", names: [r.name], by: { x: 1_000_000, y: 1_000_000 } }], why: "e2e: move one end" });
  const after = await expect.poll(async () => (await kept())[0]!.numbers.distance).not.toBeCloseTo(m.numbers.distance, -3);
  void after;
  const now = (await kept())[0]!;
  await expect(sel).toContainText(`${(now.numbers.distance / 1e6).toFixed(3)} mm`);

  // Delete removes it.
  await page.keyboard.press("Delete");
  await expect.poll(async () => (await kept()).length).toBe(0);
  await expect(sel).toHaveCount(0);

  // View only: Measure still keeps one (not a change to the board).
  await page.getByRole("region", { name: "Layout" }).getByRole("button", { name: "View only" }).click();
  await canvas(page).click({ position: { x: 10, y: 10 } });
  await page.keyboard.press("Escape"); // whatever that click picked: its card would cover the board's right side
  await expect(page.locator(".layout-card")).toHaveCount(0);
  await page.keyboard.press("m");
  await expect(page.locator(".layout-editor")).toHaveAttribute("data-tool", "measure");
  const A3 = await screenOf(page, now.from), B3 = await screenOf(page, now.to);
  await expect(page.getByRole("region", { name: "Layout" }).getByRole("button", { name: "View only" })).toHaveAttribute("aria-pressed", "true");
  // Quick clicks, as a person does (a double-click must not fit the view under the second one).
  await page.mouse.click(A3.x, A3.y);
  await page.mouse.click(B3.x, B3.y);
  await expect.poll(async () => (await kept()).length).toBe(1);
  await shot(page, "view-only-kept");
  await page.getByRole("region", { name: "Layout" }).getByRole("button", { name: "View only" }).click();
});
