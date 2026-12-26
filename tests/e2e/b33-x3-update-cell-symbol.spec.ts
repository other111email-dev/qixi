/**
 * Batch 33 x3 c6: "Update U2" for a cell's own symbol (library parts had it, own-cell symbols didn't; batch 32 g3's
 * For Ben 1). A cell with a symbol view is placed in another cell as U2 (its Design field names it); the symbol then
 * changes; the symbol window's strip offers Update U2; clicking it gives U2 the new symbol (pins by number) and the
 * button goes. Screenshots go to ZHINU_SHOTS when set (the report's x3-shots). afterEach puts back the Workspace and
 * Recent prefs, opens the cell open before and deletes the two cells it made. Parts and cells are TEST DATA.
 */
import { expect, test } from "@playwright/test";
import { type Actor, cellSymbolFromPins, connectSession, type Prefs, type Project, type SessionClient } from "@zhinu/core";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const SHOTS = process.env["ZHINU_SHOTS"];
const ben: Actor = { kind: "human", id: "Ben" };
const state = async (c: SessionClient) => (await c.call("state.get", {}))!.project as Project;

let c: SessionClient | undefined;
let prefsBefore: Prefs | undefined;
let openBefore: string | undefined;
const made: string[] = [];
test.afterEach(async () => {
  // The cell open before is opened again first (review H nit, as x1's spec does): the open cell never names a deleted one.
  if (openBefore) await c?.call("cell.open", { id: openBefore }).catch(() => undefined);
  if (c && prefsBefore) {
    await c.call("prefs.set", { prefs: { workspace: prefsBefore.workspace ?? { zhinu: [] }, recent: prefsBefore.recent ?? { zhinu: [] } } as Prefs }).catch(() => undefined);
    for (const path of made) await c.call("files.delete", { paths: [path], root: "kb", why: "b33 x3 spec cleanup", confirm: true, name: path.split("/").pop()! }).catch(() => undefined);
  }
  made.length = 0;
  c?.close();
  c = undefined;
  prefsBefore = undefined;
  openBefore = undefined;
});

const folderOf = async (cl: SessionClient, id: string) => (await cl.call("cell.symbol", { id })).file!.replace(/\/views\/symbol\/symbol\.json$/, "");

test("a cell's own symbol changed: the symbol window offers Update U2, which gives U2 the new symbol", async ({ page }) => {
  c = await connectSession(RPC, ben, WebSocket as never);
  prefsBefore = await c.call("prefs.get", {});
  openBefore = (await c.call("state.get", {}))?.designId;
  const tag = Date.now().toString(36);
  // The cell (TEST DATA) with IN and OUT, its symbol saved.
  const { designId: cell } = await c.call("cell.create", { name: `x3_filter_${tag}` });
  made.push(await folderOf(c, cell));
  expect((await c.call("cell.saveSymbol", { id: cell, symbol: cellSymbolFromPins([{ name: "IN", type: "input" }, { name: "OUT", type: "output" }] as never, "x3_filter") })).saved).toBe(true);
  const sym1 = (await c.call("cell.symbol", { id: cell })).symbol!;
  // The cell using it: U2 is that cell (Design field).
  const { designId: user } = await c.call("cell.create", { name: `x3_user_${tag}` });
  made.push(await folderOf(c, user));
  const sheet = (await state(c)).rootFile;
  await c.call("dispatch", { commands: [{ type: "symbol.place", args: { sheet, libSymbol: sym1, at: { x: 101.6, y: 76.2 }, fields: { Design: cell, Reference: "U2" }, reference: "U2" } }] as never, why: "x3 e2e: the cell as a part" });
  // The symbol changes: EN added.
  expect((await c.call("cell.saveSymbol", { id: cell, symbol: cellSymbolFromPins([{ name: "IN", type: "input" }, { name: "EN", type: "input" }, { name: "OUT", type: "output" }] as never, "x3_filter") })).saved).toBe(true);

  await c.call("prefs.set", { prefs: { workspace: { zhinu: [user, cell] } } as Prefs });
  await page.goto(`/?design=${encodeURIComponent(user)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app[data-design="${user}"]`)).toBeVisible({ timeout: 15_000 });
  // The cell's symbol window (as the Workspace's 🔣 Symbol row opens it).
  await page.evaluate((id) => window.dispatchEvent(new CustomEvent("zhinu-symbol-editor", { detail: { cellId: id } })), cell);
  const strip = page.locator(`.sym-window[data-cell="${cell}"]`).getByRole("status", { name: "Symbol status" });
  await expect(strip).toContainText("Saved");
  await expect(strip).toContainText("(U2)");
  const update = strip.getByRole("button", { name: "Update U2" });
  await expect(update).toBeVisible();
  if (SHOTS) {
    await page.screenshot({ path: `${SHOTS}/1-symbol-window-update-u2.png` });
    await strip.screenshot({ path: `${SHOTS}/1b-strip-update-u2.png` }); // the strip is below the fold at 1280 × 800
  }

  await update.click();
  await expect(update).toHaveCount(0);
  const p = await state(c);
  const u2 = Object.values(p.sheets).flatMap((d) => d.symbols.map((s) => ({ s, lib: d.libSymbols[s.libId] }))).find((x) => x.s.fields["Design"] === cell)!;
  expect(u2.lib!.pins.map((x) => x.name).sort()).toEqual(["EN", "IN", "OUT"]);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-after-update-u2.png` });
});
