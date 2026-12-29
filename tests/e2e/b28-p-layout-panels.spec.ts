/**
 * Batch 28 group P (D0492), in the browser, on KiCad's ecc83 demo as the cell's own layout:
 * - e4: the active layer's row stays in line (its eye chip's left edge is the others'); the chips keep their words' width.
 * - e6: the side panel holds only the layers; the ratsnest is in the status line; a picked part, track, via, polygon
 *   and several open the schematic's card with their numbers, empty board closes it; in view only it still opens.
 * - e7: no Stackup in the side panel (Layout settings… is multilayer.spec.ts).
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
const DESIGN = ecc83("layout-panels");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

const shot = (page: Page, name: string) => page.locator(".board-panel").first().screenshot({ path: `shots/batch-28/P-shots/${name}.png` }).catch(() => undefined);

async function screenOf(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}
const click = async (page: Page, mm: { x: number; y: number }, opts: { shift?: boolean } = {}) => {
  const p = await screenOf(page, mm);
  if (opts.shift) await page.keyboard.down("Shift");
  await page.mouse.click(p.x, p.y);
  if (opts.shift) await page.keyboard.up("Shift");
};

test("P: layers only in the side panel, the selection card, the status line; the active row stays in line", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  // A free corner of the board (far from parts, tracks and vias) for a track, a via and a polygon of our own.
  const db = (await me.call("layout.get", {})).layout!;
  const top = db.cells.find((c) => c.name === db.top)!;
  const edge = top.shapes.filter((x) => x.layer === "Edge.Cuts").flatMap((x) => {
    const g = x.geom as { points?: { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return g.points ?? (g.start && g.end ? [g.start, g.end] : []);
  });
  const x0 = Math.min(...edge.map((p) => p.x)) / 1e6 + 3, x1 = Math.max(...edge.map((p) => p.x)) / 1e6 - 3;
  const y0 = Math.min(...edge.map((p) => p.y)) / 1e6 + 3, y1 = Math.max(...edge.map((p) => p.y)) / 1e6 - 3;
  const busy = [...top.instances.map((i) => i.at), ...(top.vias ?? []).map((v) => v.at), ...top.shapes.filter((x) => x.purpose === "track").flatMap((x) => (x.geom as { points?: { x: number; y: number }[] }).points ?? [])].map((q) => ({ x: q.x / 1e6, y: q.y / 1e6 }));
  let free = { x: x0, y: y0 }, far = -1;
  for (let i = 0; i <= 24; i++) for (let j = 0; j <= 24; j++) {
    // The left half: the card sits over the board's right side.
    const q = { x: x0 + ((x1 - x0) * 0.4 * i) / 24, y: y0 + ((y1 - y0) * j) / 24 };
    const d = Math.min(...busy.map((b) => Math.hypot(b.x - q.x, b.y - q.y)));
    if (d > far) (far = d), (free = q);
  }
  const nm = (v: number) => Math.round(v * 1e6);
  const t0 = { x: free.x - 2, y: free.y - 1.5 }, t1 = { x: free.x + 2, y: free.y - 1.5 };
  const via = { x: free.x + 2, y: free.y + 1.5 };
  const poly = [{ x: free.x - 2.5, y: free.y + 0.5 }, { x: free.x - 0.5, y: free.y + 0.5 }, { x: free.x - 0.5, y: free.y + 2.5 }, { x: free.x - 1.5, y: free.y + 3 }, { x: free.x - 2.5, y: free.y + 2.5 }];
  await me.call("layout.edit", {
    ops: [
      { op: "add_shape", shape: { layer: "F.Cu", net: "GND", purpose: "track", geom: { type: "path", points: [t0, t1].map((p) => ({ x: nm(p.x), y: nm(p.y) })), width: nm(0.3), ends: "round" } } },
      { op: "add_via", via: { at: { x: nm(via.x), y: nm(via.y) }, net: "GND", diameter: nm(0.8), drill: nm(0.4), from: "F.Cu", to: "B.Cu", tented: [] } },
      { op: "add_shape", shape: { layer: "F.Cu", purpose: "drawing", geom: { type: "polygon", points: poly.map((p) => ({ x: nm(p.x), y: nm(p.y) })), width: 0, filled: true } } },
    ] as never,
    why: "e2e: things to pick",
  });

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  const side = editor.locator(".layout-side");

  // e6: the side panel holds only the layers (no Stackup, Selected, Ratsnest, Pours, rules, review, checks).
  await expect(side.locator("section")).toHaveCount(1);
  await expect(side.getByRole("region", { name: "Layers" })).toBeVisible();
  await expect(side.getByLabel("Copper layers")).toHaveCount(0);
  for (const name of ["Selected", "Ratsnest", "Pours", "Proposals", "Route"]) await expect(side.getByRole("region", { name })).toHaveCount(0);
  await expect(side.locator(".check-pane")).toHaveCount(0);
  // The ratsnest is in the window's status line, beside "N parts · …".
  // Since batch 29 f1 (D0496): "N nets unrouted" (or "all nets routed") from the background connectivity.
  await expect(page.locator(".board-status")).toContainText(/\d+ parts · .*(\d+ nets? unrouted|all nets routed)/);

  // e4: the active row's eye chip sits where the others' do; the chips keep their width (wide, with words in the header).
  const layers = side.getByRole("region", { name: "Layers" });
  await layers.locator('[data-layer="B.Cu"]').click();
  await expect(layers.locator('.layout-layer.active[data-layer="B.Cu"]')).toBeVisible();
  const eye = async (id: string) => (await layers.locator(`[data-layer="${id}"] .layout-eye`).boundingBox())!;
  const active = await eye("B.Cu"), other = await eye("F.Cu");
  expect(Math.abs(active.x - other.x)).toBeLessThan(0.5);
  expect(Math.abs(active.width - other.width)).toBeLessThan(0.5);
  expect(active.width).toBeGreaterThan(40);
  await expect(layers).toContainText("👁 Show");
  await expect(layers).toContainText("👆 Select");
  await layers.locator('[data-layer="F.Cu"]').click();
  await shot(page, "e4-e6-side-panel");

  // e6: the selection card. A track: net, layer, width, length.
  const card = editor.locator(".layout-card");
  await expect(card).toHaveCount(0);
  await click(page, { x: free.x, y: t0.y });
  await expect(card).toHaveAttribute("data-card", "track");
  await expect(card).toContainText("net GND");
  await expect(card).toContainText(/on (F\.Cu|top_cu)/); // the layer list's name (ecc83 names its copper top_cu)
  await expect(card).toContainText("0.3 mm wide");
  await expect(card).toContainText("4 mm long");
  await expect(card.getByRole("button", { name: "Ask about Track" })).toBeVisible();
  await shot(page, "e6-card-track");

  // A via.
  await click(page, via);
  await expect(card).toHaveAttribute("data-card", "via");
  await expect(card).toContainText("⌀ 0.8 mm · drill 0.4 mm");

  // A polygon: its layer and area.
  await click(page, { x: free.x - 1.5, y: free.y + 1.5 });
  await expect(card).toHaveAttribute("data-card", "shape");
  await expect(card).toContainText("Polygon");
  await expect(card).toContainText(/on (F\.Cu|top_cu)/); // the layer list's name (ecc83 names its copper top_cu)
  await expect(card).toContainText("area 4.5 mm²");
  await shot(page, "e6-card-polygon");

  // Empty board closes it. A click picks a shape within 3 px, so this spot is over 1 mm from all three (0.7 mm from the
  // polygon was 3.009 px here, and 2.995 once the window was 2 px shorter, batch 50).
  await click(page, { x: free.x + 0.5, y: free.y });
  await expect(card).toHaveCount(0);

  // A part: the schematic's card (designator, Ask about), with where it is.
  const r = top.instances.find((i) => /^R\d/.test(i.name) && i.pcb?.side !== "bottom") ?? top.instances.find((i) => i.pcb?.side !== "bottom")!;
  const partAt = { x: r.at.x / 1e6, y: r.at.y / 1e6 };
  // Off its pads: a pad picked shows the pad instead (checked below).
  const cell = db.cells.find((c) => c.name === r.cell)!;
  await click(page, partAt);
  await expect(card).toHaveAttribute("data-card", /part|pad/);
  await expect(card.locator("h2")).toContainText(r.name);
  if ((await card.getAttribute("data-card")) === "pad") await card.getByRole("button", { name: /the part/ }).click();
  await expect(card).toHaveAttribute("data-card", "part");
  await expect(card.getByRole("button", { name: `Ask about ${r.name}` })).toBeVisible();
  await expect(card.getByLabel(`${r.name} x`)).toBeEnabled();
  await expect(card).toContainText(`${cell.pads?.length ?? 0} pad`);
  await shot(page, "e6-card-part");

  // A pad of it: number, net, size.
  const pad = cell.pads?.[0];
  if (pad) {
    const at = await page.evaluate((k) => (window as unknown as { zhinuBoard: { screenOf(a: unknown): { x: number; y: number } | undefined } }).zhinuBoard.screenOf({ pad: k }), `${r.name}.${pad.number}`);
    if (at) {
      await page.mouse.click(at.x, at.y);
      await expect(card).toHaveAttribute("data-card", "pad");
      await expect(card.locator("h2")).toContainText(`${r.name} pad ${pad.number}`);
      await expect(card).toContainText(/net |no net/);
      await expect(card).toContainText(/ × .* mm/);
    }
  }

  // Several: the count and what they have in common.
  await click(page, { x: free.x, y: t0.y });
  await click(page, via, { shift: true });
  await expect(card).toHaveAttribute("data-card", "several");
  await expect(card.locator("h2")).toContainText("2 selected");
  await expect(card).toContainText("1 track, 1 via");
  await expect(card).toContainText("all on net GND");

  // Escape clears it.
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // View only: picking still opens the card; its inputs are disabled.
  await page.locator(".board-panel").getByRole("button", { name: "View only", exact: true }).click();
  await click(page, partAt);
  await expect(card.locator("h2")).toContainText(r.name);
  if ((await card.getAttribute("data-card")) === "pad") await card.getByRole("button", { name: /the part/ }).click();
  await expect(card.getByLabel(`${r.name} x`)).toBeDisabled();
  await shot(page, "e6-card-view-only");
});
