/**
 * Batch 37 s5 (no kink): on a KiCad import, where every track is stored as two-point pieces, a plain drag on a part
 * reshapes each whole line on its pads (KiCad's NODE::AssembleLine + LINE::DragCorner, packages/board/src/layout/drag.ts),
 * so there is no dogleg at the pad: no new sharp corner, 45° runs only, the line's far end stays. Ctrl+Z puts every
 * piece back. Ben: "i don't like the kink. can we make it so no kink?"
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
const DESIGN = ecc83("drag-lines");
// S5_SHOTS_AS=q1: the report's comparison shots, taken on batch 36's code (into s5-shots/q1/).
const SHOTS = `shots/batch-37/s5-shots${process.env["S5_SHOTS_AS"] ? `/${process.env["S5_SHOTS_AS"]}` : ""}`;
let me: SessionClient | undefined;
test.afterEach(async () => {
  // Back to the KiCad board as it is (what the test starts from), whatever the test left.
  if (me) await me.call("layout.start", { from: "board", replace: true }).catch(() => undefined);
  me?.close();
  me = undefined;
});

type Pt = { x: number; y: number };
type Shape = { id?: string; layer: string; net?: string | null; purpose?: string; geom: { type: string; points?: Pt[]; width?: number } };
type Inst = { name: string; cell: string; at: Pt; rotation?: number; locked?: boolean; pcb?: { side: string } };
type Cell = { name: string; shapes: Shape[]; instances: Inst[]; pads?: { at: Pt; layers: string[] }[]; vias?: { at: Pt; net: string | null }[] };
type Db = { top: string; cells: Cell[] };

const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d").first();
const rot = (p: Pt, deg: number): Pt => {
  const a = (((deg ?? 0) % 360) + 360) % 360;
  return a === 90 ? { x: p.y, y: -p.x } : a === 180 ? { x: -p.x, y: -p.y } : a === 270 ? { x: -p.y, y: p.x } : p;
};
const same = (a: Pt, b: Pt) => a.x === b.x && a.y === b.y;
const first = (s: Shape) => s.geom.points![0]!;
const last = (s: Shape) => s.geom.points![s.geom.points!.length - 1]!;
const key = (s: Shape, p: Pt) => `${s.layer}|${s.net ?? ""}|${p.x},${p.y}`;

/** Turns sharper than 45° (90° or more) along a chain: the kink q1 left at the pad is one. */
function sharpTurns(c: Pt[]): number {
  let n = 0;
  for (let i = 1; i + 1 < c.length; i++) {
    const u = { x: c[i]!.x - c[i - 1]!.x, y: c[i]!.y - c[i - 1]!.y }, v = { x: c[i + 1]!.x - c[i]!.x, y: c[i + 1]!.y - c[i]!.y };
    const cos = (u.x * v.x + u.y * v.y) / (Math.hypot(u.x, u.y) * Math.hypot(v.x, v.y));
    if (cos < 0.5) n++;
  }
  return n;
}
const is45 = (c: Pt[]) => c.slice(1).every((q, i) => { const dx = Math.abs(q.x - c[i]!.x), dy = Math.abs(q.y - c[i]!.y); return dx === 0 || dy === 0 || dx === dy; });
/** Drop points in the middle of a straight run (piece boundaries on a straight line). */
function simplify(c: Pt[]): Pt[] {
  const out = c.filter((p, i) => i === 0 || !same(p, c[i - 1]!));
  for (let i = out.length - 2; i >= 1; i--) {
    const a = out[i - 1]!, b = out[i]!, d = out[i + 1]!;
    if ((b.x - a.x) * (d.y - b.y) - (b.y - a.y) * (d.x - b.x) === 0 && (b.x - a.x) * (d.x - b.x) + (b.y - a.y) * (d.y - b.y) >= 0) out.splice(i, 1);
  }
  return out;
}
/** Walk the pieces `ids` end to end from point `from`: the line as one chain, and the ids it used. */
function walk(shapes: Shape[], ids: Set<string>, from: Pt): { chain: Pt[]; used: string[] } {
  const left = shapes.filter((s) => s.id && ids.has(s.id) && s.geom.points);
  const chain = [from], used: string[] = [];
  for (;;) {
    const at = chain[chain.length - 1]!;
    const k = left.findIndex((s) => same(first(s), at) || same(last(s), at));
    if (k < 0) break;
    const s = left.splice(k, 1)[0]!;
    used.push(s.id!);
    chain.push(...(same(first(s), at) ? s.geom.points! : [...s.geom.points!].reverse()).slice(1));
  }
  return { chain, used };
}

async function screenOf(page: Page, nm: Pt) {
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas(page).boundingBox())!;
  const mm = { x: nm.x / 1e6, y: nm.y / 1e6 };
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

test("s5: a drag on a KiCad import reshapes whole lines, no kink at the pad; Ctrl+Z puts every piece back", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const get = async () => (await me!.call("layout.get", {})).layout as unknown as Db;
  const db = await get();
  const top = db.cells.find((c) => c.name === db.top)!;
  const tracks = top.shapes.filter((s) => s.purpose === "track" && s.id && s.geom.type === "path");
  const joint = new Map<string, Shape[]>();
  for (const s of tracks) for (const e of [first(s), last(s)]) (joint.get(key(s, e)) ?? joint.set(key(s, e), []).get(key(s, e))!).push(s);
  const vias = new Set((top.vias ?? []).map((v) => `${v.net ?? ""}|${v.at.x},${v.at.y}`));
  const padsOf = (i: Inst) => (db.cells.find((c) => c.name === i.cell)!.pads ?? []).map((p) => { const q = rot(p.at, i.rotation ?? 0); return { x: Math.round(q.x + i.at.x), y: Math.round(q.y + i.at.y) }; });
  const allPads = new Set(top.instances.flatMap((i) => padsOf(i).map((p) => `${p.x},${p.y}`)));
  /** The line from a piece on a pad (KiCad's AssembleLine as the spec reads it): through plain two-piece corners only. */
  const lineFrom = (s: Shape, pad: Pt) => {
    const ids = [s.id!];
    let cur = s, at = same(first(s), pad) ? last(s) : first(s);
    for (;;) {
      const j = joint.get(key(cur, at)) ?? [];
      if (j.length !== 2 || vias.has(`${cur.net ?? ""}|${at.x},${at.y}`) || allPads.has(`${at.x},${at.y}`)) break;
      const o = j[0] === cur ? j[1]! : j[0]!;
      if (o.geom.width !== cur.geom.width || ids.includes(o.id!)) break;
      ids.push(o.id!);
      at = same(first(o), at) ? last(o) : first(o);
      cur = o;
    }
    return { ids, far: at, pad };
  };
  // A part whose pads carry lines of two or more pieces, none of them ending on another pad of the same part.
  const pick = top.instances
    .filter((i) => !i.locked && i.pcb?.side === "top")
    .map((i) => {
      const pads = padsOf(i);
      const lines = tracks.flatMap((s) => pads.filter((p) => same(first(s), p) || same(last(s), p)).map((p) => lineFrom(s, p)));
      return { i, lines: lines.filter((l) => !pads.some((p) => same(p, l.far))) };
    })
    .filter((x) => x.lines.some((l) => l.ids.length >= 2))
    .sort((a, b) => b.lines.filter((l) => l.ids.length >= 2).length - a.lines.filter((l) => l.ids.length >= 2).length)[0];
  expect(pick, "ecc83's board has a part with a line of two or more pieces on a pad").toBeTruthy();
  const { i: part, lines } = pick!;
  const shapesBefore = top.shapes;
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

  // Zoom in on the part so the shots show its lines (the drag itself is the same at any zoom).
  const z0 = await screenOf(page, part.at);
  await page.mouse.move(z0.x, z0.y);
  for (let k = 0; k < 1; k++) {
    const was = await canvas(page).getAttribute("data-view");
    await page.mouse.wheel(0, -400);
    await expect(canvas(page)).not.toHaveAttribute("data-view", was!);
  }
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number };
  const step = Math.max(30, view.scale * 2.54);
  const p0 = await screenOf(page, part.at);
  const cb = (await canvas(page).boundingBox())!;
  const clip = { x: cb.x, y: cb.y, width: cb.width, height: cb.height };
  await page.screenshot({ path: `${SHOTS}/1-before-drag.png`, clip }).catch(() => undefined);
  await page.mouse.move(p0.x, p0.y);
  await page.mouse.down();
  await page.mouse.move(p0.x + step, p0.y + step / 2, { steps: 8 });
  await expect(editor).not.toHaveAttribute("data-follow-tracks", "0");
  await page.screenshot({ path: `${SHOTS}/2-while-dragging.png`, clip }).catch(() => undefined);
  await page.mouse.up();
  await expect.poll(async () => (await now()).at.x, { timeout: 15_000 }).toBeGreaterThan(part.at.x);
  await expect(editor).toHaveAttribute("data-follow-tracks", "0", { timeout: 15_000 });
  // The pad's info card (the press picked it) would cover the shot.
  await page.keyboard.press("Escape");
  await page.screenshot({ path: `${SHOTS}/3-after-drag.png`, clip }).catch(() => undefined);
  const after = await now();
  const by = { x: after.at.x - part.at.x, y: after.at.y - part.at.y };

  for (const l of lines) {
    const ids = new Set(l.ids);
    const was = simplify(walk(shapesBefore, ids, l.far).chain);
    const { chain, used } = walk(after.shapes, ids, l.far);
    const c = simplify(chain);
    const name = `line ${l.ids.join("+")}`;
    // From its far end (unmoved) the line runs as one chain to the pad's new place: nothing broke off.
    expect(c[c.length - 1], `${name} ends at its pad`).toEqual({ x: l.pad.x + by.x, y: l.pad.y + by.y });
    expect(after.shapes.filter((s) => s.id && ids.has(s.id) && !used.includes(s.id)), `${name}: every piece left is on the line`).toEqual([]);
    // No kink: 45° runs only (as drawn), and no sharper corner than the line had.
    if (is45(was)) expect(is45(c), `${name} keeps 45° runs`).toBe(true);
    expect(sharpTurns(c), `${name} gets no new sharp corner`).toBeLessThanOrEqual(sharpTurns(was));
  }

  // Ctrl+Z: one step puts the part and every piece back (removed pieces too).
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await now()).at, { timeout: 15_000 }).toEqual(part.at);
  const undone = await now();
  const trackOf = (list: Shape[]) => list.filter((s) => s.purpose === "track").map((s) => [s.id, s.geom.points]).sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  expect(trackOf(undone.shapes)).toEqual(trackOf(shapesBefore));
});
