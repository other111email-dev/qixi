/**
 * One id per cell (Qixi Q0084), as a page sees it: a KiCad file is a cell of its own from its first edit, and links,
 * lists and agents that still say `fixture/<name>` go on meaning it. A page opened by such an old link stayed on the
 * next cell when an agent (or the person) went back to the first (GitHub, 2026-12-26).
 */
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { byCell } from "./cell-id.ts";
import { openTitleSearch } from "./design-picker.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const bot: Actor = { kind: "agent", id: "e2e-cell-ids", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
/** An edit, saved: the file is a cell of its own from here on. */
async function keep(id: string) {
  const c = await connectSession(RPC, { kind: "human", id: "e2e-keeper" }, WebSocket as never);
  await c.call("cell.open", { id });
  const part = Object.values((await c.call("state.get", {}))!.project.sheets).flatMap((d) => d.symbols)[0]!;
  await c.call("dispatch", { commands: { type: "symbol.setField", args: { uuid: part.uuid, name: "Description", value: `cell ids ${Date.now()}` } } });
  await expect.poll(async () => (await c.call("cells.list", {})).map((d) => d.id)).toContain(id.split("/").pop());
  c.close();
}
const on = async (page: Page, id: string) => {
  await expect(page.locator(`.app[data-design="${id}"]`)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(`.schematic[data-cell="${id}"]`).first()).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("Opening…")).toHaveCount(0);
};
/** Load `link` and say this window's connection, for an agent that works with it. */
async function load(page: Page, link: string): Promise<string> {
  let id: string | undefined;
  page.on("websocket", (ws) => ws.on("framereceived", (f) => void (id ??= /"connection":"([\w-]+)"/.exec(String(f.payload))?.[1])));
  await page.goto(`/?design=${link}`);
  await expect.poll(() => id).toBeTruthy();
  return id!;
}
const front = (page: Page, cell: string) => page.evaluate((c) => window.dispatchEvent(new CustomEvent("zhinu-open-cell-front", { detail: { cell: c } })), cell);

test("a page opened by an old link follows an agent, and the person, away and back", async ({ page }) => {
  await keep("fixture/rc_filter");
  await keep("fixture/reused_sheet");
  const agent = await connectSession(RPC, bot, WebSocket as never, 5000, undefined, { follow: await load(page, "fixture/rc_filter") });
  await on(page, "rc_filter");
  await agent.call("cell.open", { id: "reused_sheet" });
  await on(page, "reused_sheet");
  await agent.call("cell.open", { id: "fixture/rc_filter" });
  await on(page, "rc_filter");
  agent.close();
  // The same by hand, on a page just loaded.
  await page.goto("/?design=fixture/rc_filter");
  await on(page, "rc_filter");
  for (const cell of ["reused_sheet", "rc_filter"]) {
    await front(page, cell);
    await on(page, cell);
  }
});

test("an old name for the cell on screen changes nothing", async ({ page }) => {
  await keep("fixture/rc_filter");
  await load(page, "rc_filter");
  await on(page, "rc_filter");
  await front(page, "fixture/rc_filter");
  await page.waitForTimeout(1500); // it was there already: nothing to wait for but a wrong change
  await on(page, "rc_filter");
});

test("a file listed as it was: its Workspace row, Recent and the title's list go on with the cell it became", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("prefs.set", { prefs: { workspace: { cells: ["fixture/buses", "fixture/sim_rc"] } } });
  await load(page, "fixture/sim_rc");
  await expect(page.locator(`.app${byCell("data-design", "fixture/sim_rc")}`)).toBeVisible({ timeout: 15_000 });
  await keep("fixture/buses"); // elsewhere, while this page is open
  const box = await openTitleSearch(page);
  await box.fill("buses");
  const rows = page.locator(`[role="listbox"][aria-label="Cells and pages"] [role="option"]${byCell("data-value", "fixture/buses")}`);
  await expect(rows).toHaveCount(1);
  await expect(rows).toHaveAttribute("data-value", "buses");
  await expect(rows).toHaveAttribute("data-section", "workspace");
  await rows.click();
  await on(page, "buses");
  await expect.poll(async () => (await c.call("prefs.get", {})).workspace?.cells).toContain("buses");
  c.close();
});
