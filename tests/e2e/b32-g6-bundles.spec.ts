/**
 * Batch 32 g6 (Zhinü D0508): connector pins, the Fill tool, and the system sheet collapsed or expanded. Ben,
 * 2026-12-10: "i had hoped it could look like this, where the wire symbol is small and unintrusive, and the busses also
 * show more simple … one port can actually be a collapsed representation of many traces".
 *  - The Y harness demo (board A, the harness W1, boards B and C) built through the API and link_connectors opens
 *    collapsed: one square per connector, three lines marked 8, 2, 6.
 *  - Hovering a line lists its contacts; right-click W1 → Show contacts draws its contacts (Collapsed off), Collapse
 *    contacts goes back (the bar's Expand all / Collapsed went in batch 34, Q0028). What's connected never changes.
 *  - The symbol window: typing D<0:7> with Pin makes a connector pin (its card lists the contacts); Fill with the
 *    palette's Bus colour fills the body, Undo takes it back.
 * Screenshots go to ZHINU_SHOTS when set (the report's g6-shots). Each test deletes the cells it made and puts the
 * Workspace and Recent prefs back in afterEach. Parts and cells are TEST DATA.
 */
import { expect, type Page, test } from "@playwright/test";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, bundleMarks, computeNetlist, connectSession, type Prefs, type Project, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";

test.skip(!addonsOn("system"), offReason("system"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c) {
    if (prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
    for (const path of made) await c.call("files.delete", { paths: [path], root: "kb", why: "b32-g6 spec cleanup", confirm: true, name: path.split("/").pop()! }).catch(() => undefined);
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
const folderOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).file!.replace(/\/views\/symbol\/symbol\.json$/, "");

async function openCell(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.keyboard.press("Home");
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
}
/** A sheet point (mm) on the page, from the canvas's data-view. */
async function onSheet(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}

/** The Y harness demo: four cells from netlists, placed as parts, linked with link_connectors (one line per pair). */
async function yHarness(cl: SessionClient, tag: string) {
  const name = (n: string) => `g6${tag}_${n}`;
  await cl.call("cell.importNetlist", { another: true, name: name("boarda"), text: part("J1", "Trunk") + part("U1", "MCU") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  // The harness: J1 (8) to J2 (the first 2) and J3 (the other 6), wire by wire.
  await cl.call("cell.importNetlist", { another: true, name: name("harness"), text: part("J1", "trunk") + part("J2", "to B") + part("J3", "to C") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, i < 2 ? `J2-${i + 1}` : `J3-${i - 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardb"), text: part("J1", "Pwr") + part("U1", "Reg") + TRUNK.slice(0, 2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardc"), text: part("J1", "Bus") + part("U1", "Sensor") + TRUNK.slice(2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  const sys = await cl.call("cell.create", { name: name("system") });
  const items = await cl.call("system.items", {});
  for (const it of items.filter((i) => i.name.startsWith(`g6${tag}_`))) if (it.id) made.push(await folderOf(cl, it.id));
  made.push(await folderOf(cl, sys.designId));
  const at = (n: string) => items.find((i) => i.name === name(n))!.item;
  await cl.call("system.placeBlock", { item: at("boarda"), at: { x: 50.8, y: 101.6 } });
  await cl.call("system.placeBlock", { item: at("harness"), at: { x: 152.4, y: 101.6 } });
  await cl.call("system.placeBlock", { item: at("boardb"), at: { x: 254, y: 63.5 } });
  await cl.call("system.placeBlock", { item: at("boardc"), at: { x: 254, y: 139.7 } });
  const ctx = { call: (m: never, p: never) => cl.call(m, p), project: async () => state(cl) } as unknown as ToolContext;
  for (const [from, to] of [["A1.J1", "W1.J1"], ["W1.J2", "A2.J1"], ["W1.J3", "A3.J1"]] as const) {
    const r = await runTool("link_connectors", { from, to }, ctx);
    expect(r.isError, r.text).toBe(false);
  }
  return sys.designId;
}

test.setTimeout(120_000);

test("the Y harness opens collapsed (8, 2, 6); hover lists a line's contacts; Show contacts on W1 and back", async ({ page }) => {
  const cl = await connect();
  const id = await yHarness(cl, Date.now().toString(36));
  const p0 = await state(cl);
  const sheet = p0.sheets[p0.rootFile]!;
  expect(sheet.buses).toEqual([]);
  const marks = bundleMarks(sheet);
  expect(marks.map((m) => m.width).sort((a, b) => a - b)).toEqual([2, 6, 8]);
  const nets0 = computeNetlist(p0).nets.map((n) => `${n.name}:${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(",")}`).sort();
  const w1 = sheet.symbols.find((x) => x.annotations[0]!.reference === "W1")!;

  if (SHOTS) await page.setViewportSize({ width: 1700, height: 1000 });
  await openCell(page, id);
  const zoom = async () => {
    // Closer than Fit for the screenshots, over W1 and the boards, then the pointer out of the way.
    const mid = await onSheet(page, { x: 152.4, y: 101.6 });
    await page.mouse.move(mid.x, mid.y);
    for (let i = 0; i < 2; i++) await page.mouse.wheel(0, -120);
    await page.mouse.move(5, 5);
    await page.waitForTimeout(300);
  };
  // The bar's Collapsed / Expand all chips are gone (batch 34 t1, Q0028): parts are expanded one by one (right-click).
  await expect(page.getByRole("button", { name: "Expand all" })).toHaveCount(0);
  if (SHOTS) {
    await zoom();
    await page.screenshot({ path: `${SHOTS}/2-system-collapsed.png` });
  }

  // Hover the trunk: its contacts, from A1's J1.
  const trunk = marks.find((m) => m.width === 8)!;
  const t = await onSheet(page, trunk.at);
  await page.mouse.move(t.x, t.y);
  const card = page.getByRole("tooltip", { name: /Line A1\.J1 → W1\.J1/ });
  await expect(card).toBeVisible();
  await expect(card).toContainText("8 contacts");
  await expect(card).toContainText("sda");
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/3-line-hover.png` });

  // Right-click W1 → Show contacts.
  await page.mouse.move(5, 5);
  const wAt = await onSheet(page, w1.at);
  await page.mouse.click(wAt.x, wAt.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Show contacts" }).click();
  await expect.poll(async () => (await state(cl)).sheets[p0.rootFile]!.symbols.find((x) => x.uuid === w1.uuid)!.expanded).toBe(true);
  if (SHOTS) {
    await page.keyboard.press("Home");
    await zoom();
    await page.screenshot({ path: `${SHOTS}/4-system-w1-expanded.png` });
    await page.keyboard.press("Home");
    await page.waitForTimeout(250);
  }
  const p1 = await state(cl);
  expect(computeNetlist(p1).nets.map((n) => `${n.name}:${n.nodes.map((x) => `${x.ref}.${x.pin}`).join(",")}`).sort()).toEqual(nets0);

  // Collapse contacts: back to one square per connector.
  const wAt2 = await onSheet(page, w1.at);
  await page.mouse.click(wAt2.x, wAt2.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Collapse contacts" }).click();
  await expect.poll(async () => (await state(cl)).sheets[p0.rootFile]!.symbols.find((x) => x.uuid === w1.uuid)!.expanded).toBeUndefined();

});

/** A point of the symbol drawing (library mm, y up) on the page, from the svg's data-view. */
async function onDrawing(page: Page, p: { x: number; y: number }) {
  const svg = page.locator(".sym-window").getByRole("img", { name: "Symbol drawing" });
  const box = (await svg.boundingBox())!;
  const v = JSON.parse((await svg.getAttribute("data-view"))!) as { x: number; y: number; w: number; h: number };
  const k = Math.min(box.width / v.w, box.height / v.h);
  const ox = box.x + (box.width - v.w * k) / 2, oy = box.y + (box.height - v.h * k) / 2;
  return { x: ox + (p.x - v.x) * k, y: oy + (-p.y - v.y) * k };
}

test("the harness's Make a symbol… gives J1 (8), J2 (2), J3 (6); D<0:7> with Pin makes a connector pin; Fill with Bus, then Undo", async ({ page }) => {
  const cl = await connect();
  const tag = Date.now().toString(36);
  const { designId: id } = await cl.call("cell.importNetlist", { another: true, name: `g6${tag}_harness`, text: part("J1", "trunk") + part("J2", "to B") + part("J3", "to C") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, i < 2 ? `J2-${i + 1}` : `J3-${i - 1}`)).join("") });
  made.push(await folderOf(cl, id));
  await cl.call("prefs.set", { prefs: { workspace: { cells: [id] } } as Prefs });
  if (SHOTS) await page.setViewportSize({ width: 1500, height: 950 });
  await openCell(page, id);
  await page.getByRole("tab", { name: "Workspace" }).click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  // Make a symbol… is Add a view… → Symbol since batch 34 w1 (Q0029).
  await tree.getByTestId("tree-link-add-view").first().click();
  const make = page.locator(".ctx-menu").getByRole("menuitem", { name: /^Symbol/ });
  await expect(make).toContainText("from 3 pins", { timeout: 15_000 });
  await make.click();
  const w = page.locator(".sym-window");
  await expect(w).toBeVisible();
  await page.locator(".dv-groupview", { has: w }).getByRole("button", { name: "Maximise" }).click();
  const strip = w.getByRole("status", { name: "Symbol status" });
  await expect(strip).toContainText("Pins match the schematic: J1 (8), J2 (2), J3 (6) ✓");
  await expect(strip).toContainText("Saved", { timeout: 10_000 });
  const symOf = async () => (await cl.call("cell.symbol", { id })).symbol!;
  expect((await symOf()).pins.map((p) => [p.name, p.members?.length])).toEqual([["J1", 8], ["J2", 2], ["J3", 6]]);

  // J1's card: a connector, its 8 contacts in order (v12 … rst_n).
  const bar = w.getByRole("toolbar", { name: "Symbol drawing tools" });
  const j1 = (await symOf()).pins.find((p) => p.name === "J1")!;
  const sq = await onDrawing(page, j1.at);
  await page.mouse.click(sq.x, sq.y);
  const card = w.getByRole("group", { name: "Pin J1 J1" });
  await expect(card.getByRole("button", { name: "Connector" })).toHaveAttribute("aria-pressed", "true");
  await expect(card.getByLabel("Contacts of J1")).toContainText("rst_n");

  // Pin, a click inside the box, D<0:7> Enter: one square for eight contacts.
  const body = (await symOf()).graphics.find((g) => g.kind === "rect") as Extract<Project["sheets"][string]["libSymbols"][string]["graphics"][number], { kind: "rect" }>;
  const inside = { x: Math.round((Math.min(body.a.x, body.b.x) + 2.54) / 1.27) * 1.27, y: Math.round(Math.min(body.a.y, body.b.y) / 1.27 + 1) * 1.27 };
  await bar.getByRole("button", { name: "Pin", exact: true }).click();
  const q = await onDrawing(page, inside);
  await page.mouse.click(q.x, q.y);
  await expect(w.getByLabel("New pin name")).toBeFocused();
  await page.keyboard.type("D<0:7>");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await symOf()).pins.find((p) => p.name === "D<0:7>")?.members?.map((m) => m.name), { timeout: 10_000 }).toEqual(["D0", "D1", "D2", "D3", "D4", "D5", "D6", "D7"]);
  await expect(w.getByRole("group", { name: /^Pin \S+ D<0:7>$/ }).getByRole("button", { name: "Connector" })).toHaveAttribute("aria-pressed", "true");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/1-symbol-window-connector-pins.png` });

  // Fill: ▾ opens the palette; Bus; a click on the body fills it; Undo takes it back.
  await bar.getByRole("button", { name: "Fill colours" }).click();
  const pal = w.getByRole("dialog", { name: "Fill colours" });
  for (const name of ["Default", "Bus", "Wire", "None"]) await expect(pal.getByRole("button", { name: new RegExp(`^${name}`) })).toBeVisible();
  await expect(pal.getByLabel("Colour as #hex")).toBeVisible();
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/5-fill-palette.png` });
  await pal.getByRole("button", { name: /^Bus/ }).click();
  await expect(bar.getByRole("button", { name: /^Fill/ }).first()).toHaveAttribute("aria-pressed", "true");
  const rectEl = w.locator("svg rect.se-body").first();
  const mid = await onDrawing(page, { x: (body.a.x + body.b.x) / 2 + 1.27, y: (body.a.y + body.b.y) / 2 - 1.27 });
  await page.mouse.click(mid.x, mid.y);
  await expect(rectEl).toHaveAttribute("data-fill", "#1f3fbf33");
  await expect.poll(async () => (await symOf()).graphics.find((g) => g.kind === "rect"), { timeout: 10_000 }).toMatchObject({ fill: "color", fillColor: "#1f3fbf33" });
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/6-fill-bus.png` });
  await bar.getByRole("button", { name: "Undo" }).click();
  await expect(rectEl).not.toHaveAttribute("data-fill", "#1f3fbf33");
  await expect.poll(async () => (await symOf()).graphics.find((g) => g.kind === "rect")?.fillColor, { timeout: 10_000 }).toBeUndefined();
});
