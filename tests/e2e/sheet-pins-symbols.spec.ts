/**
 * Items 23 and 26 in a real browser:
 * - a sheet pin on the top edge of a sub-sheet box (H with the pointer on the edge), wired on the
 *   parent, the box exploded in place; KiCad's netlist of the export matches (D0014, when kicad-cli
 *   is installed); clear_my_overlays with no arguments clears an agent's marks and leaves its drawing;
 * - Add a part → Make symbol: a box symbol from a pin list (B, BR, C, R1), kept and placed.
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, agentStrokes, connectSession, inkAnchor, type InkSpace, type Project, type SessionClient } from "@zhinu/core";
import { runTool, type ToolContext } from "@zhinu/agent";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "e2e-sheet-pins", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const LIBS = process.env["KICAD_SYMBOL_DIR"] ?? "/usr/share/kicad/symbols";

async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app[data-design="${design}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
}
async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}
async function hoverClick(page: Page, p: { x: number; y: number }) {
  await page.mouse.move(p.x, p.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.mouse.click(p.x, p.y);
}

test.skip(!existsSync(LIBS), "needs KiCad's symbol libraries");

test("a sheet pin on the top edge: added with H on the edge, wired, exploded; KiCad agrees; clear_my_overlays keeps drawings (item 26)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `top pins ${Date.now().toString(36)}` });
  await open(page, designId);
  const p0 = await state(c);
  const root = p0.rootFile;
  const R = await c.call("library.get", { libId: "Device:R" });
  const at = { x: 101.6, y: 76.2 }, size = { x: 50.8, y: 30.48 };
  const sheet = (await c.call("dispatch", { commands: [{ type: "sheet.add", args: { parent: root, name: "Lamps", file: "Lamps.kicad_sch", at, size } }] as never })).created[0]!;
  await c.call("dispatch", { commands: [
    { type: "symbol.place", args: { sheet: "Lamps.kicad_sch", libSymbol: R.symbol, kicad: R.kicad, at: { x: 100.33, y: 100.33 }, rotation: 0, reference: "R1", fields: { Value: "lamp" } } },
    { type: "label.add", args: { sheet: "Lamps.kicad_sch", kind: "hierarchical", text: "IGN", at: { x: 100.33, y: 96.52 }, angle: 90 } },
  ] as never });

  // Select the box, put the pointer on its top edge, H: the pin goes there, pointing up (KiCad's 90°).
  const centre = await toPage(page, { x: at.x + size.x / 2, y: at.y + size.y / 2 });
  await page.mouse.click(centre.x, centre.y);
  await expect(page.getByRole("heading", { name: "Lamps" })).toBeVisible();
  const edge = await toPage(page, { x: at.x + 12.7, y: at.y });
  await page.mouse.move(edge.x, edge.y, { steps: 5 });
  await page.keyboard.press("h");
  await page.getByLabel("Pin name").fill("IGN");
  await page.getByLabel("Pin name").press("Enter");
  const pins = async () => (await state(c)).sheets[root]!.sheets.find((s) => s.uuid === sheet)!.pins;
  await expect.poll(async () => (await pins()).map((p) => [p.name, p.angle, p.at.x, p.at.y])).toEqual([["IGN", 90, 114.3, 76.2]]);

  // Wire up from it to a global label on the parent.
  await c.call("dispatch", { commands: [
    { type: "wire.add", args: { sheet: root, a: { x: 114.3, y: 76.2 }, b: { x: 114.3, y: 63.5 } } },
    { type: "label.add", args: { sheet: root, kind: "global", text: "IGN_SW", at: { x: 114.3, y: 63.5 }, angle: 90, shape: "input" } },
  ] as never });
  const nets = (await c.call("query.netlist", {})).nets;
  expect(nets.find((n) => n.nodes.includes("R1.1"))?.name).toMatch(/IGN_SW/);

  // Explode it in place (D0081): its contents show inside the box.
  await page.mouse.click(centre.x, centre.y, { button: "right" });
  // One toggle, always every level (D0187).
  await page.getByRole("dialog", { name: /Sub-sheet/ }).getByRole("button", { name: "Explode" }).click();
  const path = `/${p0.sheets[root]!.uuid}/${sheet}`;
  await expect.poll(async () => ((await page.locator(".schematic").first().getAttribute("data-exploded")) ?? "").split(" ")).toContain(path);

  // KiCad reads the export the same way (the export's own kicad-cli check, when it's installed).
  const ex = await c.call("cell.export", {});
  if (ex.check) expect(ex.check.ok, ex.check.message).toBe(true);

  // An agent's mark and its layout drawing: clear_my_overlays with no arguments clears the mark only.
  const ai = await connectSession(RPC, bot, WebSocket as never);
  const ctx: ToolContext = { call: (m, p) => ai.call(m, p), project: async () => state(ai) };
  const space: InkSpace = { type: "sheet", path: `/${p0.sheets[root]!.uuid}` };
  const [box] = agentStrokes([{ kind: "box", at: { x: 95, y: 70 }, w: 65, h: 45, label: "Fuel Shutoff" }], { width: 0.3, textSize: 2.5, idPrefix: "bot" });
  await ai.call("dispatch", { commands: [
    { type: "overlay.add", args: { kind: "ink", anchor: inkAnchor(space, box!), lifetime: "persisted", group: "agent-sketch:layout", ink: { strokes: [box], space } } },
    { type: "overlay.add", args: { kind: "highlight", anchor: { type: "net", name: "IGN_SW" } } },
  ] as never });
  const cleared = await runTool("clear_my_overlays", {}, ctx);
  expect(cleared.text).toMatch(/Cleared 1 highlight\./);
  expect(cleared.text).toMatch(/Drawings are kept/);
  const left = Object.values((await state(c)).overlays).map((o) => o.kind);
  expect(left).toEqual(["ink"]);
  ai.close();
  c.close();
});

test("Add a part → Make symbol: a box with the terminals as printed (B, BR, C, R1), kept and placed (item 23)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `make symbol ${Date.now().toString(36)}` });
  await open(page, designId);
  const canvas = page.locator("canvas.viewer").first();
  await canvas.click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("a");
  await page.getByRole("button", { name: "Make symbol…" }).click();
  await page.getByLabel("Symbol name").fill("Main Switch");
  await page.getByLabel("Pins", { exact: true }).fill("B, BR, C, R1");
  await page.getByRole("button", { name: "Propose symbol" }).click();
  await expect(page.getByText("Zhinu_Datasheet:Main_Switch")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("✓ No pin number used twice")).toBeVisible();
  await page.getByRole("button", { name: "Keep and place" }).click();
  await hoverClick(page, await toPage(page, { x: 101.6, y: 76.2 }));
  const placed = async () => Object.values((await state(c)).sheets).flatMap((d) => d.symbols.filter((s) => s.libId === "Zhinu_Datasheet:Main_Switch").map((s) => ({ ref: s.annotations[0]?.reference, pins: d.libSymbols[s.libId]!.pins.map((p) => p.number).sort() })));
  await expect.poll(placed).toEqual([{ ref: "U1", pins: ["B", "BR", "C", "R1"] }]);
  c.close();
});
