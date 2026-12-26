/**
 * The Faults table's grouped pin-pair line (D0198, batch-6 C) in a browser: a
 * big part's solder-bridge rows are one line, "U…: N pin pairs, M matter",
 * with the pairs that matter still listed and Pin pairs opening the rest.
 */
import { byCell } from "./cell-id.ts";
import { expect, test } from "@playwright/test";
import { type Actor, connectSession, type SessionClient } from "@zhinu/core";
import { addonsOn, offReason } from "./features.ts";
import { openFaults } from "./open-window.ts";
import { HAS_KICAD_DEMOS, NO_KICAD_DEMOS } from "./standalone.ts";

test.skip(!addonsOn("faults"), offReason("faults"));

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
/** A small KiCad demo with big parts (U9: 105 pin pairs, more than PIN_PAIR_GROUP_MIN). */
const DESIGN = "demo/interf_u";

let c: SessionClient | undefined;
test.afterEach(() => {
  c?.close();
  c = undefined;
});

test("a big part's pin pairs are one line, N pin pairs, M matter; Pin pairs opens the rest", async ({ page }) => {
  test.skip(!HAS_KICAD_DEMOS, NO_KICAD_DEMOS);
  test.setTimeout(180_000);
  c = await connectSession(RPC, ben, WebSocket as never, 20_000);
  // A copy of our own, so the library is this spec's and the demo stays clean.
  await c.call("cell.open", { id: DESIGN });
  const project = (await c.call("state.get", {}))!.project;
  const { designId } = await c.call("cell.importProject", { name: `faults-pairs-${Date.now().toString(36)}`, project, ref: "faults-pairs e2e" });
  await page.goto(`/?design=${encodeURIComponent(designId)}`);
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(`.app${byCell("data-design", designId)}`)).toBeVisible({ timeout: 15_000 });
  await c.call("faults.generate", { ngspice: false });
  const { library } = await c.call("faults.library", {});
  // The part with the most folded pairs.
  const g = [...library!.pinPairGroups].sort((a, b) => b.pairs - b.matter.length - (a.pairs - a.matter.length))[0];
  expect(g, "the demo has a part with grouped pin pairs").toBeDefined();
  const folded = g!.pairs - g!.matter.length;
  expect(folded).toBeGreaterThan(0);

  await openFaults(page);
  const panel = page.locator(".bench.faults");
  await expect(panel.getByLabel("Summary")).toContainText("rows", { timeout: 20_000 });
  const win = page.locator(".dv-groupview").filter({ has: panel });
  await win.getByRole("button", { name: "Maximise" }).click();
  const table = panel.getByRole("table", { name: "FMEA table" });
  const filter = panel.getByLabel("Filter rows");
  // The table is virtual and comes in pages: count rows by its "… of N rows" total.
  const total = async () => Number(((await panel.getByText(/ of \d+ rows/).first().textContent()) ?? "").match(/of (\d+) rows/)?.[1] ?? NaN);
  await expect(panel.getByText(/ of \d+ rows/).first()).toBeVisible({ timeout: 15_000 });
  // No filter: the folded pairs aren't rows (a filter also finds them, D0198).
  await expect.poll(total, { timeout: 10_000 }).toBe(library!.rows.length - library!.pinPairGroups.reduce((n, x) => n + x.pairs - x.matter.length, 0) + library!.pinPairGroups.length);
  const closed = await total();

  // The group's line, found by its text ("U9: " is in no pair row's).
  const line = table.locator(`tr[data-row="${g!.id}"]`);
  await filter.fill(`${g!.ref}: `);
  await expect(line).toBeVisible({ timeout: 15_000 });
  await expect(line).toContainText(`${g!.ref}: ${g!.pairs} pin pairs, ${g!.matter.length} matter`);
  await expect(line).toContainText(`${folded} folded`);
  await expect(line).toContainText(`▸ ${g!.id}`);

  // Pin pairs opens the rest: the folded pairs become rows.
  await line.getByRole("button", { name: "Pin pairs" }).click();
  await expect(line).toContainText(`▾ ${g!.id}`, { timeout: 10_000 });
  await expect(line).not.toContainText("folded");
  await filter.fill("");
  await expect.poll(total, { timeout: 10_000 }).toBe(closed + folded);
  // And closes them again.
  await filter.fill(`${g!.ref}: `);
  await line.getByRole("button", { name: "Pin pairs" }).click();
  await expect(line).toContainText(`▸ ${g!.id}`, { timeout: 10_000 });
  await filter.fill("");
  await expect.poll(total, { timeout: 10_000 }).toBe(closed);
});
