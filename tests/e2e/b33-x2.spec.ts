/**
 * Batch 33 x2 (Zhinü D0513): the system sheet's blocks, View only, the line card, the Plot's keys, Open… › Cells.
 *  - b14: right-click a block says Open cell (not Open board). In View only, Show contacts (this window) draws W1's
 *    contacts here but writes nothing: the stored sheet keeps `expanded` unset; leaving View only drops it again
 *    (Ben, 2026-12-11: "for safety it's not saved when view only mode").
 *  - b14: the line card stays while the pointer crosses to it; a click on the line pins it, Esc closes it; its
 *    Show in Netlist (was Interconnect rows; batch 35 n2) opens the Netlist window by connector on that connection only; right-click on the line has the same actions.
 *  - b15: the Plot's F fits after opening something, with no click: with the pointer over a strip, and with the
 *    pointer elsewhere (not on another drawing) right after opening; again after opening the next.
 *  - b16 (mockup open-cell-results-batch-33.html): Open… › Cells hides cells with no results (All cells shows them),
 *    a cell lists its runs at once, a quick check is marked, a 3-point run has ▸ with its points and Plot all, a
 *    one-point run opens straight away.
 * Screenshots go to ZHINU_SHOTS when set. Each test deletes the cells and folders it made and puts the prefs back in
 * afterEach. Parts, cells and runs are TEST DATA.
 */
import { byCell } from "./cell-id.ts";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { runTool, type ToolContext } from "@zhinu/agent";
import { type Actor, bundleMarks, connectSession, type Prefs, type Project, type SessionClient } from "@zhinu/core";
import { addonsOn } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;
const part = (ref: string, value: string) => `[\n${ref}\nFP\n${value}\n\n\n\n]\n`;
const net = (name: string, ...pins: string[]) => `(\n${name}\n${pins.join("\n")}\n)\n`;
const TRUNK = ["v12", "gnd_pwr", "v3v3", "gnd", "sda", "scl", "int_n", "rst_n"];

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
let openBefore: string | undefined;
let kb = "";
const made: string[] = [];
const dirs: string[] = [];
test.afterEach(async () => {
  if (c) {
    // The cell open before the test is open again after it (batch 33 X review, as b33-x1's spec).
    if (openBefore) await c.call("cell.open", { id: openBefore }).catch(() => undefined);
    if (prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
    for (const path of made) await c.call("files.delete", { paths: [path], root: "kb", why: "b33-x2 spec cleanup", confirm: true, name: path.split("/").pop()! }).catch(() => undefined);
  }
  for (const d of dirs) if (kb) rmSync(join(kb, d), { recursive: true, force: true });
  made.length = 0;
  dirs.length = 0;
  c?.close();
  c = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
});

async function connect(): Promise<SessionClient> {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId ?? undefined;
  const l = await c.call("files.list", {});
  kb = l.kb?.dir ?? l.workspace ?? "";
  expect(kb).not.toBe("");
  return c;
}
const put = (rel: string, text = "x\n") => {
  mkdirSync(dirname(join(kb, rel)), { recursive: true });
  writeFileSync(join(kb, rel), text);
};
const folderOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).file!.replace(/\/views\/symbol\/symbol\.json$/, "");

async function openCell(page: Page, id: string) {
  await page.goto(`/?design=${encodeURIComponent(id)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);
  await page.keyboard.press("Home");
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
}
async function onSheet(page: Page, p: { x: number; y: number }) {
  const canvas = page.locator("canvas.viewer").first();
  const box = (await canvas.boundingBox())!;
  const v = JSON.parse((await canvas.getAttribute("data-view"))!) as { scale: number; ox: number; oy: number };
  return { x: box.x + p.x * v.scale + v.ox, y: box.y + p.y * v.scale + v.oy };
}

/** The Y harness demo (as b32-g6): boards A, B, C and the harness W1, linked with link_connectors. */
async function yHarness(cl: SessionClient, tag: string) {
  const name = (n: string) => `x2${tag}_${n}`;
  await cl.call("cell.importNetlist", { another: true, name: name("boarda"), text: part("J1", "Trunk") + part("U1", "MCU") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("harness"), text: part("J1", "trunk") + part("J2", "to B") + part("J3", "to C") + TRUNK.map((n, i) => net(n, `J1-${i + 1}`, i < 2 ? `J2-${i + 1}` : `J3-${i - 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardb"), text: part("J1", "Pwr") + part("U1", "Reg") + TRUNK.slice(0, 2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  await cl.call("cell.importNetlist", { another: true, name: name("boardc"), text: part("J1", "Bus") + part("U1", "Sensor") + TRUNK.slice(2).map((n, i) => net(n, `J1-${i + 1}`, `U1-${i + 1}`)).join("") });
  const sys = await cl.call("cell.create", { name: name("system") });
  const items = await cl.call("system.items", {});
  for (const it of items.filter((i) => i.name.startsWith(`x2${tag}_`))) if (it.id) made.push(await folderOf(cl, it.id));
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

test.setTimeout(150_000);

test("b14: Open cell; View only shows contacts in this window only, never on the sheet; the line card stays, pins, and opens this connection's rows", async ({ page }) => {
  test.skip(!addonsOn("system"), "the system add-on is off");
  const cl = await connect();
  const id = await yHarness(cl, Date.now().toString(36));
  const p0 = await state(cl);
  const sheet = p0.sheets[p0.rootFile]!;
  const w1 = sheet.symbols.find((x) => x.annotations[0]!.reference === "W1")!;
  const trunk = bundleMarks(sheet).find((m) => m.width === 8)!;
  if (SHOTS) await page.setViewportSize({ width: 1600, height: 950 });
  await openCell(page, id);
  // The bar's Collapsed / Expand all chips are gone (batch 34 t1, Q0028): Show contacts is per part.
  await expect(page.getByRole("button", { name: "Expand all" })).toHaveCount(0);

  // Open cell, not Open board.
  const wAt = await onSheet(page, w1.at);
  await page.mouse.click(wAt.x, wAt.y, { button: "right" });
  const menu = page.getByRole("menu", { name: /Block W1/ });
  await expect(menu.getByRole("menuitem", { name: "Open cell" })).toBeVisible();
  await expect(menu.getByRole("menuitem", { name: "Open board" })).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.mouse.click(5, 5);

  // View only: Show contacts (this window) draws them here; the stored sheet is untouched.
  const viewOnly = page.getByRole("button", { name: "View only" }).first();
  await viewOnly.click();
  await expect(viewOnly).toHaveAttribute("aria-pressed", "true");
  await page.mouse.click(wAt.x, wAt.y, { button: "right" });
  await page.getByRole("menuitem", { name: "Show contacts (this window)" }).click();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/b14-view-only-contacts.png` });
  await page.waitForTimeout(800);
  expect((await state(cl)).sheets[p0.rootFile]!.symbols.find((x) => x.uuid === w1.uuid)!.expanded).toBeUndefined();
  // Leaving View only: the sheet's own state again.
  await viewOnly.click();
  await expect(viewOnly).toHaveAttribute("aria-pressed", "false");

  // The line card: it stays while the pointer moves from the line onto it.
  await page.keyboard.press("Home");
  await page.waitForTimeout(250);
  const t = await onSheet(page, trunk.at);
  await page.mouse.move(t.x, t.y);
  const card = page.locator(".bundle-card");
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("aria-label", /Line A1\.J1 → W1\.J1/);
  const rowsButton = card.getByRole("button", { name: "Show in Netlist" });
  const rb = (await rowsButton.boundingBox())!;
  await page.mouse.move(rb.x + rb.width / 2, rb.y + rb.height / 2, { steps: 8 });
  await expect(card).toBeVisible();
  // Off the card: it goes.
  await page.mouse.move(5, 300, { steps: 2 });
  await expect(card).toHaveCount(0, { timeout: 3_000 });
  // A click on the line pins it; Esc closes it.
  await page.mouse.move(t.x, t.y);
  await expect(card).toBeVisible();
  await page.mouse.click(t.x, t.y);
  await expect(card).toHaveClass(/pinned/);
  await page.mouse.move(5, 300, { steps: 2 });
  await page.waitForTimeout(700);
  await expect(card).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/b14-line-card-pinned.png` });
  await page.keyboard.press("Escape");
  await expect(card).toHaveCount(0);

  // Right-click on the line: the card's actions, named by its ends.
  await page.mouse.click(t.x, t.y, { button: "right" });
  await expect(page.getByRole("menuitem", { name: "Show in Netlist: A1.J1 ↔ W1.J1" })).toBeVisible();
  await expect(page.getByRole("menuitem", { name: "Expand: A1.J1 ↔ W1.J1" })).toBeVisible();
  await page.getByRole("menuitem", { name: "Show in Netlist: A1.J1 ↔ W1.J1" }).click();
  // The Interconnect table, on this connection only, its pins open below.
  const only = page.getByRole("button", { name: "This connection only ×" });
  await expect(only).toBeVisible({ timeout: 15_000 });
  await expect(page.getByRole("heading", { name: /J1 → .*J1 \(W1\)/ })).toBeVisible();
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/b14-interconnect-this-connection.png` });
  await only.click();
  await expect(only).toHaveCount(0);
});

const plotRanges = (plot: Locator) =>
  plot.evaluate((el) => {
    const box = el.querySelector(".plot-box") as HTMLElement & { zhinuPlots: Record<string, { scales: Record<string, { min: number; max: number }> }> };
    return Object.fromEntries(Object.entries(box.zhinuPlots).map(([id, u]) => [id, [u.scales.x!.min, u.scales.x!.max]])) as Record<string, [number, number]>;
  });
/** A person's open: a click on a button (as a Files row or the Simulation window's Plot) that asks for the tab. */
async function openByClick(page: Page, detail: Record<string, unknown>) {
  await page.evaluate((d) => {
    const b = document.createElement("button");
    b.id = "x2-open-by-click";
    b.textContent = "open";
    b.style.cssText = "position:fixed;left:0;bottom:0;z-index:99999";
    b.onclick = () => (window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: d })), b.remove());
    document.body.append(b);
  }, detail);
  await page.locator("#x2-open-by-click").click();
}
const csv = (k: number) => ["time (s),v [V]", ...Array.from({ length: 41 }, (_, i) => `${i * 1e-4},${(k * Math.sin(i / 4)).toFixed(4)}`)].join("\n");

test("b15 + b16: F fits after opening with no click; Open… › Cells shows a cell's runs at once, points under ▸, Plot all", async ({ page }) => {
  const cl = await connect();
  const tag = Date.now().toString(36);
  const cellDir = `projects/b33x2-${tag}/b33x2-runs-${tag}.cell`;
  const emptyDir = `projects/b33x2-${tag}/b33x2-empty-${tag}.cell`;
  dirs.push(`projects/b33x2-${tag}`);
  put(`${emptyDir}/views/schematic/schematic.jsonl`, "");
  put(`${cellDir}/views/schematic/schematic.jsonl`, "");
  const one = `${cellDir}/views/simulation/runs/2026-12-01_09-00-00`;
  put(`${one}/run.json`, JSON.stringify({ tests: ["tran"], at: "2026-12-01T09:00:00.000Z", by: "Ben", points: 1 }));
  put(`${one}/points/1/tran/out.csv`, csv(1));
  const quick = `${cellDir}/views/simulation/scratch/2026-12-01_09-30-00`;
  put(`${quick}/run.json`, JSON.stringify({ sim: "scratch", kind: "scratch", at: "2026-12-01T09:30:00.000Z", by: "claude-opus-5-5" }));
  put(`${quick}/out.csv`, csv(0.5));
  const many = `${cellDir}/views/simulation/runs/2026-12-01_10-00-00`;
  put(`${many}/run.json`, JSON.stringify({ runSchemaVersion: 2, kind: "run", at: "2026-12-01T10:00:00.000Z", by: "Ben", state: "done", mode: "sweeps", tests: ["iv-curves"], points: 3 }));
  put(`${many}/results.jsonl`, ["1000", "800", "600"].map((g, i) => JSON.stringify({ point: i + 1, dir: String(i + 1), values: { G: g }, at: "2026-12-01T10:00:00.000Z" })).join("\n") + "\n");
  ["1000", "800", "600"].forEach((_, i) => put(`${many}/points/${i + 1}/iv-curves/out.csv`, csv(i + 2)));

  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  // Open a run's file as Files or the Simulation window does, from a person's click (a Files row stands in): the focus
  // stays where it was (here: the page). Only an open a person asked for arms the keys (batch 33 X review, finding 1).
  await openByClick(page, { tab: "plot", kbFile: `${one}/points/1/tran/out.csv`, title: "tran" });
  const plot = page.locator(".plot-panel").first();
  await expect(plot).toHaveAttribute("data-traces", "1", { timeout: 15_000 });
  await page.locator(".dv-groupview", { has: plot }).getByRole("button", { name: "Maximise" }).click();
  const strip = plot.locator(".plot-strip").first().locator(".u-over");
  const fitted = await plotRanges(plot);
  const zoomIn = async () => {
    // The strip is made anew each time a source joins the plot (Plot all): it can be there at one look and gone at the
    // next (seen on GitHub), so its place comes from the look that finds it.
    let o: { x: number; y: number; width: number; height: number } | null = null;
    await expect.poll(async () => (o = await strip.boundingBox({ timeout: 1000 }).catch(() => null)) !== null, { timeout: 15_000 }).toBe(true);
    o = o!;
    await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
    await page.keyboard.down("Shift");
    await page.mouse.wheel(0, -400);
    await page.keyboard.up("Shift");
    await expect.poll(async () => { const r = (await plotRanges(plot))["s1"]!; return r[1] - r[0]; }).toBeLessThan((fitted["s1"]![1] - fitted["s1"]![0]) * 0.9);
  };
  // b15: no click in the Plot; F with the pointer over the strip fits it.
  // (Opening focuses the Plot unless a text box has the focus, as the chat's here may: no focus is needed either way.)
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await zoomIn();
  await page.keyboard.press("f");
  await expect.poll(async () => (await plotRanges(plot))["s1"]).toEqual(fitted["s1"]);
  // Pointer off the Plot (on the window bar, not another drawing), focus elsewhere: the Plot just opened still takes F.
  await zoomIn();
  await page.mouse.move(640, 3);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("f");
  await expect.poll(async () => (await plotRanges(plot))["s1"]).toEqual(fitted["s1"]);

  // b16: Open… › Cells.
  await plot.getByRole("button", { name: "Open…" }).click();
  const dlg = page.getByRole("dialog", { name: "Open a run or file" });
  await dlg.getByRole("tab", { name: "Cells" }).click();
  await expect(dlg.getByRole("button", { name: "With results" })).toHaveAttribute("aria-pressed", "true");
  await dlg.getByRole("textbox", { name: "Filter" }).fill(`b33x2`);
  const runsCell = dlg.locator(".open-row", { hasText: `b33x2-runs-${tag}` });
  await expect(runsCell).toContainText("3 runs");
  await expect(runsCell).toContainText("last 2026-12-01 10:00");
  await expect(dlg.locator(".open-row", { hasText: `b33x2-empty-${tag}` })).toHaveCount(0);
  await expect(dlg.locator(".open-note")).toContainText("with nothing to plot yet");
  if (SHOTS) await dlg.screenshot({ path: `${SHOTS}/b16-1-cells.png` });
  await dlg.getByRole("button", { name: "All cells" }).first().click();
  await expect(dlg.locator(".open-row", { hasText: `b33x2-empty-${tag}` })).toContainText("nothing to plot yet");
  await dlg.getByRole("button", { name: "With results" }).click();
  // A click on the cell: its runs at once, newest first; the quick check marked; the folder one link at the bottom.
  await runsCell.click();
  await expect(dlg.locator(".open-where")).toContainText(`Cells › b33x2-runs-${tag}`);
  const runRows = dlg.locator(".open-run:not(.open-sub)");
  await expect(runRows).toHaveCount(3);
  await expect(runRows.nth(0)).toContainText("iv-curves");
  await expect(runRows.nth(0)).toContainText("3 points · G 1000, 800, 600");
  await expect(runRows.nth(1)).toContainText("quick check");
  await expect(runRows.nth(2)).toContainText("tran");
  await expect(runRows.nth(2)).toContainText("As drawn");
  await expect(dlg.locator(".open-browse")).toContainText(`Browse b33x2-runs-${tag}'s simulation folder`);
  // ▸ opens the points in place.
  await expect(runRows.nth(0)).toHaveAttribute("aria-expanded", "false");
  await runRows.nth(0).click();
  await expect(runRows.nth(0)).toHaveAttribute("aria-expanded", "true");
  const sub = dlg.locator(".open-sub");
  await expect(sub).toHaveCount(4);
  await expect(sub.nth(0)).toContainText("G = 1000");
  await expect(sub.nth(2)).toContainText("G = 600");
  await expect(sub.nth(3)).toContainText("Plot all 3 together");
  if (SHOTS) await dlg.screenshot({ path: `${SHOTS}/b16-3-points.png` });
  // Plot all: the three points join this window as sources (beside its own file).
  await sub.nth(3).click();
  await expect(dlg).toHaveCount(0);
  const tree = plot.getByRole("tree", { name: "Signals" });
  await expect(tree.locator(".sig-source")).toHaveCount(4, { timeout: 15_000 });

  // b15 again: after opening the next thing, F works with no click.
  await zoomIn();
  await page.mouse.move(640, 3);
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await page.keyboard.press("f");
  await expect.poll(async () => (await plotRanges(plot))["s1"]).toEqual(fitted["s1"]);

  // A one-point run opens straight away (a new Plot from the empty window's Open… is the same dialog).
  await plot.getByRole("button", { name: "Open…" }).click();
  await dlg.getByRole("tab", { name: "Cells" }).click();
  await dlg.getByRole("textbox", { name: "Filter" }).fill(`b33x2-runs-${tag}`);
  await dlg.locator(".open-row", { hasText: `b33x2-runs-${tag}` }).click();
  await expect(runRows).toHaveCount(3);
  if (SHOTS) await dlg.screenshot({ path: `${SHOTS}/b16-2-cell-runs.png` });
  await runRows.nth(1).click();
  await expect(dlg).toHaveCount(0);
  await expect(tree.locator(".sig-source")).toHaveCount(5, { timeout: 15_000 });
});

test("b15 review: a Plot an agent (or a restored layout) opens takes no focus and no keys", async ({ page }) => {
  await connect();
  const tag = Date.now().toString(36);
  const cellDir = `projects/b33x2-${tag}/b33x2-agent-${tag}.cell`;
  dirs.push(`projects/b33x2-${tag}`);
  put(`${cellDir}/views/schematic/schematic.jsonl`, "");
  const run = `${cellDir}/views/simulation/runs/2026-12-01_09-00-00`;
  put(`${run}/run.json`, JSON.stringify({ tests: ["tran"], at: "2026-12-01T09:00:00.000Z", by: "Ben", points: 1 }));
  put(`${run}/points/1/tran/out.csv`, csv(1));

  await page.goto("/?design=fixture/sim_rc");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.app:is([data-design="fixture/sim_rc"], [data-design="sim_rc"])')).toBeVisible({ timeout: 15_000 });
  // Ben works in the schematic (a click there, well before the agent's plot lands).
  const canvas = page.locator("canvas.viewer").first();
  const cb = (await canvas.boundingBox())!;
  await page.mouse.click(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(1_800);
  // The agent plots a run: no person's gesture just before.
  await page.evaluate((kbFile) => window.dispatchEvent(new CustomEvent("zhinu-tab", { detail: { tab: "plot", kbFile, title: "tran" } })), `${run}/points/1/tran/out.csv`);
  const plot = page.locator(".plot-panel").first();
  await expect(plot).toHaveAttribute("data-traces", "1", { timeout: 15_000 });
  await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res))));
  // The focus didn't jump into the Plot.
  expect(await plot.evaluate((el) => el.contains(document.activeElement))).toBe(false);
  // Zoomed in, pointer off the Plot (not on a drawing): F isn't the Plot's, so it stays zoomed.
  const fitted = await plotRanges(plot);
  const strip = plot.locator(".plot-strip").first().locator(".u-over");
  const o = (await strip.boundingBox())!;
  await page.mouse.move(o.x + o.width / 2, o.y + o.height / 2);
  await page.keyboard.down("Shift");
  await page.mouse.wheel(0, -400);
  await page.keyboard.up("Shift");
  await expect.poll(async () => { const r = (await plotRanges(plot))["s1"]!; return r[1] - r[0]; }).toBeLessThan((fitted["s1"]![1] - fitted["s1"]![0]) * 0.9);
  const zoomed = (await plotRanges(plot))["s1"];
  await page.mouse.move(640, 3);
  await page.keyboard.press("f");
  await page.waitForTimeout(300);
  expect((await plotRanges(plot))["s1"]).toEqual(zoomed);
});
