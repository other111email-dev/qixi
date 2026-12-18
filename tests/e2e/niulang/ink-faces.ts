/**
 * The 3D window's own Ink (Qixi Q0030, batch 35 t9): strokes lie on the part's faces (Niulang D0220). The top bar's
 * Draw and D are the global Draw, flat over the 3D view; the key strip's Ink in the 3D view is the faces one.
 * Off again with D (the ink surface covers the strip while drawing).
 */
import { expect, type Page } from "@playwright/test";

export async function inkOnFaces(page: Page) {
  // With two 3D windows each shows a strip: use the front window's (clicking the other one's brings that window to
  // the front, which ends the tool in use, Draw too).
  const front = page.locator("[role=tabpanel]", { has: page.locator('[data-testid="view-window"][data-front="true"]') }).getByTestId("key-strip");
  const strip = (await front.count()) ? front.first() : page.getByTestId("key-strip").first();
  await strip.getByRole("button", { name: "Ink", exact: true }).click();
  await expect(page.locator(".uink[data-drawing=on]")).toHaveCount(1);
}
