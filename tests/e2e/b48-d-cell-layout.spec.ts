/**
 * A cell's layout inside the layout of the cell above (batch 48 item 7, D0541), by hand: "Place the layouts of cells" from
 * the command list puts it beside the outline, it drags and turns as one, the window says when the original has changed,
 * and "Update the layouts of cells" takes its new state.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, type Project } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.skip(!addonsOn("layout", "system"), offReason("layout", "system"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

async function screenOf(page: Page, at: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -at.x : at.x) * view.scale + view.ox, y: box.y + at.y * view.scale + view.oy };
}

test("place a cell's layout from the command list, drag and turn it, and update it when the cell changed", async ({ page }) => {
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  const s = me;
  // The cell below: a two-pin header with a track on each pin, its layout drawn.
  const part = (ref: string) => `[\n${ref}\nFP\nConn\n\n\n\n]\n`, net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
  await s.call("cell.importNetlist", { another: true, name: "blkchild", text: part("J1") + part("U1") + net("VIN", "J1-1", "U1-1") + net("GND", "J1-2", "U1-2") });
  const child = (await s.call("system.items", {})).find((i) => i.name === "blkchild")!;
  const nets = computeNetlist((await s.call("state.get", {}))!.project as Project).nets;
  const on = (pin: string) => nets.find((n) => n.nodes.some((x) => x.ref === "J1" && x.pin === pin))!.name;
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 20, h: 10 } });
  const tht = (number: string, y: number) => ({ number, kind: "tht", shape: "circle", at: P(0, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
  const track = (n: string, y: number) => ({ op: "add_shape", shape: { layer: "F.Cu", net: n, purpose: "track", geom: { type: "path", points: [P(5, y), P(15, y)], width: mm(0.5), ends: "round" } } });
  await s.call("layout.edit", { ops: [
    { op: "command", command: { op: "add_cell", cell: { name: "HDR2", shapes: [], instances: [], pads: [tht("1", -1.27), tht("2", 1.27)] } } },
    { op: "command", command: { op: "place_instance", cell: "board", instance: { name: "J1", cell: "HDR2", at: P(5, 5), rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: "Conn", nets: [on("1"), on("2")], labels: [], models: [], dnp: false, testPoint: false } } } },
    track(on("1"), 3.73), track(on("2"), 6.27),
  ] as never });
  const childId = (await s.call("cells.list", {})).find((c) => c.id.includes("blkchild"))!.id;

  // The cell above, with a block of it.
  await s.call("cell.create", { name: "blkabove" });
  const above = (await s.call("cells.list", {})).find((c) => c.id.includes("blkabove"))!.id;
  const b = await s.call("system.placeBlock", { item: child.item, contacts: true });
  const p = (await s.call("state.get", {}))!.project as Project, sheet = p.sheets[p.rootFile]!, sym = sheet.symbols.find((x) => x.uuid === b.uuid)!;
  const pin = sheet.libSymbols[sym.libId]!.pins.find((x) => x.number === "J1.1")!;
  await s.call("dispatch", { commands: [{ type: "label.add", args: { sheet: p.rootFile, kind: "global", text: "+5V", at: { x: sym.at.x + pin.at.x, y: sym.at.y - pin.at.y }, angle: 0, shape: "passive" } }] as never });
  await s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w: 40, h: 30 } });
  const a1 = async () => {
    const l = (await s.call("layout.get", {})).layout!;
    return l.cells.find((c) => c.name === l.top)!.instances.find((i) => i.name === b.ref);
  };

  await page.goto(`/?design=${encodeURIComponent(above)}`);
  await expect(page.locator(`.app[data-design="${above}"]`)).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor"), canvas = editor.locator("canvas.board-2d");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  const run = async (words: string, title: string) => {
    await canvas.click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Shift+?");
    const find = page.getByRole("dialog", { name: "Hotkeys" });
    await find.getByLabel("Type what you want").fill(words);
    await find.getByRole("option", { name: new RegExp(title) }).first().click();
  };
  await run("place layouts of cells", "Place the layouts of cells");
  await expect.poll(async () => (await a1())?.block?.name).toBe("blkchild");
  expect(Object.values((await a1())!.block!.nets)).toContain("+5V");
  await expect(editor).toContainText("Placed the layout");

  // Beside the outline is under the Layers list in a window this small: onto the board first, then drag and turn it by hand.
  const put = (await a1())!.at;
  await s.call("layout.edit", { ops: [{ op: "move", names: [b.ref], by: { x: mm(10) - put.x, y: mm(8) - put.y } }] as never });
  await canvas.click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("f");
  let fitted = "";
  await expect.poll(async () => {
    const v = (await canvas.getAttribute("data-view")) ?? "", same = v === fitted;
    fitted = v;
    return same;
  }).toBe(true);
  const was = (await a1())!;
  const from = await screenOf(page, { x: was.at.x / 1e6, y: was.at.y / 1e6 }), to = await screenOf(page, { x: 14, y: 20 });
  await editor.screenshot({ path: test.info().outputPath("before.png") });
  expect(await page.evaluate((q) => document.elementFromPoint(q.x, q.y)?.className, from)).toContain("board-2d");
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await editor.screenshot({ path: test.info().outputPath("dragged.png") });
  await expect.poll(async () => Math.abs((await a1())!.at.y / 1e6 - 20)).toBeLessThan(1.5);
  await expect(editor.locator(".layout-card")).toContainText("the layout of blkchild, one block of 1 part");
  await page.keyboard.press("r");
  await expect.poll(async () => (await a1())!.rotation).toBe(90);
  await editor.screenshot({ path: test.info().outputPath("placed.png") });

  // The cell below changes: the window above says so when it opens, and Update takes the new state in place.
  const hash = (await a1())!.block!.hash, at = (await a1())!.at;
  await s.call("cell.open", { id: childId });
  await s.call("layout.edit", { ops: [track(on("1"), 2)] as never });
  await s.call("cell.open", { id: above });
  await page.goto(`/?design=${encodeURIComponent(above)}`);
  await expect(page.locator(`.app[data-design="${above}"]`)).toBeVisible({ timeout: 60_000 });
  if (!(await editor.isVisible())) await openBoardViewer(page);
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect(editor).toContainText("Out of date: A1");
  await run("update layouts of cells", "Update the layouts of cells");
  await expect.poll(async () => (await a1())!.block!.hash).not.toBe(hash);
  expect([(await a1())!.at, (await a1())!.rotation]).toEqual([at, 90]);
  expect((await s.call("layout.get", {})).cellsOld).toBeUndefined();
});
