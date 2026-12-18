/**
 * Batch 36 f3 (batch 35's left-out e2e): the layout editor's right-click › Delete on a track (batch 35 n4, D0518;
 * fix C). A right-click on a track in the editable layout offers Delete; it removes that track and only that one (the
 * menu's net), as one undo step; a part has no Delete there (parts come from the schematic).
 * On its own ecc83 copy (`demo/ecc83-delete-track`); afterEach puts the KiCad board's layout back.
 * Run: cd tests/e2e && ZHINU_E2E_PORT=5820 ZHINU_E2E_SKIP_PREVIEW=1 npx playwright test b36-f3-layout-delete-track.spec.ts
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(!addonsOn("layout"), offReason("layout"));
const DEMO = existsSync("/usr/share/kicad/demos/ecc83/ecc83-pp.kicad_sch");

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("delete-track");
let me: SessionClient | undefined;
test.afterEach(async () => {
  // Back to the KiCad board's layout as it is (what the test starts from), whatever the test left.
  if (me) await me.call("layout.start", { from: "board", replace: true }).catch(() => undefined);
  me?.close();
  me = undefined;
});

type Pt = { x: number; y: number };
type Shape = { id?: string; layer: string; net?: string | null; purpose?: string; geom: { type: string; points?: Pt[] } };
type Inst = { name: string; at: Pt; pcb?: { side: string } };
type Db = { top: string; cells: { name: string; shapes: Shape[]; instances: Inst[] }[] };

const canvas = (page: Page) => page.locator(".layout-editor canvas.board-2d").first();
const menu = (page: Page) => page.locator(".ask-menu").first();
const entries = async (page: Page) => (await menu(page).getByRole("menuitem").allInnerTexts()).map((t) => t.replace(/\s*▸\s*$/, "").trim());

/** A layout point (nm) on the page, from the 2D canvas's view (as the q1 spec). */
async function screenOf(page: Page, nm: Pt) {
  const view = JSON.parse((await canvas(page).getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas(page).boundingBox())!;
  const mm = { x: nm.x / 1e6, y: nm.y / 1e6 };
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

async function rightClick(page: Page, at: Pt) {
  if (await page.locator(".ask-menu").count()) await page.keyboard.press("Escape");
  await expect(page.locator(".ask-menu")).toHaveCount(0);
  await page.mouse.click(at.x, at.y, { button: "right" });
  await expect(menu(page)).toBeVisible();
}

test("f3: right-click › Delete on a track in the layout editor removes that track only, one undo step", async ({ page }) => {
  test.skip(!DEMO, "KiCad demos not installed");
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const get = async () => {
    const d = (await me!.call("layout.get", {})).layout as unknown as Db;
    return d.cells.find((c) => c.name === d.top)!;
  };
  const top = await get();
  const ids = (shapes: Shape[]) => shapes.map((s) => s.id).filter(Boolean).sort();
  const before = ids(top.shapes);

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  await expect(page.locator(".layout-editor")).toBeVisible({ timeout: 60_000 });
  await expect(canvas(page)).toHaveAttribute("data-view", /scale/);
  // Wait until the view has stopped fitting (the same view twice).
  let last = "";
  await expect.poll(async () => {
    const now = (await canvas(page).getAttribute("data-view")) ?? "";
    const same = now === last;
    last = now;
    return same;
  }, { timeout: 20_000, intervals: [500] }).toBe(true);
  const box = (await canvas(page).boundingBox())!;
  const inside = (p: Pt) => p.x > box.x + 20 && p.x < box.x + box.width - 20 && p.y > box.y + 20 && p.y < box.y + box.height - 20;

  // A part has no Delete here: it comes from the schematic.
  const part = top.instances.find((i) => i.pcb?.side !== "bottom")!;
  const partAt = await screenOf(page, part.at);
  if (inside(partAt)) {
    await rightClick(page, partAt);
    const items = await entries(page);
    if (items[0] === `Ask about ${part.name}`) expect(items).not.toContain("Delete");
    await page.keyboard.press("Escape");
  }

  // A track with a net: the longest first, a point along it, until the menu names a net and offers Delete.
  const tracks = top.shapes
    .filter((s) => s.purpose === "track" && s.id && s.net && s.geom.type === "path" && (s.geom.points?.length ?? 0) >= 2)
    .map((s) => ({ s, a: s.geom.points![0]!, b: s.geom.points![1]! }))
    .sort((p, q) => Math.hypot(q.b.x - q.a.x, q.b.y - q.a.y) - Math.hypot(p.b.x - p.a.x, p.b.y - p.a.y))
    .slice(0, 12);
  let hit: { s: Shape; items: string[] } | undefined;
  for (const t of tracks) {
    for (const f of [0.5, 0.3, 0.7]) {
      const at = await screenOf(page, { x: t.a.x + (t.b.x - t.a.x) * f, y: t.a.y + (t.b.y - t.a.y) * f });
      if (!inside(at)) continue;
      await rightClick(page, at);
      const items = await entries(page);
      if (items[0]?.startsWith("Ask about net ") && items.includes("Delete")) {
        hit = { s: t.s, items };
        break;
      }
    }
    if (hit) break;
  }
  expect(hit, "a right-click on a track offers Delete").toBeTruthy();
  // The menu names the track's own net, and Delete sits with Ask, Mark ▸ and Show in Netlist.
  const named = hit!.items[0]!.slice("Ask about net ".length);
  expect(hit!.s.net!.endsWith(named) || named.endsWith(hit!.s.net!.replace(/^\//, ""))).toBe(true);
  expect(hit!.items).toContain("Mark");
  expect(hit!.items).toContain("Show in Netlist");
  // Which track the menu is on: the one with the menu's net under the pointer (fix C); the test learns it from what goes.
  await menu(page).getByRole("menuitem", { name: "Delete", exact: true }).click();
  await expect(page.locator(".ask-menu")).toHaveCount(0);
  await expect.poll(async () => ids((await get()).shapes).length, { timeout: 15_000 }).toBe(before.length - 1);
  const after = await get();
  const gone = before.filter((id) => !after.shapes.some((s) => s.id === id));
  expect(gone).toHaveLength(1);
  const was = top.shapes.find((s) => s.id === gone[0])!;
  expect(was.purpose).toBe("track");
  expect(was.net).toBe(hit!.s.net);
  // Everything else is as it was.
  for (const s of after.shapes) expect(s, `${s.id} unchanged`).toEqual(top.shapes.find((x) => x.id === s.id));

  // One undo step brings it back: Ctrl+Z right after the menu (the editor keeps its keys through a click in its own
  // menu; batch 36 f3 fixed it needing a click on the board first).
  await page.keyboard.press("Control+z");
  await expect.poll(async () => ids((await get()).shapes), { timeout: 15_000 }).toEqual(before);
  expect((await get()).shapes.find((s) => s.id === was.id)).toEqual(was);
});
