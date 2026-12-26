/**
 * Fewer top-bar buttons (batch 23 item 4, Zhinü D0440). Ben, 2026-12-02: "board and bom buttons in top bar are
 * redundant and can be removed … interconnect can be removed from top bar, and go into items side tab when
 * applicable" · "yes, let's put faults in items". A top-bar button is only for what isn't one design's data: the bar
 * keeps Files, the dropdown, 3D with Niulang's add-on (batch 50, Qixi Q0090), Draw, Simulate, Lab, Library (+ Settings, Chat, theme, status); Items has BOM,
 * Interconnect (when the design places boards or cables), Faults after Checks (add-on on). Opening Faults never
 * generates it (Ben: "either want agent or human decide").
 */
import { expect, test } from "@playwright/test";
import { connectSession } from "@zhinu/core";
import { addonsOn } from "./features.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;

test("the bar at 1024 px: Files, Schematic, Layout, 3D, Draw, Simulate, Lab, Plot, Library; Items has BOM and Faults after Checks", async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 700 });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });

  // The left of the bar, its buttons by name (the name as companion is a button only with that add-on).
  const left = await page.locator(".bar-left").locator(":scope > button, :scope > .picker > .picker-pill").evaluateAll((els) => els.map((e) => e.textContent?.trim() ?? "").filter((t) => !t.includes("Qixi")));
  // No cell pill since L7 (D0456): Schematic and Layout open new, empty windows instead.
  expect(left).toEqual(["Files", "Schematic", ...(addonsOn("layout") ? ["Layout"] : []), ...(addonsOn("niulang") ? ["3D"] : []), "Draw", "Simulate", ...(addonsOn("lab") ? ["Lab"] : []), "Plot", "Library"]);
  for (const name of ["Layout viewer", "BOM table", "BOM & configs", "Interconnect table", "Faults"]) await expect(page.getByRole("button", { name, exact: true }), name).toHaveCount(0);
  for (const name of ["Settings", "Chat"]) await expect(page.locator(".bar-right").getByRole("button", { name, exact: true })).toBeVisible();
  // At 1024 px the left group may scroll sideways (D0451, Ben 2026-12-03: "I think we can have bar scroll for now"):
  // every button can be scrolled into view and is then fully inside the bar.
  // The bar's box is measured with each button, after scrolling: the right group can still be changing width when the
  // cell appears (its "Opening…" status goes once the cell has loaded), which widens the left group. A box measured
  // once before the loop could be the narrower one (batch 32 e2e fixes 2: "Plot reachable" failed that way).
  const bar = page.locator(".bar-left");
  for (const b of await bar.locator(":scope > button, :scope > .picker > .picker-pill").all()) {
    await b.scrollIntoViewIfNeeded();
    const box = await bar.boundingBox();
    const r = await b.boundingBox();
    expect(r && box && r.x >= box.x - 1 && r.x + r.width <= box.x + box.width + 1, `${await b.textContent()} reachable`).toBe(true);
  }

  // Items: BOM & configs (was Parts, then BOM: batch 32 g10, Qixi Q0022), no Interconnect (rc_filter places no boards), Faults right after Checks with its add-on.
  await page.locator('[data-files-tab="workspace"]').click();
  const names = await page.locator('[role="treeitem"][aria-level="2"] .items-name').allTextContents();
  expect(names).toContain("BOM & configs");
  expect(names).not.toContain("Parts");
  expect(names).not.toContain("Interconnect");
  // Views only since batch 34 w1 (Q0029): no Checks or Faults rows (Checks is in the schematic window's row; Faults
  // through Find a command or the chat).
  expect(names).not.toContain("Checks");
  expect(names).not.toContain("Faults");
  if (!addonsOn("faults")) return;

  // Opening Faults shows the window; it doesn't generate anything or start a job.
  const c = await connectSession(RPC, { kind: "human", id: "Ben" }, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  const before = await c.call("faults.stale", {});
  await page.evaluate(() => window.dispatchEvent(new CustomEvent("zhinu-panel", { detail: "faults" })));
  await expect(page.getByLabel("Faults", { exact: true }).first()).toBeVisible();
  await page.waitForTimeout(1500);
  expect((await c.call("faults.stale", {})).generated).toBe(before.generated);
  expect((await c.call("jobs.list", {})).jobs.filter((j) => j.state === "running")).toEqual([]);
  c.close();
});
