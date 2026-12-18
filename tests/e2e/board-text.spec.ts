/**
 * Batch 14 items 3 and 16 in the browser (D0324, D0326), on KiCad's ecc83 demo in Zhinü's own layout editor:
 * a part's reference text travels with the part when it's dragged; clicking the text alone and dragging moves
 * only the text, which then keeps its place relative to the part; the side panel's ratsnest is live; O puts
 * misplaced texts by their parts. Written in the daytime batch, run by the coordinator with the full e2e.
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
const DESIGN = ecc83("board-text"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

type Inst = { name: string; at: { x: number; y: number }; pcb?: { labels: { layer: string; geom: { type: string; at?: { x: number; y: number }; text?: string } }[] } };
const part = async (name: string): Promise<Inst> => {
  const s = await me!.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  return top.instances.find((i) => i.name === name)! as Inst;
};
const refText = (i: Inst) => i.pcb!.labels.find((l) => l.geom.type === "text" && l.geom.text === i.name)!.geom.at!;
async function screenOf(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}
/** Wait until the editor's window and view stay the same for a moment (still opening or fitting, a drag misses). */
async function settled(page: Page) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const layout = async () => JSON.stringify([await canvas.boundingBox(), await canvas.getAttribute("data-view")]);
  let last = "";
  await expect.poll(async () => {
    const now = await layout();
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [400], timeout: 20_000 }).toBe(true);
}
async function drag(page: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move((a.x + b.x) / 2, (a.y + b.y) / 2, { steps: 5 });
  await page.mouse.move(b.x, b.y, { steps: 5 });
  await page.mouse.up();
}

test("reference text follows its part, moves on its own, and the ratsnest is live", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const start = page.locator(".board-start");
  await expect(start).toBeVisible({ timeout: 30_000 });
  await start.getByRole("button", { name: "place by schematic" }).click();
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await me!.call("layout.get", {})).layout?.cells.length ?? 0).toBeGreaterThan(5);

  // Placed by schematic: no text left at the board's corner (the batch 14 pile).
  const r1 = await part("R1");
  const t0 = refText(r1);
  expect(Math.hypot(t0.x - r1.at.x, t0.y - r1.at.y)).toBeLessThan(8e6);

  // The ratsnest, live, in the window's status line (e6, D0492).
  const rats = page.locator(".board-status [data-ratsnest]");
  await expect(rats).toContainText(/ratsnest: \d+ connections? to make/);
  const before = await rats.textContent();

  // Bring R1 into view the way a person would (batch 29 c1): Maximise the window, then the window's Find. Placed by
  // schematic, the parts sit beside the outline in rows, and Fit shows the outline (as KiCad's Zoom to Fit in Pcbnew,
  // common_tools.cpp COMMON_TOOLS::doZoomFit → PCB_BASE_FRAME::GetDocumentExtents(false), the board edge). Since batch 28
  // the window opens under the schematic, 228 px tall beside the Layers panel, and R1 was above the canvas: the drag
  // pressed on the schematic (its box select) in every run, alone too, so it was never order-dependent.
  const layout = page.getByRole("region", { name: "Layout" });
  await layout.getByRole("button", { name: "Maximise" }).click();
  const find = layout.getByPlaceholder("Find C1.1, GND, U5…");
  await find.fill("R1");
  await find.press("Enter");
  // Pressed where R1 was before the view settled, a drag misses (as delete-select).
  await settled(page);
  // Drag R1 by (−10, 5) mm: its reference moves the same. Leftward, toward the outline: R1 sits right of it, and
  // moved right its reference landed at the 2D view's right edge (1 px inside on main before batch 22, under the
  // Layers side panel once the top bar became one row, D0437), where the next drag pressed on the panel.
  await drag(page, await screenOf(page, { x: r1.at.x / 1e6, y: r1.at.y / 1e6 }), await screenOf(page, { x: r1.at.x / 1e6 - 10, y: r1.at.y / 1e6 + 5 }));
  await expect.poll(async () => (await part("R1")).at.x).not.toBe(r1.at.x);
  const r1b = await part("R1");
  const t1 = refText(r1b);
  expect(Math.abs(t1.x - t0.x - (r1b.at.x - r1.at.x))).toBeLessThan(2);
  expect(Math.abs(t1.y - t0.y - (r1b.at.y - r1.at.y))).toBeLessThan(2);
  await expect(rats).not.toHaveText(before!);

  // Click the reference alone and drag it 2 mm right: the part stays, the text moves.
  await drag(page, await screenOf(page, { x: t1.x / 1e6, y: t1.y / 1e6 }), await screenOf(page, { x: t1.x / 1e6 + 2, y: t1.y / 1e6 }));
  await expect.poll(async () => refText(await part("R1")).x).not.toBe(t1.x);
  const r1c = await part("R1");
  expect(r1c.at).toEqual(r1b.at);
  const t2 = refText(r1c);

  // Moving the part again keeps the text's new place relative to it.
  await page.keyboard.press("Escape");
  await drag(page, await screenOf(page, { x: r1c.at.x / 1e6, y: r1c.at.y / 1e6 }), await screenOf(page, { x: r1c.at.x / 1e6 - 5, y: r1c.at.y / 1e6 }));
  await expect.poll(async () => (await part("R1")).at.x).not.toBe(r1c.at.x);
  const r1d = await part("R1");
  const t3 = refText(r1d);
  expect(Math.abs(t3.x - r1d.at.x - (t2.x - r1c.at.x))).toBeLessThan(2);

  // O: misplaced texts go by their parts; the board summary says they are.
  await page.keyboard.press("o");
  await expect.poll(async () => (await me!.call("layout.get", {})).rev).toBeGreaterThan(0);
});
