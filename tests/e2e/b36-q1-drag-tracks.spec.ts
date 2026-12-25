/**
 * Batch 36 q1 (KiCad's Drag, packages/board/src/layout/drag.ts), in the browser: a plain drag on a part in the
 * layout brings the tracks on its pads along (each still ends at its pad, now where the pad went); Ctrl+Z puts the
 * part and every track back in one step; Ctrl+drag moves the part alone (its tracks stay).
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
const DESIGN = ecc83("drag-tracks");
let me: SessionClient | undefined;
test.afterEach(async () => {
  // Back to the KiCad board as it is (what the test starts from), whatever the test left.
  if (me) await me.call("layout.start", { from: "board", replace: true }).catch(() => undefined);
  me?.close();
  me = undefined;
});

type Pt = { x: number; y: number };
type Shape = { id?: string; layer: string; net?: string | null; purpose?: string; geom: { type: string; points?: Pt[] } };
type Inst = { name: string; cell: string; at: Pt; rotation?: number; locked?: boolean; pcb?: { side: string } };
type Cell = { name: string; shapes: Shape[]; instances: Inst[]; pads?: { at: Pt; layers: string[] }[] };
type Db = { top: string; cells: Cell[] };

const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d").first();
/** As geometry.ts rotateExact (KiCad's RotatePoint), multiples of 90° only (ecc83's parts). */
const rot = (p: Pt, deg: number): Pt => {
  const a = (((deg ?? 0) % 360) + 360) % 360;
  return a === 90 ? { x: p.y, y: -p.x } : a === 180 ? { x: -p.x, y: -p.y } : a === 270 ? { x: -p.y, y: p.x } : p;
};
const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
const ends = (s: Shape): [Pt, Pt] => [s.geom.points![0]!, s.geom.points![s.geom.points!.length - 1]!];

async function screenOf(page: Page, nm: Pt) {
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas(page).boundingBox())!;
  const mm = { x: nm.x / 1e6, y: nm.y / 1e6 };
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

test("q1: a drag brings the tracks on the part's pads along; Ctrl+Z puts it all back; Ctrl+drag moves it alone", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const get = async () => (await me!.call("layout.get", {})).layout as unknown as Db;
  const db = await get();
  const top = db.cells.find((c) => c.name === db.top)!;
  const tracks = top.shapes.filter((s) => s.purpose === "track" && s.id && s.geom.type === "path");
  // A part with two or more tracks ending at its pad centres (each track's other end off the part).
  const pick = top.instances
    .filter((i) => !i.locked && i.pcb?.side === "top")
    .map((i) => {
      const cell = db.cells.find((c) => c.name === i.cell)!;
      const pads = (cell.pads ?? []).map((p) => ({ at: (() => { const q = rot(p.at, i.rotation ?? 0); return { x: Math.round(q.x + i.at.x), y: Math.round(q.y + i.at.y) }; })(), layers: p.layers }));
      const on = (s: Shape, e: Pt) => pads.some((p) => (p.layers.includes(s.layer) || p.layers.includes("*.Cu") || p.layers.includes("F&B.Cu")) && same(p.at, e));
      const attached = tracks.filter((s) => { const [a, b] = ends(s); return on(s, a) !== on(s, b); }).map((s) => ({ s, end: on(s, ends(s)[0]) ? 0 : 1 }));
      return { i, attached };
    })
    .filter((x) => x.attached.length >= 2)
    .sort((a, b) => a.attached.length - b.attached.length)[0];
  expect(pick, "ecc83's board has a part with two tracks on its pads").toBeTruthy();
  const { i: part, attached } = pick!;
  const before = new Map(attached.map(({ s }) => [s.id!, s.geom.points!]));
  const now = async () => {
    const d = await get();
    const t = d.cells.find((c) => c.name === d.top)!;
    return { at: t.instances.find((x) => x.name === part.name)!.at, shapes: t.shapes };
  };

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/);

  // A plain drag on the part: the tracks follow (drawn while dragging, then from the server's layout).
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number };
  const step = Math.max(30, view.scale * 2.54);
  const p0 = await screenOf(page, part.at);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p0.x + step, p0.y + step / 2, { steps: 8 });
  await expect(editor).not.toHaveAttribute("data-follow-tracks", "0");
  await page.mouse.up();
  await expect.poll(async () => (await now()).at.x, { timeout: 15_000 }).toBeGreaterThan(part.at.x);
  const after = await now();
  const by = { x: after.at.x - part.at.x, y: after.at.y - part.at.y };
  for (const { s, end } of attached) {
    const was = before.get(s.id!)!;
    const padWas = end === 0 ? was[0]! : was[was.length - 1]!;
    // Still ends at its pad, which moved with the part. Batch 37 s5: the track is a line of pieces now, reshaped
    // whole (KiCad's AssembleLine), so this piece may have been taken into the next one or left out: some piece of
    // its net ends there. Whole lines and their far ends are checked in b37-s5-drag-lines.spec.ts.
    const pad = { x: padWas.x + by.x, y: padWas.y + by.y };
    expect(after.shapes.some((x) => x.purpose === "track" && x.net === s.net && x.layer === s.layer && x.geom.points && (same(x.geom.points[0]!, pad) || same(x.geom.points[x.geom.points.length - 1]!, pad))), `${s.id} ends at its pad`).toBe(true);
  }

  // Ctrl+Z: one step puts the part and every track back. First the page has the new layout (the drop's preview,
  // tracks included, goes when it arrives), so its undo is there to press.
  await expect(editor).toHaveAttribute("data-follow-tracks", "0", { timeout: 15_000 });
  await page.screenshot({ path: "shots/batch-36/q1-shots/dragged-tracks-follow.png" }).catch(() => undefined);
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await now()).at, { timeout: 15_000 }).toEqual(part.at);
  const undone = await now();
  for (const [id, pts] of before) expect(undone.shapes.find((x) => x.id === id)!.geom.points, `${id} back`).toEqual(pts);

  // Ctrl+drag: the part alone; the tracks stay. Aimed once the page has drawn the undo: this test's own connection knows
  // it first, and a press before that meets the track lying there still (batch 46 item 1, seen on GitHub).
  await expect(editor).toHaveAttribute("data-rev", String((await me.call("layout.get", {})).rev));
  const p1 = await screenOf(page, part.at);
  await page.keyboard.down("Control");
  await page.mouse.move(p1.x, p1.y);
  await page.mouse.down();
  await page.mouse.move(p1.x + step, p1.y, { steps: 8 });
  await expect(editor).toHaveAttribute("data-follow-tracks", "0");
  await page.mouse.up();
  await page.keyboard.up("Control");
  await expect.poll(async () => (await now()).at.x, { timeout: 15_000 }).toBeGreaterThan(part.at.x);
  const alone = await now();
  for (const [id, pts] of before) expect(alone.shapes.find((x) => x.id === id)!.geom.points, `${id} stays`).toEqual(pts);
  await page.screenshot({ path: "shots/batch-36/q1-shots/ctrl-drag-alone.png" }).catch(() => undefined);
});
