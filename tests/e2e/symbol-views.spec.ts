/**
 * Item 27 (D0166) in a real browser: a symbol drawn in the symbol editor with one pin dead centre in
 * the body and one outside it touching nothing, kept and placed; right-click → a schematic behind
 * it; both pins wired; the parts inside join through the labels of the same name; double-click
 * descends; right-click explodes it in place; the KiCad export makes it a sheet box, says so, and
 * (with kicad-cli) KiCad's netlist matches Zhinü's.
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { runCommand } from "./open-window.ts";
import { andDrawn, viewStill } from "./view-settled.ts";
import { type Actor, connectSession, type Prefs, type Project, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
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
/** A point of the symbol editor's drawing (library mm, y up) on the page. */
async function onDrawing(page: Page, p: { x: number; y: number }) {
  const box = (await page.getByRole("img", { name: "Symbol drawing" }).boundingBox())!;
  const W = 22.86, H = 15.24;
  return { x: box.x + ((p.x + W) / (2 * W)) * box.width, y: box.y + ((H - p.y) / (2 * H)) * box.height };
}

test.skip(!existsSync(LIBS), "needs KiCad's symbol libraries");

// What the test changes on the shared server is put back after it (batch 32 g3): the Workspace and Recent prefs.
let prefsBefore: Prefs | undefined;
test.beforeEach(async () => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  c.close();
});
test.afterEach(async () => {
  if (!prefsBefore) return;
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c.close();
  prefsBefore = undefined;
});

test("a drawn symbol with a pin in the middle and one outside: schematic behind it, wired, descended, exploded, exported as a sheet box (item 27)", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const { designId } = await c.call("cell.create", { name: `symbol views ${Date.now().toString(36)}` });
  await open(page, designId);
  const p0 = await state(c);
  const root = p0.rootFile;

  // Draw it: a 10.16 mm body, a pin dead centre (a dot), a pin outside the body touching nothing.
  await page.locator("canvas.viewer").first().click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("a");
  await page.getByRole("button", { name: "Make symbol…" }).click();
  await page.getByLabel("Symbol name").fill("Blk");
  await page.getByRole("button", { name: "Draw it…" }).click();
  // The drawing starts on Rectangle, in the Draw toolbar's Shapes menu (batch 32 g3, D0507).
  await expect(page.getByRole("button", { name: /^Rectangle/ })).toHaveAttribute("aria-pressed", "true");
  const a = await onDrawing(page, { x: -5.08, y: 5.08 }), b = await onDrawing(page, { x: 5.08, y: -5.08 });
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 6 });
  await page.mouse.up();
  await page.getByRole("button", { name: "Pin", exact: true }).click();
  // Each pin: a click, its name, Enter (D0507: a square, no stick).
  const mid = await onDrawing(page, { x: 0, y: 0 });
  await page.mouse.click(mid.x, mid.y);
  await page.keyboard.type("MID");
  await page.keyboard.press("Enter");
  const out = await onDrawing(page, { x: 12.7, y: 2.54 });
  await page.mouse.click(out.x, out.y);
  await page.keyboard.type("OUT");
  await page.keyboard.press("Enter");
  await page.getByRole("button", { name: "Propose symbol" }).click();
  await expect(page.getByText("Zhinu_Datasheet:Blk")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText("✓ Every pin is placed")).toBeVisible();
  await page.getByRole("button", { name: "Keep and place" }).click();
  await expect(page.locator(".hint", { hasText: "Placing" })).toBeVisible(); // kept on the server first, then in hand
  await viewStill(page);
  const origin = await toPage(page, { x: 101.6, y: 76.2 });
  await page.mouse.move(origin.x, origin.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.mouse.click(origin.x, origin.y);
  await page.keyboard.press("Escape"); // placing repeats, as in KiCad
  const blk = async () => (await state(c)).sheets[root]!.symbols.find((s) => s.libId === "Zhinu_Datasheet:Blk");
  await expect.poll(async () => (await state(c)).sheets[root]!.libSymbols["Zhinu_Datasheet:Blk"]?.pins.map((p) => [p.name, p.at.x, p.at.y, p.length])).toEqual([["MID", 0, 0, 0], ["OUT", 12.7, 2.54, 0]]);
  const x = (await blk())!;
  expect((await state(c)).sheets[root]!.symbols.filter((s) => s.libId === "Zhinu_Datasheet:Blk")).toHaveLength(1);
  expect(x.at).toEqual({ x: 101.6, y: 76.2 });

  // Right-click it: put a schematic behind it (a new sheet, a hierarchical label per pin).
  const body = await toPage(page, { x: 98.5, y: 79 });
  // Since batch 35 n4 (D0518) a command on the selected part, not the right-click menu (that keeps Open cell for a part with one).
  await page.mouse.click(body.x, body.y);
  await runCommand(page, "Put a schematic behind U1…");
  const menu = page.getByRole("menu", { name: "Part U1" });
  await expect(menu.getByLabel("Sheet file")).toHaveValue("U1.kicad_sch");
  await menu.getByRole("menuitem", { name: "Put schematic behind it" }).click();
  await expect.poll(async () => (await state(c)).sheets["U1.kicad_sch"]?.labels.map((l) => l.text)).toEqual(["MID", "OUT"]);

  // Wire both pins on the parent; a resistor on each label inside.
  const R = await c.call("library.get", { libId: "Device:R" });
  await andDrawn(page, () => c.call("dispatch", { commands: [
    { type: "wire.add", args: { sheet: root, a: { x: 101.6, y: 76.2 }, b: { x: 101.6, y: 91.44 } } },
    { type: "symbol.place", args: { sheet: root, libSymbol: R.symbol, kicad: R.kicad, at: { x: 101.6, y: 95.25 }, reference: "R1" } },
    { type: "wire.add", args: { sheet: root, a: { x: 114.3, y: 73.66 }, b: { x: 127, y: 73.66 } } },
    { type: "symbol.place", args: { sheet: root, libSymbol: R.symbol, kicad: R.kicad, at: { x: 127, y: 77.47 }, reference: "R2" } },
  ] as never })); // drawn and fitted again before the double click below aims at it
  const child = (await state(c)).sheets["U1.kicad_sch"]!;
  const lab = (t: string) => child.labels.find((l) => l.text === t)!.at;
  await c.call("dispatch", { commands: [
    { type: "symbol.place", args: { sheet: "U1.kicad_sch", libSymbol: R.symbol, kicad: R.kicad, at: { x: lab("MID").x, y: lab("MID").y + 3.81 }, reference: "R10" } },
    { type: "symbol.place", args: { sheet: "U1.kicad_sch", libSymbol: R.symbol, kicad: R.kicad, at: { x: lab("OUT").x, y: lab("OUT").y + 3.81 }, reference: "R11" } },
  ] as never });
  const nets = (await c.call("query.netlist", {})).nets;
  const netOf = (n: string) => nets.find((x) => x.nodes.includes(n));
  expect(netOf("R1.1")?.name).toBe("/U1/MID");
  expect(netOf("R1.1")?.nodes).toContain("R10.1");
  expect(netOf("R2.1")?.name).toBe("/U1/OUT");
  expect(netOf("R2.1")?.nodes).toContain("R11.1");
  expect(nets.some((n) => n.nodes.some((s) => s.startsWith("U1.")))).toBe(false);

  // Double-click it: descend into its schematic; back up with Alt+Backspace.
  const schematic = page.locator(".schematic").first();
  const rootPath = `/${p0.sheets[root]!.uuid}`, path = `${rootPath}/${x.uuid}`;
  await viewStill(page);
  const inBody = await toPage(page, { x: 98.5, y: 79 }); // the view fits again as parts are added
  await page.mouse.dblclick(inBody.x, inBody.y);
  await expect(schematic).toHaveAttribute("data-path", path);
  await page.keyboard.press("Alt+Backspace");
  await expect(schematic).toHaveAttribute("data-path", rootPath);

  // Right-click: explode it in place (D0081): its contents drawn inside the body.
  const body2 = await toPage(page, { x: 98.5, y: 79 });
  await page.mouse.click(body2.x, body2.y, { button: "right" });
  // The part's menu (n4): Open cell and Explode… (a part with a schematic behind it); then one toggle, every level (D0187).
  await expect(page.getByRole("menuitem", { name: "Open cell" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Explode…" }).click();
  await page.getByRole("dialog", { name: /Sub-sheet/ }).getByRole("button", { name: "Explode" }).click();
  await expect.poll(async () => ((await schematic.getAttribute("data-exploded")) ?? "").split(" ")).toContain(path);

  // The KiCad export: a sheet box, named in the report; KiCad's netlist matches (when kicad-cli is installed).
  const ex = await c.call("cell.export", {});
  expect(ex.changed?.map((ch) => [ch.reference, ch.how])).toEqual([["U1", "sheet"]]);
  expect(ex.changed?.[0]?.message).toMatch(/MID moved from inside the body/);
  if (ex.check) expect(ex.check.ok, ex.check.message).toBe(true);
  c.close();
});
