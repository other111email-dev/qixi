/** Shared checks for batch 36 M's specs (Q0034), both apps: every window at least its minimum; the folded tab. */
import { expect, type Locator, type Page } from "@playwright/test";

/** Every visible window in the layout is at least its minimum width (`data-min-width`, set by @qixi/workbench). */
export async function expectFit(page: Page): Promise<void> {
  await expect
    .poll(async () =>
      page.locator("[data-min-width]").evaluateAll((els) =>
        els
          .filter((e) => (e as HTMLElement).offsetParent !== null)
          .filter((e) => e.getBoundingClientRect().width + 1 < Number((e as HTMLElement).dataset["minWidth"]))
          .map((e) => `${Math.round(e.getBoundingClientRect().width)} < ${(e as HTMLElement).dataset["minWidth"]}`),
      ),
    )
    .toEqual([]);
  expect(await page.locator("[data-min-width]").count()).toBeGreaterThan(0);
}

/** The one window holding two tabs (the folded one and its neighbour): its tab behind. */
export async function foldedTab(page: Page): Promise<Locator> {
  const two = page.locator(".dv-groupview").filter({ has: page.locator(".dv-tab:nth-child(2)") });
  await expect(two).toHaveCount(1);
  await expect(two.locator(".dv-tab")).toHaveCount(2);
  await expect(two.locator(".dv-tab.dv-inactive-tab")).toHaveCount(1);
  // Fixed by its place (a class-based locator would move to the other tab once this one is in front).
  const at = await two.locator(".dv-tab").evaluateAll((els) => els.findIndex((e) => e.classList.contains("dv-inactive-tab")));
  return two.locator(".dv-tab").nth(at);
}
