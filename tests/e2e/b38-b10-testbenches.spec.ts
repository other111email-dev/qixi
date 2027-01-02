/**
 * b10 (batch 38, Qixi Q0045): one `libraries/testbenches/`. A library part's bench is made there (not beside the part),
 * `testbenches` isn't listed as a library, and the part's Benches view lists the bench with how it takes the part and
 * its runs with it. Everything the test makes in the (throwaway, shared) knowledge base is deleted again, and Recent
 * and the Workspace are put back, in afterEach. ZHINU_B10_SHOTS=<dir> saves light and dark screenshots.
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession, type Prefs, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const SHOTS = process.env["ZHINU_B10_SHOTS"];
const LIB = `b10lib${Date.now().toString(36)}`;

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
const made: string[] = [];
test.afterEach(async ({ page }) => {
  await page.emulateMedia({ colorScheme: null });
  if (c && made.length) await c.call("files.delete", { paths: [...made], root: "kb", why: "b38-b10 spec cleanup", confirm: true }).catch(() => undefined);
  made.length = 0;
  if (c && prefsBefore) await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { cells: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
  c?.close();
  c = undefined;
  prefsBefore = undefined;
});

async function goto(page: Page, cell: string) {
  await page.goto(`/?design=${encodeURIComponent(cell)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${cell}"]`)).toBeVisible({ timeout: 30_000 });
}

test("a library part's bench is made in libraries/testbenches/ and listed under the part's Benches", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  const { designId } = await c.call("cell.create", { name: `b10-${Date.now().toString(36)}` });
  made.push((await c.call("sim.model.entries", { cell: designId })).dir);
  await c.call("libraries.create", { name: LIB, title: "b10 test parts" });
  made.push(`libraries/${LIB}`);
  const r = (await c.call("libraries.cell", { library: "generic", cell: "R" })).cell;
  const name = `B10-R-${Date.now().toString(36)}`;
  await c.call("libraries.putCell", { library: LIB, cell: { ...r, name, role: "family", implements: [], keywords: ["resistor"], description: `${name} (test data for b10)`, symbol: { ...r.symbol, libId: `B10:${name}` }, views: {} } });
  const id = (await c.call("libraries.cell", { library: LIB, cell: name })).cell.id!;
  const tb = await c.call("sim.testbench.create", { dut: id, test: `divider-${Date.now().toString(36)}`, fits: "2-pin resistor" });
  made.push(tb.path);
  expect(tb.path).toMatch(/^libraries\/testbenches\/resistor-divider-/);
  expect((await c.call("libraries.list", {})).libraries.map((l) => l.name)).not.toContain("testbenches");

  await goto(page, designId);
  await page.getByRole("button", { name: "Library", exact: true }).click();
  const lib = page.getByLabel("Library view");
  const col = (n: string) => lib.getByLabel(n, { exact: true });
  await lib.getByLabel("Search the libraries").fill(name);
  const cells = col("Cell");
  await cells.locator(`[data-cell="${name}"]`).click();
  await lib.getByLabel("Part info").getByRole("button", { name: "Benches" }).click();
  const benches = lib.getByLabel("Bench list", { exact: true });
  await expect(benches).toContainText(tb.path);
  await expect(benches).toContainText("names this part");
  await expect(benches).toContainText("no runs with this part yet");
  await expect(benches.getByRole("button", { name: "Open bench" })).toBeVisible();
  if (SHOTS) {
    await benches.scrollIntoViewIfNeeded();
    await benches.screenshot({ path: `${SHOTS}/benches-light.png` });
    await page.emulateMedia({ colorScheme: "dark" });
    await page.waitForTimeout(200);
    await benches.screenshot({ path: `${SHOTS}/benches-dark.png` });
  }
});
