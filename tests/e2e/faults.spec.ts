/**
 * The Faults panel (PLAN §5.19, D0117) in a real browser: generate the fault
 * library of a fixture, sort the FMEA table by severity (the table viewer's column sort, D0141), select a row (its
 * parts are highlighted on the schematic through session overlays), look at
 * coverage gaps, and export the CSV. And the window explained for people new
 * to FMEA (batch 3 item 14): the intro with Ask, the plain meaning of each
 * column on hover, Ask on a row (no model here, so the explanation opens in
 * place) and the ngspice deck link for a simulated row (item 13, D0182; a
 * quiet link since batch 5 item 2).
 */
import { byCell } from "./cell-id.ts";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openFaults } from "./open-window.ts";

// An add-on's spec (D0127): skipped in the core-only pass.
test.skip(!addonsOn("faults"), offReason("faults"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };

test("generate, sort, select a row to highlight it, gaps, CSV export", async ({ page }) => {
  const id = "fixture/sim_divider";
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id });
  await page.goto(`/?design=${id}`);
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator(`.app${byCell("data-design", id)}`)).toBeVisible({ timeout: 15_000 });

  await openFaults(page);
  const panel = page.locator(".bench.faults");
  // A fixture's library lives as long as the server: an earlier run of this spec (--repeat-each) may have made it.
  const had = !!(await c.call("faults.library", {})).library;
  if (!had) await expect(panel.getByText("No fault library for this cell yet.")).toBeVisible();
  // The intro, and its Ask: no model is chosen here, so the terms show in place.
  const intro = panel.getByRole("note", { name: "What is this window for?" });
  await expect(intro).toContainText("imagines each part failing one way at a time");
  await intro.getByRole("button", { name: "Ask: What is this window for?" }).click();
  await expect(intro.getByLabel("FMEA terms")).toContainText("Risk score = severity × occurrence × detection");
  await panel.getByRole("button", { name: had ? "Update" : "Generate" }).click();
  await expect(panel.getByLabel("Summary")).toContainText("rows", { timeout: 20_000 });

  // The FMEA table is the one table viewer's (D0141): sort by S, highest first (two clicks), on the server.
  const table = panel.getByRole("table", { name: "FMEA table" });
  // Standard terms as headers, a plain line on hover; the tabs too.
  await expect(table.getByRole("button", { name: /^RPN\b/ })).toHaveAttribute("title", /^Risk score = severity × occurrence × detection/);
  await expect(panel.getByRole("tab", { name: /Coverage gaps/ })).toHaveAttribute("title", /no bring-up step or test catches/);
  // Closing the intro keeps it closed.
  await intro.getByRole("button", { name: "Got it" }).click();
  await expect(intro).toBeHidden();
  await table.getByRole("button", { name: /^S\b/ }).click();
  await table.getByRole("button", { name: /^S\b/ }).click();
  const rows = table.locator("tbody tr");
  expect(await rows.count()).toBeGreaterThan(5);
  // Sorted on the server (one page at a time): wait for the new page.
  await expect.poll(async () => {
    const sev = (await rows.locator("td:nth-child(3)").allInnerTexts()).map(Number); // after the row's ▸
    return sev.every((v, i) => i === 0 || sev[i - 1]! >= v);
  }).toBe(true);

  // R1 open: its row is selected and R1 is highlighted on the schematic (a session overlay of this person).
  await panel.getByLabel("Filter rows").fill("R1.open");
  // (On the id's cell: the row's middle may be its Ask button in a narrow panel.)
  await table.locator('tr[data-row="R1.open"] td').nth(1).click({ position: { x: 4, y: 4 } });
  await expect(table.locator('tr[data-row="R1.open"]')).toHaveAttribute("aria-selected", "true");
  await expect.poll(async () => {
    const st = (await c.call("state.get", {}))!.project as { overlays: Record<string, { group?: string; text?: string }> };
    return Object.values(st.overlays).filter((o) => o.group === "faults:selection").map((o) => o.text).filter(Boolean);
  }).toEqual(["R1.open"]);

  // Where it came from, in a few words, and what kind of simulation.
  const r1 = table.locator('tr[data-row="R1.open"]');
  await expect(r1).toContainText("DC solve");
  await expect(r1).toContainText("simulated (DC, built-in solver)");
  // Ask with no model: it says it needs one, and the whole row in words opens under the row, naming the solve behind it.
  await expect(r1.getByRole("button", { name: "Ask", exact: true })).toHaveAttribute("title", /needs a chat model/);
  await r1.getByRole("button", { name: "Ask", exact: true }).click();
  const explain = panel.getByLabel("R1.open: explanation");
  await expect(explain).toContainText("Ask needs a chat model");
  await expect(explain).toContainText("What fails: R1");
  await expect(explain).toContainText("The fault was put into the small resistive circuit around the part and solved for DC");
  // The ngspice deck ↗ link (batch 5 item 2; was Show circuit): the file opens in the file viewer at the row's block when the
  // design has a folder (a fixture gets one on its first change, e.g. from an earlier spec on the shared server); without
  // one, the row's block shows here. Either way it is the ngspice deck's block for R1.open.
  await expect(r1.getByRole("button", { name: "Show circuit" })).toHaveCount(0);
  // (Which one shows is read from the page: the server may save the deck between asking and clicking, and a file tab
  // another spec opened may still be on the page, so the viewer counts only with this row's block in it.)
  await explain.getByRole("button", { name: "R1.open: ngspice deck" }).click();
  const inline = panel.getByLabel("R1.open: circuit");
  const block = page.getByText("* ==== row R1.open:", { exact: false });
  await expect(inline.or(block).first()).toBeVisible({ timeout: 15_000 });
  if (await inline.isVisible()) await expect(inline).toContainText("* expect v(s");
  // A rules row has no deck.
  const rulesRow = (await c.call("faults.library", {})).library!.rows.find((r) => r.method === "rules")!;
  await panel.getByLabel("Filter rows").fill(rulesRow.id);
  await expect(table.locator(`tr[data-row="${rulesRow.id}"]`)).toBeVisible();
  await table.locator(`tr[data-row="${rulesRow.id}"]`).getByTitle("Details").click();
  await expect(panel.getByLabel(`${rulesRow.id}: explanation`)).toBeVisible();
  await expect(panel.getByLabel(`${rulesRow.id}: ngspice deck`)).toHaveCount(0);

  await panel.getByLabel("Filter rows").fill("");
  await panel.getByRole("tab", { name: /Coverage gaps/ }).click();
  await expect(table.locator("tbody tr").first()).toContainText("none");

  const download = page.waitForEvent("download");
  await panel.getByRole("button", { name: "Export CSV" }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/FMEA\.csv$/);
  c.close();
});
