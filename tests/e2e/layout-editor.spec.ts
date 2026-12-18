/**
 * Zhinü's own layout editor in the browser (D0260–D0263), on KiCad's ecc83 demo: place by schematic from the
 * board view, the layer list with labelled 👁 Show / 👆 Select columns, drag a part, R rotates, Shift+F flips and F fits
 * (batch 27 e21, D0486), a person's own Flip key survives, find a
 * command (/) finds Rotate with its key, an agent's placement shows on the proposals card and Ctrl+Enter keeps it,
 * the key strip under the schematic too.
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
const agent: Actor = { kind: "agent", id: "e2e-agent", model: "claude-opus-5-5", provider: "anthropic (cloud)", onBehalfOf: "Ben" };
const DESIGN = ecc83("layout-editor"); // its own copy (demos.ts)

let me: Awaited<ReturnType<typeof connectSession>> | undefined;
let bot: Awaited<ReturnType<typeof connectSession>> | undefined;
/** Ben's Flip key is rebound in the first test: put back even when it fails before its own reset (one server for every spec). */
let flipRebound = false;
test.afterEach(async () => {
  if (flipRebound && me) await me.call("prefs.set", { prefs: { keymaps: { layout: {} } } }).catch(() => undefined);
  flipRebound = false;
  me?.close();
  bot?.close();
  me = bot = undefined;
});

const part = async (name: string) => {
  const s = await me!.call("layout.get", {});
  const top = s.layout!.cells.find((c) => c.name === s.layout!.top)!;
  return top.instances.find((i) => i.name === name)!;
};
/** Board mm → page px, from the 2D canvas's view (Board2D writes it to data-view). */
async function screenOf(page: Page, mm: { x: number; y: number }) {
  const canvas = page.locator(".layout-editor canvas.board-2d");
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number; flip: boolean };
  const box = (await canvas.boundingBox())!;
  return { x: box.x + (view.flip ? -mm.x : mm.x) * view.scale + view.ox, y: box.y + mm.y * view.scale + view.oy };
}

test("place ecc83 by schematic, drag, rotate, flip, and keep an agent's proposal", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  await me.call("cell.open", { id: DESIGN });
  await page.goto(`/?design=${encodeURIComponent(DESIGN)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await expect(page.locator(`.app[data-design="${DESIGN}"]`)).toBeVisible({ timeout: 30_000 });

  // The schematic's strip: words + keys, Ben's list.
  const schStrip = page.locator(".schematic .key-strip");
  await expect(schStrip).toContainText("Part");
  await expect(schStrip.getByRole("button", { name: /Wire\s*W/ })).toBeVisible();

  // No PCB layout window any more; the board view offers place by schematic.
  await expect(page.getByRole("button", { name: "PCB layout", exact: true })).toHaveCount(0);
  await openBoardViewer(page);
  const start = page.locator(".board-start");
  await expect(start).toBeVisible({ timeout: 30_000 });
  await start.getByRole("button", { name: "place by schematic" }).click();
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 60_000 });
  await expect.poll(async () => (await me!.call("layout.get", {})).layout?.cells.length ?? 0).toBeGreaterThan(5);

  // The layer list: labelled columns, an active layer.
  const layers = editor.getByRole("region", { name: "Layers" });
  await expect(layers).toContainText("👁 Show");
  await expect(layers).toContainText("👆 Select");
  await expect(layers.locator('.layout-layer.active[data-layer="F.Cu"]')).toBeVisible();
  await layers.locator('[data-layer="B.Cu"]').click();
  await expect(layers.locator('.layout-layer.active[data-layer="B.Cu"]')).toBeVisible();
  await layers.locator('[data-layer="F.Cu"]').click();

  // Drag R1 from its row beside the outline onto the board.
  await editor.locator("canvas.board-2d").dblclick({ position: { x: 5, y: 5 } }).catch(() => undefined);
  const r1 = await part("R1");
  const from = await screenOf(page, { x: r1.at.x / 1e6, y: r1.at.y / 1e6 });
  const to = await screenOf(page, { x: 20, y: 20 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 5 });
  await page.mouse.move(to.x, to.y, { steps: 5 });
  await page.mouse.up();
  await expect.poll(async () => (await part("R1")).at.x).not.toBe(r1.at.x);
  const moved = await part("R1");
  expect(Math.abs(moved.at.x / 1e6 - 20)).toBeLessThan(1.5);
  expect(Math.abs(moved.at.y / 1e6 - 20)).toBeLessThan(1.5);
  // The selection card, the schematic's look, where its card sits (e6, D0492).
  await expect(editor.locator(".layout-card")).toContainText("R1");

  // R rotates, Shift+F flips (the selected part; batch 27 e21, D0486); the strip shows them with their keys.
  const strip = editor.locator(".key-strip");
  await expect(strip.getByRole("button", { name: /Rotate\s*R/ })).toBeVisible();
  await page.keyboard.press("r");
  await expect.poll(async () => (await part("R1")).rotation).toBe(90);
  await page.keyboard.press("Shift+F");
  await expect.poll(async () => (await part("R1")).pcb?.side).toBe("bottom");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await part("R1")).pcb?.side).toBe("top");
  // F fits now (as in the schematic and Niulang) and flips nothing; the strip says Fit F.
  await expect(strip.getByRole("button", { name: /Fit\s*F/ })).toBeVisible();
  const canvas2d = editor.locator("canvas.board-2d");
  await page.keyboard.press("f");
  let fitted = "";
  await expect.poll(async () => {
    const v = (await canvas2d.getAttribute("data-view")) ?? "";
    const same = v === fitted;
    fitted = v;
    return same;
  }).toBe(true);
  const box2d = (await canvas2d.boundingBox())!;
  await page.mouse.move(box2d.x + box2d.width / 2, box2d.y + box2d.height / 2);
  await page.mouse.wheel(0, -400);
  await expect(canvas2d).not.toHaveAttribute("data-view", fitted);
  await page.keyboard.press("f");
  await expect(canvas2d).toHaveAttribute("data-view", fitted);
  expect((await part("R1")).pcb?.side).toBe("top");
  // A person's own key for Flip stays theirs.
  flipRebound = true;
  await me.call("prefs.set", { prefs: { keymaps: { layout: { flip: ["ctrl+alt+f"] } } } });
  // The page has the new key once its strip shows it: the prefs reach the page after prefs.set answers, and Ctrl+Alt+F
  // pressed before that is the Files window's key, not Flip (batch 32 e2e fixes 2).
  await expect(strip.getByRole("button", { name: /Flip side\s*Ctrl\+Alt\+F/ })).toBeVisible();
  await page.keyboard.press("Control+Alt+f");
  await expect.poll(async () => (await part("R1")).pcb?.side).toBe("bottom");
  await page.keyboard.press("Control+z");
  await expect.poll(async () => (await part("R1")).pcb?.side).toBe("top");
  await me.call("prefs.set", { prefs: { keymaps: { layout: {} } } });
  flipRebound = false;

  // Find a command, folded into the hotkey index (D0373): ? then words; the key is shown.
  await page.keyboard.press("Shift+?");
  const find = page.getByRole("dialog", { name: "Hotkeys" });
  await expect(find).toBeVisible();
  await find.getByLabel("Type what you want").fill("turn");
  await expect(find.getByRole("option").first()).toContainText("Rotate 90°");
  await expect(find.getByRole("option").first()).toContainText("R");
  await page.keyboard.press("Escape");
  await expect(find).toHaveCount(0);

  // An agent proposes a placement (the rule set): ghosts + rows with reasons; Ctrl+Enter keeps all.
  bot = await connectSession(RPC, agent, WebSocket as never, 20_000);
  await bot.call("cell.open", { id: DESIGN });
  await bot.call("layout.autoplace", { why: "e2e" });
  // The proposals card on the board lists them (the side panel's list went with e6, D0492).
  const props = editor.locator(".proposal-bar");
  await expect(props).toBeVisible({ timeout: 20_000 });
  await expect(props).toContainText("proposes");
  await expect(strip.getByRole("button", { name: /Keep all/ })).toBeVisible();
  await page.locator(".board-panel").screenshot({ path: "test-results/layout-editor-proposal.png" }).catch(() => undefined);
  const pending = (await me.call("layout.get", {})).proposals.flatMap((p) => p.parts.filter((x) => x.status === "pending"));
  await editor.locator("canvas.board-2d").click({ position: { x: 10, y: 10 }, button: "middle" });
  await editor.focus();
  await page.keyboard.press("Control+Enter");
  await expect.poll(async () => (await me!.call("layout.get", {})).proposals.length).toBe(0);
  const one = pending[0]!;
  expect((await part(one.name)).at).toEqual(one.at);
  await page.locator(".board-panel").screenshot({ path: "test-results/layout-editor.png" }).catch(() => undefined);
});

test("the same editor on a GF180MCU cell: a box on Metal1 with B, Flip is PCB only", async ({ page }) => {
  test.setTimeout(120_000);
  me = await connectSession(RPC, ben, WebSocket as never, 20_000);
  // A design of its own: a GF180 cell made on a shared fixture stayed its board for the specs after this one
  // (universal-draw's rc_filter board had no R1 any more; batch-12 merge).
  const { designId: D } = await me.call("cell.create", { name: `gf180 cell ${Date.now().toString(36)}` });
  await me.call("cell.open", { id: D });
  await me.call("layout.start", { from: "blank", technology: "gf180mcu", replace: true });
  await page.goto(`/?design=${encodeURIComponent(D)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 60_000 });
  await openBoardViewer(page);
  const editor = page.locator(".layout-editor");
  await expect(editor).toBeVisible({ timeout: 30_000 });
  await expect(editor.getByRole("region", { name: "Layers" })).toContainText("GF180MCU");
  await editor.getByRole("region", { name: "Layers" }).locator('[data-layer="Metal1"]').click();
  // B, then drag a box.
  const canvas = editor.locator("canvas.board-2d");
  const box = (await canvas.boundingBox())!;
  // (The layer row click above made the editor the one that takes keys.)
  await page.keyboard.press("b");
  await expect(editor.locator(".layout-hud")).toContainText("Box");
  await expect(editor.locator(".key-strip")).toContainText("Box");
  await page.mouse.move(box.x + box.width / 2 - 40, box.y + box.height / 2 - 20);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 40, box.y + box.height / 2 + 20, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => {
    const s = await me!.call("layout.get", {});
    return s.layout!.cells.find((c) => c.name === s.layout!.top)!.shapes.filter((x) => x.layer === "Metal1").length;
  }).toBe(1);
  // Flip needs a board.
  await page.keyboard.press("Escape");
  await page.keyboard.press("Shift+?");
  await page.getByLabel("Type what you want").fill("flip");
  await expect(page.getByRole("dialog", { name: "Hotkeys" }).getByRole("option").first()).toContainText("PCB only");
  await page.keyboard.press("Escape");
});
