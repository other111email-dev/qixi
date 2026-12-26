/**
 * Batch 32 g3 (Zhinü D0507): a symbol view on every cell, and a symbol window built from the Draw tools. Ben,
 * 2026-12-10: "each cell we design ourselves can also have a symbol view, which can be in the workspace tree, and
 * clicking that can open up symbol editor window as well".
 *  - The Workspace shows 🔣 Make a symbol… under the cell; it makes VIN, VOUT and GND from the schematic, saved, and the
 *    row becomes Symbol with its pins.
 *  - A pin with Pin, a click, and VREF Tab 4 Enter: a square (length 0); a stick dragged out of it and back.
 *  - Reference moved with Select: kept where it was put.
 *  - On the schematic: a length-0 pin's square shows with Settings → Display → Pin ends off; a click on a stick picks
 *    its pin.
 * Screenshots go to ZHINU_SHOTS when set (the report's g3-shots). What each test changes is put back in afterEach:
 * the Workspace, Recent and Pin ends prefs, and the cells and libraries it made. Parts and cells are TEST DATA.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type LibSymbol, pinLocation, type Prefs, type Project, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && prefsBefore) {
    await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] }, pinMarks: prefsBefore.pinMarks ?? "off" } as Prefs }).catch(() => undefined);
    for (const path of made) await c.call("files.delete", { paths: [path], root: "kb", why: "b32-s g3 spec cleanup", confirm: true, name: path.split("/").pop()! }).catch(() => undefined);
  }
  made.length = 0;
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function connect(): Promise<SessionClient> {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  return c;
}
async function openCell(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
}
/** A point of the symbol drawing (library mm, y up) on the page, from the svg's data-view. */
async function onDrawing(page: Page, p: { x: number; y: number }) {
  const svg = page.locator(".sym-window").getByRole("img", { name: "Symbol drawing" });
  const box = (await svg.boundingBox())!;
  const v = JSON.parse((await svg.getAttribute("data-view"))!) as { x: number; y: number; w: number; h: number };
  const k = Math.min(box.width / v.w, box.height / v.h);
  const ox = box.x + (box.width - v.w * k) / 2, oy = box.y + (box.height - v.h * k) / 2;
  return { x: ox + (p.x - v.x) * k, y: oy + (-p.y - v.y) * k };
}
async function drag(page: Page, a: { x: number; y: number }, b: { x: number; y: number }) {
  const p = await onDrawing(page, a), q = await onDrawing(page, b);
  await page.mouse.move(p.x, p.y);
  await page.mouse.down();
  await page.mouse.move(q.x, q.y, { steps: 6 });
  await page.mouse.up();
}
/** The cell's folder in the knowledge base, from its symbol file's path. */
const folderOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).file!.replace(/\/views\/symbol\/symbol\.json$/, "");
const symbolOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).symbol;

test("the Workspace's Make a symbol… → VIN, VOUT, GND; a pin VREF Tab 4 Enter; a stick dragged out and back; Reference moved and kept", async ({ page }) => {
  const cl = await connect();
  // A copy of the divider in the (throwaway) knowledge base, so it has a folder of its own.
  await cl.call("cell.open", { id: "fixture/sim_divider" });
  const project = await state(cl);
  const { designId: id } = await cl.call("cell.importProject", { name: `sym_divider_${Date.now().toString(36)}`, project, ref: "b32-s g3 e2e" });
  made.push(await folderOf(cl, id));
  await cl.call("prefs.set", { prefs: { workspace: { cells: [id] } } as Prefs });
  await openCell(page, id);

  // The Workspace: Make a symbol… under Schematic, "from 3 pins".
  await page.getByRole("tab", { name: "Workspace" }).click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  // Make a symbol… is Add a view… → Symbol since batch 34 w1 (Q0029).
  await tree.getByTestId("tree-link-add-view").first().click();
  const make = page.locator(".ctx-menu").getByRole("menuitem", { name: /^Symbol/ });
  await expect(make).toBeVisible({ timeout: 15_000 });
  await expect(make).toContainText("from 3 pins");
  if (SHOTS) await page.locator(".items-panel").screenshot({ path: `${SHOTS}/1-workspace-make-a-symbol.png` });
  await make.click();
  const w = page.locator(".sym-window");
  await expect(w).toBeVisible();
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Maximise" }).click();
  const strip = w.getByRole("status", { name: "Symbol status" });
  // VIN reads as a supply (top), VOUT as an output (right), GND as ground (bottom).
  await expect(strip).toContainText(/Pins match the schematic: (VIN|VOUT|GND), (VIN|VOUT|GND), (VIN|VOUT|GND) ✓/);
  await expect(strip).toContainText("Saved", { timeout: 10_000 });
  expect((await symbolOf(cl, id))!.pins.map((p) => p.name).sort()).toEqual(["GND", "VIN", "VOUT"]);
  await expect(tree.getByRole("treeitem", { name: /^Symbol/ }).first()).toContainText("3 pins", { timeout: 10_000 });

  // The toolbar is the Draw toolbar's (Select, Shapes, Text) plus Pin, Reference and Name; no direction or length chips.
  const bar = w.getByRole("toolbar", { name: "Symbol drawing tools" });
  for (const name of ["Select", "Text", "Pin", "Reference", "Name", "Undo", "Redo"]) await expect(bar.getByRole("button", { name, exact: true })).toBeVisible();
  await expect(bar.getByRole("button", { name: /^Shapes/ })).toBeVisible();
  await expect(w.getByRole("button", { name: /^Pin points/ })).toHaveCount(0);

  // Pin, a click inside the box, VREF Tab 4 Enter: a square, no stick.
  const sym0 = (await symbolOf(cl, id))!;
  const body = sym0.graphics.find((g) => g.kind === "rect") as Extract<LibSymbol["graphics"][number], { kind: "rect" }>;
  const at = { x: Math.round((Math.min(body.a.x, body.b.x) + 2.54) / 1.27) * 1.27, y: Math.round(Math.min(body.a.y, body.b.y) / 1.27 + 1) * 1.27 };
  await bar.getByRole("button", { name: "Pin", exact: true }).click();
  const q = await onDrawing(page, at);
  await page.mouse.click(q.x, q.y);
  await expect(w.getByLabel("New pin name")).toBeFocused();
  await page.keyboard.type("VREF");
  await page.keyboard.press("Tab");
  await expect(w.getByLabel("New pin number")).toHaveValue("4");
  await page.keyboard.press("Enter");
  const vref = w.locator('[data-pin="4"]');
  await expect(vref).toHaveAttribute("data-length", "0");
  await expect(strip).toContainText("VREF isn't on the schematic");
  await expect.poll(async () => (await symbolOf(cl, id))!.pins.find((p) => p.number === "4"), { timeout: 10_000 }).toMatchObject({ name: "VREF", length: 0 });
  const placed = (await symbolOf(cl, id))!.pins.find((p) => p.number === "4")!;
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/2-symbol-window-pin-added.png` });

  // A stick dragged out of the square (left), then back into it.
  await bar.getByRole("button", { name: "Select", exact: true }).click();
  await drag(page, placed.at, { x: placed.at.x - 2.54, y: placed.at.y });
  await expect(vref).toHaveAttribute("data-length", "2.54");
  await expect(w.getByRole("group", { name: "Pin 4 VREF" })).toContainText("2.54 mm, left");
  await expect.poll(async () => (await symbolOf(cl, id))!.pins.find((p) => p.number === "4")!.length, { timeout: 10_000 }).toBe(2.54);
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/3-symbol-window-stick-dragged.png` });
  await drag(page, { x: placed.at.x - 2.54, y: placed.at.y }, placed.at);
  await expect(vref).toHaveAttribute("data-length", "0");
  await expect.poll(async () => (await symbolOf(cl, id))!.pins.find((p) => p.number === "4"), { timeout: 10_000 }).toMatchObject({ length: 0, at: placed.at });

  // Reference moved with Select: saved where it was put.
  const ref0 = (await symbolOf(cl, id))!.fieldAt?.["Reference"]?.at ?? { x: 3.81, y: 1.27 };
  const refBox = (await w.locator('[data-field="Reference"]').boundingBox())!;
  const from = { x: refBox.x + refBox.width / 2, y: refBox.y + refBox.height / 2 };
  const a = await onDrawing(page, { x: 0, y: 0 }), b = await onDrawing(page, { x: 5.08, y: 2.54 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + (b.x - a.x), from.y + (b.y - a.y), { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await symbolOf(cl, id))!.fieldAt?.["Reference"]?.at, { timeout: 10_000 }).toEqual({ x: Math.round((ref0.x + 5.08) * 1e4) / 1e4, y: Math.round((ref0.y + 2.54) * 1e4) / 1e4 });
  // Opened again: still there.
  await page.evaluate((cellId) => window.dispatchEvent(new CustomEvent("zhinu-symbol-editor", { detail: { cellId } })), id);
  await expect(strip).toContainText("Saved");
  expect((await symbolOf(cl, id))!.fieldAt?.["Reference"]?.at.x).toBeCloseTo(ref0.x + 5.08, 4);
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/4-symbol-window-reference-moved.png` });
});

test("on the schematic: a pin with no stick shows its square with Pin ends off; a click on a stick picks its pin", async ({ page }) => {
  const cl = await connect();
  const lib = `sym32-${Date.now().toString(36)}`;
  const { designId } = await cl.call("cell.create", { name: `sym32_sheet_${Date.now().toString(36)}` });
  made.push(await folderOf(cl, designId));
  await cl.call("libraries.create", { name: lib });
  made.push(`libraries/${lib}`);
  await cl.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: lib, policy: "prefer" }, { library: "generic", policy: "prefer" }] } } as never });
  // A box with IN on a stick and GND as a square on its bottom edge (TEST DATA).
  const pin = (number: string, name: string, at: { x: number; y: number }, angle: number, length: number) => ({ number, name, type: "passive" as const, at, angle, length, hidden: false, nameSize: 1.27, numberSize: 1.27, unit: 1, bodyStyle: 1 });
  const symbol: LibSymbol = {
    libId: `${lib}:TEST-SQ`, fields: { Reference: "U", Value: "TEST-SQ" }, power: "none", unitCount: 1, pinNames: { offset: 0.508, hidden: false }, pinNumbersHidden: false,
    graphics: [{ kind: "rect", a: { x: -5.08, y: 5.08 }, b: { x: 5.08, y: -5.08 }, unit: 1, bodyStyle: 1, width: 0.254, fill: "background" }],
    pins: [pin("1", "IN", { x: -10.16, y: 0 }, 0, 5.08), pin("2", "GND", { x: 0, y: -5.08 }, 90, 0)],
  };
  expect((await cl.call("libraries.saveSymbol", { library: lib, cell: "TEST-SQ", symbol, kind: "ic" })).saved).toBe(true);
  await cl.call("libraries.place", { library: lib, cell: "TEST-SQ", at: { x: 101.6, y: 76.2 } });
  await cl.call("prefs.set", { prefs: { pinMarks: "off" } as Prefs });
  await openCell(page, designId);
  const canvas = page.locator("canvas.viewer").first();
  // GND (length 0) has its square though Pin ends is off; IN, unwired, has KiCad's circle and no square.
  await expect(canvas).toHaveAttribute("data-pin-marks", /U1\.2:square/);
  await expect(canvas).not.toHaveAttribute("data-pin-marks", /U1\.1:square/);
  if (SHOTS) await canvas.screenshot({ path: `${SHOTS}/5-schematic-square-without-stick.png` });

  // A click on IN's stick picks IN; a click on GND's square picks GND.
  const p = await state(cl);
  const end = pinLocation(p, "U1", "1")!.at;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const box = (await canvas.boundingBox())!;
  const px = (q: { x: number; y: number }) => ({ x: box.x + q.x * view.scale + view.ox, y: box.y + q.y * view.scale + view.oy });
  const mid = px({ x: end.x + 2.54, y: end.y });
  await page.mouse.click(mid.x, mid.y);
  await expect(page.locator(".panel.pin-card h2")).toHaveText("U1.1");
  const gnd = px(pinLocation(p, "U1", "2")!.at);
  await page.mouse.click(gnd.x, gnd.y);
  await expect(page.locator(".panel.pin-card h2")).toHaveText("U1.2");
});
