/**
 * The web app in a real browser: layout, hotkey list, sheets from the file
 * browser, lasso selection, mouse drag with wires following, placing and
 * pasting parts, no-connect flags, new design + KiCad export, and an agent's
 * proposal kept with a key. Results are checked through the live session,
 * the same way agents see the design.
 */
import { byCell, cellIdRe } from "./cell-id.ts";
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { pickDesign } from "./design-picker.ts";
import { andDrawn } from "./view-settled.ts";
import { addKicadOriginal, resetExplorerRoots } from "./explorer-roots.ts";
import { HAS_KICAD_SYMBOLS, NO_KICAD_SYMBOLS } from "./standalone.ts";
import { ask } from "./ask.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const session = (actor: Actor = ben) => connectSession(RPC, actor, WebSocket as never);

/** Where a sheet point (mm) is on the page, from the canvas's current view. */
async function toPage(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * view.scale + view.ox, y: box.y + p.y * view.scale + view.oy };
}

/** Move, let the view see the hover (placing and flags follow the pointer), then click: as a hand would. */
async function hoverClick(page: Page, p: { x: number; y: number }) {
  await page.mouse.move(p.x, p.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.mouse.click(p.x, p.y);
}

/** A cell that opens is fitted twice, up to half a second apart, and Home fits it again: go on once the view stands still. */
async function viewStands(page: Page) {
  let view: string | null = "";
  await expect.poll(async () => { const was = view; view = await page.locator("canvas.viewer").first().getAttribute("data-view"); return view === was; }, { intervals: [600] }).toBe(true);
}
async function open(page: Page, design: string) {
  await page.goto(`/?design=${encodeURIComponent(design)}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  // The session is shared: wait until it has switched to this design.
  const watcher = await session();
  await expect.poll(async () => (await watcher.call("state.get", {}))?.designId, { timeout: 15_000 }).toMatch(cellIdRe(design));
  watcher.close();
  // …and the page shows it.
  await expect(page.locator(`.app${byCell("data-design", design)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await viewStands(page);
  // Zoom in so parts are big enough to hit.
  const c = page.locator("canvas.viewer").first();
  const b = (await c.boundingBox())!;
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.keyboard.press("Home");
}

test.afterEach(resetExplorerRoots);

const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project;
const symbolsOf = async (c: SessionClient) => Object.values((await state(c)).sheets).flatMap((d) => d.symbols);

test("default layout: files, schematic and chat with the built-in welcome; ? lists hotkeys", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  await expect(page.locator(".dv-tab", { hasText: "Files" })).toBeVisible();
  await expect(page.locator(".dv-tab", { hasText: "Chat" })).toBeVisible();
  await expect(page.locator(".dv-tab", { hasText: "Agents" })).toHaveCount(0);
  await expect(page.locator(".chat-welcome")).toContainText("Welcome to Zhinü");
  // A fresh install has no chat model yet: the welcome still shows, and says how to pick one.
  await expect(page.locator(".chat-welcome")).toContainText("first choose a model");
  await page.locator("canvas.viewer").click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Shift+?");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toContainText("Draw a wire");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog", { name: "Hotkeys" })).toHaveCount(0);
});

test("sheet files open as their schematic, or as text from the right-click menu (D0072)", async ({ page }) => {
  test.skip(!existsSync("/usr/share/kicad/demos/complex_hierarchy"), "KiCad demos not installed");
  await open(page, "demo/complex_hierarchy");
  // The sheet files are under the KiCad original, a right-click away since the knowledge base became the only default root (D0448).
  await addKicadOriginal(page);
  const sheet = page.locator(".tree-file", { hasText: "ampli_ht.kicad_sch" });
  // Used twice in the hierarchy: the menu offers each copy.
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as schematic: ampli_ht_horizontal" }).click();
  await expect(page.locator('.win-row[data-kind="schematic"] .win-cell-page', { hasText: "ampli_ht_horizontal" }).first()).toBeVisible(); // the page is in the white row's pill (D0470)
  await sheet.click({ button: "right" });
  await page.getByRole("menuitem", { name: "Open as JSON" }).click();
  await expect(page.locator(".dv-tab", { hasText: "ampli_ht.kicad_sch" })).toBeVisible();
  // A plain click opens the first copy as a schematic.
  await sheet.click();
  await expect(page.locator('.win-row[data-kind="schematic"] .win-cell-page', { hasText: "ampli_ht_vertical" }).first()).toBeVisible(); // the page is in the white row's pill (D0470)
});

test("a mouse drag moves a part with its wires following, and the circuit stays the same", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  const r1 = (await symbolsOf(c)).find((s) => s.fields.Reference === "R1")!;
  const nets0 = (await c.call("query.netlist", {})).nets.map((n) => n.nodes.sort().join(" ")).sort();

  // Drag R1 by the mouse: wires follow and stay orthogonal; the circuit is unchanged.
  const from = await toPage(page, r1.at);
  const to = await toPage(page, { x: r1.at.x + 5.08, y: r1.at.y - 7.62 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect.poll(async () => (await symbolsOf(c)).find((s) => s.uuid === r1.uuid)!.at).toEqual({ x: r1.at.x + 5.08, y: r1.at.y - 7.62 });
  const nets1 = (await c.call("query.netlist", {})).nets.map((n) => n.nodes.sort().join(" ")).sort();
  expect(nets1).toEqual(nets0);
  for (const w of Object.values((await state(c)).sheets)[0]!.wires) expect(w.a.x === w.b.x || w.a.y === w.b.y).toBe(true);
  c.close();
});

test("lasso around a part selects it (and only it)", async ({ page }) => {
  await open(page, "fixture/label_on_wire");
  const c = await session();
  // A box is the default selection shape since batch 14 (D0329); the lasso is a preference.
  await c.call("prefs.set", { prefs: { selectShape: "lasso" } });
  const sym = (await symbolsOf(c)).find((s) => !s.libId.startsWith("power:"))!;
  // Bring the part to the middle of the canvas first (middle-drag pans): fitted, it can sit so near the edge
  // that the loop's corner would start outside the canvas (it did once the key strip made the canvas shorter).
  await viewStands(page); // Home's fit and the changed setting, or the pan starts from the old view
  const at0 = await toPage(page, sym.at);
  const box = (await page.locator("canvas.viewer").first().boundingBox())!;
  await page.mouse.move(at0.x, at0.y);
  await page.mouse.down({ button: "middle" });
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up({ button: "middle" });
  const ctr = await toPage(page, sym.at);
  expect(Math.abs(ctr.y - (box.y + box.height / 2))).toBeLessThan(5);
  const scale = JSON.parse((await page.locator("canvas.viewer").first().getAttribute("data-view"))!).scale as number;
  const rx = 8 * scale, ry = 9 * scale;
  await page.mouse.move(ctr.x - rx, ctr.y - ry); // top-left corner of the loop: empty space
  await page.mouse.down();
  for (const [x, y] of [[rx, -ry], [rx, ry], [-rx, ry], [-rx, -ry]] as const) await page.mouse.move(ctr.x + x, ctr.y + y, { steps: 6 });
  await page.mouse.up();
  await expect(page.locator("aside.panel h2")).toHaveText(sym.annotations[0]!.reference);
  await c.call("prefs.set", { prefs: { selectShape: "box" } });
  c.close();
});

test("new design: place a part (A), paste a copy, put a no-connect flag (Q), export to KiCad", async ({ page }) => {
  test.skip(!HAS_KICAD_SYMBOLS, NO_KICAD_SYMBOLS);
  await open(page, "fixture/rc_filter");
  await pickDesign(page, "__add__"); // the Add a cell form, New (d9, D0471)
  await page.getByLabel("Cell name").fill("E2E board");
  await page.getByLabel("Cell name").press("Enter");
  await expect(page).toHaveURL(/[?&]design=e2e-board(?:&|$)/);
  const c = await session();
  const canvas = page.locator("canvas.viewer").first();
  await canvas.click({ position: { x: 20, y: 20 } });

  // A: choose a resistor and place it.
  await page.keyboard.press("a");
  await page.getByLabel("Search parts").fill("Device:R");
  await expect(page.locator(".chooser-item").first()).toContainText("Device:R");
  await page.keyboard.press("Enter");
  // The symbol is on the pointer: until it has come, the list is still open.
  await expect(page.locator(".hint", { hasText: "Placing Device:R" })).toBeVisible();
  const spot = await toPage(page, { x: 101.6, y: 76.2 });
  // The page fits itself again round the part: the next aim waits until it has drawn that.
  await andDrawn(page, async () => {
    await hoverClick(page, spot);
    await expect.poll(async () => (await symbolsOf(c)).length).toBe(1);
  });

  // Select it, copy, paste beside it.
  const r1 = (await symbolsOf(c))[0]!;
  const at = await toPage(page, r1.at);
  await page.mouse.click(at.x, at.y);
  await page.keyboard.press("Control+c");
  await page.keyboard.press("Control+v");
  const there = await toPage(page, { x: r1.at.x + 12.7, y: r1.at.y });
  await hoverClick(page, there);
  await expect.poll(async () => (await symbolsOf(c)).map((s) => s.annotations[0]!.reference).sort()).toEqual(["R1", "R2"]);

  // Q: a no-connect flag on R1's pin 1 (top end at y - 3.81).
  await page.keyboard.press("Escape");
  await page.keyboard.press("q");
  // Wait for the mode, as a person sees its hint, before clicking (under load the click can otherwise come first).
  await expect(page.locator(".hint", { hasText: "No-connect: click a pin" })).toBeVisible();
  const pin = await toPage(page, { x: r1.at.x, y: r1.at.y - 3.81 });
  await hoverClick(page, pin);
  await expect.poll(async () => Object.values((await state(c)).sheets)[0]!.noConnects.length).toBe(1);
  await page.keyboard.press("Escape");

  // R turns R1; its reference and value are placed beside it again (D0048).
  const before = (await symbolsOf(c)).find((s) => s.uuid === r1.uuid)!;
  expect(before.fieldsAutoplaced).toBe(true);
  const body = await toPage(page, before.at);
  await page.mouse.move(body.x, body.y);
  await page.mouse.click(body.x, body.y);
  await page.keyboard.press("r");
  await expect.poll(async () => (await symbolsOf(c)).find((s) => s.uuid === r1.uuid)!.rotation).toBe(90);
  const turned = (await symbolsOf(c)).find((s) => s.uuid === r1.uuid)!;
  expect(turned.fieldStyles["Reference"]!.at).not.toEqual(before.fieldStyles["Reference"]!.at);
  // Horizontal now: the labels sit above it, centred on the part.
  expect(turned.fieldStyles["Reference"]!.at.y).toBeLessThan(turned.at.y);
  expect(Math.abs(turned.fieldStyles["Reference"]!.at.x - turned.at.x)).toBeLessThan(0.01);
  await page.keyboard.press("Escape");

  // Export: Ctrl+Shift+E, checked by kicad-cli when installed.
  await page.keyboard.press("Control+Shift+E");
  await expect(page.locator(".toast")).toContainText(/Exported to .*e2e-board\.kicad_pro/);
  c.close();
});

test("an agent's edit shows as a proposal; Ctrl+Enter keeps it", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const agent = await session({ kind: "agent", id: "e2e-agent", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" });
  const doc = Object.values((await state(agent)).sheets)[0]!;
  await agent.call("dispatch", { commands: { type: "wire.add", args: { sheet: doc.file, a: { x: 50.8, y: 50.8 }, b: { x: 76.2, y: 50.8 } } } as never, why: "a test wire" });
  await expect(page.locator(".proposal-bar")).toContainText(/(test|e2e)-model proposes 1 change: 1 added/); // the name is the agent id's model as first seen; other specs use the same id with e2e-model
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+Enter");
  await expect(page.locator(".proposal-bar")).toHaveCount(0);
  const p = Object.values((await state(agent)).proposals).find((x) => x.agent === "e2e-agent")!;
  expect(p.changes[0]!.decision).toMatchObject({ status: "accepted", by: "Ben" });
  agent.close();
});

/**
 * Leave rc_filter as it was, pass or fail (batch 29 c1): the run shares it, and the "Power supply" box this test draws
 * was a second page for every later spec (delete-select and pins worked around it; workspace-add-cell's "reused p2"
 * found nothing). Its boxes go through the command API (`object.delete`, KiCad's Delete on a sheet symbol), so a
 * failure midway (or a retry) can't leave one either; the page list then has rc_filter's one page again.
 */
let drewBox = false;
test.afterEach(async () => {
  if (!drewBox) return;
  drewBox = false;
  const c = await session();
  try {
    await c.call("cell.open", { id: "fixture/rc_filter" });
    const boxes = Object.values((await state(c)).sheets).flatMap((d) => d.sheets.map((b) => b.uuid));
    for (const uuid of boxes) await c.call("dispatch", { commands: { type: "object.delete", args: { uuid } } as never });
    await expect.poll(async () => (await c.call("cell.pages", { id: "fixture/rc_filter" })).pages.length).toBe(1);
  } finally {
    c.close();
  }
});

test("S draws a sub-sheet box and names it; H with the box selected adds a pin on it (D0049)", async ({ page }) => {
  drewBox = true;
  await open(page, "fixture/rc_filter");
  const c = await session();
  const canvas = page.locator("canvas.viewer").first();
  // Under load, windows can still be opening (the chat) and the view refitting: wait until the schematic's
  // window and view stay the same for a moment, so the corners are computed for where they'll be clicked.
  const layout = async () => JSON.stringify([await canvas.boundingBox(), await canvas.getAttribute("data-view")]);
  let last = "";
  await expect.poll(async () => {
    const now = await layout();
    const same = now === last;
    last = now;
    return same;
  }, { intervals: [400], timeout: 20_000 }).toBe(true);
  await canvas.click({ position: { x: 20, y: 20 } });
  await page.keyboard.press("s");
  // A box in the middle of the window, small enough that both corners are on screen whatever the window's size
  // (the schematic shares the screen with other windows since D0079).
  const snap = (v: number) => Math.round(v / 2.54) * 2.54;
  const cv = (await canvas.boundingBox())!;
  const view = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  const size = { x: snap(Math.min(25.4, (cv.width * 0.3) / view.scale)), y: snap(Math.min(20.32, (cv.height * 0.3) / view.scale)) };
  const a = { x: snap((cv.width * 0.35 - view.ox) / view.scale), y: snap((cv.height * 0.4 - view.oy) / view.scale) };
  const b = { x: a.x + size.x, y: a.y + size.y };
  // Glide to each corner as a hand does (the box preview follows); two instant clicks can arrive under load
  // close enough together to read as a double-click rather than two corners.
  for (const p of [a, b]) {
    const q = await toPage(page, p);
    await page.mouse.move(q.x, q.y, { steps: 10 });
    await page.mouse.click(q.x, q.y);
  }
  await page.getByLabel("Sheet name").fill("Power supply");
  await page.getByLabel("Sheet name").press("Enter");
  const root = async () => Object.values((await state(c)).sheets).find((d) => d.sheets.length)!;
  await expect.poll(async () => (await state(c)).sheets["Power supply.kicad_sch"] !== undefined).toBe(true);
  const box = (await root()).sheets[0]!;
  expect(box.name).toBe("Power supply");
  expect(box.at.x).toBeCloseTo(a.x, 3);
  expect(box.at.y).toBeCloseTo(a.y, 3);
  expect(box.size.x).toBeCloseTo(size.x, 3);

  // The new box is selected: H asks for a pin name and puts the pin on its left edge.
  await expect(page.getByRole("heading", { name: "Power supply" })).toBeVisible();
  await page.keyboard.press("h");
  await page.getByLabel("Pin name").fill("VIN");
  await page.getByLabel("Pin name").press("Enter");
  await expect.poll(async () => (await root()).sheets[0]!.pins.map((p) => p.name)).toEqual(["VIN"]);
  expect((await root()).sheets[0]!.pins[0]!.at.x).toBeCloseTo(a.x, 3);
  expect((await root()).sheets[0]!.pins[0]!.at.y).toBeCloseTo(a.y + 2.54, 3);
  c.close();
});

test("review: an agent's proposal and comment show in /review; keep, reply, resolve from the chat (D0056, D0137)", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const agent = await session({ kind: "agent", id: "e2e-reviewer", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" });
  const st = await state(agent);
  const doc = Object.values(st.sheets)[0]!;
  const r1 = doc.symbols.find((s) => s.annotations[0]!.reference === "R1")!;
  await agent.call("dispatch", { commands: { type: "label.add", args: { sheet: doc.file, kind: "local", text: "REVIEW_ME", at: { x: 60.96, y: 60.96 } } } as never, why: "label for review" });
  await agent.call("dispatch", { commands: { type: "comment.add", args: { text: "Is 10k right for R1?", anchor: { type: "symbol", id: r1.uuid } } } as never });

  // The review hotkey runs /review in the chat (D0137): plain code, no model.
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+Alt+R");
  const chat = page.locator(".chat");
  const last = () => chat.locator(".msg.msg-ai:not(.chat-welcome)").last();
  const say = async (text: string) => {
    const box = chat.getByLabel("Message");
    await box.fill(ask(text));
    await box.press("Enter");
  };
  await expect(last()).toContainText("waiting for a person");
  await expect(last()).toContainText("label for review");
  await expect(last()).toContainText("Is 10k right for R1?");
  // The short ids the commands take come from the reply.
  const listed = (await last().textContent())!;
  const proposal = /proposal (#[0-9a-f]{8})[^\n]*label for review/.exec(listed)?.[1];
  const thread = /comment (#[0-9a-f]{8})[^\n]*Is 10k right for R1\?/.exec(listed)?.[1];
  expect(proposal, listed).toBeTruthy();
  expect(thread, listed).toBeTruthy();

  await say(`/keep ${proposal}`);
  await expect(chat.locator(".msg-info").last()).toHaveText("Kept.");
  await say("/review");
  await expect(last()).not.toContainText("label for review");
  await expect(last()).toContainText("Is 10k right for R1?");
  await say(`/reply ${thread} Yes, 10k is fine`);
  await expect(chat.locator(".msg-info").last()).toHaveText("Replied.");
  await expect.poll(async () => Object.values((await state(agent)).comments).some((c) => c.text === "Yes, 10k is fine")).toBe(true);
  await say("/review");
  await expect(last()).toContainText(/Is 10k right for R1\?"? \(1 reply\)/);
  await say(`/resolve ${thread}`);
  await expect(chat.locator(".msg-info").last()).toHaveText("Resolved.");
  await say("/review");
  await expect(last()).not.toContainText("Is 10k right for R1?");
  const comments = Object.values((await state(agent)).comments);
  expect(comments.find((c) => c.text === "Is 10k right for R1?")!.resolved).toMatchObject({ by: "Ben" });
  agent.close();
});

test("press on an unconnected pin end and drag: a wire is drawn (KiCad's auto-start; one gesture for touch)", async ({ page }) => {
  await open(page, "fixture/orientations");
  const c = await session();
  const doc = Object.values((await state(c)).sheets)[0]!;
  const nets = (await c.call("query.netlist", {})).nets;
  // A pin alone on its net, and where it is.
  const lone = nets.find((n) => n.nodes.length === 1 && !n.nodes[0]!.startsWith("#"))!.nodes[0]!;
  const [ref, pin] = lone.split(".") as [string, string];
  const sym = doc.symbols.find((s) => s.annotations[0]!.reference === ref)!;
  const lib = doc.libSymbols[sym.libId]!;
  const lp = lib.pins.find((p) => p.number === pin)!;
  // Sheet position of the pin's end (same transform as the core's applyTransform).
  const t = { 0: [1, 0, 0, -1], 90: [0, 1, -1, 0], 180: [-1, 0, 0, 1], 270: [0, -1, 1, 0] }[sym.rotation]!;
  let [x1, y1, x2, y2] = t;
  if (sym.mirror === "x") [x2, y2] = [-x2!, -y2!];
  if (sym.mirror === "y") [x1, y1] = [-x1!, -y1!];
  const pinAt = { x: sym.at.x + x1! * lp.at.x + y1! * lp.at.y, y: sym.at.y + x2! * lp.at.x + y2! * lp.at.y };
  const wires0 = doc.wires.length;
  const from = await toPage(page, pinAt);
  const to = await toPage(page, { x: pinAt.x + 7.62, y: pinAt.y + 5.08 });
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 4 });
  await page.mouse.move(to.x, to.y, { steps: 4 });
  await page.mouse.up();
  await expect.poll(async () => Object.values((await state(c)).sheets)[0]!.wires.length).toBeGreaterThan(wires0);
  // The pin is now on a net with the new wire (no longer alone by itself as a dangling end).
  const touched = Object.values((await state(c)).sheets)[0]!.wires.some((w) => Math.abs(w.a.x - pinAt.x) < 0.01 && Math.abs(w.a.y - pinAt.y) < 0.01);
  expect(touched).toBe(true);
  c.close();
});

test("X flips the label under the pointer (nothing selected, KiCad's hover rule); R turns a selected one; the anchor stays put", async ({ page }) => {
  await open(page, "fixture/rc_filter");
  const c = await session();
  const sheet = (await state(c)).rootFile;
  const at = { x: 88.9, y: 99.06 }; // empty, below R1 and left of C1, inside the fitted view
  const id = (await c.call("dispatch", { commands: [{ type: "label.add", args: { sheet, kind: "global", text: "INPUT", at } }] as never, why: "a label to flip" })).created[0]!;
  const label = async () => Object.values((await state(c)).sheets).flatMap((d) => d.labels).find((l) => l.uuid === id)!;
  await expect.poll(async () => (await label())?.angle).toBe(0);

  // Keys go to the schematic once it has been clicked (not while typing in the chat).
  const empty = await toPage(page, { x: 76.2, y: 109.22 });
  await page.mouse.click(empty.x, empty.y);
  // Hover over its body (it runs right of the anchor) and press X: it now runs left.
  const body = await toPage(page, { x: at.x + 4, y: at.y });
  await page.mouse.move(body.x - 3, body.y);
  await page.mouse.move(body.x, body.y);
  await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.keyboard.press("x");
  await expect.poll(async () => (await label()).angle).toBe(180);
  expect((await label()).at).toEqual(at);

  // Select it where it is now and press R: left → down (SPIN_STYLE::RotateCCW).
  const left = await toPage(page, { x: at.x - 4, y: at.y });
  await page.mouse.move(left.x, left.y);
  await page.mouse.click(left.x, left.y);
  await page.keyboard.press("r");
  await expect.poll(async () => (await label()).angle).toBe(270);
  expect((await label()).at).toEqual(at);
  c.close();
});
