/**
 * m1 (batch 33, Qixi Q0023): library parts as one cell, in the Library view.
 * - A testbench cell beside its part (`<part>-tb-<test>`, `testbench_for`) is never listed or found as a part; the
 *   part's Benches view lists it.
 * - An off-board part's Footprint says what it plugs into (not its symbol again) and opens its board-side mate.
 * Everything the test makes in the (throwaway, shared) knowledge base is deleted again, and Recent and the Workspace
 * are put back, in afterEach.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_M1_SHOTS"];
const LIB = `m1lib${Date.now().toString(36)}`;

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async () => {
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b33-m1 spec cleanup", confirm: true }).catch(() => undefined);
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
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
}

test("a bench isn't a part, its part lists it; an off-board part says what it plugs into", async ({ page }) => {
  const c = await session();
  const { designId } = await c.call("cell.create", { name: `m1-lib-${Date.now().toString(36)}` });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  await c.call("libraries.create", { name: LIB, title: "m1 test parts" });
  made.push(`libraries/${LIB}`);
  const r = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
  const put = (name: string, extra: Record<string, unknown> = {}) =>
    c.call("libraries.putCell", { library: LIB, cell: { ...r, name, role: "family", implements: [], description: `${name} (test data for m1)`, symbol: { ...r.symbol, libId: `M1:${name}` }, views: {}, ...extra } });
  await put("M1-LDR");
  const ldr = (await c.call("libraries.cell", { library: LIB, cell: "M1-LDR" })).cell.id!;
  await put("M1-LDR-tb-dark", { testbench_for: ldr });
  await put("M1-HDR", { kind: "connector" });
  await put("M1-SOL", { kind: "other", board: "off", plugsInto: { connector: "JST PH 2-pin header", mate: { library: LIB, cell: "M1-HDR" } } });

  await goto(page, designId);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (name: string) => lib.getByLabel(name, { exact: true });
  await lib.getByLabel("Search the libraries").fill("M1-");
  const cells = col("Cell");
  await expect(cells.locator('[data-cell="M1-LDR"]')).toBeVisible();
  await expect(cells.locator('[data-cell="M1-SOL"]')).toBeVisible();
  await expect(cells.locator('[data-cell="M1-LDR-tb-dark"]')).toHaveCount(0);

  // The part's Benches.
  await cells.locator('[data-cell="M1-LDR"]').click();
  await lib.getByLabel("Part info").getByRole("button", { name: "Benches" }).click();
  const benches = lib.getByLabel("Bench list", { exact: true });
  await expect(benches).toContainText("dark");
  await expect(benches.getByRole("button", { name: "Open bench" })).toBeVisible();
  if (SHOTS) await lib.screenshot({ path: `${SHOTS}/m1-benches.png` });

  // The off-board part has no Layout: under its symbol, what it plugs into.
  await cells.locator('[data-cell="M1-SOL"]').click();
  await expect(col("View").locator('[data-view="layout"]')).toHaveCount(0);
  await col("View").locator('[data-view="symbol"]').click();
  const note = lib.getByLabel("Off-board", { exact: true });
  await expect(note).toContainText("plugs into a JST PH 2-pin header");
  if (SHOTS) await lib.screenshot({ path: `${SHOTS}/m1-off-board.png` });
  await note.getByRole("button", { name: "Open M1-HDR" }).click();
  await expect(lib).toContainText("M1-HDR");
});
