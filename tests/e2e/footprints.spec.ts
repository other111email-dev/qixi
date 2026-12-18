/**
 * The footprint chooser (D0176–D0178) in a real browser: from R1's info card,
 * search KiCad's footprint libraries narrowed by its symbol (footprint filters
 * R_*, 2 pins), see the preview and the pad ↔ pin check, assign through a
 * command; a wrong footprint (a 3-pad SOT-23) is flagged on the card.
 * Needs KiCad's footprint library installed (skips otherwise; the fixture
 * library covers the rest in packages/mcp/src/footprint-tools.test.ts).
 */
import { existsSync } from "node:fs";
import { expect, type Page, test } from "@playwright/test";
import { type Actor, connectSession } from "@zhinu/core";

const PORT = Number(process.env.ZHINU_E2E_PORT ?? 5190);
const RPC = `ws://localhost:${PORT}/rpc`;
const ben: Actor = { kind: "human", id: "Ben" };
const LIBRARY = process.env.KICAD9_FOOTPRINT_DIR ?? "/usr/share/kicad/footprints";

async function card(page: Page, ref: string) {
  await page.locator("canvas.viewer").first().click({ position: { x: 5, y: 5 } });
  await page.keyboard.press("Control+f");
  // Ctrl+F focuses the find in the front window's bar (D0458); its matches list under it.
  const find = page.locator('[role="listbox"][aria-label="Matches"]');
  await page.locator(".win-find-field input:focus").fill(ref);
  await expect(find.getByRole("option").first()).toContainText(ref);
  await page.keyboard.press("Enter");
  return page.locator(".panel.info", { has: page.locator("h2", { hasText: ref }) });
}

test.skip(!existsSync(LIBRARY), "KiCad's footprint library isn't installed");

test("footprint chooser: filtered search, preview, pad/pin check, assign, a mismatch flagged", async ({ page }) => {
  const c = await connectSession(RPC, ben, WebSocket as never);
  await c.call("cell.open", { id: "fixture/rc_filter" });
  await page.goto("/?design=fixture/rc_filter");
  await expect(page.locator(".conn-live")).toBeVisible();
  await expect(page.locator('.app[data-design="fixture/rc_filter"]')).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("canvas.viewer").first()).toHaveAttribute("data-view", /scale/);

  // No footprint: the card's status line says so and opens the chooser (D0210); once assigned, the part line's Footprint link.
  const r1 = await card(page, "R1");
  await r1.getByRole("status").getByRole("button", { name: "No footprint" }).click();
  const chip = r1.getByRole("button", { name: /^Footprint/ });
  const dialog = page.getByRole("dialog", { name: "Footprint for R1" });
  await expect(dialog).toBeVisible();
  // Narrowed by the symbol, as KiCad's chooser: R_* and 2 pins, both on.
  await expect(dialog.getByRole("button", { name: "Filters: R_*" })).toHaveAttribute("aria-pressed", "true");
  await expect(dialog.getByRole("button", { name: "2 pins" })).toHaveAttribute("aria-pressed", "true");
  await dialog.getByLabel("Search footprints").fill("0603 1608");
  // The first search may still be reading KiCad's ~15,000 footprints (a few seconds, longer on a busy machine): it says so meanwhile.
  await expect(dialog.locator(".chooser-item").first()).toContainText("R_0603_1608Metric", { timeout: 45_000 });
  await expect(dialog.getByRole("img", { name: "Footprint R_0603_1608Metric: 2 pads" })).toBeVisible();
  await expect(dialog.getByLabel("Pad and pin check")).toContainText("Every pin has a pad and every pad a pin.");
  await dialog.getByRole("button", { name: "Assign" }).click();
  await expect(dialog).toBeHidden();
  await expect(chip).toHaveText("Footprint ✓");
  const r1sym = () => c.call("state.get", {}).then((s) => Object.values(s!.project.sheets).flatMap((d) => d.symbols).find((x) => x.fields.Reference === "R1")!);
  expect((await r1sym()).fields.Footprint).toBe("Resistor_SMD:R_0603_1608Metric");

  // A wrong one: SOT-23 (3 pads) on the resistor, with the filters off.
  await chip.click();
  await dialog.getByRole("button", { name: "Filters: R_*" }).click();
  await dialog.getByRole("button", { name: "2 pins" }).click();
  await dialog.getByLabel("Search footprints").fill("SOT-23");
  await expect(dialog.locator(".chooser-item").first()).toContainText("SOT-23 ·");
  await expect(dialog.getByLabel("Pad and pin check")).toContainText("Pad 3 of Package_TO_SOT_SMD:SOT-23 has no symbol pin");
  await expect(dialog.locator(".fp-pad-bad")).toHaveCount(1);
  await page.keyboard.press("Enter");
  await expect(dialog).toBeHidden();
  await expect(chip).toHaveText("Footprint · 2 warnings"); // the unconnected pad, and outside R_*
  await expect(r1.locator(".fp-check .fp-warn").first()).toContainText("Pad 3");

  c.close();
});
