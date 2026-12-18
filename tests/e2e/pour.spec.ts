/**
 * Copper pours in the board view (D0286–D0288) on KiCad's ecc83 demo as Zhinü's own board: Pour (Z) on
 * F.Cu, click four corners, Enter: a GND pour, filled, picked: its card (e6, D0492) has its net and copper area;
 * raise its clearance (Enter sets it and refills: less copper), Refill all (Shift+B), outlines only. A click inside
 * the other pour picks that one; a click on empty board closes the card.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { ecc83 } from "./demos.ts";
import { openBoardViewer } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("layout"), offReason("layout"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DESIGN = ecc83("pour"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

async function screenOf(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

const fCuGnd = async () => {
  const l = await me!.call("layout.pour.list", {});
  return l.zones.find((z) => z.net === "GND" && z.layers.includes("F.Cu"));
};

test("draw a GND pour with Z, change its clearance, refill with Shift+B", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await me.call("layout.start", { from: "board", replace: true });
  const s = await me.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  const pts = top.shapes.filter((x) => x.layer === "Edge.Cuts").flatMap((x) => {
    const g = x.geom as { points?: { x: number; y: number }[]; start?: { x: number; y: number }; end?: { x: number; y: number } };
    return g.points ?? (g.start && g.end ? [g.start, g.end] : []);
  });
  const x0 = Math.min(...pts.map((p) => p.x)) / 1e6 + 2, x1 = Math.max(...pts.map((p) => p.x)) / 1e6 - 2;
  const y0 = Math.min(...pts.map((p) => p.y)) / 1e6 + 2, y1 = Math.max(...pts.map((p) => p.y)) / 1e6 - 2;

  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  // No Pours section any more: the side panel holds layers only (e6, D0492).
  await expect(editor.getByRole("region", { name: "Pours" })).toHaveCount(0);
  expect((await me.call("layout.pour.list", {})).zones.length).toBe(1); // ecc83's own GND zone on B.Cu
  await editor.getByRole("region", { name: "Layers" }).locator('[data-layer="F.Cu"]').click();

  // Z, four corners, Enter.
  await page.keyboard.press("z");
  await expect(editor.locator(".layout-hud")).toContainText("Pour");
  // The Pour tool asks for the net in its own prompt.
  await expect(editor.getByRole("group", { name: "New pour" }).getByLabel("Net for new pours")).toHaveValue("GND");
  for (const c of [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]) {
    const p = await screenOf(page, c);
    await page.mouse.click(p.x, p.y);
  }
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await fCuGnd())?.area["F.Cu"] ?? 0, { timeout: 60_000 }).toBeGreaterThan(100);
  const first = (await fCuGnd())!;
  // The new pour is picked: its card, with its net, layer and copper.
  const pours = editor.locator('.layout-card[data-card="pour"]');
  await expect(pours).toContainText(`Pour ${first.index + 1}`);
  await expect(pours).toContainText("net GND");
  await expect(pours).toContainText("on F.Cu");
  await expect(pours).toContainText(/filled: \d+(\.\d+)? mm² of copper/);
  await page.locator(".board-panel").screenshot({ path: "test-results/pour-gnd.png" }).catch(() => undefined);

  // Its fill rules: clearance 1 mm, Enter: refilled with less copper.
  await page.keyboard.press("Escape");
  await pours.getByText("Fill rules").click();
  const clearance = pours.getByLabel("Clearance (mm)");
  await clearance.fill("1");
  await clearance.press("Enter");
  await expect.poll(async () => (await fCuGnd())?.clearance, { timeout: 60_000 }).toBe(1);
  await expect.poll(async () => (await fCuGnd())?.area["F.Cu"] ?? 0, { timeout: 60_000 }).toBeLessThan(first.area["F.Cu"]!);
  await pours.getByRole("button", { name: "Solid" }).click();
  await expect.poll(async () => (await fCuGnd())?.connect, { timeout: 60_000 }).toBe("full");

  // Refill all (Shift+B), from the board: both pours filled again. A click on empty board closes the card.
  await editor.locator("canvas.board-2d").click({ position: { x: 5, y: 5 } });
  await expect(pours).toHaveCount(0);
  await page.keyboard.press("Shift+B");
  await expect(editor.locator(".layout-hud")).toContainText(/Filled 2 pours/, { timeout: 60_000 });

  // A click inside the pour (F.Cu, the active layer; ecc83's own B.Cu pour isn't picked inside) picks it again; Outlines only: the fill isn't drawn, the outline is.
  // Inside the pour, as far as can be from parts, tracks and vias (so the click lands on the pour itself).
  const now = (await me.call("layout.get", {})).layout!;
  const topNow = now.cells.find((c) => c.name === now.top)!;
  const busy = [...topNow.instances.map((i) => i.at), ...(topNow.vias ?? []).map((v) => v.at), ...topNow.shapes.filter((x) => x.purpose === "track").flatMap((x) => (x.geom as { points?: { x: number; y: number }[] }).points ?? [])].map((q) => ({ x: q.x / 1e6, y: q.y / 1e6 }));
  let free = { x: x0 + 1, y: y0 + 1 }, far = -1;
  for (let i = 1; i < 20; i++) for (let j = 1; j < 20; j++) {
    const q = { x: x0 + ((x1 - x0) * i) / 20, y: y0 + ((y1 - y0) * j) / 20 };
    const d = Math.min(...busy.map((b) => Math.hypot(b.x - q.x, b.y - q.y)));
    if (d > far) (far = d), (free = q);
  }
  const mid = await screenOf(page, free);
  await page.mouse.click(mid.x, mid.y);
  await expect(pours).toContainText("net GND");
  await pours.getByRole("button", { name: "Outlines only" }).click();
  await expect(pours.getByRole("button", { name: "Outlines only" })).toHaveAttribute("aria-pressed", "true");
  await page.locator(".board-panel").screenshot({ path: "test-results/pour-outlines.png" }).catch(() => undefined);
  await pours.getByRole("button", { name: "Filled" }).click();
});
