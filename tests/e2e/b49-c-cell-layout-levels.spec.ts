/**
 * Cells' layouts two levels deep and on the other side of the board (batch 49 item 6, D0541), by hand: "sensor" in "amp",
 * put on its bottom with Shift+F; "amp" with that sensor in "rack", from the command list; the card says which side;
 * the 3D view has both; and a change in the sensor says where to update it first. Then the JLC order's messages in the Export
 * form and in BOM & configs (item 10): out of date, marked on the board only, left out by the config.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, computeNetlist, connectSession, type Project } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openBoardViewer } from "./open-window.ts";

test.use({ viewport: { width: 1920, height: 1080 } });
test.skip(!addonsOn("layout", "system", "fab"), offReason("layout", "system", "fab"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const mm = (v: number) => Math.round(v * 1e6);
const P = (x: number, y: number) => ({ x: mm(x), y: mm(y) });
let me: Awaited<ReturnType<typeof connectSession>> | undefined;
test.afterEach(() => {
  me?.close();
  me = undefined;
});

const tht = (number: string, y: number) => ({ number, kind: "tht", shape: "circle", at: P(0, y), rotation: 0, size: { w: mm(1.7), h: mm(1.7) }, drill: { w: mm(1), h: mm(1) }, layers: ["F.Cu", "B.Cu"], otherLayers: ["F.Mask", "B.Mask"] });
const smd = (number: string, x: number) => ({ number, kind: "smd", shape: "rect", at: P(x, 0), rotation: 0, size: { w: mm(0.8), h: mm(0.9) }, layers: ["F.Cu"], otherLayers: ["F.Mask", "F.Paste"] });
const cell = (name: string, pads: unknown[], w: number, h: number) => ({ op: "command", command: { op: "add_cell", cell: { name, pads, instances: [], shapes: [{ layer: "F.SilkS", purpose: "drawing", geom: { type: "path", points: [P(-w, -h), P(w, -h), P(w, h), P(-w, h), P(-w, -h)], width: mm(0.15), ends: "round" } }] } } });
const place = (name: string, of: string, at: { x: number; y: number }, nets: string[]) => ({ op: "command", command: { op: "place_instance", cell: "board", instance: { name, cell: of, at, rotation: 0, mirror: false, mag: 1, pcb: { side: "top", value: name, nets, labels: [], models: [], dnp: false, testPoint: false } } } });
const track = (net: string, ...points: { x: number; y: number }[]) => ({ op: "add_shape", shape: { layer: "F.Cu", net, purpose: "track", geom: { type: "path", points, width: mm(0.5), ends: "round" } } });
const HDR = cell("HDR2", [tht("1", -1.27), tht("2", 1.27)], 1.4, 2.6), RES = cell("R0603", [smd("1", -0.8), smd("2", 0.8)], 1.5, 0.75);

test("a cell's layout on the other side, inside a cell inside a cell", async ({ page }) => {
  test.setTimeout(240_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  const s = me;
  const project = async () => (await s.call("state.get", {}))!.project as Project;
  const idOf = async (label: string) => (await s.call("cells.list", {})).find((c) => c.label === label)!.id;
  /** A cell with a header J1 and a resistor R1 between VIN and GND. */
  const make = async (name: string) => {
    const part = (ref: string) => `[\n${ref}\nFP\nX\n\n\n\n]\n`, net = (n: string, ...pins: string[]) => `(\n${n}\n${pins.join("\n")}\n)\n`;
    await s.call("cell.importNetlist", { another: true, name, text: part("J1") + part("R1") + net("VIN", "J1-1", "R1-1") + net("GND", "J1-2", "R1-2") });
    const nets = computeNetlist(await project()).nets;
    return (ref: string, pin: string) => nets.find((n) => n.nodes.some((x) => x.ref === ref && x.pin === pin))!.name;
  };
  const block = async (name: string, vin: string, gnd: string) => {
    const b = await s.call("system.placeBlock", { item: (await s.call("system.items", {})).find((i) => i.name === name)!.item, contacts: true });
    const p = await project(), sheet = p.sheets[p.rootFile]!, sym = sheet.symbols.find((x) => x.uuid === b.uuid)!, lib = sheet.libSymbols[sym.libId]!;
    await s.call("dispatch", { commands: Object.entries({ "J1.1": vin, "J1.2": gnd }).map(([n, text]) => {
      const l = lib.pins.find((x) => x.number === n)!;
      return { type: "label.add", args: { sheet: p.rootFile, kind: "global", text, at: { x: sym.at.x + l.at.x, y: sym.at.y - l.at.y }, angle: 0, shape: "passive" } };
    }) as never });
    return b.ref;
  };
  const start = (w: number, h: number) => s.call("layout.start", { from: "blank", technology: "jlc-2layer-1.6mm", size: { w, h } });
  const top = async () => {
    const l = (await s.call("layout.get", {})).layout!;
    return l.cells.find((c) => c.name === l.top)!.instances.find((i) => i.block)!;
  };

  let on = await make("lvlsensor");
  await start(20, 10);
  await s.call("layout.edit", { ops: [HDR, RES, place("J1", "HDR2", P(4, 5), [on("J1", "1"), on("J1", "2")]), place("R1", "R0603", P(12, 5), [on("R1", "1"), on("R1", "2")]),
    track(on("J1", "1"), P(4, 3.73), P(10, 3.73), P(11.2, 5)), track(on("J1", "2"), P(4, 6.27), P(11.53, 6.27), P(12.8, 5))] as never });
  on = await make("lvlamp");
  const a1 = await block("lvlsensor", "SUP", "RET");
  await start(44, 20);
  await s.call("layout.edit", { ops: [HDR, RES, place("J1", "HDR2", P(4, 10), [on("J1", "1"), on("J1", "2")]), place("R1", "R0603", P(12, 10), [on("R1", "1"), on("R1", "2")]),
    track(on("J1", "1"), P(4, 8.73), P(10, 8.73), P(11.2, 10)), track(on("J1", "2"), P(4, 11.27), P(11.53, 11.27), P(12.8, 10))] as never });
  await s.call("layout.placeCells", { parts: [a1], at: { x: 30, y: 10 } });
  const amp = await idOf("lvlamp");

  const editor = page.locator(".layout-editor"), canvas = editor.locator("canvas.board-2d"), panel = page.locator(".board-panel").first();
  const show = async (id: string) => {
    await page.goto(`/?design=${encodeURIComponent(id)}`);
    await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 60_000 });
    if (!(await editor.isVisible())) await openBoardViewer(page);
    await expect(canvas).toBeVisible({ timeout: 60_000 });
  };
  const run = async (words: string, title: string) => {
    await canvas.click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("Shift+?");
    const find = page.getByRole("dialog", { name: "Hotkeys" });
    await find.getByLabel("Type what you want").fill(words);
    await find.getByRole("option", { name: new RegExp(title) }).first().click();
    await expect(find).toHaveCount(0);
  };
  /** The whole board in view, and the picture at rest. */
  const fit = async () => {
    await canvas.click({ position: { x: 5, y: 5 } });
    await page.keyboard.press("f");
    let was = "";
    await expect.poll(async () => {
      const v = (await canvas.getAttribute("data-view")) ?? "", same = v === was;
      was = v;
      return same;
    }).toBe(true);
  };
  const clickOn = async (at: { x: number; y: number }) => {
    const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean }, box = (await canvas.boundingBox())!;
    await page.mouse.click(box.x + ((v.flip ? -at.x : at.x) / 1e6) * v.scale + v.ox, box.y + (at.y / 1e6) * v.scale + v.oy);
  };
  const pictures = async (name: string) => {
    // The companion walks about: not over what the picture is of.
    await page.addStyleTag({ content: "[class^=companion] { visibility: hidden !important; }" });
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await page.evaluate((t) => document.documentElement.setAttribute("data-theme", t), scheme);
      await page.waitForTimeout(400);
      await panel.screenshot({ path: test.info().outputPath(`${name}-${scheme}.png`) });
    }
  };

  // The amp: its sensor onto the bottom with the key.
  await show(amp);
  await fit();
  await clickOn((await top()).at);
  const card = editor.locator(".layout-card");
  await expect(card).toContainText("the layout of lvlsensor, one block of 2 parts");
  await expect(card).toContainText("top side");
  await page.keyboard.press("Shift+F");
  await expect.poll(async () => (await top()).mirror).toBe(true);
  await expect(card).toContainText("bottom side");
  await pictures("amp");

  // The rack: the amp with its sensor, from the command list.
  await s.call("cell.create", { name: "lvlrack" });
  await block("lvlamp", "+5V", "GND");
  await start(60, 40);
  const rack = await idOf("lvlrack");
  await show(rack);
  await run("place layouts of cells", "Place the layouts of cells");
  await expect.poll(async () => (await top())?.block?.name).toBe("lvlamp");
  const at = (await top()).at;
  await s.call("layout.edit", { ops: [{ op: "move", names: ["A1"], by: { x: mm(30) - at.x, y: mm(20) - at.y } }] as never });
  await fit();
  await clickOn((await top()).at);
  await expect(card).toContainText("the layout of lvlamp, one block of 4 parts");
  await pictures("rack");
  await panel.getByRole("button", { name: "3D", exact: true }).click();
  await expect(panel.locator(".board-overlay").first()).toHaveAttribute("data-camera", /z/, { timeout: 60_000 });
  await page.waitForTimeout(1500);
  await pictures("rack-3d");
  // From below: the sensor's parts.
  await panel.getByRole("button", { name: "Flip board" }).click();
  await expect(panel.locator(".board-3d").first()).toHaveAttribute("data-side", "bottom");
  await page.waitForTimeout(1500);
  await pictures("rack-3d-below");
  await panel.getByRole("button", { name: "Flip board" }).click();
  await panel.getByRole("button", { name: "2D", exact: true }).click();

  // The sensor changes: the rack says to update it in the amp first; then here.
  await s.call("cell.open", { id: await idOf("lvlsensor") });
  await s.call("layout.edit", { ops: [{ op: "move", names: ["R1"], by: P(1, 0) }] as never });
  await s.call("cell.open", { id: rack });
  await show(rack);
  await expect(editor).toContainText("inside lvlamp, A1 (lvlsensor) has changed since");
  await pictures("rack-old");
  await s.call("cell.open", { id: amp });

  // A JLC order of the amp now: its sensor is out of date, its R1 marked on the board and not in the schematic (item 10).
  const l = (await s.call("layout.get", {})).layout!, r1 = l.cells.find((c) => c.name === l.top)!.instances.find((i) => i.name === "R1")!;
  await s.call("layout.edit", { ops: [{ op: "command", command: { op: "set_instance", cell: l.top, name: "R1", instance: { ...r1, pcb: { ...r1.pcb!, dnp: true } } } }] as never });
  await s.call("cell.setRow", { row: { row: "lite", notFitted: ["J1"] } });
  await show(amp);
  const toast = page.locator(".toast"), old = "Out of date: A1 (lvlsensor", onBoard = 'on the board, not in the schematic: ordered: R1';
  await panel.getByRole("button", { name: "Export…" }).click();
  const form = page.getByRole("dialog", { name: "Export", exact: true });
  await form.locator('[data-export="jlc"]').getByRole("button", { name: "Write" }).click();
  await expect(toast).toContainText("JLC files written", { timeout: 60_000 });
  await expect(toast).toContainText(old);
  await expect(toast).toContainText(onBoard);
  await page.screenshot({ path: test.info().outputPath("jlc-export.png") });
  await form.getByRole("button", { name: "Close" }).click();
  await page.locator("button.win-cell").first().click();
  await page.getByRole("option", { name: "BOM & configs…" }).click();
  const configs = page.locator('.bc[aria-label="BOM & configs"]');
  await configs.getByRole("button", { name: "Edit variants" }).click();
  await configs.locator('.bc-cfg[data-config="lite"]').click();
  await expect(configs).toHaveAttribute("data-config", "lite");
  await configs.getByRole("button", { name: "Export BOM…" }).click();
  const bom = configs.getByRole("dialog", { name: "Export BOM" });
  await bom.getByRole("button", { name: "JLC" }).click();
  await bom.getByRole("button", { name: "Export", exact: true }).click();
  await expect(toast).toContainText("JLC package for lite", { timeout: 60_000 });
  await expect(toast).toContainText("left out by the config: J1");
  await expect(toast).toContainText(onBoard);
  await expect(toast).toContainText(old);
  await page.screenshot({ path: test.info().outputPath("jlc-config.png") });

  await s.call("layout.updateCells", {});
  await s.call("cell.open", { id: rack });
  await show(rack);
  const hash = (await top()).block!.hash;
  await run("update layouts of cells", "Update the layouts of cells");
  await expect.poll(async () => (await top()).block!.hash).not.toBe(hash);
  expect((await s.call("layout.get", {})).cellsOld).toBeUndefined();
});
