/**
 * The one table viewer (D0141) in a real browser: BOM, an agent's table, the
 * operating point, a datasheet's pin table, lab readings, the FMEA and part
 * search all open as tabs of one table window, with the same sort, filter,
 * column chooser and CSV export; selecting a row selects its net on the
 * schematic; a datasheet cell edit goes through datasheet.edit. Screenshots of
 * each go to screenshots/table-viewer-*.png at the top of the checkout.
 */
import { byCell } from "./cell-id.ts";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn } from "./features.ts";
import { openBomTable } from "./open-window.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "tv-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };
const SHOTS = join(import.meta.dirname, "../../screenshots");
const shot = (page: Page, name: string) => page.screenshot({ path: join(SHOTS, `table-viewer-${name}.png`) });
/** The panel of a tab, by its title (inactive tabs aren't shown). */
const tabOf = (page: Page, title: string | RegExp) => page.locator(".dv-tab", { hasText: title });

test("every table is a tab of one viewer: sort, filter, columns, export, selection, edits", async ({ page }) => {
  test.setTimeout(120_000);
  const id = "fixture/sim_divider";
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id });
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });

  // BOM: from the header button.
  await openBomTable(page);
  const bom = page.locator('.table-panel[data-kind="bom"]');
  await expect(bom.locator("tbody tr").first()).toBeVisible();
  await shot(page, "bom");

  // An agent's own table joins the same window as a second tab.
  const bot = await connectSession(RPC, agent, WebSocket as never);
  await bot.call("view.openTab", { tab: "table", title: "Rails", rows: { columns: ["Net", "Volts", "Note"], rows: [["VIN", 12, "input"], ["3V3", 3.3, "LDO"], ["5V", 5, "buck"]] } });
  await expect(tabOf(page, "Rails")).toBeVisible();
  const group = page.locator(".dv-groupview", { has: tabOf(page, "Rails") });
  await expect(group.locator(".dv-tab", { hasText: "BOM" })).toBeVisible();
  const rails = page.locator('.table-panel[data-kind="data"]');
  // Sort by Volts, highest first; filter; hide a column; export what's shown.
  await rails.getByRole("button", { name: /^Volts/ }).click();
  await rails.getByRole("button", { name: /^Volts/ }).click();
  await expect(rails.locator("tbody tr td:first-child")).toHaveText(["VIN", "5V", "3V3"]);
  await rails.getByLabel("Filter rows").fill("ldo");
  await expect(rails.locator("tbody tr")).toHaveCount(1);
  await rails.getByLabel("Filter rows").fill("");
  await rails.getByRole("button", { name: "Columns" }).click();
  await rails.getByRole("group", { name: "Columns" }).getByRole("button", { name: "Note" }).click();
  await expect(rails.locator("thead")).not.toContainText("Note");
  await rails.getByRole("button", { name: "Columns" }).click();
  const dl = page.waitForEvent("download");
  await rails.getByRole("button", { name: "Export CSV" }).click();
  const file = await dl;
  expect(file.suggestedFilename()).toBe("Rails.csv");
  expect(readFileSync((await file.path())!, "utf8")).toBe("Net,Volts\r\nVIN,12\r\n5V,5\r\n3V3,3.3\r\n");
  await shot(page, "agent-table");

  // The operating point (needs ngspice): every net's voltage; a row selects its net on the schematic.
  const status = await c.call("sim.status", {});
  if (status.available) {
    await c.call("sim.run", { analysis: { kind: "op" } });
    await bot.call("view.openTab", { tab: "table", table: "op" });
    const op = page.locator('.table-panel[data-kind="op"]');
    await expect(op.locator("tbody tr").first()).toBeVisible({ timeout: 15_000 });
    await expect(group.locator(".dv-tab", { hasText: "Operating point" })).toBeVisible();
    const row = op.locator("tbody tr", { hasText: "voltage" }).first();
    const net = (await row.locator("td").nth(1).innerText()).trim();
    await row.click();
    await expect(row).toHaveAttribute("aria-selected", "true");
    await expect.poll(async () => JSON.stringify((await c.call("selection.get", {}))?.anchors ?? [])).toContain(`"name":"${net}"`);
    await shot(page, "op-point");
  }

  // A datasheet's pin table (read by plain code from a test datasheet); a cell edit is logged on the reading.
  const pdf = readFileSync(join(import.meta.dirname, "../../fixtures/datasheets/ZL3301.pdf")).toString("base64");
  await c.call("datasheet.read", { base64: pdf, name: "ZL3301.pdf" });
  await bot.call("view.openTab", { tab: "table", table: "datasheet-pins", mpn: "ZL3301" });
  const pins = page.locator('.table-panel[data-kind="datasheet-pins"]');
  await expect(pins.locator("tbody tr").first()).toBeVisible({ timeout: 15_000 });
  const first = pins.locator("tbody tr").first();
  const pinId = (await first.getAttribute("data-row"))!;
  const heads = (await pins.locator("thead th").allInnerTexts()).map((h) => h.trim());
  await first.locator("td").nth(heads.findIndex((h) => h.startsWith("Description"))).dblclick();
  await pins.locator("tbody input:not([type])").fill("checked by the table viewer test");
  await pins.locator("tbody input:not([type])").press("Enter");
  await expect.poll(async () => JSON.stringify((await c.call("datasheet.get", { mpn: "ZL3301" })).datasheet?.pins.find((p) => p.id === pinId))).toContain("checked by the table viewer test");
  await shot(page, "datasheet-pins");

  // Lab readings (add-on), FMEA (add-on) and part search: same viewer.
  if (addonsOn("lab")) {
    await c.call("lab.recordReading", { target: "R1", value: 3.29, unit: "V", quantity: "DC V" });
    await bot.call("view.openTab", { tab: "table", table: "readings" });
    await expect(page.locator('.table-panel[data-kind="readings"] tbody tr', { hasText: "3.29" })).toBeVisible({ timeout: 15_000 });
    await shot(page, "readings");
  }
  if (addonsOn("faults")) {
    await c.call("faults.generate", {});
    await bot.call("view.openTab", { tab: "table", table: "fmea" });
    await expect(page.locator('.table-panel[data-kind="fmea"] tbody tr').first()).toBeVisible({ timeout: 30_000 });
    await shot(page, "fmea");
  }
  // Part search at distributors is reached from the library view (D0216; it replaced the Parts button).
  await page.getByRole("button", { name: "Library", exact: true }).click();
  await page.getByRole("button", { name: "Search distributors" }).click();
  const parts = page.locator(".parts-panel");
  await parts.getByLabel("Search parts").fill("10k");
  await parts.getByRole("button", { name: "Search", exact: true }).click();
  await expect(parts.locator(".parts-status")).toBeVisible();
  await shot(page, "parts");
  // All of them are tabs of one window.
  expect(await group.locator(".dv-tab").count()).toBeGreaterThanOrEqual(4);
  bot.close();
  c.close();
});
