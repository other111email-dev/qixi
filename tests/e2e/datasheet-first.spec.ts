/**
 * Parts from the datasheet first (D0238) in a real browser: the datasheet
 * pane's Footprint tab reads the SOT-23-5 drawing of the test datasheet,
 * generates the footprint, draws it over KiCad's, lists the differences, and
 * the person keeps it (D0242, D0244); a dispute on a dimension shows on the
 * tab (D0245); the Parts policy section of Settings (D0295) reorders a
 * source and goes back to the default (D0243).
 * Written 2026-11-26 (batch 11, datasheet-first).
 */
import { join } from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";
import { HAS_KICAD_FOOTPRINTS, NO_KICAD_FOOTPRINTS } from "./standalone.ts";

const RPC = `ws://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/rpc`;
const PDFS = join(import.meta.dirname, "../../fixtures/datasheets");
const ben: Actor = { kind: "human", id: "Ben" };
const agent: Actor = { kind: "agent", id: "ds-e2e", model: "test-model", provider: "playwright (not an AI)", onBehalfOf: "Ben" };

async function open(page: Page) {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app:is([data-design="fixture/rc_filter"], [data-design="rc_filter"])')).toBeVisible({ timeout: 15_000 });
  return c;
}

test("Footprint tab: generate from the SOT-23-5 drawing, compare with KiCad's, dispute a dimension, keep it", async ({ page }) => {
  test.skip(!HAS_KICAD_FOOTPRINTS, NO_KICAD_FOOTPRINTS);
  const c = await open(page);
  const bot = await connectSession(RPC, agent, WebSocket as never);
  const url = `http://localhost:${process.env["ZHINU_E2E_PORT"] ?? 5190}/@fs${PDFS}/ZL3301.pdf`;
  await bot.call("view.openTab", { tab: "pdf", url, title: "ZL3301 datasheet" });
  await page.getByRole("button", { name: "Datasheet tables", exact: true }).click({ timeout: 20_000 });
  const pane = page.locator('aside[aria-label="Datasheet tables"]');
  await expect(pane.getByText("ZL3301", { exact: true })).toBeVisible({ timeout: 20_000 });
  await pane.getByRole("button", { name: "Footprint", exact: true }).click();
  const dims = pane.getByLabel("Package dimensions");
  await expect(dims.getByRole("row", { name: /E1 1.50 1.60 1.75 p4/ })).toBeVisible();
  await pane.getByRole("button", { name: "Generate footprint" }).click();
  await expect(pane.getByText("Zhinu_Datasheet:ZL3301_SOT-23-5")).toBeVisible({ timeout: 30_000 });
  await expect(pane.getByText(/IPC-7351B gull wing/).first()).toBeVisible();
  // KiCad's library footprint drawn under ours, with the comparison in words.
  await pane.getByLabel("Compare with").getByRole("button", { name: "kicad" }).click();
  await expect(pane.getByLabel(/Over Package_TO_SOT_SMD:SOT-23-5/)).toBeVisible();
  await expect(pane.getByText(/matches within 0.1 mm|difference/)).toBeVisible();
  // Each number says where it came from; clicking one goes to page 4.
  await expect(pane.getByLabel("Where each number came from").getByRole("row", { name: /pads left\/right: length/ })).toContainText("p4");
  // A dispute (the prompts answered in turn).
  const answers = ["Calipers say 1.68 max", "1.70", "measurement", "10 parts measured"];
  page.on("dialog", (d) => void d.accept(answers.shift()));
  await dims.getByRole("row", { name: /^E1/ }).getByRole("button", { name: "Dispute" }).click();
  await expect(pane.getByLabel("Disputes")).toContainText("E1.max: Calipers say 1.68 max");
  await expect(pane.getByLabel("Out of date")).toContainText("disputed");
  await pane.getByLabel("Disputes").getByRole("button", { name: "Reject" }).click();
  await expect(pane.getByLabel("Disputes")).toContainText("rejected");
  // The person keeps it.
  await pane.getByRole("button", { name: "Keep", exact: true }).click();
  await expect(pane.getByText(/· kept · verified/)).toBeVisible();
  const kept = (await c.call("datasheet.footprint.list", {})).proposals.find((p) => p.name === "ZL3301_SOT-23-5")!;
  expect(kept).toMatchObject({ status: "kept", verification: "verified", decided: { by: "Ben" } });
  bot.close();
  c.close();
});

test("Parts policy page: reorder a source, then back to the default", async ({ page }) => {
  const c = await open(page);
  try {
    await page.getByRole("button", { name: "Settings", exact: true }).click();
    await page.getByLabel("Zhinü settings", { exact: true }).getByRole("tab", { name: "Parts policy" }).click();
    const section = page.getByRole("tabpanel", { name: "Parts policy" });
    await expect(section.getByText(/This is the default/)).toBeVisible();
    const fp = section.locator('[data-aspect="footprint"]');
    await fp.getByRole("button", { name: "Move kicad up" }).click();
    await expect(section.getByText(/Saved in _kb\/parts-policy.json/)).toBeVisible();
    await expect(fp.locator(".policy-order li").first()).toContainText("kicad");
    expect((await c.call("partsPolicy.get", {})).policy.footprint.order).toEqual(["kicad", "generated"]);
    await fp.getByRole("button", { name: "most", exact: true }).click();
    await expect.poll(async () => (await c.call("partsPolicy.get", {})).policy.density).toBe("most"); // the click is saved a moment later
    await section.getByRole("button", { name: "Back to the default" }).click();
    await expect(fp.locator(".policy-order li").first()).toContainText("generated");
  } finally {
    await c.call("partsPolicy.set", { reset: true }).catch(() => undefined);
    c.close();
  }
});
