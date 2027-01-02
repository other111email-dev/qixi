/**
 * A part's texts dragged on their own (D0584), with the mouse and with a finger: the part stays, the text goes, drawn
 * live; a click still selects the part, Esc and a selection of several parts do what they did, O puts the texts back.
 * And a label dragged by itself stays on its wire.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, fieldBox, genericLibrary, placeCell, type Project, type SessionClient, type SheetDoc, unshareLibSymbols } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
type P = { x: number; y: number };

async function sheet(c: SessionClient): Promise<SheetDoc> {
  const st = (await c.call("state.get", {}))!;
  const p = (st.libSymbols ? unshareLibSymbols(st.project, st.libSymbols) : st.project) as Project;
  return p.sheets[p.rootFile] as SheetDoc;
}
const part = async (c: SessionClient, id: string) => (await sheet(c)).symbols.find((s) => s.uuid === id)!;

/** R1 lying on a wire named vout, R2 standing, and a ground whose name has a wire over it: texts where Qixi put them before. */
async function design(name: string) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  const made = await c.call("cell.create", { name });
  const root = (await c.call("state.get", {}))!.project.rootFile;
  const put = async (cell: string, at: P, rotation = 0) => {
    const p = placeCell(genericLibrary(), genericLibrary().cells[cell]!, cell === "R" ? { parameters: { value: "10K" } } : {});
    const r = await c.call("dispatch", { commands: { type: "libraries.place", args: { sheet: root, libSymbol: p.symbol, at, rotation, fields: p.fields, binding: p.binding } } as never });
    return r.created[0]!;
  };
  const r1 = await put("R", { x: 101.6, y: 76.2 }, 90), r2 = await put("R", { x: 127, y: 88.9 }), gnd = await put("GND", { x: 114.3, y: 86.36 });
  const wire = (a: P, b: P) => ({ type: "wire.add", args: { sheet: root, a, b } });
  const text = (uuid: string, name: string, at: P) => ({ type: "symbol.moveField", args: { uuid, name, at } });
  await c.call("dispatch", { commands: [
    wire({ x: 105.41, y: 76.2 }, { x: 127, y: 76.2 }), wire({ x: 127, y: 76.2 }, { x: 127, y: 85.09 }), wire({ x: 114.3, y: 76.2 }, { x: 114.3, y: 86.36 }),
    wire({ x: 104.14, y: 91.44 }, { x: 121.92, y: 91.44 }),
    { type: "label.add", args: { sheet: root, kind: "local", text: "vout", at: { x: 116.84, y: 76.2 } } },
    text(r1, "Reference", { x: 101.6, y: 69.85 }), text(r1, "Value", { x: 101.6, y: 72.39 }), text(gnd, "Value", { x: 114.3, y: 91.44 }),
  ] as never });
  return { c, designId: made.designId, r1, r2, gnd };
}

async function open(page: Page, designId: string) {
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".app[data-design]")).toBeVisible({ timeout: 15_000 });
  const canvas = page.locator("canvas.viewer").first();
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  return canvas;
}
async function toPage(page: Page, p: P): Promise<P> {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}
const middle = (s: SheetDoc["symbols"][number], name: string): P => {
  const b = fieldBox(s, s.fieldStyles[name]!, s.fields[name]!);
  return { x: (b.min.x + b.max.x) / 2, y: (b.min.y + b.max.y) / 2 };
};
const shot = async (page: Page, name: string) => {
  const dir = process.env["ZHINU_E2E_SHOTS"];
  if (dir) await page.screenshot({ path: `${dir}/${name}.png` });
};

test("mouse: a text moves alone, live; Esc puts it back; a click selects the part; O places them close and clear", async ({ page }) => {
  const { c, designId, r1, r2, gnd } = await design("field-texts-mouse");
  const canvas = await open(page, designId);
  await shot(page, "1-before");
  const before = await part(c, r1), val = await toPage(page, middle(before, "Value"));
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number };

  // Esc while dragging: nothing changed.
  await page.mouse.move(val.x, val.y);
  await page.mouse.down();
  await page.mouse.move(val.x + 5 * v.scale, val.y + 5 * v.scale, { steps: 5 });
  await expect.poll(async () => canvas.getAttribute("data-drag-text")).toContain('"Value"');
  const mid = JSON.parse((await canvas.getAttribute("data-drag-text"))!) as { at: P };
  expect(Math.hypot(mid.at.x - 106.6, mid.at.y - 77.39)).toBeLessThan(0.6);
  await shot(page, "2-dragging");
  await page.keyboard.press("Escape");
  await page.mouse.up();
  expect(await part(c, r1)).toEqual(before);

  // Dragged and dropped: that text only, in one undo step.
  await page.mouse.move(val.x, val.y);
  await page.mouse.down();
  await page.mouse.move(val.x, val.y + 1.27 * v.scale, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await part(c, r1)).fieldStyles["Value"]!.at).toEqual({ x: 101.6, y: 73.66 });
  const s = await part(c, r1);
  expect([s.at, s.fieldStyles["Reference"]]).toEqual([before.at, before.fieldStyles["Reference"]]);
  await expect(page.locator(".panel.info h2", { hasText: "R1" })).toBeVisible();
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await part(c, r1)).fieldStyles["Value"]!.at).toEqual({ x: 101.6, y: 72.39 });

  // A plain click on a text selects its part and moves nothing.
  const r2Value = await toPage(page, middle(await part(c, r2), "Value"));
  await page.mouse.click(r2Value.x, r2Value.y);
  await expect(page.locator(".panel.info h2", { hasText: "R2" })).toBeVisible();
  const r2was = await part(c, r2);
  expect(r2was.fieldsAutoplaced).toBe(true);

  // O on all of them: close to the part, and the ground's name clear of the wire.
  await page.keyboard.press("Escape");
  for (const [i, id] of [r1, gnd].entries()) {
    const at = await toPage(page, middle(await part(c, id), "Value"));
    await page.keyboard.down("Shift");
    await page.mouse.click(at.x, at.y + (i ? 5 : 0)); // beside the wire that runs through GND
    await page.keyboard.up("Shift");
  }
  await page.keyboard.press("o");
  await expect.poll(async () => (await part(c, r1)).fieldStyles["Value"]!.at).toEqual({ x: 101.6, y: 73.66 });
  expect((await part(c, r1)).fieldStyles["Reference"]!.at.y).toBeCloseTo(71.755, 3);
  await expect.poll(async () => middle(await part(c, gnd), "Value").x).toBeGreaterThan(115);
  await page.keyboard.press("Escape");
  await shot(page, "3-after-O");

  // Two parts selected: a drag on a text moves both whole.
  const p1 = await part(c, r1);
  const a = await toPage(page, middle(p1, "Value")), b = await toPage(page, middle(r2was, "Value"));
  await page.mouse.click(a.x, a.y);
  await page.keyboard.down("Shift");
  await page.mouse.click(b.x, b.y);
  await page.keyboard.up("Shift");
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(a.x, a.y + 2.54 * v.scale, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => (await part(c, r1)).at.y).toBeCloseTo(78.74, 3);
  expect((await part(c, r2)).at.y).toBeCloseTo(91.44, 3);
  expect((await part(c, r1)).fieldStyles["Value"]!.at.y - p1.fieldStyles["Value"]!.at.y).toBeCloseTo(2.54, 3);
  c.close();
});

test("mouse: a label dragged by itself slides along its wire and stays on it", async ({ page }) => {
  const { c, designId } = await design("field-texts-label");
  const canvas = await open(page, designId);
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number };
  const from = await toPage(page, { x: 118.5, y: 75.4 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x - 5.08 * v.scale, from.y - 8 * v.scale, { steps: 6 });
  await page.mouse.up();
  await expect.poll(async () => (await sheet(c)).labels[0]!.at).toEqual({ x: 111.76, y: 76.2 });
  expect((await sheet(c)).wires).toHaveLength(4);
  c.close();
});

test("mouse: Ctrl+drag on a text takes the whole part; in View only a text doesn't move", async ({ page }) => {
  const { c, designId, r2 } = await design("field-texts-whole");
  const canvas = await open(page, designId);
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number };
  const was = await part(c, r2);
  const drag = async (by: P) => {
    const at = await toPage(page, middle(await part(c, r2), "Value"));
    await page.mouse.move(at.x, at.y);
    await page.mouse.down();
    await page.mouse.move(at.x + by.x * v.scale, at.y + by.y * v.scale, { steps: 5 });
    await page.mouse.up();
  };
  await page.keyboard.down("Control");
  await drag({ x: 5.08, y: 0 });
  await page.keyboard.up("Control");
  await expect.poll(async () => (await part(c, r2)).at.x).toBeCloseTo(was.at.x + 5.08, 3);
  const moved = await part(c, r2);
  expect(moved.fieldStyles["Value"]!.at.x - was.fieldStyles["Value"]!.at.x).toBeCloseTo(5.08, 3);

  await page.getByRole("button", { name: "View only" }).first().click();
  await drag({ x: 0, y: 5.08 });
  await expect(canvas).toHaveAttribute("data-view", /scale/);
  expect(await part(c, r2)).toEqual(moved);
  c.close();
});

test.describe("finger", () => {
  test.use({ viewport: { width: 393, height: 851 }, hasTouch: true, isMobile: true });
  test("a finger on a text pans; after a tap on it, it drags that text", async ({ page }) => {
    const { c, designId, r1 } = await design("field-texts-touch");
    const canvas = await open(page, designId);
    const cdp = await page.context().newCDPSession(page);
    const swipe = async (a: P, by: P) => {
      const at = (k: number) => [{ x: a.x + by.x * k, y: a.y + by.y * k }];
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0) });
      for (let i = 1; i <= 6; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(i / 6) });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    };
    // Close enough to read: two fingers apart round R1.
    const near = await toPage(page, { x: 101.6, y: 73 });
    for (let k = 0; k < 2; k++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: near.x - 30, y: near.y, id: 1 }, { x: near.x + 30, y: near.y, id: 2 }] });
      for (let i = 1; i <= 5; i++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: near.x - 30 - i * 6, y: near.y, id: 1 }, { x: near.x + 30 + i * 6, y: near.y, id: 2 }] });
      await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    }
    const was = await part(c, r1);
    const view0 = await canvas.getAttribute("data-view");
    const val = async () => toPage(page, middle(await part(c, r1), "Value"));
    await swipe(await val(), { x: 20, y: 30 });
    await expect(canvas).not.toHaveAttribute("data-view", view0!);
    expect(await part(c, r1)).toEqual(was);

    const t = await val();
    await page.touchscreen.tap(t.x, t.y);
    await expect(page.locator(".panel.info h2", { hasText: "R1" })).toBeVisible();
    const scale = (JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number }).scale;
    await swipe(await val(), { x: 7.62 * scale, y: 0 });
    await expect.poll(async () => (await part(c, r1)).fieldStyles["Value"]!.at).toEqual({ x: 109.22, y: 72.39 });
    expect((await part(c, r1)).at).toEqual(was.at);
    await shot(page, "4-phone");
    c.close();
  });
});
