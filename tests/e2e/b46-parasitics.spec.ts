/**
 * Batch 46 item 17 (D0535): click a net on the schematic and see what its copper on the layout is, on stored results (no
 * solver needed), KiCad's ecc83 demo as the cell's own layout. Capacitance with its neighbours, what isn't
 * covered; resistance and inductance held back with the reason, also when an older file has numbers; a neighbour's chip marks where the two run side by side on the layout. Neither view moves (Q0044) and nothing
 * is added to the drawing. Copper that changed is out of date.
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, type SessionClient } from "@zhinu/core";
import { ecc83 } from "./demos.ts";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout", "parasitics"), offReason("layout", "parasitics"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("parasitics");
let me: SessionClient | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});
const viewOf = (el: Locator) => el.getAttribute("data-view");

test("a net's copper on its card, a neighbour marked on the layout, the views stay", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const { nets } = await me.call("parasitics.list", {});
  // A net with a wire to click (the longest straight one) and a track, and a net it runs near.
  const start = (await me.call("state.get", {}))!.project, netlist = computeNetlist(start);
  const wires = start.sheets[start.rootFile]!.wires.map((w) => ({ ...w, net: [...netlist.itemNets].find(([k]) => k.endsWith(`|${w.uuid}`))?.[1], long: Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y) })).sort((p, q) => q.long - p.long);
  let net = "", other = "";
  for (const a of nets) {
    if (!wires.some((w) => w.net === a)) continue;
    for (const b of nets) if (a !== b && a !== "GND") {
      const s = await me.call("parasitics.beside", { net: a, other: b }).catch(() => undefined);
      if (s?.runs.length && s.length > 1e6) { net = a; other = b; break; }
    }
    if (net) break;
  }
  expect(net, "two nets that run side by side").not.toBe("");
  const wire = wires.find((w) => w.net === net)!;
  await me.call("parasitics.run", { nets: [net] });
  // The numbers a finished run would have left: written into the stored file, so the spec needs no solver.
  const dir = (await me.call("files.list", {})).design!.dir;
  const folder = [dir, dirname(dir), dirname(dirname(dir))].map((f) => join(f, "views/layout/derived/parasitics/nets.json")).find((f) => existsSync(f))!;
  expect(folder).toBeDefined();
  const store = JSON.parse(readFileSync(folder, "utf8"));
  const part = netlist.nets.find((n) => n.name === net)!.nodes[0]!.ref, pins = ["X1.1", "X1.2"];
  store.nets[net].assumptions.push("The pours are taken as they were last filled. Zhinü can't tell.");
  store.nets[net].capacitance = { to: [{ net: other, farads: 8e-13, off: 18 }], small: [], rest: 0, total: 8e-13, reach: 8e6, error: { plane: 5, between: 5 } };
  // Numbers from before they were held back: never shown.
  store.nets[net].resistance = { pins, ohms: [[0, 0.123], [0.123, 0]], within: 1 };
  store.nets[net].inductance = { pins, henries: pins.map(() => pins.map(() => 1.23e-7)), hz: 1e8, planes: [] };
  writeFileSync(folder, JSON.stringify(store));

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const board = page.locator(".layout-editor canvas.board-2d").first();
  await expect(board).toHaveAttribute("data-view", /scale/, { timeout: 60_000 });
  const sheet = page.locator(".schematic canvas.viewer").first();
  await expect(sheet).toHaveAttribute("data-view", /scale/);
  await page.waitForTimeout(800);
  const project = JSON.stringify((await me.call("state.get", {}))!.project.sheets);
  const before = [await viewOf(sheet), await viewOf(board)];

  // The person clicks a wire of the net.
  const v = JSON.parse(before[0]!) as { scale: number; ox: number; oy: number }, box = (await sheet.boundingBox())!;
  await page.mouse.click(box.x + ((wire.a.x + wire.b.x) / 2) * v.scale + v.ox, box.y + ((wire.a.y + wire.b.y) / 2) * v.scale + v.oy);
  const card = page.getByRole("region", { name: "The copper of this net" });
  await expect(card).toBeVisible({ timeout: 20_000 });
  await expect(card).toContainText("No resistance: not yet: planes and vias are being checked");
  await expect(card).not.toContainText(/123 (nH|mΩ)/);
  await expect(card).toContainText("The pours are taken as they were last filled"); // without asking what isn't covered
  await expect(card).toContainText("Capacitance 800 fF in all, up to 5 % off");
  await expect(card).toContainText("No inductance: not yet: planes and vias are being checked");
  await expect(card).toContainText("vary from board to board");
  await card.getByRole("button", { name: "What this doesn't cover" }).click();
  await expect(card).toContainText("Not for fast signals");

  await card.getByRole("button", { name: new RegExp(`^${other.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&")} 800 fF ± 18 %`) }).click();
  await expect(card.getByRole("status")).toContainText("marked on the layout");
  // Drawn over the board, not only said.
  await expect.poll(async () => Number(await page.locator(".layout-editor canvas[data-beside]").first().getAttribute("data-beside").catch(() => "0")), { timeout: 10_000 }).toBeGreaterThan(0);
  await page.waitForTimeout(600);
  // The same scale, the offset within a pixel: a window a sub-pixel wider moves a centred view by half of it (b38-b8's rule).
  for (const [i, el] of [sheet, board].entries()) {
    const was = JSON.parse(before[i]!) as { scale: number; ox: number; oy: number }, now = JSON.parse((await viewOf(el))!) as typeof was;
    expect(now.scale).toBe(was.scale);
    expect(Math.max(Math.abs(now.ox - was.ox), Math.abs(now.oy - was.oy))).toBeLessThan(1);
  }
  expect(JSON.stringify((await me.call("state.get", {}))!.project.sheets)).toBe(project);
  await page.screenshot({ path: "shots/batch-46/17-net-card.png" });

  // Its copper changes: out of date, still shown.
    await me.call("layout.edit", { ops: [{ op: "move", names: [part], by: { x: 200_000, y: 0 } }], why: "move it" });
  await expect(card).toContainText("Out of date", { timeout: 20_000 });
});
