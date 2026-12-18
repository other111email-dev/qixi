/**
 * The symbol editor from the Library view (batch 10 item 8, D0233; its window rebuilt from the Draw tools in batch 32
 * g3, D0507). Ben, 2026-11-26: "might as well make a symbol editor?". New cell: a dual op amp from Paste pins… in
 * the canvas's right-click menu (units A, B and a power unit), saved. Edit: a switch drawn with a pin in the middle of
 * its body (each pin: a click, its name, Enter), undo walking back a step. Update parts: an existing cell's symbol
 * edited (a pin moved by its stick) and the placed part updated, its wire following. Parts are TEST DATA. What it
 * changes on the shared server (Workspace and Recent) is put back in afterEach.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, parsePinTable, pinLocation, type Prefs, type SessionClient, symbolFromPinTable } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const DUAL = "1 OUTA output A\n2 -INA input A\n3 +INA input A\n4 V- power\n5 +INB input B\n6 -INB input B\n7 OUTB output B\n8 V+ power";

/** A point of the drawing (library mm, y up) on the page, from the svg's data-view. */
async function onDrawing(page: Page, p: { x: number; y: number }) {
  const svg = page.locator(".sym-window").getByRole("img", { name: "Symbol drawing" });
  await svg.scrollIntoViewIfNeeded();
  const box = (await svg.boundingBox())!;
  const v = JSON.parse((await svg.getAttribute("data-view"))!) as { x: number; y: number; w: number; h: number };
  const k = Math.min(box.width / v.w, box.height / v.h);
  const ox = box.x + (box.width - v.w * k) / 2, oy = box.y + (box.height - v.h * k) / 2;
  return { x: ox + (p.x - v.x) * k, y: oy + (-p.y - v.y) * k };
}
let prefsBefore: Prefs | undefined;
test.afterEach(async () => {
  if (!prefsBefore) return;
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c.close();
  prefsBefore = undefined;
});
const cellOf = async (c: SessionClient, library: string, cell: string) => (await c.call("libraries.cell", { library, cell })).cell;

test("symbol editor: new cell from a pin table, a drawn switch with undo, edit a cell and update its parts", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const lib = `sym-${Date.now().toString(36)}`;
  prefsBefore = await c.call("prefs.get", {});
  try {
    const made = await c.call("cell.create", { name: "symbol-editor-e2e" });
    await c.call("libraries.create", { name: lib });
    await c.call("dispatch", { commands: { type: "libraries.setStack", args: { stack: [{ library: lib, policy: "prefer" }, { library: "generic", policy: "prefer" }] } } });
    await page.goto(`/?design=${encodeURIComponent(made.designId)}`);
    await expect(page.locator(".conn-live")).toBeVisible();
    await page.getByRole("button", { name: "Library", exact: true }).click();
    const view = page.getByLabel("Library view");
    await view.getByLabel("Library", { exact: true }).locator(`[data-library="${lib}"]`).click();

    // New cell: a dual op amp from its pin table.
    await view.getByLabel("Cell", { exact: true }).getByRole("button", { name: "＋ New cell" }).click();
    const ed = page.locator(".sym-window");
    await expect(ed).toBeVisible();
    // It opens as a tile under the design; drawing by mouse is easier with the whole window.
    await page.locator(".dv-groupview", { has: ed }).getByRole("button", { name: "Maximise" }).click();
    await ed.getByLabel("Cell name").fill("TEST-DUAL");
    await ed.getByLabel("Kind").selectOption("opamp");
    // Paste pins… in the canvas's right-click menu (D0233's "pin table in, box out", D0507).
    await ed.getByRole("img", { name: "Symbol drawing" }).click({ button: "right" });
    await ed.getByRole("menuitem", { name: "Paste pins…" }).click();
    await ed.getByLabel("Pin table").fill(DUAL);
    await ed.getByRole("button", { name: "Add the box" }).click();
    await expect(ed.getByRole("group", { name: "Unit" }).getByRole("button", { name: "C", exact: true })).toBeVisible();
    await expect(ed.getByRole("status", { name: "Symbol status" })).toContainText("Checks pass ✓");
    await ed.getByRole("button", { name: `Save as ${lib}:TEST-DUAL` }).click();
    await expect(ed.getByRole("status", { name: "Symbol status" })).toContainText(`Saved ${lib}:TEST-DUAL`);
    expect((await cellOf(c, lib, "TEST-DUAL")).symbol.unitCount).toBe(3);

    // A switch drawn by hand: a line body and a pin in the middle; undo takes back the last pin.
    await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-symbol-editor", { detail: { new: true, name: "TEST-SW3" } })));
    await ed.getByLabel("Cell name").fill("TEST-SW3");
    // Line is in the Shapes menu, as on the Draw toolbar.
    await ed.getByRole("button", { name: /^Shapes/ }).click();
    await ed.getByRole("menuitemradio", { name: "Line" }).click();
    const a = await onDrawing(page, { x: -2.54, y: 0 }), b = await onDrawing(page, { x: 2.54, y: 2.54 });
    await page.mouse.move(a.x, a.y);
    await page.mouse.down();
    await page.mouse.move(b.x, b.y, { steps: 5 });
    await page.mouse.up();
    await ed.getByRole("button", { name: "Pin", exact: true }).click();
    for (const [p, name] of [[{ x: -5.08, y: 0 }, "P1"], [{ x: 5.08, y: 0 }, "P2"], [{ x: 0, y: 1.27 }, "C"], [{ x: 10.16, y: 10.16 }, "X"]] as const) {
      const q = await onDrawing(page, p);
      await page.mouse.click(q.x, q.y);
      await page.keyboard.type(name);
      await page.keyboard.press("Enter");
    }
    await expect(ed.locator('[data-pin="4"]')).toHaveCount(1);
    await ed.getByRole("button", { name: "Undo" }).click();
    await expect(ed.locator('[data-pin="4"]')).toHaveCount(0);
    await ed.getByRole("button", { name: `Save as ${lib}:TEST-SW3` }).click();
    await expect(ed.getByRole("status", { name: "Symbol status" })).toContainText(`Saved ${lib}:TEST-SW3`);
    const sw = (await cellOf(c, lib, "TEST-SW3")).symbol;
    expect(sw.pins.map((p) => [p.name, p.at.x, p.at.y])).toEqual([["P1", -5.08, 0], ["P2", 5.08, 0], ["C", 0, 1.27]]);

    // Edit an existing cell's symbol and update the part that uses it.
    const sym = symbolFromPinTable(parsePinTable("1 IN input\n2 OUT output\n3 GND power"), { name: "TEST-BUF" });
    await c.call("libraries.saveSymbol", { library: lib, cell: "TEST-BUF", symbol: sym, kind: "ic" });
    await c.call("libraries.place", { library: lib, cell: "TEST-BUF", at: { x: 101.6, y: 76.2 } });
    const p0 = (await c.call("state.get", {}))!.project;
    const out = pinLocation(p0, "U1", "2")!.at;
    await c.call("dispatch", { commands: [{ type: "wire.add", args: { sheet: p0.rootFile, a: out, b: { x: out.x + 10.16, y: out.y } } }] as never });
    // Back to the tiled layout, then the Library tab, which shares the editor's tile.
    await page.locator(".dv-groupview", { has: ed }).getByRole("button", { name: "Maximise" }).click();
    await page.locator(".dv-tab", { hasText: "Library" }).click();
    await view.getByLabel("Cell", { exact: true }).locator('[data-cell="TEST-BUF"]').click();
    await view.getByRole("button", { name: "Edit symbol" }).click();
    await expect(ed.locator('[data-pin="2"]')).toHaveCount(1);
    // Move OUT 2.54 mm right by dragging its stick (dragging its square would draw the stick, D0507).
    await ed.getByRole("button", { name: "Select", exact: true }).click();
    const out2 = sym.pins.find((p) => p.number === "2")!;
    const a2 = (out2.angle * Math.PI) / 180;
    const onStick = { x: out2.at.x + Math.cos(a2) * out2.length / 2, y: out2.at.y + Math.sin(a2) * out2.length / 2 };
    const from = await onDrawing(page, onStick), to = await onDrawing(page, { x: onStick.x + 2.54, y: onStick.y });
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move(to.x, to.y, { steps: 5 });
    await page.mouse.up();
    await ed.getByRole("button", { name: "Save TEST-BUF" }).click();
    await ed.getByRole("button", { name: "Update U1" }).click();
    await expect.poll(async () => pinLocation((await c.call("state.get", {}))!.project, "U1", "2")!.at.x).toBeCloseTo(out.x + 2.54, 3);
    const p1 = (await c.call("state.get", {}))!.project;
    const now = pinLocation(p1, "U1", "2")!.at;
    expect(Object.values(p1.sheets)[0]!.wires.some((w) => [w.a, w.b].some((e) => Math.abs(e.x - now.x) < 1e-6 && Math.abs(e.y - now.y) < 1e-6))).toBe(true);
  } finally {
    c.close();
  }
});
