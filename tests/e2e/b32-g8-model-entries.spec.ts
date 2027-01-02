/**
 * g8 (batch 32, Qixi Q0020): model entries are views, the same in every cell.
 * - The library view's Model box lists a library cell's entries (its KiCad fields as the `kicad` entry, a vendor one).
 * - The Workspace tree shows a cell's Models row with a count (its entries and its schematic, the structural one); since
 *   Q0029 (batch 34) a view row with no children, opening its folder in Files.
 * - A run's details in the Simulation window say what every part used ("Models used"), and History says it in short.
 * Everything a test makes in the (throwaway, shared) knowledge base is deleted again, and Recent and the Workspace are
 * put back, in afterEach.
 */
import { byCell } from "./cell-id.ts";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, newSimText, type Prefs, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_G8_SHOTS"];
const LIB = `g8lib${Date.now().toString(36)}`;
const DIODE = ".subckt G8DIODE a k\nD1 a k dg\n.model dg D(is=2n n=1.8)\n.ends";

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b32-g8 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function session() {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  return c;
}
async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", cell)}`)).toBeVisible({ timeout: 30_000 });
}
/** A new cell (kept in `made` for the cleanup), and its folder. */
async function newCell(c: SessionClient, name: string) {
  const { designId } = await c.call("cell.create", { name: `${name}-${Date.now().toString(36)}` });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  return designId;
}
const write = (c: SessionClient, cell: string, entry: string, kind: "vendor" | "agent", mpn: string) =>
  c.call("sim.model.write", { cell, entry, source: { kind }, part: { mpn, aliases: [] }, form: "subckt", text: DIODE, name: "G8DIODE", ports: ["a", "k"], pins: {}, datasheet: { source: "test data" }, method: "made up for the g8 spec", numbers: [], checks: [], validate: false });

test("the library view's Model box lists a cell's model entries", async ({ page }) => {
  // Writing an entry (sim.model.write) is the sim-models add-on's (D0127); the core-only pass skips it.
  test.skip(!addonsOn("sim-models"), offReason("sim-models"));
  const c = await session();
  const cell = await newCell(c, "g8-lib");
  await c.call("libraries.create", { name: LIB, title: "g8 test parts" });
  made.push(`libraries/${LIB}`);
  const gd = (await c.call("libraries.cell", { library: "generic", cell: "D" })).cell;
  await c.call("libraries.putCell", { library: LIB, cell: { ...gd, name: "G8-DIODE", description: "A diode for the g8 spec (test data)", symbol: { ...gd.symbol, libId: "G8:G8-DIODE" }, model: { fields: { "Sim.Device": "D", "Sim.Params": "is=2u" } } } });
  const id = (await c.call("libraries.cell", { library: LIB, cell: "G8-DIODE" })).cell.id!;
  const w = await write(c, id, "vendor", "vendor", "G8-DIODE");
  expect(w.model.doc).toMatchObject({ cell: id, entry: "vendor", source: { kind: "vendor" } });
  // The cell lists both: its KiCad fields (the kicad entry, library format v7) and the vendor .subckt.
  expect((await c.call("sim.model.entries", { cell: id })).entries.map((e) => e.entry)).toEqual(["kicad", "vendor"]);

  await goto(page, cell);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (name: string) => lib.getByLabel(name, { exact: true });
  await col("Library").locator(`[data-library="${LIB}"]`).click();
  await col("Category").locator('[data-kind="diode"]').click();
  await col("Cell").locator('[data-cell="G8-DIODE"]').click();
  await expect(col("View").locator('[data-view="model"]')).toContainText("✓");
  await col("View").locator('[data-view="model"]').click();
  const box = lib.getByLabel("Model entries");
  await expect(box.getByLabel("Model entry kicad")).toContainText("KiCad Sim fields");
  await expect(box.getByLabel("Model entry vendor")).toContainText("from vendor");
  await expect(box.getByLabel("Model entry vendor")).toContainText("not validated");
  await expect(box).toContainText("Sim.Device");
  if (SHOTS) await box.screenshot({ path: `${SHOTS}/g8-library-model-box.png` });
});

// Rewritten in batch 35 fixT: since batch 34 w1 (Qixi Q0029) a cell's rows in the Workspace are its views with no
// children, so the Models row has no entry rows to unfold; it says how many entries in a muted note and a click shows
// its folder (views/models) in Files (Q0029: "their own windows are for later"). The entries themselves are listed by
// the library view's Model box (above) and by the agents' cell_items.
test("the Workspace tree shows a cell's Models row with a count", async ({ page }) => {
  // Writing an entry (sim.model.write) is the sim-models add-on's (D0127); the core-only pass skips it.
  test.skip(!addonsOn("sim-models"), offReason("sim-models"));
  const c = await session();
  const cell = await newCell(c, "g8-ws");
  await write(c, cell, "behavioural", "agent", `G8-WS-${Date.now().toString(36)}`);
  await goto(page, cell);
  await page.locator('[data-files-tab="workspace"]').click();
  const tree = page.getByRole("tree", { name: "Workspace" });
  // One written entry and the cell's schematic (structural, listed, never copied).
  const row = tree.getByRole("treeitem", { name: /^Models, 2 entries$/ }).first();
  await expect(row).toBeVisible({ timeout: 15_000 });
  // A view, no children: nothing to unfold, no entry rows.
  await expect(row.getByRole("button", { name: "Unfold Models" })).toHaveCount(0);
  await expect(tree.getByRole("treeitem", { name: /^behavioural, electrical/ })).toHaveCount(0);
  if (SHOTS) await tree.screenshot({ path: `${SHOTS}/g8-workspace-models.png` });
  // A click shows its folder in Files.
  await row.click();
  await expect(page.locator('[data-files-tab="files"]')).toHaveAttribute("aria-selected", "true");
});

test("a run's details say what every part used, and History says it in short", async ({ page }) => {
  const c = await session();
  test.skip(!(await c.call("sim.status", {})).available, "needs ngspice");
  await c.call("cell.open", { id: "fixture/sim_divider" });
  const project = (await c.call("state.get", {}))!.project;
  const { designId: cell } = await c.call("cell.importProject", { name: `divider_g8_${Date.now().toString(36)}`, project, ref: "b32 g8 e2e" });
  made.push((await c.call("sim.model.entries", { cell })).dir);
  await c.call("cell.open", { id: cell });
  // A test of the copy's own (an operating point), the only one on, so Run has something to run.
  await c.call("dispatch", { commands: { type: "sim.file.write", args: { name: "g8op", text: newSimText("g8op") } } as never });
  await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { name: "g8op" } }], why: "g8 e2e" });
  for (const t of (await c.call("sim.setup.get", {})).setup.tests) if (t.name !== "g8op") await c.call("sim.setup.edit", { ops: [{ op: "test.set", test: { ...t, enabled: false } }] });
  await goto(page, cell);
  await page.getByRole("button", { name: "Simulate", exact: true }).click();
  const w = page.locator(".simw");
  await expect(w.getByLabel("Data View")).toBeVisible();
  await w.getByRole("toolbar", { name: "Run" }).getByRole("button", { name: "Run", exact: true }).click();
  await w.getByRole("tab", { name: "Results" }).click();
  const used = w.getByLabel("Models used");
  await expect(used).toBeVisible({ timeout: 60_000 });
  await expect(used).toContainText(/Models used: \d+ parts/);
  await used.locator("summary").click();
  await expect(used).toContainText("R1: KiCad fields");
  await expect(used).toContainText("V1: KiCad fields");
  if (SHOTS) await w.screenshot({ path: `${SHOTS}/g8-run-models-used.png` });
  // The run.json behind it lists the same.
  const run = (await c.call("sim.runs.list", {})).runs[0]!;
  expect((run.record.partModels ?? []).map((u) => `${u.ref}:${u.source}`)).toEqual(expect.arrayContaining(["R1:kicad-fields", "V1:kicad-fields"]));
});
